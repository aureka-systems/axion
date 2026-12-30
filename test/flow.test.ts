import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, test } from 'node:test';
import { DIFFICULTY } from '../src/captcha.ts';
import { openDatabase } from '../src/db.ts';
import { Feedback, suggestTitle } from '../src/feedback.ts';
import { FakeGitHub } from '../src/github.ts';
import { TestMailbox, type Mail } from '../src/mail.ts';
import { createAxionServer } from '../src/server.ts';
import { Store } from '../src/store.ts';

const CUSTOMER = 'kim@example.com';
const APPROVER = 'approver@example.com';
const REPO = 'example/demo';

let db: DatabaseSync;
let store: Store;
let github: FakeGitHub;
let mailbox: TestMailbox;
let baseUrl: string;
let close: () => void;

beforeEach(async () => {
  db = openDatabase(join(mkdtempSync(join(tmpdir(), 'axion-test-')), 'axion.db'));
  store = new Store(db);
  store.addProduct('demo', 'Demo', REPO, true);
  store.addProduct('client', 'Client', 'example/client', false);
  github = new FakeGitHub();
  mailbox = new TestMailbox();
  const port = await freePort();
  baseUrl = `http://localhost:${port}`;
  const feedback = new Feedback(store, github, mailbox, { baseUrl, approverEmail: APPROVER });
  const server = createAxionServer({ store, feedback, baseUrl }).listen(port, 'localhost');
  await once(server, 'listening');
  close = () => {
    server.closeAllConnections();
    server.close();
    db.close();
  };
});
afterEach(() => close());

async function freePort(): Promise<number> {
  const { createServer } = await import('node:net');
  const probe = createServer().listen(0, 'localhost');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  probe.close();
  await once(probe, 'close');
  return port;
}

class Browser {
  cookie = '';

  async #request(path: string, init: RequestInit): Promise<{ status: number; text: string }> {
    const response = await fetch(new URL(path, baseUrl), {
      ...init, redirect: 'manual', headers: { ...init.headers, cookie: this.cookie },
    });
    const cookie = response.headers.get('set-cookie');
    if (cookie) this.cookie = cookie.split(';')[0]!;
    if (response.status === 303) return this.get(response.headers.get('location')!);
    return { status: response.status, text: await response.text() };
  }

  get(path: string) {
    return this.#request(path, {});
  }

  post(path: string, form: Record<string, string> = {}, origin = baseUrl) {
    return this.#request(path, { method: 'POST', body: new URLSearchParams(form), headers: { origin } });
  }

  async solveCaptcha(path: string): Promise<string> {
    const challenge = /data-challenge="([^"]+)"/.exec((await this.get(path)).text)![1]!;
    for (let nonce = 0; ; nonce++) {
      const solution = `${challenge}:${nonce}`;
      const hash = createHash('sha256').update(solution).digest();
      if (Math.clz32(hash.readUInt32BE(0)) >= DIFFICULTY) return solution;
    }
  }

  async report(form: Record<string, string> = {}) {
    return this.post('/', {
      product: 'demo', email: CUSTOMER, description: 'The menu does not close.',
      captcha: await this.solveCaptcha('/'), ...form,
    });
  }
}

const lastMail = (to: string): Mail => mailbox.mails.findLast((mail) => mail.to === to)!;
const linkIn = (mail: Mail): string => /http\S+/.exec(mail.text)![0];

/** Reports as a customer up to the point where the approver has the link. */
async function confirmedReport(form: Record<string, string> = {}) {
  const customer = new Browser();
  await customer.report(form);
  const statusLink = linkIn(lastMail(form.email ?? CUSTOMER));
  await customer.post(statusLink);
  return { customer, statusLink, approveLink: linkIn(lastMail(APPROVER)) };
}

const publish = (link: string, form: Record<string, string> = {}) =>
  new Browser().post(link, { action: 'publish', title: 'Menu stays open', text: 'The menu does not close.', ...form });

