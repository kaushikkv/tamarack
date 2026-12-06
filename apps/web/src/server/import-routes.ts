import { randomUUID } from "node:crypto";
import {
  getExistingTransactionHashes,
  getImportProfile,
  listCategorizationRules,
  listImportBatches,
  listImportProfiles,
  listTransactions,
  NotFoundError,
  overrideTransactionCategory,
  recordImportBatchAndTransactions,
  saveImportProfile,
  upsertCategorizationRule,
  type DatabaseConnection,
  type StoredCategorizationRule,
} from "@tamarack/db";
import { ValidationError } from "@tamarack/engine";
import {
  assertReconciled,
  buildProfileDiscoveryPrompt,
  categorizeByRules,
  computeTransactionHash,
  createDefaultLlmProvider,
  executeProfile,
  ImportFormatSchema,
  InstitutionProfileSchema,
  normalizeDescription,
  partitionDuplicates,
  proposeCategoriesWithLlm,
  proposeProfile,
  redactSampleRows,
  reconcileTransactions,
  suggestionsToRules,
  type LlmProvider,
} from "@tamarack/importers";
import type { FastifyInstance } from "fastify";
import { z } from "zod";

export interface RegisterImportRoutesOptions {
  db: DatabaseConnection;
  dataDir?: string;
  llmProvider?: LlmProvider;
}

const RedactPreviewBodySchema = z.object({
  rawContent: z.string().min(1),
  format: ImportFormatSchema.optional(),
  knownNames: z.array(z.string()).optional(),
  maxSampleRows: z.number().int().min(1).max(25).optional(),
});

const SaveProfileBodySchema = z.object({
  profile: InstitutionProfileSchema,
});

const PreviewExecutionBodySchema = z.object({
  rawContent: z.string().min(1),
  profile: InstitutionProfileSchema,
  accountId: z.string().min(1),
  openingCents: z.number().int().nullable().optional(),
  closingCents: z.number().int().nullable().optional(),
});

const ExecuteImportBodySchema = z.object({
  rawContent: z.string().min(1),
  fileName: z.string().min(1),
  profileId: z.string().min(1),
  accountId: z.string().min(1),
  openingCents: z.number().int().nullable().optional(),
  closingCents: z.number().int().nullable().optional(),
});

const ListBatchesQuerySchema = z.object({
  accountId: z.string().min(1).optional(),
});

const ListTransactionsQuerySchema = z.object({
  accountId: z.string().min(1).optional(),
  batchId: z.string().min(1).optional(),
  category: z.string().min(1).optional(),
});

const OverrideCategoryBodySchema = z.object({
  category: z.string().min(1),
  saveRule: z.boolean().optional(),
  rulePattern: z.string().min(1).optional(),
});

const CreateRuleBodySchema = z.object({
  id: z.string().min(1).optional(),
  pattern: z.string().min(1),
  matchType: z.enum(["keyword", "regex"]).default("keyword"),
  category: z.string().min(1),
  priority: z.number().int().default(10),
});

const CategorizeLlmBodySchema = z.object({
  descriptions: z.array(z.string().min(1)).min(1),
  allowedCategories: z.array(z.string().min(1)).optional(),
  knownNames: z.array(z.string()).optional(),
  approveAndSaveRules: z.boolean().default(false),
});

function parseInput<S extends z.ZodTypeAny>(
  schema: S,
  input: unknown,
  label = "request",
): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new ValidationError(`Invalid ${label}`, issues);
  }
  return parsed.data as z.output<S>;
}

