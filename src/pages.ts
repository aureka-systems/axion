import { DIFFICULTY } from './captcha.ts';
import { html, type Html } from './html.ts';
import { suggestTitle } from './feedback.ts';
import type { Mail } from './mail.ts';
import type { CustomerReport, Decision, Issue, PrivateDetails, Product, PublicReport } from './store.ts';

export function layout(title: string, signedIn: boolean, content: Html): string {
  return html`<!doctype html>
<html lang="de">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Aureka Support</title>
<link rel="stylesheet" href="/style.css">
<header>
  <strong>Aureka Support</strong>
  <a href="/">Problem melden</a>
  <a href="/issues">Bekannte Probleme</a>
  <a href="${signedIn ? '/mine' : '/sign-in'}">Meine Meldungen</a>
</header>
<main>
<h1>${title}</h1>
${content}
</main>
</html>`.text;
}

const error = (message: string | undefined): Html | false =>
  !!message && html`<p class="error" role="alert">${message}</p>`;

export const message = (text: string): Html => html`<p>${text}</p>`;

const captchaField = (challenge: string): Html => html`
<input type="hidden" name="captcha" data-challenge="${challenge}" data-difficulty="${DIFFICULTY}">
<noscript><p class="error">Zum Absenden bitte JavaScript einschalten.</p></noscript>
<script type="module" src="/captcha.js"></script>`;

const emailField = (value = ''): Html => html`
<label for="email">Ihre E-Mail-Adresse</label>
<input id="email" name="email" type="email" autocomplete="email" maxlength="254" required value="${value}">`;

export interface ReportForm {
  products: Product[];
  values: Record<string, string>;
  /** Set for customers who are not signed in. */
  challenge?: string;
  error?: string;
}

export function reportForm({ products, values, challenge, error: message }: ReportForm): Html {
  const selected = products.find((product) => product.slug === values.product);
  return html`${error(message)}
<form method="post" action="/">
  ${selected
    ? html`<p>Produkt: <strong>${selected.name}</strong>${values.version && ` ${values.version}`}
        <a class="hint" href="/">ändern</a></p>
      <input type="hidden" name="product" value="${selected.slug}">
      <input type="hidden" name="version" value="${values.version}">`
    : html`<label for="product">Produkt</label>
      <select id="product" name="product" required>
        <option value="">Bitte wählen</option>
        ${products.map((product) => html`<option value="${product.slug}">${product.name}</option>`)}
      </select>`}
  <label for="description">Was ist passiert?</label>
  <textarea id="description" name="description" maxlength="10000" required>${values.description}</textarea>
  <p class="hint">Dieser Text kann nach unserer Prüfung öffentlich erscheinen. Ihre E-Mail-Adresse bleibt privat.</p>
  ${challenge && emailField(values.email)}
  <details ${values.private_account || values.private_note ? html`open` : ''}>
    <summary>Nur für Aureka (freiwillig)</summary>
    <p class="hint">Diese Angaben werden nie veröffentlicht.</p>
    <label for="private_account">Benutzername oder Konto</label>
    <input id="private_account" name="private_account" maxlength="200" value="${values.private_account}">
    <label for="private_note">Vertrauliche Details</label>
    <textarea id="private_note" name="private_note" maxlength="5000">${values.private_note}</textarea>
  </details>
  ${challenge && captchaField(challenge)}
  <button>Absenden</button>
</form>`;
}

export const checkInbox = html`<p>Wir haben Ihnen eine E-Mail geschickt. Mit einem Klick auf den Link darin ist alles erledigt.</p>`;

/** Submits itself, see public/confirm.js. */
export const confirmForm = html`
<form method="post" data-auto><button>Bestätigen</button></form>
<script type="module" src="/confirm.js"></script>`;

export function signInForm(challenge: string, message?: string): Html {
  return html`${error(message)}
<p>Sie bekommen einen Link per E-Mail. Ein Passwort brauchen Sie nicht.</p>
<form method="post">${emailField()}${captchaField(challenge)}<button>Link anfordern</button></form>`;
}