test('a report becomes an issue and the customer follows its status', async () => {
  const { customer, statusLink, approveLink } = await confirmedReport({ version: '1.2.0' });
  assert.match((await customer.get(statusLink)).text, /In Prüfung/);
  assert.equal(github.issues.length, 0);

  assert.match((await new Browser().get(approveLink)).text, /\*\*Version:\*\* 1\.2\.0/);
  await publish(approveLink);
  assert.equal(github.issues[0]!.title, 'Menu stays open');
  assert.match(lastMail(CUSTOMER).text, /aufgenommen/);
  assert.match((await new Browser().get(statusLink)).text, /Offen.*example\/demo\/issues\/1/s);

  Object.assign(github.issues[0]!, { state: 'closed', stateReason: 'completed' });
  db.exec('UPDATE product SET synced_at = synced_at - 120');
  assert.match((await customer.get('/mine')).text, /Behoben/);
});

test('private details never reach GitHub, public pages, emails or the status link', async () => {
  const secrets = [CUSTOMER, 'account-4711', 'my secret note'];
  const { customer, statusLink, approveLink } = await confirmedReport({
    private_account: 'account-4711', private_note: 'my secret note',
  });
  const approval = (await new Browser().get(approveLink)).text;
  for (const secret of secrets) assert.ok(approval.includes(secret), 'the approver sees private details');

  for (const secret of secrets) {
    const { status } = await publish(approveLink, { text: `Text with ${secret.toUpperCase()}` });
    assert.equal(status, 400);
  }
  assert.equal(github.issues.length, 0);

  await publish(approveLink);
  const visible = [
    JSON.stringify(github.issues),
    (await new Browser().get('/issues/demo')).text,
    (await new Browser().get(statusLink)).text,
    ...mailbox.mails.map((mail) => mail.subject + mail.text),
  ].join('\n');
  for (const secret of secrets) assert.ok(!visible.includes(secret));
  assert.ok((await customer.get('/mine')).text.includes('my secret note'), 'customers see their own');

  const columns = db.prepare('PRAGMA table_info(report_public)').all().map((column) => column.name);
  assert.deepEqual(columns, ['id', 'product_id', 'version', 'description']);
});

test('nothing is sent to the approver until the customer confirms', async () => {
  await new Browser().report();
  await new Browser().get(linkIn(lastMail(CUSTOMER)));
  assert.equal(lastMail(APPROVER), undefined);
});

test('duplicates share an issue, and others only see how many are affected', async () => {
  const first = await confirmedReport();
  await publish(first.approveLink);
  const second = await confirmedReport({ email: 'alex@example.com', description: 'Unpublished words' });
  assert.equal((await new Browser().post(second.approveLink, { action: 'duplicate', issue: '99' })).status, 400);
  await new Browser().post(second.approveLink, { action: 'duplicate', issue: '#1' });

  assert.equal(github.issues.length, 1);
  assert.match((await second.customer.get('/mine')).text, /Zugeordnet zu: Menu stays open/);
  const list = (await new Browser().get('/issues/demo')).text;
  assert.match(list, /2 Kunden betroffen/);
  assert.ok(!list.includes('Unpublished words'));
});

test('declined and internal reports are not published', async () => {
  const declined = await confirmedReport();
  await new Browser().post(declined.approveLink, { action: 'decline', reason: 'Works as intended' });
  assert.match((await declined.customer.get(declined.statusLink)).text, /Abgelehnt.*Works as intended/s);

  const internal = await confirmedReport();
  await new Browser().post(internal.approveLink, { action: 'internal' });
  assert.match((await internal.customer.get(internal.statusLink)).text, /intern bearbeitet/);
  assert.equal(github.issues.length, 0);
});

test('a double click publishes once', async () => {
  const { approveLink } = await confirmedReport();
  await Promise.all([publish(approveLink), publish(approveLink)]);
  await publish(approveLink);
  assert.equal(github.issues.length, 1);
});

test('"affects me too" counts after confirming, and once per customer', async () => {
  const { customer, approveLink } = await confirmedReport();
  await publish(approveLink);
  const other = new Browser();
  await other.post('/affected/1', { email: 'alex@example.com', captcha: await other.solveCaptcha('/affected/1') });
  assert.match((await other.get('/issues/demo')).text, /1 Kunde betroffen/);
  await other.post(linkIn(lastMail('alex@example.com')));
  await customer.post('/affected/1');
  assert.match((await other.get('/issues/demo')).text, /2 Kunden betroffen/);
  assert.match((await other.get('/mine')).text, /Betrifft mich auch.*Menu stays open/s);
});

