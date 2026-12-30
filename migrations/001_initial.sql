-- Third normal form: every fact is stored once. The status of a report and the
-- number of affected customers are derived, never stored.
-- All timestamps are Unix seconds.

CREATE TABLE customer (
  id         INTEGER PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE CHECK (email = lower(email)),
  created_at INTEGER NOT NULL
) STRICT;

CREATE TABLE product (
  id        INTEGER PRIMARY KEY,
  slug      TEXT NOT NULL UNIQUE,
  name      TEXT NOT NULL,
  repo      TEXT NOT NULL UNIQUE,            -- owner/name, any GitHub account
  is_public INTEGER NOT NULL CHECK (is_public IN (0, 1)),
  synced_at INTEGER                          -- last refresh of the issue cache
) STRICT;

-- title, state and state_reason are a cache. GitHub stays authoritative.
CREATE TABLE issue (
  id            INTEGER PRIMARY KEY,
  product_id    INTEGER NOT NULL REFERENCES product (id),
  github_number INTEGER NOT NULL,
  title         TEXT NOT NULL,
  state         TEXT NOT NULL CHECK (state IN ('open', 'closed')),
  state_reason  TEXT,
  UNIQUE (product_id, github_number)
) STRICT;

CREATE TABLE report (
  id              INTEGER PRIMARY KEY,
  customer_id     INTEGER NOT NULL REFERENCES customer (id),
  product_id      INTEGER NOT NULL REFERENCES product (id),
  version         TEXT,
  description     TEXT NOT NULL,
  private_account TEXT,                      -- never leaves Axion
  private_note    TEXT,                      -- never leaves Axion
  created_at      INTEGER NOT NULL,
  confirmed_at    INTEGER
) STRICT;
CREATE INDEX report_customer ON report (customer_id);

-- The only source for anything that is published. Has no private columns and no
-- customer.
CREATE VIEW report_public AS
  SELECT id, product_id, version, description FROM report;

CREATE TABLE decision (
  report_id  INTEGER PRIMARY KEY REFERENCES report (id) ON DELETE CASCADE,
  kind       TEXT NOT NULL CHECK (kind IN ('published', 'duplicate', 'declined', 'internal')),
  issue_id   INTEGER REFERENCES issue (id),
  reason     TEXT,
  decided_at INTEGER NOT NULL,
  CHECK ((kind IN ('published', 'duplicate')) = (issue_id IS NOT NULL))
) STRICT;
CREATE INDEX decision_issue ON decision (issue_id);

-- "This affects me too"
CREATE TABLE affected (
  customer_id  INTEGER NOT NULL REFERENCES customer (id),
  issue_id     INTEGER NOT NULL REFERENCES issue (id),
  created_at   INTEGER NOT NULL,
  confirmed_at INTEGER,
  PRIMARY KEY (customer_id, issue_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX affected_issue ON affected (issue_id);

-- Every customer behind an issue, once, however they got there.
CREATE VIEW issue_customer AS
  SELECT issue_id, customer_id FROM affected WHERE confirmed_at IS NOT NULL
  UNION
  SELECT decision.issue_id, report.customer_id
  FROM decision JOIN report ON report.id = decision.report_id
  WHERE decision.issue_id IS NOT NULL;

-- Links in emails and sign-in sessions. Only the hash of a token is stored.
CREATE TABLE access_token (
  token_hash  TEXT PRIMARY KEY,
  purpose     TEXT NOT NULL CHECK (purpose IN ('report', 'approve', 'affected', 'sign_in', 'session')),
  report_id   INTEGER REFERENCES report (id) ON DELETE CASCADE,
  customer_id INTEGER REFERENCES customer (id) ON DELETE CASCADE,
  issue_id    INTEGER,
  expires_at  INTEGER NOT NULL,
  FOREIGN KEY (customer_id, issue_id) REFERENCES affected (customer_id, issue_id) ON DELETE CASCADE,
  CHECK ((purpose IN ('report', 'approve')) = (report_id IS NOT NULL)),
  CHECK ((purpose IN ('affected', 'sign_in', 'session')) = (customer_id IS NOT NULL)),
  CHECK ((purpose = 'affected') = (issue_id IS NOT NULL))
) STRICT, WITHOUT ROWID;
CREATE INDEX access_token_report ON access_token (report_id);
CREATE INDEX access_token_customer ON access_token (customer_id, issue_id);

-- Emails sent to customers, without their content. Limits emails per address.
CREATE TABLE notification (
  id          INTEGER PRIMARY KEY,
  customer_id INTEGER NOT NULL REFERENCES customer (id) ON DELETE CASCADE,
  kind        TEXT NOT NULL,
  sent_at     INTEGER NOT NULL
) STRICT;
CREATE INDEX notification_customer ON notification (customer_id, sent_at);
