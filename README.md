# Axion

Customer feedback for all Aureka products. Customers report a problem through a
form and get a GitHub issue with its status back. GitHub is the hub;
private details stay on our own server.

**Status:** prototype for test data. It has no mail server and only runs on your
own computer. See [docs/PLAN.md](docs/PLAN.md) and
[docs/DECISIONS.md](docs/DECISIONS.md).

## Try it

Needs Node.js 22.18 or later, nothing else.

```sh
npm run demo
```

Open the two addresses it prints: the form, and a mailbox that shows every email
Axion would send, both to the customer and to the approver. GitHub is simulated
and all data is gone after stopping.

With real issues in a test repository:

```sh
npm run product -- axion-test "Axion Test" aureka-systems/axion-test public
GITHUB_TOKEN=... npm start
```

The token needs read and write access to the issues of that repository. `public`
means that customers see the list of issues and links to them, so use it only
when everything in the repository may be seen by anyone.

## Development

`npm install`, then `npm run typecheck` and `npm test`. TypeScript runs directly
in Node.js, there is no build step and there are no runtime dependencies.

| Path | Content |
| --- | --- |
| `src/feedback.ts` | What customers and the approver can do |
| `src/server.ts`, `src/pages.ts` | Routes and pages |
| `src/store.ts` | All database queries |
| `src/db.ts`, `migrations/` | Opening and upgrading the database, see [docs/DATABASE.md](docs/DATABASE.md) |

## Principles

- **Low effort for customers.** Two required fields, no sign-in, no GitHub
  account. This comes first: otherwise nobody reports anything.
- **Low effort for us.** One approval per report. Status, duplicates and
  versions are maintained in GitHub only.
- **Private by design.** Public and private details are separate fields.
  Customer data never goes into an issue.
- **Small on purpose.** No attachments, chat or inbound email for now.