export const signInSent = html`<p>Falls es zu dieser Adresse Meldungen gibt, ist der Link unterwegs.</p>`;

function issueStatus(issue: Issue): string {
  if (issue.state === 'open') return 'Offen';
  if (issue.state_reason === 'not_planned') return 'Wird nicht umgesetzt';
  if (issue.state_reason === 'duplicate') return 'Als Duplikat geschlossen';
  return 'Behoben';
}

/** Products in private repositories show the status without a link. */
const issueLink = (issue: Issue, product: Product): Html | false =>
  product.is_public === 1 &&
  html`<a href="https://github.com/${product.repo}/issues/${issue.github_number}">Issue #${issue.github_number}</a>`;

export interface ReportView {
  report: CustomerReport;
  product: Product;
  decision: Decision | undefined;
  issue: Issue | undefined;
}

function reportStatus({ report, decision, issue }: ReportView): string {
  if (!report.confirmed_at) return 'Noch nicht bestätigt';
  if (!decision) return 'In Prüfung';
  if (issue) return issueStatus(issue);
  return decision.kind === 'declined' ? 'Abgelehnt' : 'Wird intern bearbeitet';
}

function reportSummary(view: ReportView): Html {
  const { product, decision, issue } = view;
  return html`<span class="status">${reportStatus(view)}</span> ${issue && issueLink(issue, product)}
    ${decision?.kind === 'duplicate' && html`<div class="hint">Zugeordnet zu: ${issue!.title}</div>`}
    ${decision?.reason && html`<div class="hint">Begründung: ${decision.reason}</div>`}`;
}

/** Opened by a link that may be forwarded, so it leaves out the private details. */
export function reportPage(view: ReportView): Html {
  return html`<p>${view.product.name} ${view.report.version}</p>
<p>${reportSummary(view)}</p>
<h2>Ihre Meldung</h2>
<p class="text">${view.report.description}</p>`;
}

export function minePage(reports: ReportView[], affected: { issue: Issue; product: Product }[]): Html {
  return html`${reports.length === 0 && html`<p>Noch keine Meldungen.</p>`}
<ul class="list">${reports.map((view) => {
    const { report, product } = view;
    return html`<li><strong>${suggestTitle(report.description)}</strong>
      <div class="hint">${product.name} ${report.version}</div>
      ${reportSummary(view)}
      <details><summary>Ganze Meldung</summary><p class="text">${report.description}</p>
        ${report.private_account && html`<p>Nur für Aureka, Konto: ${report.private_account}</p>`}
        ${report.private_note && html`<p class="text">Nur für Aureka: ${report.private_note}</p>`}
      </details></li>`;
  })}</ul>
${affected.length > 0 && html`<h2>Betrifft mich auch</h2>
<ul class="list">${affected.map(({ issue, product }) => html`<li><strong>${issue.title}</strong>
  <div class="hint">${product.name}</div>
  <span class="status">${issueStatus(issue)}</span> ${issueLink(issue, product)}</li>`)}</ul>`}
<form method="post" action="/sign-out"><button>Abmelden</button></form>`;
}

export function productList(products: Product[]): Html {
  return html`<ul class="list">${products.map(
    (product) => html`<li><a href="/issues/${product.slug}">${product.name}</a></li>`,
  )}</ul>`;
}

export function issueList(
  product: Product, issues: (Issue & { customers: number })[], signedIn: boolean,
): Html {
  return html`<p>Ihr Problem ist nicht dabei? <a href="/?product=${product.slug}">Problem melden</a></p>
${issues.length === 0 && html`<p>Derzeit sind keine Probleme bekannt.</p>`}
<ul class="list">${issues.map((issue) => html`<li><strong>${issue.title}</strong>
  <div><span class="status">${issueStatus(issue)}</span> ${issueLink(issue, product)}
  ${issue.customers > 0 &&
    html`<span class="hint">${issue.customers === 1 ? '1 Kunde' : `${issue.customers} Kunden`} betroffen</span>`}</div>
  ${issue.state === 'open' && (signedIn
    ? html`<form class="inline" method="post" action="/affected/${issue.id}"><button class="plain">Betrifft mich auch</button></form>`
    : html`<a href="/affected/${issue.id}">Betrifft mich auch</a>`)}</li>`)}</ul>`;
}