export function registerImportRoutes(
  app: FastifyInstance,
  options: RegisterImportRoutesOptions,
): void {
  const { db, dataDir } = options;

  const getLlmProvider = (): LlmProvider => options.llmProvider ?? createDefaultLlmProvider();

  app.get("/api/imports/profiles", async () => ({
    profiles: listImportProfiles(db),
  }));

  app.post("/api/imports/profiles", async (request, reply) => {
    const body = parseInput(SaveProfileBodySchema, request.body, "profile payload");
    const saved = saveImportProfile(db, body.profile, { dataDir });
    return reply.status(201).send({ profile: saved });
  });

  app.post("/api/imports/preview-redaction", async (request) => {
    const body = parseInput(RedactPreviewBodySchema, request.body, "redaction preview payload");
    const redactedSample = redactSampleRows(body.rawContent, {
      format: body.format,
      knownNames: body.knownNames,
      maxSampleRows: body.maxSampleRows,
    });
    const promptRequest = buildProfileDiscoveryPrompt(redactedSample);
    return {
      redactedSample,
      redactedPromptPreview: promptRequest.userPrompt,
    };
  });

  app.post("/api/imports/propose-profile", async (request) => {
    const body = parseInput(RedactPreviewBodySchema, request.body, "profile proposal payload");
    const result = await proposeProfile(body.rawContent, getLlmProvider(), {
      format: body.format,
      knownNames: body.knownNames,
      maxSampleRows: body.maxSampleRows,
    });
    return result;
  });

  app.post("/api/imports/preview-execution", async (request) => {
    const body = parseInput(PreviewExecutionBodySchema, request.body, "execution preview payload");
    const parsed = executeProfile(body.rawContent, body.profile);

    const openingCents =
      body.openingCents !== undefined
        ? body.openingCents
        : (parsed.extractedBalances?.openingCents ?? null);
    const closingCents =
      body.closingCents !== undefined
        ? body.closingCents
        : (parsed.extractedBalances?.closingCents ?? null);

    const reconciliation = reconcileTransactions({
      openingCents,
      closingCents,
      transactions: parsed.transactions,
    });

    const existingHashes = getExistingTransactionHashes(db, body.accountId);
    const partitioned = partitionDuplicates(parsed.transactions, body.accountId, existingHashes);
    const duplicateHashes = new Set(partitioned.duplicates.map((d) => d.hash));
    const rules = listCategorizationRules(db).map((r) => r.rule);

    const seenInPreview = new Set<string>(existingHashes);
    const rows = parsed.transactions.map((tx) => {
      const hash = computeTransactionHash({
        date: tx.date,
        amountCents: tx.amountCents,
        normalizedDescription: tx.normalizedDescription,
        accountId: body.accountId,
      });
      const isDuplicate = seenInPreview.has(hash) || duplicateHashes.has(hash);
      seenInPreview.add(hash);
      const category = categorizeByRules(tx, rules) ?? "uncategorized";
      return {
        ...tx,
        hash,
        isDuplicate,
        category,
      };
    });

    return {
      reconciliation,
      extractedBalances: parsed.extractedBalances ?? null,
      rows,
      newCount: partitioned.unique.length,
      duplicateCount: partitioned.duplicates.length,
    };
  });

  app.post("/api/imports/execute", async (request, reply) => {
    const body = parseInput(ExecuteImportBodySchema, request.body, "import execution payload");
    const storedProfile = getImportProfile(db, body.profileId);
    if (!storedProfile) {
      throw new NotFoundError("ImportProfile", body.profileId);
    }

    const parsed = executeProfile(body.rawContent, storedProfile.profile);

    const openingCents =
      body.openingCents !== undefined
        ? body.openingCents
        : (parsed.extractedBalances?.openingCents ?? null);
    const closingCents =
      body.closingCents !== undefined
        ? body.closingCents
        : (parsed.extractedBalances?.closingCents ?? null);

    // Blocks the import with ReconciliationError (HTTP 422) when balances mismatch
    const reconciliation = assertReconciled({
      openingCents,
      closingCents,
      transactions: parsed.transactions,
    });

    const existingHashes = getExistingTransactionHashes(db, body.accountId);
    const partitioned = partitionDuplicates(parsed.transactions, body.accountId, existingHashes);
    const rules = listCategorizationRules(db).map((r) => r.rule);

    const newTransactions = partitioned.unique.map((tx) => ({
      date: tx.date,
      amountCents: tx.amountCents,
      description: tx.description,
      normalizedDescription: tx.normalizedDescription,
      hash: tx.hash,
      category: categorizeByRules(tx, rules) ?? "uncategorized",
      kind: tx.kind,
      sourceRowIndex: tx.sourceRowIndex,
    }));

    const recorded = recordImportBatchAndTransactions(db, {
      profileId: storedProfile.id,
      profileVersion: storedProfile.version,
      accountId: body.accountId,
      fileName: body.fileName,
      rawContent: body.rawContent,
      dataDir,
      reconciliationStatus: reconciliation.status,
      openingCents: reconciliation.openingCents,
      closingCents: reconciliation.closingCents,
      duplicateCount: partitioned.duplicates.length,
      transactions: newTransactions,
    });

    return reply.status(201).send({
      batch: recorded.batch,
      reconciliation,
      importedCount: recorded.transactions.length,
      duplicateCount: partitioned.duplicates.length,
      transactions: recorded.transactions,
    });
  });

  app.get("/api/imports/batches", async (request) => {
    const query = parseInput(ListBatchesQuerySchema, request.query ?? {}, "batches query");
    return {
      batches: listImportBatches(db, query.accountId),
    };
  });

  app.get("/api/transactions", async (request) => {
    const query = parseInput(
      ListTransactionsQuerySchema,
      request.query ?? {},
      "transactions query",
    );
    return {
      transactions: listTransactions(db, query),
    };
  });

  app.patch<{ Params: { id: string } }>("/api/transactions/:id/category", async (request) => {
    const body = parseInput(OverrideCategoryBodySchema, request.body, "category override");
    return overrideTransactionCategory(db, request.params.id, body);
  });

  app.get("/api/imports/rules", async () => ({
    rules: listCategorizationRules(db),
  }));

  app.post("/api/imports/rules", async (request, reply) => {
    const body = parseInput(CreateRuleBodySchema, request.body, "categorization rule");
    const saved = upsertCategorizationRule(db, {
      id: body.id ?? `user-rule-${randomUUID()}`,
      pattern: body.matchType === "keyword" ? normalizeDescription(body.pattern) : body.pattern,
      matchType: body.matchType,
      category: body.category,
      priority: body.priority,
      source: "user",
    });
    return reply.status(201).send({ rule: saved });
  });

  app.post("/api/imports/categorize-llm", async (request) => {
    const body = parseInput(CategorizeLlmBodySchema, request.body, "LLM categorization request");
    const result = await proposeCategoriesWithLlm(body.descriptions, getLlmProvider(), {
      allowedCategories: body.allowedCategories,
      knownNames: body.knownNames,
    });

    const savedRules: StoredCategorizationRule[] = [];
    if (body.approveAndSaveRules && result.suggestions.length > 0) {
      const generatedRules = suggestionsToRules(result.suggestions);
      for (const rule of generatedRules) {
        savedRules.push(upsertCategorizationRule(db, rule));
      }

      // Backfill matching non-overridden uncategorized transactions deterministically
      const allRules = listCategorizationRules(db).map((r) => r.rule);
      const uncategorized = listTransactions(db, { category: "uncategorized" }).filter(
        (tx) => !tx.categoryOverridden,
      );
      const now = new Date().toISOString();
      const updateStmt = db.prepare(
        "UPDATE transactions SET category = ?, updated_at = ? WHERE id = ?",
      );
      for (const tx of uncategorized) {
        const matched = categorizeByRules(tx, allRules);
        if (matched) {
          updateStmt.run(matched, now, tx.id);
        }
      }
    }

    return {
      ...result,
      savedRules,
    };
  });
}
