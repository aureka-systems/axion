# Plan

## Flow

1. The customer signs in with an email link and picks the product.
2. Matching open issues are shown. "This affects me too" links the customer to
   an existing issue.
3. Otherwise the customer fills in the form and sees exactly which part will be
   published before sending it.
4. We approve with one click: publish, link as duplicate, decline, or handle
   internally (for example security problems).
5. The issue is created in the product's repository and the customer gets the
   link.
6. "My reports" shows the status from GitHub.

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

1. Prototype with test data against a test repository.
2. Launch with aureka.at. Needs a server, backups, a privacy policy and a
   security review.
3. Further products, each added as a repository.

## Open decisions

- Public and private fields. Proposal: product, title, description and version
  are public; email address, account data and a "for Aureka only" field are
  private.
- Customer-facing name. Proposal: Aureka Support.
- Server. Proposal: a small dedicated server in the EU, not Blossom.
- Address. Proposal: support.aureka.at.
- Retention. Proposal: 12 months after a report is closed.
- Technology stack.
