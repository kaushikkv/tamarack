import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import Database from "better-sqlite3";
import { runMigrations } from "./migrations.js";

export type DatabaseConnection = Database.Database;

export interface OpenDatabaseOptions {
  dataDir?: string;
  filename?: string;
}

/** Resolve `<DATA_DIR>/tamarack.sqlite` (creating the directory if needed). */
export function resolveDatabasePath(dataDir?: string): string {
  const baseDir = resolve(dataDir ?? process.env.DATA_DIR ?? "./data");
  mkdirSync(baseDir, { recursive: true });
  return join(baseDir, "tamarack.sqlite");
}

/** Open the SQLite database, configure pragmas, and run pending migrations. */
export function openDatabase(options: OpenDatabaseOptions = {}): Database.Database {
  const dbPath =
    options.filename === ":memory:" ? ":memory:" : resolveDatabasePath(options.dataDir);
  const db = new Database(dbPath);
  db.pragma("foreign_keys = ON");
  if (dbPath !== ":memory:") {
    db.pragma("journal_mode = WAL");
  }
  runMigrations(db);
  return db;
}
