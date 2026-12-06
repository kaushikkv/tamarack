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
