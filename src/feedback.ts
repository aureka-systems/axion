import type { GitHub } from './github.ts';
import type { Mailer } from './mail.ts';
import { now, type Decision, type Issue, type NewReport, type Product, type Store } from './store.ts';

/** A problem to show to the person using the page, in their language. */
export class UserError extends Error {}

const ISSUE_CACHE_SECONDS = 60;
const EMAILS_PER_HOUR = 5;
const TITLE_LENGTH = 80;

export interface Settings {
  baseUrl: string;
  approverEmail: string;
}

/** First sentence of the description, shortened. */
export function suggestTitle(description: string): string {
  const line = description.trim().split('\n')[0]!.trim();
  const sentence = /^.*?[.!?](?=\s|$)/.exec(line)?.[0] ?? line;
  const title = sentence.replace(/\.$/, '');
  return title.length <= TITLE_LENGTH ? title : `${title.slice(0, TITLE_LENGTH - 1).trimEnd()}…`;
}

/** Keeps "@name" in customer text from notifying strangers on GitHub. */
function withoutMentions(text: string): string {
  return text.replaceAll(/@(?=[a-z\d])/gi, '@\u200b');
}

/** Whether the text contains the phrase, but not merely as part of a longer word. */
function containsWord(text: string, phrase: string): boolean {
  const literal = phrase.replaceAll(/[\\^$.*+?()[\]{}|/]/g, '\\$&');
  return new RegExp(`(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`, 'iu').test(text);
}

/** Carries out what customers and the approver do. Knows nothing about HTTP. */
export class Feedback {
  readonly #store: Store;
  readonly #github: GitHub;
  readonly #mailer: Mailer;
  readonly #settings: Settings;
  readonly #deciding = new Set<number>();

  constructor(store: Store, github: GitHub, mailer: Mailer, settings: Settings) {
    this.#store = store;
    this.#github = github;
    this.#mailer = mailer;
    this.#settings = settings;
  }

