/**
 * The outbox database's schema, versioned with SQLite's `PRAGMA user_version`.
 *
 * Before this, the table was created with `CREATE TABLE IF NOT EXISTS` and never changed, so the first new column would
 * have broken every phone that still had unsent items. Now each change is a numbered step that runs once, in order, in
 * a transaction (a failed step changes nothing). To change the schema, ADD a step with the next number; never edit an
 * earlier one, because phones that already ran it will not run it again.
 *
 * Pure logic against a tiny database interface, so it is unit-tested in Node against a real SQLite (tests/outboxMigrations.test.ts).
 */
export interface SqlDb {
  execAsync(sql: string): Promise<void>;
  getFirstAsync<T>(sql: string): Promise<T | null>;
}

export type Migration = { version: number; sql: string };

export const MIGRATIONS: Migration[] = [
  {
    // The original table. Phones that already have it (user_version 0) run this harmlessly (IF NOT EXISTS) and are then at 1.
    version: 1,
    sql: `
      CREATE TABLE IF NOT EXISTS outbox (
        id TEXT PRIMARY KEY NOT NULL, owner TEXT NOT NULL, kind TEXT NOT NULL, stop_id TEXT NOT NULL, payload TEXT NOT NULL,
        key TEXT NOT NULL, created_at INTEGER NOT NULL, attempts INTEGER NOT NULL, state TEXT NOT NULL, error TEXT, code TEXT,
        next_attempt_at INTEGER NOT NULL, label TEXT
      );
      CREATE INDEX IF NOT EXISTS outbox_owner_created ON outbox (owner, created_at);
    `,
  },
];

export async function migrate(db: SqlDb, migrations: Migration[] = MIGRATIONS): Promise<{ from: number; to: number }> {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) throw new Error(`Outbox migrations must be numbered 1, 2, 3… in order (found ${m.version} at position ${i + 1})`);
  });
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const from = row?.user_version ?? 0;
  // A database written by a newer app (after a downgrade) is left alone: its shape is unknown to this version.
  let version = from;
  for (const step of migrations) {
    if (step.version <= version) continue;
    await db.execAsync('BEGIN IMMEDIATE');
    try {
      await db.execAsync(step.sql);
      await db.execAsync(`PRAGMA user_version = ${step.version}`);
      await db.execAsync('COMMIT');
    } catch (err) {
      await db.execAsync('ROLLBACK').catch(() => {});
      throw err;
    }
    version = step.version;
  }
  return { from, to: version };
}
