import type Database from "better-sqlite3";

export interface Migration {
  id: string;
  sql: string;
}

export const MIGRATIONS: ReadonlyArray<Migration> = [
  {
    id: "001_initial",
    sql: `
      CREATE TABLE IF NOT EXISTS plans (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS scenarios (
        id TEXT PRIMARY KEY,
        base_plan_id TEXT NOT NULL,
        name TEXT NOT NULL,
        overrides TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (base_plan_id) REFERENCES plans(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_scenarios_base_plan_id
        ON scenarios(base_plan_id);
    `,
  },
  {
    id: "002_importers",
    sql: `
      CREATE TABLE IF NOT EXISTS import_profiles (
        id TEXT PRIMARY KEY,
        version INTEGER NOT NULL,
        institution_name TEXT NOT NULL,
        format TEXT NOT NULL,
        account_type TEXT NOT NULL,
        payload TEXT NOT NULL,
        file_path TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS import_batches (
        id TEXT PRIMARY KEY,
        profile_id TEXT NOT NULL,
        profile_version INTEGER NOT NULL,
        account_id TEXT NOT NULL,
        file_name TEXT NOT NULL,
        raw_file_path TEXT NOT NULL,
        reconciliation_status TEXT NOT NULL,
        opening_cents INTEGER,
        closing_cents INTEGER,
        imported_count INTEGER NOT NULL,
        duplicate_count INTEGER NOT NULL,
        imported_at TEXT NOT NULL,
        FOREIGN KEY (profile_id) REFERENCES import_profiles(id)
      );

      CREATE TABLE IF NOT EXISTS transactions (
        id TEXT PRIMARY KEY,
        batch_id TEXT NOT NULL,
        account_id TEXT NOT NULL,
        date TEXT NOT NULL,
        amount_cents INTEGER NOT NULL,
        description TEXT NOT NULL,
        normalized_description TEXT NOT NULL,
        hash TEXT NOT NULL,
        category TEXT NOT NULL,
        category_overridden INTEGER NOT NULL DEFAULT 0,
        kind TEXT NOT NULL DEFAULT 'standard',
        source_row_index INTEGER NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (batch_id) REFERENCES import_batches(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_transactions_hash
        ON transactions(hash);

      CREATE INDEX IF NOT EXISTS idx_transactions_batch_id
        ON transactions(batch_id);

      CREATE INDEX IF NOT EXISTS idx_transactions_account_date
        ON transactions(account_id, date DESC);

      CREATE TABLE IF NOT EXISTS categorization_rules (
        id TEXT PRIMARY KEY,
        pattern TEXT NOT NULL,
        match_type TEXT NOT NULL,
        category TEXT NOT NULL,
        priority INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL DEFAULT 'user',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
    `,
  },
];

/** Apply any pending SQL migrations inside transactions and return applied IDs. */
export function runMigrations(db: Database.Database): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const appliedRows = db.prepare("SELECT id FROM schema_migrations").all() as Array<{ id: string }>;
  const applied = new Set(appliedRows.map((row) => row.id));

  const newlyApplied: string[] = [];
  const insertMigration = db.prepare(
    "INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)",
  );

  for (const migration of MIGRATIONS) {
    if (applied.has(migration.id)) {
      continue;
    }

    const applyTransaction = db.transaction(() => {
      db.exec(migration.sql);
      insertMigration.run(migration.id, new Date().toISOString());
    });
    applyTransaction();
    newlyApplied.push(migration.id);
  }

  return newlyApplied;
}
