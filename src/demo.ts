import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase } from './db.ts';
import { Feedback } from './feedback.ts';
import { FakeGitHub } from './github.ts';
import { TestMailbox } from './mail.ts';
import { createAxionServer } from './server.ts';
import { Store } from './store.ts';

// Everything here is invented and gone after stopping. Nothing reaches GitHub.
const port = Number(process.env.PORT ?? 8080);
const baseUrl = `http://localhost:${port}`;

const store = new Store(openDatabase(join(mkdtempSync(join(tmpdir(), 'axion-demo-')), 'axion.db')));
store.addProduct('demo-website', 'Demo Website', 'example/demo-website', true);
store.addProduct('demo-plugin', 'Demo Plugin', 'example/demo-plugin', true);

const github = new FakeGitHub();
await github.createIssue('example/demo-website', 'Menü lässt sich am Handy nicht schließen', '');
await github.createIssue('example/demo-website', 'Bilder laden sehr langsam', '');
Object.assign(github.issues[1]!, { state: 'closed', stateReason: 'completed' });

const mailbox = new TestMailbox();
const feedback = new Feedback(store, github, mailbox, { baseUrl, approverEmail: 'approver@example.com' });
createAxionServer({ store, feedback, baseUrl, mailbox }).listen(port, 'localhost', () => {
  console.log(`Form:   ${baseUrl}/?product=demo-website&version=1.2.0\nEmails: ${baseUrl}/dev/mailbox`);
});
