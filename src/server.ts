import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Captcha } from './captcha.ts';
import { suggestTitle, UserError, type Feedback } from './feedback.ts';
import type { Html } from './html.ts';
import type { TestMailbox } from './mail.ts';
import * as pages from './pages.ts';
import type { CustomerReport, Product, Store } from './store.ts';

const MAX_BODY = 128 * 1024;
const SESSION_SECONDS = 30 * 24 * 60 * 60;

const ASSETS = new Map(
  ['style.css', 'captcha.js', 'confirm.js'].map((name) => [
    `/${name}`,
    {
      type: name.endsWith('.css') ? 'text/css' : 'text/javascript',
      content: readFileSync(join(import.meta.dirname, '..', 'public', name)),
    },
  ]),
);

class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const notFound = () => new HttpError(404, 'Diese Seite gibt es nicht, oder der Link ist abgelaufen.');

type Form = Record<string, string>;

interface Page {
  title: string;
  content: Html;
  status?: number;
  /** Token of a new session, or null to end the current one. */
  session?: string | null;
}

type Result = Page | { redirect: string; session?: string | null };

async function readForm(request: IncomingMessage): Promise<Form> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY) throw new HttpError(413, 'Die Meldung ist zu lang.');
    chunks.push(chunk);
  }
  const form = Object.fromEntries(new URLSearchParams(Buffer.concat(chunks).toString('utf8')));
  // Browsers send line breaks as CRLF.
  return Object.fromEntries(
    Object.entries(form).map(([name, value]) => [name, value.replaceAll('\r\n', '\n').trim()]),
  );
}

