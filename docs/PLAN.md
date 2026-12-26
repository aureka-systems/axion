# Plan

## Flow

1. The customer opens the form from a link in the product, which fills in
   product and version. Required are only a description and an email address. An
   invisible captcha runs on our own server.
2. A link in an email confirms the address. Only then does the report count. The
   same link shows its status later.
3. We get an email with a link to approve: publish, link as duplicate, decline,
   or handle internally (for example security problems). Title and text can be
   edited first.
4. The issue is created in the product's repository and the customer gets an
   email.
5. Known problems are listed per product for everyone. "This affects me too"
   links the customer to an existing issue.
6. Signing in is optional and works with an email link. "My reports" shows all
   reports from that address and their status from GitHub. Of other customers'
   duplicates only the number is visible.

## What the customer is told

| On GitHub | Email |
| --- | --- |
| Closed as completed, then a release is published | Fixed from version X |
| Closed as not planned | Will not be done |
| Closed as duplicate | Link to the remaining issue; the report moves along |
| Reopened | Being looked at again |

The version is the first release that contains the fix. For issues closed by a
pull request this is checked by commit. Issues closed by hand count towards the
next release. Pre-releases do not trigger an email.

In products with a private repository, the customer sees the status without a
link.

## Phases

1. Prototype with test data against a test repository. Built, except for the
   email with the version ("Fixed from version X").
2. Launch with aureka.at. Needs a server, backups, a privacy policy and a
   security review.
3. Further products, each added as a repository.

## Open decisions

- Customer-facing name. Proposal: Aureka Support.
- Server. Proposal: a small dedicated server in the EU, not Blossom.
- Address. Proposal: support.aureka.at.
- Retention. Proposal: 12 months after a report is closed.
- Language. The pages are only in German so far.
- Access to several GitHub accounts, for example for the Obsidian plugins in
  `committed-sins`. The database allows it, but a token usually covers one
  account. A GitHub App would solve this.
