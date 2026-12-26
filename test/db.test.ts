import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { MIGRATIONS, openDatabase } from '../src/db.ts';

const files = readdirSync(MIGRATIONS).sort();

/** A folder with the first `count` real migrations. */
function migrationsUpTo(count: number): { dir: string; path: string; migrations: string } {
  const dir = mkdtempSync(join(tmpdir(), 'axion-test-'));
  const migrations = join(dir, 'migrations');
  mkdirSync(migrations);
  for (const file of files.slice(0, count)) copyFileSync(join(MIGRATIONS, file), join(migrations, file));
  return { dir, path: join(dir, 'axion.db'), migrations };
}

const version = (db: DatabaseSync) => db.prepare('PRAGMA user_version').get()!.user_version;

const SAMPLE = `
  INSERT INTO customer (email, created_at) VALUES ('kim@example.com', 1);
  INSERT INTO product (slug, name, repo, is_public) VALUES ('demo', 'Demo', 'example/demo', 1);
  INSERT INTO report (customer_id, product_id, description, created_at) VALUES (1, 1, 'Broken', 1);`;

for (let from = 1; from <= files.length; from++) {
  test(`a database from migration ${from} upgrades to the latest and keeps its data`, () => {
    const { path, migrations } = migrationsUpTo(from);
    const old = openDatabase(path, migrations);
    old.exec(SAMPLE);
    old.close();

    const db = openDatabase(path);
    assert.equal(version(db), files.length);
    assert.equal(db.prepare('SELECT description FROM report').get()!.description, 'Broken');
    db.close();
  });
}

test('an upgrade backs up the database first', () => {
  const { dir, path, migrations } = migrationsUpTo(files.length);
  const old = openDatabase(path, migrations);
  old.exec(SAMPLE);
  old.close();
  const next = String(files.length + 1).padStart(3, '0');
  writeFileSync(join(migrations, `${next}_next.sql`), 'DELETE FROM report;');

  openDatabase(path, migrations).close();
  const [backup] = readdirSync(join(dir, 'backups'));
  const db = new DatabaseSync(join(dir, 'backups', backup!));
  assert.equal(version(db), files.length);
  assert.equal(db.prepare('SELECT count(*) AS count FROM report').get()!.count, 1);
  db.close();
});

for (const [problem, sql] of [
  ['an SQL error', 'DELETE FROM report; SELECT * FROM missing;'],
  ['a broken reference', 'DELETE FROM customer;'],
] as const) {
  test(`an upgrade with ${problem} changes nothing`, () => {
    const { path, migrations } = migrationsUpTo(files.length);
    const old = openDatabase(path, migrations);
    old.exec(SAMPLE);
    old.close();
    const next = String(files.length + 1).padStart(3, '0');
    writeFileSync(join(migrations, `${next}_broken.sql`), sql);

    assert.throws(() => openDatabase(path, migrations));
    const db = openDatabase(path);
    assert.equal(version(db), files.length);
    assert.equal(db.prepare('SELECT count(*) AS count FROM report').get()!.count, 1);
    db.close();
  });
}