function parseEmail(value = ''): string {
  if (value.length > 254 || !/^[^\s@<>,;:"()[\]\\]+@[^\s@<>,;:"()[\]\\]+\.[^\s@<>,;:"()[\]\\]+$/.test(value)) {
    throw new UserError('Bitte eine gültige E-Mail-Adresse angeben.');
  }
  return value.toLowerCase();
}

function limited(value: string | undefined, length: number): string | null {
  if (value && value.length > length) throw new UserError('Eine Angabe ist zu lang.');
  return value || null;
}

/** The version comes from the link in the product, so it is cut rather than refused. */
function cleanVersion(value: string | null | undefined): string {
  return (value ?? '').replaceAll(/[^\w.+ -]/g, '').trim().slice(0, 50);
}

export interface ServerOptions {
  store: Store;
  feedback: Feedback;
  baseUrl: string;
  /** Shown at /dev/mailbox. Only for use on one's own computer. */
  mailbox?: TestMailbox;
}

export function createAxionServer({ store, feedback, baseUrl, mailbox }: ServerOptions): Server {
  const captcha = new Captcha();
  const secure = baseUrl.startsWith('https:');
  const cookieName = secure ? '__Host-session' : 'session';

  function sessionToken(request: IncomingMessage): string | undefined {
    const cookies = (request.headers.cookie ?? '').split('; ');
    return cookies.find((cookie) => cookie.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1);
  }

  function checkCaptcha(form: Form): void {
    if (!captcha.verify(form.captcha ?? '')) {
      throw new UserError('Das hat zu lange gedauert. Bitte noch einmal absenden.');
    }
  }

  const newSession = (customerId: number) =>
    store.createToken({ purpose: 'session', customer_id: customerId });

  async function viewReports(reports: CustomerReport[]): Promise<pages.ReportView[]> {
    for (const id of new Set(reports.map((report) => report.product_id))) await feedback.refresh(store.product(id));
    return reports.map((report) => {
      const decision = store.decision(report.id);
      const issue = decision?.issue_id ? store.issue(decision.issue_id) : undefined;
      return { report, product: store.product(report.product_id), decision, issue };
    });
  }

  function publicProduct(slug: string): Product {
    const product = store.productBySlug(slug);
    if (!product?.is_public) throw notFound();
    return product;
  }

  async function reportRoute(url: URL, form: Form | null, customerId: number | undefined): Promise<Result> {
    const show = (values: Form, error?: string): Page => ({
      title: 'Problem melden',
      status: error ? 400 : 200,
      content: pages.reportForm({
        products: store.products(),
        values,
        error,
        challenge: customerId ? undefined : captcha.challenge(),
      }),
    });
    if (!form) {
      const version = cleanVersion(url.searchParams.get('version'));
      return show({ product: url.searchParams.get('product') ?? '', version });
    }
    const values = { ...form, version: cleanVersion(form.version) };
    try {
      const product = store.productBySlug(form.product ?? '');
      if (!product) throw new UserError('Bitte ein Produkt wählen.');
      const description = limited(form.description, 10_000);
      if (!description) throw new UserError('Bitte beschreiben, was passiert ist.');
      const report = {
        email: customerId ? store.email(customerId) : parseEmail(form.email),
        productId: product.id,
        version: values.version || null,
        description,
        privateAccount: limited(form.private_account, 200),
        privateNote: limited(form.private_note, 5000),
      };
      if (customerId) {
        await feedback.submitSignedIn(report);
        return { redirect: '/mine' };
      }
      checkCaptcha(form);
      await feedback.submit(report);
      return { title: 'Fast fertig', content: pages.checkInbox };
    } catch (error) {
      if (error instanceof UserError) return show(values, error.message);
      throw error;
    }
  }

  async function reportLink(secret: string, form: Form | null): Promise<Result> {
    const token = store.findToken(secret, 'report');
    if (!token) throw notFound();
    const report = store.customerReport(token.report_id);
    if (!report.confirmed_at) {
      if (!form) return { title: 'Meldung bestätigen', content: pages.confirmForm };
      await feedback.confirmReport(report.id);
      // Whoever confirms has just proved that the address is theirs.
      return { redirect: `/r/${secret}`, session: newSession(report.customer_id) };
    }
    if (form) return { redirect: `/r/${secret}` };
    const [view] = await viewReports([report]);
    return { title: suggestTitle(report.description), content: pages.reportPage(view!) };
  }

  async function affectedRoute(id: string, form: Form | null, customerId: number | undefined): Promise<Result> {
    const issue = store.issue(Number(id));
    if (!issue || !store.product(issue.product_id).is_public) throw notFound();
    const show = (error?: string): Page => ({
      title: 'Betrifft mich auch',
      status: error ? 400 : 200,
      content: pages.affectedForm(issue, captcha.challenge(), error),
    });
    if (!form) return show();
    if (customerId) {
      store.addAffected(customerId, issue.id);
      store.confirmAffected(customerId, issue.id);
      return { redirect: '/mine' };
    }
    try {
      const email = parseEmail(form.email);
      checkCaptcha(form);
      await feedback.requestAffected(email, issue);
      return { title: 'Fast fertig', content: pages.checkInbox };
    } catch (error) {
      if (error instanceof UserError) return show(error.message);
      throw error;
    }
  }

  function affectedLink(secret: string, form: Form | null): Result {
    const token = store.findToken(secret, 'affected');
    if (!token) throw notFound();
    if (!form) return { title: 'Bestätigen', content: pages.confirmForm };
    store.confirmAffected(token.customer_id, token.issue_id);
    store.deleteToken(secret);
    return { redirect: '/mine', session: newSession(token.customer_id) };
  }

  async function signInRoute(form: Form | null): Promise<Result> {
    const show = (error?: string): Page => ({
      title: 'Anmelden',
      status: error ? 400 : 200,
      content: pages.signInForm(captcha.challenge(), error),
    });
    if (!form) return show();
    try {
      const email = parseEmail(form.email);
      checkCaptcha(form);
      await feedback.requestSignIn(email);
      return { title: 'E-Mail unterwegs', content: pages.signInSent };
    } catch (error) {
      if (error instanceof UserError) return show(error.message);
      throw error;
    }
  }

  function signInLink(secret: string, form: Form | null): Result {
    const token = store.findToken(secret, 'sign_in');
    if (!token) throw notFound();
    if (!form) return { title: 'Anmelden', content: pages.confirmForm };
    store.deleteToken(secret);
    return { redirect: '/mine', session: newSession(token.customer_id) };
  }

  async function mineRoute(customerId: number | undefined): Promise<Result> {
    if (!customerId) return { redirect: '/sign-in' };
    const affected = store.affectedIssues(customerId)
      .map((issue) => ({ issue, product: store.product(issue.product_id) }));
    for (const { product } of affected) await feedback.refresh(store.product(product.id));
    const reports = await viewReports(store.customerReports(customerId));
    return {
      title: 'Meine Meldungen',
      content: pages.minePage(
        reports, affected.map(({ issue, product }) => ({ issue: store.issue(issue.id)!, product })),
      ),
    };
  }

  async function approveRoute(secret: string, form: Form | null): Promise<Result> {
    const token = store.findToken(secret, 'approve');
    if (!token) throw notFound();
    const id = token.report_id;
    const report = store.publicReport(id);
    const product = store.product(report.product_id);
    let error: string | undefined;

    if (form) {
      try {
        if (form.action === 'publish') await feedback.publish(id, form.title ?? '', form.text ?? '');
        else if (form.action === 'duplicate') await feedback.markDuplicate(id, Number(form.issue?.replace(/^#/, '')));
        else if (form.action === 'decline') await feedback.decline(id, limited(form.reason, 1000));
        else if (form.action === 'internal') await feedback.handleInternally(id);
        else throw new HttpError(400, 'Unbekannte Aktion.');
        return { redirect: `/approve/${secret}` };
      } catch (caught) {
        if (!(caught instanceof UserError)) throw caught;
        error = caught.message;
      }
    }

    const decision = store.decision(id);
    if (decision) {
      const issue = decision.issue_id ? store.issue(decision.issue_id) : undefined;
      return { title: 'Meldung entschieden', content: pages.decidedPage(decision, issue, product) };
    }
    await feedback.refresh(product);
    return {
      title: 'Neue Meldung',
      status: error ? 400 : 200,
      content: pages.approvalPage({
        report, product, error, values: form ?? {},
        details: store.privateDetails(id),
        issues: store.issues(product.id),
      }),
    };
  }

  async function route(
    request: IncomingMessage, url: URL, form: Form | null, customerId: number | undefined,
  ): Promise<Result> {
    const [, first = '', second = '', ...rest] = url.pathname.split('/');
    if (rest.length > 0) throw notFound();
    switch (second ? `${first}/:` : first) {
      case '': return reportRoute(url, form, customerId);
      case 'issues':
        return {
          title: 'Bekannte Probleme',
          content: pages.productList(store.products().filter((product) => product.is_public)),
        };
      case 'issues/:': {
        const product = publicProduct(second);
        await feedback.refresh(product);
        return {
          title: `Bekannte Probleme: ${product.name}`,
          content: pages.issueList(product, store.issues(product.id), customerId !== undefined),
        };
      }
      case 'affected/:': return affectedRoute(second, form, customerId);
      case 'mine': return mineRoute(customerId);
      case 'sign-in': return signInRoute(form);
      case 'sign-out': {
        if (!form) throw notFound();
        const token = sessionToken(request);
        if (token) store.deleteToken(token);
        return { redirect: '/', session: null };
      }
      case 'r/:': return reportLink(second, form);
      case 'a/:': return affectedLink(second, form);
      case 's/:': return signInLink(second, form);
      case 'approve/:': return approveRoute(second, form);
      case 'dev/:':
        if (mailbox && second === 'mailbox') {
          return { title: 'Test-Postfach', content: pages.mailboxPage(mailbox.mails) };
        }
    }
    throw notFound();
  }

  function respond(response: ServerResponse, result: Result, signedIn: boolean): void {
    if (result.session !== undefined) {
      const age = result.session === null ? 0 : SESSION_SECONDS;
      response.setHeader(
        'set-cookie',
        `${cookieName}=${result.session ?? ''}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${age}${secure ? '; Secure' : ''}`,
      );
    }
    if ('redirect' in result) {
      response.writeHead(303, { location: result.redirect }).end();
      return;
    }
    response.writeHead(result.status ?? 200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(pages.layout(result.title, signedIn, result.content));
  }

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    response.setHeader('cache-control', 'no-store');
    response.setHeader(
      'content-security-policy',
      "default-src 'none'; style-src 'self'; script-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    );
    // Links contain secrets, so other sites must not see where someone came from.
    response.setHeader('referrer-policy', 'same-origin');
    response.setHeader('x-content-type-options', 'nosniff');
    if (secure) response.setHeader('strict-transport-security', 'max-age=31536000');

    let signedIn = false;
    try {
      const url = new URL(request.url ?? '/', baseUrl);
      const asset = ASSETS.get(url.pathname);
      if (asset) {
        response.writeHead(200, { 'content-type': asset.type }).end(asset.content);
        return;
      }
      const isPost = request.method === 'POST';
      if (!isPost && request.method !== 'GET' && request.method !== 'HEAD') {
        throw new HttpError(405, 'Das geht hier nicht.');
      }
      // Other websites must not be able to submit forms on a customer's behalf.
      if (isPost && request.headers.origin !== new URL(baseUrl).origin) {
        throw new HttpError(403, 'Bitte das Formular auf dieser Seite verwenden.');
      }
      const session = store.findToken(sessionToken(request) ?? '', 'session');
      signedIn = session !== undefined;
      respond(response, await route(request, url, isPost ? await readForm(request) : null, session?.customer_id), signedIn);
    } catch (error) {
      if (!(error instanceof HttpError)) {
        // No URL and no form content: both can hold customer data or secrets.
        console.error('Request failed:', error instanceof Error ? error.stack : 'unknown error');
      }
      const known = error instanceof HttpError;
      respond(response, {
        title: 'Das hat nicht geklappt',
        status: known ? error.status : 500,
        content: pages.message(known ? error.message : 'Bitte in ein paar Minuten noch einmal versuchen.'),
      }, signedIn);
    }
  }

  return createServer((request, response) => void handle(request, response));
}
