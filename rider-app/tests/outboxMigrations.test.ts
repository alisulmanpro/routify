import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { MIGRATIONS, migrate, type Migration, type SqlDb } from '../src/lib/outbox/migrations';

/** The migration code against a real SQLite (node:sqlite), through the same two calls expo-sqlite offers. */
function memoryDb() {
  const raw = new DatabaseSync(':memory:');
  const db: SqlDb = {
    execAsync: async (sql) => { raw.exec(sql); },
    getFirstAsync: async <T,>(sql: string) => (raw.prepare(sql).get() as T | undefined) ?? null,
  };
  const version = () => (raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const columns = () => (raw.prepare("PRAGMA table_info('outbox')").all() as { name: string }[]).map((c) => c.name);
  return { raw, db, version, columns };
}

// The exact table every phone has today (created before versioning existed, so user_version is 0).
const OLD_SCHEMA = `
  CREATE TABLE IF NOT EXISTS outbox (
    id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, kind TEXT NOT NULL, stop_id TEXT NOT NULL, payload TEXT NOT NULL,
    key TEXT NOT NULL, created_at INTEGER NOT NULL, attempts INTEGER NOT NULL, state TEXT NOT NULL, error TEXT, code TEXT,
    next_attempt_at INTEGER NOT NULL, label TEXT
  );
  CREATE INDEX IF NOT EXISTS outbox_owner_created ON outbox (owner, created_at);
`;

test('a new phone gets the table and is at the latest version', async () => {
  const { db, version, columns } = memoryDb();
  assert.deepEqual(await migrate(db), { from: 0, to: MIGRATIONS.length });
  assert.equal(version(), MIGRATIONS.length);
  assert.ok(columns().includes('payload') && columns().includes('label'));
});

test('a phone from before versioning keeps its unsent items', async () => {
  const { raw, db, version } = memoryDb();
  raw.exec(OLD_SCHEMA);
  raw.exec(`INSERT INTO outbox VALUES ('a','rider-1','event','stop-1','{"type":"deliver"}','k1',1,0,'pending',NULL,NULL,0,'Delivered')`);
  assert.equal(version(), 0);
  await migrate(db);
  assert.equal(version(), MIGRATIONS.length);
  const rows = raw.prepare('SELECT id, payload FROM outbox').all() as { id: string; payload: string }[];
  assert.deepEqual(rows.map((r) => ({ ...r })), [{ id: 'a', payload: '{"type":"deliver"}' }]);
});

test('running it twice changes nothing', async () => {
  const { db } = memoryDb();
  await migrate(db);
  assert.deepEqual(await migrate(db), { from: MIGRATIONS.length, to: MIGRATIONS.length });
});

test('a later step runs once, on top of the old one, and keeps the rows', async () => {
  const { raw, db, version, columns } = memoryDb();
  raw.exec(OLD_SCHEMA);
  raw.exec(`INSERT INTO outbox VALUES ('a','rider-1','event','stop-1','{}','k1',1,0,'pending',NULL,NULL,0,NULL)`);
  const steps: Migration[] = [...MIGRATIONS, { version: 2, sql: 'ALTER TABLE outbox ADD COLUMN priority INTEGER NOT NULL DEFAULT 0;' }];
  assert.deepEqual(await migrate(db, steps), { from: 0, to: 2 });
  assert.ok(columns().includes('priority'));
  assert.equal((raw.prepare('SELECT COUNT(*) AS n FROM outbox').get() as { n: number }).n, 1);
  // A second run must not try to add the column again.
  assert.deepEqual(await migrate(db, steps), { from: 2, to: 2 });
  assert.equal(version(), 2);
});

test('a failing step changes nothing and the version stays', async () => {
  const { db, version, columns } = memoryDb();
  await migrate(db);
  const broken: Migration[] = [...MIGRATIONS, { version: 2, sql: 'ALTER TABLE outbox ADD COLUMN half_done INTEGER; SELECT * FROM table_that_does_not_exist;' }];
  await assert.rejects(migrate(db, broken));
  assert.equal(version(), 1);
  assert.ok(!columns().includes('half_done'), 'the first statement of the failed step was rolled back');
});

test('a database from a newer app is left alone', async () => {
  const { raw, db, version } = memoryDb();
  raw.exec('PRAGMA user_version = 9');
  assert.deepEqual(await migrate(db), { from: 9, to: 9 });
  assert.equal(version(), 9);
  assert.equal(raw.prepare("SELECT name FROM sqlite_master WHERE name = 'outbox'").get(), undefined);
});

test('steps must be numbered 1, 2, 3 in order', async () => {
  const { db } = memoryDb();
  await assert.rejects(migrate(db, [{ version: 2, sql: 'SELECT 1' }]), /numbered 1, 2, 3/);
  await assert.rejects(migrate(db, [{ version: 1, sql: 'SELECT 1' }, { version: 1, sql: 'SELECT 1' }]), /numbered 1, 2, 3/);
});
