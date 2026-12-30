import { createHash, randomBytes } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';
import { transaction } from './db.ts';
import type { GitHubIssue } from './github.ts';

export interface Product {
  id: number;
  slug: string;
  name: string;
  repo: string;
  is_public: 0 | 1;
  synced_at: number | null;
}

export interface Issue {
  id: number;
  product_id: number;
  github_number: number;
  title: string;
  state: 'open' | 'closed';
  state_reason: string | null;
}

export interface NewReport {
  email: string;
  productId: number;
  version: string | null;
  description: string;
  privateAccount: string | null;
  privateNote: string | null;
}

/** What may be published. Read from the view report_public. */
export interface PublicReport {
  id: number;
  product_id: number;
  version: string | null;
  description: string;
}

/** For the approver only. */
export interface PrivateDetails {
  email: string;
  private_account: string | null;
  private_note: string | null;
}

export type DecisionKind = 'published' | 'duplicate' | 'declined' | 'internal';

export interface Decision {
  kind: DecisionKind;
  issue_id: number | null;
  reason: string | null;
}

/** A report as its own customer sees it. */
export interface CustomerReport {
  id: number;
  customer_id: number;
  product_id: number;
  version: string | null;
  description: string;
  private_account: string | null;
  private_note: string | null;
  created_at: number;
  confirmed_at: number | null;
}

export type Token =
  | { purpose: 'report'; report_id: number }
  | { purpose: 'approve'; report_id: number }
  | { purpose: 'affected'; customer_id: number; issue_id: number }
  | { purpose: 'sign_in'; customer_id: number }
  | { purpose: 'session'; customer_id: number };

const HOUR = 60 * 60;
const DAY = 24 * HOUR;
const UNCONFIRMED_LIFETIME = 7 * DAY;
const TOKEN_LIFETIME: Record<Token['purpose'], number> = {
  report: 365 * DAY,
  approve: 365 * DAY,
  affected: UNCONFIRMED_LIFETIME,
  sign_in: HOUR,
  session: 30 * DAY,
};

export function now(): number {
  return Math.floor(Date.now() / 1000);
}