test('signing in shows reports sent without signing in, and the link works once', async () => {
  await confirmedReport();
  const browser = new Browser();
  await browser.post('/sign-in', { email: 'KIM@example.com', captcha: await browser.solveCaptcha('/sign-in') });
  const link = linkIn(lastMail(CUSTOMER));
  assert.match((await browser.post(link)).text, /The menu does not close/);
  assert.equal((await new Browser().post(link)).status, 404);

  await browser.post('/sign-out');
  assert.match((await browser.get('/mine')).text, /Link anfordern/);
});

test('signed-in customers report without captcha or another email', async () => {
  const { customer } = await confirmedReport();
  const before = mailbox.mails.length;
  const { text } = await customer.post('/', { product: 'demo', description: 'Second problem' });
  assert.match(text, /Second problem.*In Prüfung/s);
  assert.deepEqual(mailbox.mails.slice(before).map((mail) => mail.to), [APPROVER]);
});

test('signing in does not reveal whether an address is known', async () => {
  await confirmedReport();
  const answers = [];
  for (const email of [CUSTOMER, 'unknown@example.com']) {
    const browser = new Browser();
    answers.push((await browser.post('/sign-in', { email, captcha: await browser.solveCaptcha('/sign-in') })).text);
  }
  assert.equal(answers[0], answers[1]);
});

test('bad input is refused and keeps what was typed', async () => {
  const browser = new Browser();
  const mistakes: Record<string, string>[] = [
    { captcha: '' }, { email: 'nonsense' }, { email: 'a@b.c\nBcc: d@e.f' }, { product: 'none' },
  ];
  for (const form of mistakes) {
    const { status, text } = await browser.report(form);
    assert.equal(status, 400);
    assert.match(text, /The menu does not close/);
  }
  const captcha = await browser.solveCaptcha('/');
  assert.equal((await browser.report({ captcha })).status, 200);
  assert.equal((await browser.report({ captcha })).status, 400, 'a captcha works once');
  assert.equal((await browser.post('/', {}, 'https://evil.example')).status, 403);
  assert.equal(mailbox.mails.length, 1);
});

test('one address gets at most five emails an hour', async () => {
  for (let i = 0; i < 6; i++) await new Browser().report();
  assert.equal(mailbox.mails.length, 5);
});

test('customer text is escaped and does not notify people on GitHub', async () => {
  const description = '<script>alert(1)</script> says @someone';
  const { customer, approveLink } = await confirmedReport({ description });
  assert.ok(!(await customer.get('/mine')).text.includes('<script>alert'));
  await publish(approveLink, { text: description });
  assert.ok(!github.issues[0]!.body.includes('@someone'));
});

test('issues of products in private repositories are not listed or linked', async () => {
  const { customer, approveLink } = await confirmedReport({ product: 'client' });
  await publish(approveLink);
  const { text } = await customer.get('/mine');
  assert.match(text, /Offen/);
  assert.ok(!text.includes('github.com'));
  assert.equal((await new Browser().get('/issues/client')).status, 404);
  assert.equal((await new Browser().get('/affected/1')).status, 404);
  assert.ok(!(await new Browser().get('/issues')).text.includes('Client'));
});

test('if the email to the approver fails, the customer can confirm again', async () => {
  const customer = new Browser();
  await customer.report();
  const link = linkIn(lastMail(CUSTOMER));
  const send = mailbox.send;
  mailbox.send = () => Promise.reject(new Error('down'));
  assert.equal((await customer.post(link)).status, 500);
  mailbox.send = send;
  await customer.post(link);
  assert.ok(lastMail(APPROVER));
});

test('clean-up removes unconfirmed reports with their customer and keeps the rest', async () => {
  await confirmedReport();
  await new Browser().report({ email: 'alex@example.com' });
  db.exec('UPDATE report SET created_at = 0; UPDATE customer SET created_at = 0;');
  store.cleanUp();
  assert.ok(store.customerId(CUSTOMER));
  assert.equal(store.customerId('alex@example.com'), undefined);
  assert.equal(db.prepare('SELECT count(*) AS count FROM report').get()!.count, 1);
});

test('the suggested title is the first sentence, shortened', () => {
  assert.equal(suggestTitle('Version 1.2 crashes. Then nothing.\nMore'), 'Version 1.2 crashes');
  assert.equal(suggestTitle('x'.repeat(100)).length, 80);
});
