import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  CategorizationRuleSchema,
  InstitutionProfileSchema,
  normalizeDescription,
  type CategorizationRule,
  type CategorizationRuleInput,
  type InstitutionProfile,
  type InstitutionProfileInput,
  type ReconciliationStatus,
  type TransactionKind,
} from "@tamarack/importers";
import type Database from "better-sqlite3";
import { z } from "zod";
import { DbValidationError, NotFoundError } from "./errors.js";

export interface StoredImportProfile {
  id: string;
  version: number;
  institutionName: string;
  format: "csv" | "ofx";
  accountType: InstitutionProfile["accountType"];
  profile: InstitutionProfile;
  filePath: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredImportBatch {
  id: string;
  profileId: string;
  profileVersion: number;
  accountId: string;
  fileName: string;
  rawFilePath: string;
  reconciliationStatus: ReconciliationStatus;
  openingCents: number | null;
  closingCents: number | null;
  importedCount: number;
  duplicateCount: number;
  importedAt: string;
}

export interface StoredTransaction {
  id: string;
  batchId: string;
  accountId: string;
  date: string;
  amountCents: number;
  description: string;
  normalizedDescription: string;
  hash: string;
  category: string;
  categoryOverridden: boolean;
  kind: TransactionKind;
  sourceRowIndex: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredCategorizationRule {
  id: string;
  rule: CategorizationRule;
  createdAt: string;
  updatedAt: string;
}

export interface SaveImportProfileOptions {
  dataDir?: string;
}

export interface NewBatchTransactionInput {
  id?: string;
  date: string;
  amountCents: number;
  description: string;
  normalizedDescription: string;
  hash: string;
  category: string;
  kind?: TransactionKind;
  sourceRowIndex: number;
}

export interface RecordImportBatchInput {
  id?: string;
  profileId: string;
  profileVersion: number;
  accountId: string;
  fileName: string;
  rawContent: string;
  dataDir?: string;
  reconciliationStatus: ReconciliationStatus;
  openingCents?: number | null;
  closingCents?: number | null;
  duplicateCount: number;
  transactions: ReadonlyArray<NewBatchTransactionInput>;
}

export interface RecordedImportResult {
  batch: StoredImportBatch;
  transactions: StoredTransaction[];
}

export interface ListTransactionsFilter {
  accountId?: string;
  batchId?: string;
  category?: string;
}

export interface OverrideCategoryInput {
  category: string;
  saveRule?: boolean;
  rulePattern?: string;
}

interface ImportProfileRow {
  id: string;
  version: number;
  institution_name: string;
  format: string;
  account_type: string;
  payload: string;
  file_path: string | null;
  created_at: string;
  updated_at: string;
}

interface ImportBatchRow {
  id: string;
  profile_id: string;
  profile_version: number;
  account_id: string;
  file_name: string;
  raw_file_path: string;
  reconciliation_status: string;
  opening_cents: number | null;
  closing_cents: number | null;
  imported_count: number;
  duplicate_count: number;
  imported_at: string;
}

interface TransactionRow {
  id: string;
  batch_id: string;
  account_id: string;
  date: string;
  amount_cents: number;
  description: string;
  normalized_description: string;
  hash: string;
  category: string;
  category_overridden: number;
  kind: string;
  source_row_index: number;
  created_at: string;
  updated_at: string;
}

interface CategorizationRuleRow {
  id: string;
  pattern: string;
  match_type: string;
  category: string;
  priority: number;
  source: string;
  created_at: string;
  updated_at: string;
}

const ReconciliationStatusSchema = z.enum(["reconciled", "unverified", "failed"]);
const TransactionKindSchema = z.enum(["standard", "transfer", "dividend"]);

const NewBatchTransactionSchema = z.object({
  id: z.string().min(1).optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  amountCents: z.number().int(),
  description: z.string().min(1),
  normalizedDescription: z.string().min(1),
  hash: z.string().regex(/^[0-9a-f]{64}$/),
  category: z.string().min(1),
  kind: TransactionKindSchema.default("standard"),
  sourceRowIndex: z.number().int().min(0),
});

const RecordImportBatchSchema = z.object({
  id: z.string().min(1).optional(),
  profileId: z.string().min(1),
  profileVersion: z.number().int().min(1),
  accountId: z.string().min(1),
  fileName: z.string().min(1),
  rawContent: z.string(),
  dataDir: z.string().min(1).optional(),
  reconciliationStatus: ReconciliationStatusSchema,
  openingCents: z.number().int().nullable().optional(),
  closingCents: z.number().int().nullable().optional(),
  duplicateCount: z.number().int().min(0),
  transactions: z.array(NewBatchTransactionSchema),
});

const OverrideCategorySchema = z.object({
  category: z.string().min(1),
  saveRule: z.boolean().optional(),
  rulePattern: z.string().min(1).optional(),
});

function parseOrThrow<S extends z.ZodTypeAny>(
  schema: S,
  input: unknown,
  label: string,
): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new DbValidationError(`Invalid ${label}`, issues);
  }
  return parsed.data as z.output<S>;
}

