# Background and decisions

Collected on 2026-12-26 from the Claude projects "Aureka Systems e.U." and
"Corporate websites", where the planning took place.

## Origin

Aureka principle: customers can report problems through a feedback form at any
time and see the status of their reports. It applies to all Aureka products and
client projects.

The principle is recorded in the vault, in
[mjStallinger/vault-continuum PR 22](https://github.com/mjStallinger/vault-continuum/pull/22)
(open on 2026-12-26). That note still lists the technical implementation as
open. The decisions below answer it.

Michael's request (2026-12-26, in "Aureka Systems e.U."):

> Vermerken wir bitte zur Philosophie und all unseren Projekten, dass Kunden
> jederzeit über eine Feedback Form Probleme melden und den Status dieser
> einsehen können. Ggf. über GitHub issues oder ein angebundenes tracking
> system, das damit synchronisiert.

Open question from that project: the vault note on Aureka Photos still says
"Status-Page statt Support-Tickets" for the Alpine package. This conflicts with
the principle. Michael has not yet said whether to change it.

## Decided by Michael (2026-12-26)

| Topic | Decision |
| --- | --- |
| System | Own build instead of an existing ticket system |
| Hub | GitHub. Reports become GitHub issues, status comes back from there |
| Visibility | Issues are public. Private details stay in the internal system |
| Approval | Michael approves a report before it is published |
| Duplicates | Several reports can point to the same issue |
| Outcome | Customer gets an email: cancelled, or fixed from which version |
| Effort | As few manual steps as possible |
| Name | Axion, as its own project |
| Reporting | Without signing in, with email address and captcha |
| Signing in | Optional. Shows the customer's own reports, including duplicates |
| Top priority | Hardly any effort for the customer, so that they do report |
| Database | SQLite, normalised |
| Private details | In the same table as the report, but never shown publicly |
| Upgrades | A short interruption is fine, see [DATABASE.md](DATABASE.md) |

Everything else in [PLAN.md](PLAN.md) is a proposal, including the list there
under "Open decisions".

## Chosen for the prototype

- **TypeScript on Node.js without runtime dependencies.** SQLite is built in, so
  there is little to update. The SQLite module is still marked experimental in
  Node.js 22.
- **The captcha is a computing task** the browser solves in the background. It
  slows down bots without a puzzle or a third party, but does not stop a
  determined attacker. At most five emails an hour go to one address.
- **Links in emails open a page that confirms by itself** instead of confirming
  directly, because some mail programs fetch links on their own. For the same
  reason the approval email has one link to a page with the choices.

## Alternatives considered

Based on documentation and web sources from December 2026. Nothing was tested.

| Option | Why not |
| --- | --- |
| FreeScout, self-hosted | Closest match: portal with form and ticket list. [Custom fields are not visible to customers in the portal](https://www.freescout.net/?p=4975), so public and private details cannot easily be separated. The GitHub flow would have to be built anyway. Severe vulnerabilities in 2026 ([CVE-2026-28289](https://www.helpnetsecurity.com/2026/03/05/freescout-vulnerability-cve-2026-28289/), [CVE-2026-53593](https://www.sentinelone.com/vulnerability-database/cve-2026-53593/)), both fixed. |
| Zammad | [Only displays the status of linked issues](https://user-docs.zammad.org/en/latest/extras/github-gitlab-integration.html). Hosted with GitHub integration: [EUR 25 per agent and month](https://zammad.com/en/pricing/table), billed annually, excluding VAT. Self-hosted: [at least 6 GB RAM, 10 GB with search](https://docs.zammad.org/en/latest/prerequisites/hardware.html). |
| GitHub issues directly | Customers would need a GitHub account, and everything they write would be public. |
| GitLab Service Desk | [Email only](https://docs.gitlab.com/user/project/service_desk/), no status page, second platform. |

## Facts that shape the design

- `aureka.at`, `aureka.photos`, `aureka.space`, `.github`, `photon` and
  `graviton` are public repositories. Client repositories can be private, so
  customers cannot open issues there.
- The websites are static. `aureka.at` blocks form submission in its content
  security policy (`form-action 'none'`), so it should link to Axion rather
  than embed a form.
- `aureka.at` goes live only through published GitHub releases. A closed issue
  is therefore not yet live. `aureka.photos` and `aureka.space` had no releases
  on 2026-12-26.
- GitHub stores a reason with each closed issue: `completed`, `not_planned` or
  `duplicate`.
- Blossom is documented as a preview and staging platform without production
  guarantees.
- `aureka.at` has no privacy policy yet. Customers must be informed about
  purpose, recipients and retention when they fill in the form
  ([WKO](https://www.wko.at/datenschutz/eu-dsgvo-informationspflichten)).

## Design rules (proposed)

- Stored internally: email address, private details, and which report belongs
  to which issue. The issue itself holds no reference to the customer.
- Security problems never become public issues.
- Approval can later be switched off for trusted customers.
- A GitHub App with minimal rights: write issues, read code and releases.
- A separate server with automatic updates and daily backups.

## Earlier document

The German comparison with a diagram:
[Kundenfeedback-System: Vergleich und Empfehlung](https://claude.ai/artifact/3yEe7wRt1K7iW4JrZ7q7AE).
This repository is the current source from now on.
