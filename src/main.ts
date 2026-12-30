import { openDatabase } from './db.ts';
import { Feedback } from './feedback.ts';
import { GitHubApi } from './github.ts';
import { TestMailbox } from './mail.ts';
import { createAxionServer } from './server.ts';
import { Store } from './store.ts';

const { GITHUB_TOKEN, AXION_DATABASE = 'data/axion.db', AXION_APPROVER = 'approver@example.com' } = process.env;
const port = Number(process.env.PORT ?? 8080);
const baseUrl = `http://localhost:${port}`;
if (!GITHUB_TOKEN) {
  console.error('GITHUB_TOKEN is missing. To try Axion without GitHub, use "npm run demo".');
  process.exit(1);
}

const store = new Store(openDatabase(AXION_DATABASE));
store.cleanUp();
setInterval(() => store.cleanUp(), 60 * 60 * 1000).unref();

const mailbox = new TestMailbox();
const feedback = new Feedback(store, new GitHubApi(GITHUB_TOKEN), mailbox, { baseUrl, approverEmail: AXION_APPROVER });

// Only reachable from this computer, because /dev/mailbox shows every email.
createAxionServer({ store, feedback, baseUrl, mailbox }).listen(port, 'localhost', () => {
  console.log(`Axion:  ${baseUrl}\nEmails: ${baseUrl}/dev/mailbox`);
});