function sanitizeFileSegment(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9._-]/g, "_").replace(/^\.+/, "");
  return cleaned.length > 0 ? cleaned.slice(0, 120) : "item";
}

/** Write approved InstitutionProfile JSON under `<dataDir>/profiles/` and return relative path. */
export function writeProfileFile(dataDir: string, profile: InstitutionProfile): string {
  const baseDir = resolve(dataDir);
  const profilesDir = join(baseDir, "profiles");
  mkdirSync(profilesDir, { recursive: true });
  const fileName = `${sanitizeFileSegment(profile.id)}.json`;
  writeFileSync(join(profilesDir, fileName), `${JSON.stringify(profile, null, 2)}\n`, "utf8");
  return `profiles/${fileName}`;
}

/** Persist raw statement file under `<dataDir>/raw-imports/` for audit trail and return relative path. */
export function writeRawImportFile(
  dataDir: string,
  batchId: string,
  originalFileName: string,
  rawContent: string,
): string {
  const baseDir = resolve(dataDir);
  const rawImportsDir = join(baseDir, "raw-imports");
  mkdirSync(rawImportsDir, { recursive: true });
  const safeBatch = sanitizeFileSegment(batchId);
  const safeName = sanitizeFileSegment(originalFileName);
  const storedName = `${safeBatch}-${safeName}`;
  writeFileSync(join(rawImportsDir, storedName), rawContent, "utf8");
  return `raw-imports/${storedName}`;
}