export function affectedForm(issue: Issue, challenge: string, message?: string): Html {
  return html`${error(message)}<p><strong>${issue.title}</strong></p>
<form method="post">${emailField()}${captchaField(challenge)}<button>Betrifft mich auch</button></form>`;
}

export interface Approval {
  report: PublicReport;
  product: Product;
  details: PrivateDetails;
  issues: Issue[];
  /** What the approver entered, if something was wrong with it. */
  values: Record<string, string>;
  error?: string;
}

export function approvalPage({ report, product, details, issues, values, error: message }: Approval): Html {
  const text = report.description + (report.version ? `\n\n**Version:** ${report.version}` : '');
  return html`${error(message)}
<p>Produkt: <strong>${product.name}</strong>, Issue in ${product.repo}</p>
<h2>Veröffentlichen</h2>
<form method="post">
  <label for="title">Titel</label>
  <input id="title" name="title" maxlength="200" required value="${values.title ?? suggestTitle(report.description)}">
  <label for="text">Text</label>
  <textarea id="text" name="text" required>${values.text ?? text}</textarea>
  <p class="hint">Genau das erscheint auf GitHub.</p>
  <button name="action" value="publish">Veröffentlichen</button>
</form>
<h2>Nur für dich</h2>
<p>E-Mail: ${details.email}</p>
${details.private_account && html`<p>Konto: ${details.private_account}</p>`}
${details.private_note && html`<p class="text">${details.private_note}</p>`}
<h2>Duplikat</h2>
<form method="post">
  <label for="issue">Nummer des bestehenden Issues</label>
  <input id="issue" name="issue" inputmode="numeric" list="issues" autocomplete="off" required value="${values.issue}">
  <datalist id="issues">${issues.map(
    (issue) => html`<option value="${issue.github_number}">${issue.title}</option>`,
  )}</datalist>
  <button name="action" value="duplicate">Als Duplikat verknüpfen</button>
</form>
<h2>Ablehnen</h2>
<form method="post">
  <label for="reason">Begründung für den Kunden (freiwillig)</label>
  <input id="reason" name="reason" maxlength="1000" value="${values.reason}">
  <button name="action" value="decline">Ablehnen</button>
</form>
<h2>Intern bearbeiten</h2>
<form method="post">
  <p class="hint">Zum Beispiel bei Sicherheitsproblemen. Es wird nichts veröffentlicht.</p>
  <button name="action" value="internal">Intern bearbeiten</button>
</form>`;
}

export function decidedPage(decision: Decision, issue: Issue | undefined, product: Product): Html {
  const text = {
    published: 'Veröffentlicht.',
    duplicate: 'Als Duplikat verknüpft.',
    declined: 'Abgelehnt.',
    internal: 'Wird intern bearbeitet.',
  }[decision.kind];
  return html`<p>${text} ${issue &&
    html`<a href="https://github.com/${product.repo}/issues/${issue.github_number}">${product.repo}#${issue.github_number}</a>`}</p>`;
}

export function mailboxPage(mails: Mail[]): Html {
  return html`<p>Der Prototyp verschickt keine E-Mails, sondern zeigt sie hier.</p>
${mails.length === 0 && html`<p>Noch keine E-Mails.</p>`}
<ul class="list">${mails.toReversed().map((mail) => html`<li><strong>${mail.subject}</strong>
  <div class="hint">An: ${mail.to}</div>
  <p class="text">${mail.text.split(/(https?:\/\/\S+)/).map((part, index) =>
    index % 2 ? html`<a href="${part}">${part}</a>` : html`${part}`)}</p></li>`)}</ul>`;
}