  async #mailCustomer(customerId: number, kind: string, subject: string, text: string): Promise<void> {
    await this.#mailer.send({ to: this.#store.email(customerId), subject, text });
    this.#store.recordNotification(customerId, kind);
  }

  /** Stops the form from being used to flood someone else's inbox. */
  #checkEmailLimit(email: string): void {
    const customerId = this.#store.customerId(email);
    if (customerId && this.#store.notificationsLastHour(customerId) >= EMAILS_PER_HOUR) {
      throw new UserError('An diese Adresse gingen gerade schon mehrere E-Mails. Bitte in einer Stunde noch einmal versuchen.');
    }
  }

  /** Saves a report from someone not signed in. It counts once the link in the email is opened. */
  async submit(report: NewReport): Promise<void> {
    this.#checkEmailLimit(report.email);
    const id = this.#store.addReport(report);
    try {
      const link = `${this.#settings.baseUrl}/r/${this.#store.createToken({ purpose: 'report', report_id: id })}`;
      await this.#mailCustomer(
        this.#store.customerId(report.email)!, 'confirm_report', 'Bitte Meldung bestätigen',
        `Danke für Ihre Meldung. Mit diesem Link schicken Sie sie ab:\n\n${link}\n\n` +
        'Über denselben Link sehen Sie später den Status.\n\n' +
        'Die Meldung ist nicht von Ihnen? Dann ignorieren Sie diese E-Mail, sie wird nach 7 Tagen gelöscht.',
      );
    } catch (error) {
      this.#store.deleteReport(id);
      throw error;
    }
  }

  /** Saves a report from a signed-in customer, whose address is already known to be theirs. */
  async submitSignedIn(report: NewReport): Promise<void> {
    const id = this.#store.addReport(report);
    try {
      await this.confirmReport(id);
    } catch (error) {
      this.#store.deleteReport(id);
      throw error;
    }
  }

  async confirmReport(id: number): Promise<void> {
    if (this.#store.customerReport(id).confirmed_at) return;
    const report = this.#store.publicReport(id);
    const link = `${this.#settings.baseUrl}/approve/${this.#store.createToken({ purpose: 'approve', report_id: id })}`;
    // The email goes first. If it fails the customer can open the link again,
    // instead of the report being confirmed without anyone knowing.
    await this.#mailer.send({
      to: this.#settings.approverEmail,
      subject: `Neue Meldung: ${this.#store.product(report.product_id).name}`,
      text: `${report.description}\n\nVeröffentlichen, Duplikat oder ablehnen:\n${link}`,
    });
    this.#store.confirmReport(id);
  }

  async requestAffected(email: string, issue: Issue): Promise<void> {
    this.#checkEmailLimit(email);
    const customerId = this.#store.ensureCustomer(email);
    this.#store.addAffected(customerId, issue.id);
    const token = this.#store.createToken({ purpose: 'affected', customer_id: customerId, issue_id: issue.id });
    await this.#mailCustomer(
      customerId, 'confirm_affected', 'Bitte bestätigen: Betrifft mich auch',
      `Mit diesem Link bestätigen Sie, dass Sie dieses Problem auch betrifft:\n\n${issue.title}\n\n` +
      `${this.#settings.baseUrl}/a/${token}`,
    );
  }

  /** Does nothing for unknown addresses. The page must not reveal which case it was. */
  async requestSignIn(email: string): Promise<void> {
    const customerId = this.#store.customerId(email);
    if (!customerId || this.#store.notificationsLastHour(customerId) >= EMAILS_PER_HOUR) return;
    const token = this.#store.createToken({ purpose: 'sign_in', customer_id: customerId });
    await this.#mailCustomer(
      customerId, 'sign_in', 'Ihr Link zur Anmeldung',
      `Mit diesem Link sehen Sie Ihre Meldungen. Er gilt eine Stunde:\n\n${this.#settings.baseUrl}/s/${token}`,
    );
  }

  /** Refreshes the issue cache. If GitHub is unreachable the last known state stays. */
  async refresh(product: Product): Promise<void> {
    const started = now();
    if (product.synced_at !== null && started - product.synced_at < ISSUE_CACHE_SECONDS) return;
    try {
      // GitHub's list lags a few seconds behind, so ask for some overlap.
      const since = product.synced_at === null ? null : product.synced_at - 300;
      this.#store.saveIssues(product.id, await this.#github.listIssues(product.repo, since), started);
    } catch (error) {
      console.error(`Could not refresh ${product.repo}: ${(error as Error).message}`);
    }
  }

  async publish(reportId: number, title: string, text: string): Promise<void> {
    if (!title || !text) throw new UserError('Titel und Text dürfen nicht leer sein.');
    this.#checkNothingPrivate(reportId, `${title}\n${text}`);
    await this.#decide(reportId, async (product) => {
      const issue = await this.#github.createIssue(product.repo, withoutMentions(title), withoutMentions(text));
      return { kind: 'published', issue_id: this.#store.saveIssue(product.id, issue), reason: null };
    });
  }

  async markDuplicate(reportId: number, issueNumber: number): Promise<void> {
    if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) {
      throw new UserError('Bitte die Nummer des bestehenden Issues angeben.');
    }
    await this.#decide(reportId, async (product) => {
      const issue = await this.#github.getIssue(product.repo, issueNumber);
      if (!issue) throw new UserError(`In ${product.repo} gibt es kein Issue #${issueNumber}.`);
      return { kind: 'duplicate', issue_id: this.#store.saveIssue(product.id, issue), reason: null };
    });
  }

  async decline(reportId: number, reason: string | null): Promise<void> {
    await this.#decide(reportId, async () => ({ kind: 'declined', issue_id: null, reason }));
  }

  async handleInternally(reportId: number): Promise<void> {
    await this.#decide(reportId, async () => ({ kind: 'internal', issue_id: null, reason: null }));
  }

  /** The approver may have missed something private in the text, so check again. */
  #checkNothingPrivate(reportId: number, text: string): void {
    const details = this.#store.privateDetails(reportId);
    for (const secret of [details.email, details.private_account, details.private_note]) {
      if (secret && containsWord(text, secret)) {
        throw new UserError('Der Text enthält private Angaben des Kunden. Bitte entfernen.');
      }
    }
  }

  async #decide(reportId: number, work: (product: Product) => Promise<Decision>): Promise<void> {
    // A double click must not create two issues.
    if (this.#deciding.has(reportId) || this.#store.decision(reportId)) {
      throw new UserError('Diese Meldung ist schon entschieden.');
    }
    this.#deciding.add(reportId);
    try {
      const report = this.#store.publicReport(reportId);
      this.#store.decide(reportId, await work(this.#store.product(report.product_id)));
    } finally {
      this.#deciding.delete(reportId);
    }
    try {
      await this.#announceDecision(reportId);
    } catch (error) {
      // The decision stands, and the customer sees it on the status page.
      console.error(`Could not email the decision on report ${reportId}: ${(error as Error).name}`);
    }
  }

  async #announceDecision(reportId: number): Promise<void> {
    const report = this.#store.customerReport(reportId);
    const { kind, reason } = this.#store.decision(reportId)!;
    const text = {
      published: 'Ihre Meldung ist aufgenommen.',
      duplicate: 'Das Problem ist schon bekannt. Ihre Meldung ist jetzt damit verknüpft.',
      declined: `Ihre Meldung wurde abgelehnt.${reason ? `\n\nBegründung: ${reason}` : ''}`,
      internal: 'Ihre Meldung wird intern bearbeitet.',
    }[kind];
    const token = this.#store.createToken({ purpose: 'report', report_id: reportId });
    await this.#mailCustomer(
      report.customer_id, 'decision', 'Neuigkeiten zu Ihrer Meldung',
      `${suggestTitle(report.description)}\n\n${text}\n\nStatus ansehen:\n${this.#settings.baseUrl}/r/${token}`,
    );
  }
}
