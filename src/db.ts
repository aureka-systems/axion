import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const MIGRATIONS = join(import.meta.dirname, '..', 'migrations');

export function transaction<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

function readMigrations(dir: string): { version: number; file: string }[] {
  const files = readdirSync(dir).filter((file) => file.endsWith('.sql')).sort();
  return files.map((file, index) => {
    const version = Number(/^(\d+)_/.exec(file)?.[1]);
    if (version !== index + 1) throw new Error(`Migration ${file} should have number ${index + 1}`);
    return { version, file };
  });
}

function schemaVersion(db: DatabaseSync): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}

/**
 * Opens the database and brings it up to date. An existing database is backed
 * up first. All pending migrations run in one transaction, so a failure leaves
 * the database as it was.
 */
export function openDatabase(path: string, migrationsDir = MIGRATIONS): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const isNew = !existsSync(path);
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
    const migrations = readMigrations(migrationsDir);
    const current = schemaVersion(db);
    const pending = migrations.filter(({ version }) => version > current);

    if (current > migrations.length) {
      // Going back one release is supported: a release never removes what the
      // release before it still needs.
      console.warn(`Database schema ${current} is newer than this release (${migrations.length}).`);
    }
    if (pending.length > 0) {
      if (!isNew) backUp(db, path, current);
      migrate(db, migrationsDir, pending);
    }
    db.exec('PRAGMA foreign_keys = ON');
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function backUp(db: DatabaseSync, path: string, version: number): void {
  const dir = join(dirname(path), 'backups');
  mkdirSync(dir, { recursive: true });
  const time = new Date().toISOString().replaceAll(/[:.]/g, '-');
  db.prepare('VACUUM INTO ?').run(join(dir, `schema-${version}-${time}.db`));
}

function migrate(db: DatabaseSync, dir: string, pending: { version: number; file: string }[]): void {
  // SQLite only allows rebuilding a referenced table with foreign keys off, and
  // the setting cannot change inside a transaction.
  db.exec('PRAGMA foreign_keys = OFF');
  transaction(db, () => {
    for (const { version, file } of pending) {
      db.exec(readFileSync(join(dir, file), 'utf8'));
      db.exec(`PRAGMA user_version = ${version}`);
    }
    if (db.prepare('PRAGMA foreign_key_check').all().length > 0) {
      throw new Error('Migration left broken references');
    }
  });
}
