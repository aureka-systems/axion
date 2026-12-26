# Database

SQLite, one file. The schema with comments is in
[migrations/001_initial.sql](../migrations/001_initial.sql).

## Rules

- **Third normal form.** The status of a report and the number of affected
  customers are derived. The one exception is title and state of an issue, a
  cache of what GitHub says that can be rebuilt at any time.
- **Publishing reads only from the view `report_public`.** It has neither the
  private columns nor the customer. A test fails if private details show up in
  an issue, on a public page or in an email.
- **Tokens are stored as hashes**, so a copy of the database does not open any
  links.

## Upgrades

1. Each change is a numbered file in `migrations/`. `PRAGMA user_version` holds
   the number of the last one applied.
2. On start, Axion backs up the database to `backups/` next to it and applies
   what is missing in one transaction.
3. If that fails, nothing has changed and Axion does not start. The previous
   release still runs.
4. There are no downgrades. Instead, a release only adds. What is no longer
   needed is removed one release later, so going back one release always works
   without restoring a backup and losing new reports.
5. A released migration is never edited.
6. CI upgrades a database from every earlier version.

Backups contain customer data. When retention is decided, it has to cover them
too. Until then they are not deleted automatically.
