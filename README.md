# Axion

Customer feedback for all Aureka products. Customers sign in, report a problem
through a form, and get a GitHub issue with its status back. GitHub is the hub;
private details stay on our own server.

**Status:** planning. Nothing is built yet. See [docs/PLAN.md](docs/PLAN.md)
and [docs/DECISIONS.md](docs/DECISIONS.md).

## Principles

- **Low effort for customers.** Email link sign-in, one form, one list of their
  own reports. No GitHub account needed.
- **Low effort for us.** One approval per report. Status, duplicates and
  versions are maintained in GitHub only.
- **Private by design.** Public and private details are separate fields.
  Customer data never goes into an issue.
- **Small on purpose.** No attachments, chat or inbound email for now.

## License

Axion is licensed under the GNU Affero General Public License, version 3 only
(`AGPL-3.0-only`). See [LICENSE](LICENSE).