function hydrateImportProfile(row: ImportProfileRow): StoredImportProfile {
  const rawPayload: unknown = JSON.parse(row.payload);
  const profile = parseOrThrow(InstitutionProfileSchema, rawPayload, "stored import profile");
  return {
    id: row.id,
    version: row.version,
    institutionName: row.institution_name,
    format: profile.format,
    accountType: profile.accountType,
    profile,
    filePath: row.file_path,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function hydrateImportBatch(row: ImportBatchRow): StoredImportBatch {
  const status = parseOrThrow(
    ReconciliationStatusSchema,
    row.reconciliation_status,
    "stored reconciliation status",
  );
  return {
    id: row.id,
    profileId: row.profile_id,
    profileVersion: row.profile_version,
    accountId: row.account_id,
    fileName: row.file_name,
    rawFilePath: row.raw_file_path,
    reconciliationStatus: status,
    openingCents: row.opening_cents,
    closingCents: row.closing_cents,
    importedCount: row.imported_count,
    duplicateCount: row.duplicate_count,
    importedAt: row.imported_at,
  };
}

function hydrateTransaction(row: TransactionRow): StoredTransaction {
  if (!Number.isInteger(row.amount_cents)) {
    throw new DbValidationError("Stored transaction amount_cents is not an integer", [
      { path: "amount_cents", message: "Expected integer cents" },
    ]);
  }
  const kind = parseOrThrow(TransactionKindSchema, row.kind, "stored transaction kind");
  return {
    id: row.id,
    batchId: row.batch_id,
    accountId: row.account_id,
    date: row.date,
    amountCents: row.amount_cents,
    description: row.description,
    normalizedDescription: row.normalized_description,
    hash: row.hash,
    category: row.category,
    categoryOverridden: row.category_overridden === 1,
    kind,
    sourceRowIndex: row.source_row_index,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function hydrateCategorizationRule(row: CategorizationRuleRow): StoredCategorizationRule {
  const rule = parseOrThrow(
    CategorizationRuleSchema,
    {
      id: row.id,
      pattern: row.pattern,
      matchType: row.match_type,
      category: row.category,
      priority: row.priority,
      source: row.source,
    },
    "stored categorization rule",
  );
  return {
    id: rule.id,
    rule,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listImportProfiles(db: Database.Database): StoredImportProfile[] {
  const rows = db
    .prepare(
      "SELECT id, version, institution_name, format, account_type, payload, file_path, created_at, updated_at FROM import_profiles ORDER BY institution_name ASC, id ASC",
    )
    .all() as ImportProfileRow[];
  return rows.map(hydrateImportProfile);
}

export function getImportProfile(db: Database.Database, id: string): StoredImportProfile | null {
  const row = db
    .prepare(
      "SELECT id, version, institution_name, format, account_type, payload, file_path, created_at, updated_at FROM import_profiles WHERE id = ?",
    )
    .get(id) as ImportProfileRow | undefined;
  return row ? hydrateImportProfile(row) : null;
}

export function saveImportProfile(
  db: Database.Database,
  profileInput: InstitutionProfileInput,
  options: SaveImportProfileOptions = {},
): StoredImportProfile {
  const validated = parseOrThrow(InstitutionProfileSchema, profileInput, "import profile");
  const existing = getImportProfile(db, validated.id);
  const nextVersion =
    existing && validated.version <= existing.version ? existing.version + 1 : validated.version;
  const finalProfile: InstitutionProfile = {
    ...validated,
    version: nextVersion,
  };

  const filePath = options.dataDir
    ? writeProfileFile(options.dataDir, finalProfile)
    : (existing?.filePath ?? null);
  const now = new Date().toISOString();
  const createdAt = existing?.createdAt ?? now;

  db.prepare(
    `
      INSERT INTO import_profiles (
        id, version, institution_name, format, account_type, payload, file_path, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        version = excluded.version,
        institution_name = excluded.institution_name,
        format = excluded.format,
        account_type = excluded.account_type,
        payload = excluded.payload,
        file_path = excluded.file_path,
        updated_at = excluded.updated_at
    `,
  ).run(
    finalProfile.id,
    finalProfile.version,
    finalProfile.institutionName,
    finalProfile.format,
    finalProfile.accountType,
    JSON.stringify(finalProfile),
    filePath,
    createdAt,
    now,
  );

  return {
    id: finalProfile.id,
    version: finalProfile.version,
    institutionName: finalProfile.institutionName,
    format: finalProfile.format,
    accountType: finalProfile.accountType,
    profile: finalProfile,
    filePath,
    createdAt,
    updatedAt: now,
  };
}

export function listCategorizationRules(db: Database.Database): StoredCategorizationRule[] {
  const rows = db
    .prepare(
      "SELECT id, pattern, match_type, category, priority, source, created_at, updated_at FROM categorization_rules ORDER BY priority DESC, created_at ASC, id ASC",
    )
    .all() as CategorizationRuleRow[];
  return rows.map(hydrateCategorizationRule);
}

export function upsertCategorizationRule(
  db: Database.Database,
  ruleInput: CategorizationRuleInput,
): StoredCategorizationRule {
  const rule = parseOrThrow(CategorizationRuleSchema, ruleInput, "categorization rule");
  const existing = db
    .prepare("SELECT created_at FROM categorization_rules WHERE id = ?")
    .get(rule.id) as { created_at: string } | undefined;
  const now = new Date().toISOString();
  const createdAt = existing?.created_at ?? now;

  db.prepare(
    `
      INSERT INTO categorization_rules (
        id, pattern, match_type, category, priority, source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        pattern = excluded.pattern,
        match_type = excluded.match_type,
        category = excluded.category,
        priority = excluded.priority,
        source = excluded.source,
        updated_at = excluded.updated_at
    `,
  ).run(
    rule.id,
    rule.pattern,
    rule.matchType,
    rule.category,
    rule.priority,
    rule.source,
    createdAt,
    now,
  );

  return {
    id: rule.id,
    rule,
    createdAt,
    updatedAt: now,
  };
}

export function deleteCategorizationRule(db: Database.Database, id: string): boolean {
  const result = db.prepare("DELETE FROM categorization_rules WHERE id = ?").run(id);
  return result.changes > 0;
}

export function getExistingTransactionHashes(
  db: Database.Database,
  accountId: string,
): Set<string> {
  const rows = db
    .prepare("SELECT hash FROM transactions WHERE account_id = ?")
    .all(accountId) as Array<{ hash: string }>;
  return new Set(rows.map((r) => r.hash));
}

export function recordImportBatchAndTransactions(
  db: Database.Database,
  input: RecordImportBatchInput,
): RecordedImportResult {
  const parsed = parseOrThrow(RecordImportBatchSchema, input, "import batch");
  const profile = getImportProfile(db, parsed.profileId);
  if (!profile) {
    throw new NotFoundError("ImportProfile", parsed.profileId);
  }

  const batchId = parsed.id ?? randomUUID();
  const rawFilePath = parsed.dataDir
    ? writeRawImportFile(parsed.dataDir, batchId, parsed.fileName, parsed.rawContent)
    : `memory://raw-imports/${batchId}-${sanitizeFileSegment(parsed.fileName)}`;
  const now = new Date().toISOString();
  const openingCents = parsed.openingCents ?? null;
  const closingCents = parsed.closingCents ?? null;

  const insertBatchStmt = db.prepare(
    `
      INSERT INTO import_batches (
        id, profile_id, profile_version, account_id, file_name, raw_file_path,
        reconciliation_status, opening_cents, closing_cents,
        imported_count, duplicate_count, imported_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
  );

  const insertTxStmt = db.prepare(
    `
      INSERT INTO transactions (
        id, batch_id, account_id, date, amount_cents, description,
        normalized_description, hash, category, category_overridden,
        kind, source_row_index, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)
    `,
  );

  const storedTransactions: StoredTransaction[] = [];

  const runTx = db.transaction(() => {
    insertBatchStmt.run(
      batchId,
      parsed.profileId,
      parsed.profileVersion,
      parsed.accountId,
      parsed.fileName,
      rawFilePath,
      parsed.reconciliationStatus,
      openingCents,
      closingCents,
      parsed.transactions.length,
      parsed.duplicateCount,
      now,
    );

    for (const tx of parsed.transactions) {
      if (!Number.isInteger(tx.amountCents)) {
        throw new DbValidationError("Transaction amountCents must be integer cents", [
          { path: "amountCents", message: "Expected integer cents" },
        ]);
      }
      const txId = tx.id ?? randomUUID();
      insertTxStmt.run(
        txId,
        batchId,
        parsed.accountId,
        tx.date,
        tx.amountCents,
        tx.description,
        tx.normalizedDescription,
        tx.hash,
        tx.category,
        tx.kind,
        tx.sourceRowIndex,
        now,
        now,
      );
      storedTransactions.push({
        id: txId,
        batchId,
        accountId: parsed.accountId,
        date: tx.date,
        amountCents: tx.amountCents,
        description: tx.description,
        normalizedDescription: tx.normalizedDescription,
        hash: tx.hash,
        category: tx.category,
        categoryOverridden: false,
        kind: tx.kind,
        sourceRowIndex: tx.sourceRowIndex,
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  runTx();

  return {
    batch: {
      id: batchId,
      profileId: parsed.profileId,
      profileVersion: parsed.profileVersion,
      accountId: parsed.accountId,
      fileName: parsed.fileName,
      rawFilePath,
      reconciliationStatus: parsed.reconciliationStatus,
      openingCents,
      closingCents,
      importedCount: parsed.transactions.length,
      duplicateCount: parsed.duplicateCount,
      importedAt: now,
    },
    transactions: storedTransactions,
  };
}

export function listImportBatches(db: Database.Database, accountId?: string): StoredImportBatch[] {
  if (accountId) {
    const rows = db
      .prepare(
        `
          SELECT id, profile_id, profile_version, account_id, file_name, raw_file_path,
                 reconciliation_status, opening_cents, closing_cents,
                 imported_count, duplicate_count, imported_at
          FROM import_batches
          WHERE account_id = ?
          ORDER BY imported_at DESC, id ASC
        `,
      )
      .all(accountId) as ImportBatchRow[];
    return rows.map(hydrateImportBatch);
  }

  const rows = db
    .prepare(
      `
        SELECT id, profile_id, profile_version, account_id, file_name, raw_file_path,
               reconciliation_status, opening_cents, closing_cents,
               imported_count, duplicate_count, imported_at
        FROM import_batches
        ORDER BY imported_at DESC, id ASC
      `,
    )
    .all() as ImportBatchRow[];
  return rows.map(hydrateImportBatch);
}

export function listTransactions(
  db: Database.Database,
  filter: ListTransactionsFilter = {},
): StoredTransaction[] {
  const conditions: string[] = [];
  const params: string[] = [];

  if (filter.accountId) {
    conditions.push("account_id = ?");
    params.push(filter.accountId);
  }
  if (filter.batchId) {
    conditions.push("batch_id = ?");
    params.push(filter.batchId);
  }
  if (filter.category) {
    conditions.push("category = ?");
    params.push(filter.category);
  }

  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const rows = db
    .prepare(
      `
        SELECT id, batch_id, account_id, date, amount_cents, description,
               normalized_description, hash, category, category_overridden,
               kind, source_row_index, created_at, updated_at
        FROM transactions
        ${whereClause}
        ORDER BY date DESC, source_row_index ASC, id ASC
      `,
    )
    .all(...params) as TransactionRow[];

  return rows.map(hydrateTransaction);
}

export function getTransaction(db: Database.Database, id: string): StoredTransaction | null {
  const row = db
    .prepare(
      `
        SELECT id, batch_id, account_id, date, amount_cents, description,
               normalized_description, hash, category, category_overridden,
               kind, source_row_index, created_at, updated_at
        FROM transactions
        WHERE id = ?
      `,
    )
    .get(id) as TransactionRow | undefined;
  return row ? hydrateTransaction(row) : null;
}

export function overrideTransactionCategory(
  db: Database.Database,
  id: string,
  input: OverrideCategoryInput,
): { transaction: StoredTransaction; createdRule?: StoredCategorizationRule } {
  const existing = getTransaction(db, id);
  if (!existing) {
    throw new NotFoundError("Transaction", id);
  }

  const parsed = parseOrThrow(OverrideCategorySchema, input, "category override");
  const nextCategory = parsed.category.trim();
  const now = new Date().toISOString();

  let createdRule: StoredCategorizationRule | undefined;

  const applyTx = db.transaction(() => {
    db.prepare(
      "UPDATE transactions SET category = ?, category_overridden = 1, updated_at = ? WHERE id = ?",
    ).run(nextCategory, now, id);

    if (parsed.saveRule) {
      const pattern = normalizeDescription(parsed.rulePattern ?? existing.normalizedDescription);
      const slug = pattern
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60);
      createdRule = upsertCategorizationRule(db, {
        id: `user-rule-${slug || randomUUID()}`,
        pattern,
        matchType: "keyword",
        category: nextCategory,
        priority: 10,
        source: "user",
      });

      // Backfill matching non-overridden uncategorized transactions deterministically
      const candidates = db
        .prepare(
          "SELECT id, normalized_description FROM transactions WHERE category_overridden = 0 AND category = 'uncategorized'",
        )
        .all() as Array<{ id: string; normalized_description: string }>;
      const updateMatching = db.prepare(
        "UPDATE transactions SET category = ?, updated_at = ? WHERE id = ?",
      );
      for (const candidate of candidates) {
        if (candidate.normalized_description.includes(pattern)) {
          updateMatching.run(nextCategory, now, candidate.id);
        }
      }
    }
  });

  applyTx();

  const updated = getTransaction(db, id);
  if (!updated) {
    throw new NotFoundError("Transaction", id);
  }

  return {
    transaction: updated,
    ...(createdRule ? { createdRule } : {}),
  };
}