function hash(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export class Store {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
  }

  #get<T>(sql: string, ...values: SQLInputValue[]): T | undefined {
    return this.#db.prepare(sql).get(...values) as T | undefined;
  }

  #all<T>(sql: string, ...values: SQLInputValue[]): T[] {
    return this.#db.prepare(sql).all(...values) as T[];
  }

  #run(sql: string, ...values: SQLInputValue[]): void {
    this.#db.prepare(sql).run(...values);
  }

  // Products

  addProduct(slug: string, name: string, repo: string, isPublic: boolean): void {
    this.#run(
      'INSERT INTO product (slug, name, repo, is_public) VALUES (?, ?, ?, ?)',
      slug, name, repo, isPublic ? 1 : 0,
    );
  }

  products(): Product[] {
    return this.#all('SELECT * FROM product ORDER BY name');
  }

  product(id: number): Product {
    return this.#get<Product>('SELECT * FROM product WHERE id = ?', id)!;
  }

  productBySlug(slug: string): Product | undefined {
    return this.#get('SELECT * FROM product WHERE slug = ?', slug);
  }

  // Customers

  customerId(email: string): number | undefined {
    return this.#get<{ id: number }>('SELECT id FROM customer WHERE email = ?', email)?.id;
  }

  ensureCustomer(email: string): number {
    this.#run(
      'INSERT INTO customer (email, created_at) VALUES (?, ?) ON CONFLICT (email) DO NOTHING',
      email, now(),
    );
    return this.customerId(email)!;
  }

  email(customerId: number): string {
    return this.#get<{ email: string }>('SELECT email FROM customer WHERE id = ?', customerId)!.email;
  }

  recordNotification(customerId: number, kind: string): void {
    this.#run(
      'INSERT INTO notification (customer_id, kind, sent_at) VALUES (?, ?, ?)',
      customerId, kind, now(),
    );
  }

  notificationsLastHour(customerId: number): number {
    return this.#get<{ count: number }>(
      'SELECT count(*) AS count FROM notification WHERE customer_id = ? AND sent_at > ?',
      customerId, now() - HOUR,
    )!.count;
  }

  // Reports

  addReport(report: NewReport): number {
    return transaction(this.#db, () => {
      const customerId = this.ensureCustomer(report.email);
      return this.#get<{ id: number }>(
        `INSERT INTO report
           (customer_id, product_id, version, description, private_account, private_note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id`,
        customerId, report.productId, report.version, report.description,
        report.privateAccount, report.privateNote, now(),
      )!.id;
    });
  }

  deleteReport(id: number): void {
    this.#run('DELETE FROM report WHERE id = ?', id);
  }

  confirmReport(id: number): void {
    this.#run('UPDATE report SET confirmed_at = ? WHERE id = ? AND confirmed_at IS NULL', now(), id);
  }

  publicReport(id: number): PublicReport {
    return this.#get<PublicReport>('SELECT * FROM report_public WHERE id = ?', id)!;
  }

  privateDetails(reportId: number): PrivateDetails {
    return this.#get<PrivateDetails>(
      `SELECT email, private_account, private_note
       FROM report JOIN customer ON customer.id = report.customer_id WHERE report.id = ?`,
      reportId,
    )!;
  }

  customerReport(id: number): CustomerReport {
    return this.#get<CustomerReport>('SELECT * FROM report WHERE id = ?', id)!;
  }

  customerReports(customerId: number): CustomerReport[] {
    return this.#all('SELECT * FROM report WHERE customer_id = ? ORDER BY id DESC', customerId);
  }

  decision(reportId: number): Decision | undefined {
    return this.#get('SELECT kind, issue_id, reason FROM decision WHERE report_id = ?', reportId);
  }

  decide(reportId: number, decision: Decision): void {
    this.#run(
      'INSERT INTO decision (report_id, kind, issue_id, reason, decided_at) VALUES (?, ?, ?, ?, ?)',
      reportId, decision.kind, decision.issue_id, decision.reason, now(),
    );
  }

  // Issues

  saveIssue(productId: number, issue: GitHubIssue): number {
    return this.#get<{ id: number }>(
      `INSERT INTO issue (product_id, github_number, title, state, state_reason) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (product_id, github_number) DO UPDATE
         SET title = excluded.title, state = excluded.state, state_reason = excluded.state_reason
       RETURNING id`,
      productId, issue.number, issue.title, issue.state, issue.stateReason,
    )!.id;
  }

  saveIssues(productId: number, issues: GitHubIssue[], syncedAt: number): void {
    transaction(this.#db, () => {
      for (const issue of issues) this.saveIssue(productId, issue);
      this.#run('UPDATE product SET synced_at = ? WHERE id = ?', syncedAt, productId);
    });
  }

  issue(id: number): Issue | undefined {
    return this.#get('SELECT * FROM issue WHERE id = ?', id);
  }

  issues(productId: number): (Issue & { customers: number })[] {
    return this.#all(
      `SELECT issue.*, count(customer_id) AS customers
       FROM issue LEFT JOIN issue_customer ON issue_id = issue.id
       WHERE product_id = ? GROUP BY issue.id ORDER BY state DESC, github_number DESC`,
      productId,
    );
  }

  addAffected(customerId: number, issueId: number): void {
    this.#run(
      `INSERT INTO affected (customer_id, issue_id, created_at) VALUES (?, ?, ?)
       ON CONFLICT DO NOTHING`,
      customerId, issueId, now(),
    );
  }

  confirmAffected(customerId: number, issueId: number): void {
    this.#run(
      `UPDATE affected SET confirmed_at = ?
       WHERE customer_id = ? AND issue_id = ? AND confirmed_at IS NULL`,
      now(), customerId, issueId,
    );
  }

  affectedIssues(customerId: number): Issue[] {
    return this.#all(
      `SELECT issue.* FROM affected JOIN issue ON issue.id = issue_id
       WHERE customer_id = ? AND confirmed_at IS NOT NULL ORDER BY confirmed_at DESC`,
      customerId,
    );
  }

  // Tokens

  createToken(token: Token): string {
    const secret = randomBytes(32).toString('base64url');
    this.#run(
      `INSERT INTO access_token (token_hash, purpose, report_id, customer_id, issue_id, expires_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
      hash(secret),
      token.purpose,
      'report_id' in token ? token.report_id : null,
      'customer_id' in token ? token.customer_id : null,
      'issue_id' in token ? token.issue_id : null,
      now() + TOKEN_LIFETIME[token.purpose],
    );
    return secret;
  }

  findToken<P extends Token['purpose']>(secret: string, purpose: P): Extract<Token, { purpose: P }> | undefined {
    return this.#get(
      `SELECT purpose, report_id, customer_id, issue_id FROM access_token
       WHERE token_hash = ? AND purpose = ? AND expires_at > ?`,
      hash(secret), purpose, now(),
    );
  }

  deleteToken(secret: string): void {
    this.#run('DELETE FROM access_token WHERE token_hash = ?', hash(secret));
  }

  /** Removes what was never confirmed, and customers nothing is left of. */
  cleanUp(): void {
    const limit = now() - UNCONFIRMED_LIFETIME;
    transaction(this.#db, () => {
      this.#run('DELETE FROM access_token WHERE expires_at <= ?', now());
      this.#run('DELETE FROM report WHERE confirmed_at IS NULL AND created_at < ?', limit);
      this.#run('DELETE FROM affected WHERE confirmed_at IS NULL AND created_at < ?', limit);
      this.#run('DELETE FROM notification WHERE sent_at < ?', limit);
      this.#run(
        `DELETE FROM customer WHERE created_at < ?
           AND id NOT IN (SELECT customer_id FROM report)
           AND id NOT IN (SELECT customer_id FROM affected)`,
        limit,
      );
    });
  }
}
