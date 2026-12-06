import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlanInput } from "@tamarack/engine";
import { computeTransactionHash, type InstitutionProfileInput } from "@tamarack/importers";
import { afterEach, describe, expect, it } from "vitest";
import {
  DbValidationError,
  NotFoundError,
  createPlan,
  createScenario,
  deletePlan,
  deleteScenario,
  getExistingTransactionHashes,
  getImportProfile,
  getPlan,
  getScenario,
  listCategorizationRules,
  listImportBatches,
  listImportProfiles,
  listPlans,
  listScenarios,
  listTransactions,
  openDatabase,
  overrideTransactionCategory,
  recordImportBatchAndTransactions,
  runMigrations,
  saveImportProfile,
  updatePlan,
  updateScenario,
} from "../src/index.js";

function makeSamplePlan(): PlanInput {
  return {
    schemaVersion: 1,
    startYear: 2026,
    person: {
      birthYear: 1990,
      province: "ON",
      retirementAge: 65,
      endAge: 95,
    },
    accounts: [
      {
        id: "tfsa",
        name: "TFSA",
        type: "TFSA",
        openingBalance: 50_000,
        expectedReturn: 0.05,
      },
    ],
    income: [
      {
        id: "salary",
        name: "Salary",
        annualAmountToday: 85_000,
        growthRate: 0.02,
        startYear: 2026,
        endYear: null,
        taxTreatment: "employment",
      },
    ],
    expenses: [
      {
        id: "rent",
        name: "Rent",
        category: "housing",
        amountToday: 2_000,
        frequency: { kind: "monthly" },
        inflationRate: 0.02,
      },
    ],
    events: [],
    assumptions: {
      inflation: 0.02,
      taxMode: "flat",
      flatTaxRate: 0.2,
    },
    cashFlow: {
      surplusPriority: ["tfsa"],
      shortfallPriority: ["tfsa"],
    },
  };
}

describe("@tamarack/db", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it("creates DATA_DIR and tamarack.sqlite and runs migrations idempotently", () => {
    const baseTemp = mkdtempSync(join(tmpdir(), "tamarack-db-"));
    tempDirs.push(baseTemp);
    const nestedDir = join(baseTemp, "nested-data");

    const db = openDatabase({ dataDir: nestedDir });
    expect(existsSync(join(nestedDir, "tamarack.sqlite"))).toBe(true);

    const migrations = db.prepare("SELECT id FROM schema_migrations ORDER BY id").all() as Array<{
      id: string;
    }>;
    expect(migrations.map((m) => m.id)).toEqual(["001_initial", "002_importers"]);

    const secondPass = runMigrations(db);
    expect(secondPass).toEqual([]);
    db.close();
  });

  it("supports Plan CRUD and rejects invalid plan payloads with DbValidationError", () => {
    const db = openDatabase({ filename: ":memory:" });

    const created = createPlan(db, { name: "Base Plan", plan: makeSamplePlan() });
    expect(created.name).toBe("Base Plan");
    expect(created.plan.assumptions.baseYear).toBe(2026);

    expect(listPlans(db)).toHaveLength(1);
    expect(getPlan(db, created.id)?.name).toBe("Base Plan");

    const updated = updatePlan(db, created.id, { name: "Updated Plan" });
    expect(updated?.name).toBe("Updated Plan");

    expect(() =>
      createPlan(db, {
        name: "Bad Plan",
        plan: { ...makeSamplePlan(), schemaVersion: 99 } as unknown as PlanInput,
      }),
    ).toThrow(DbValidationError);

    expect(deletePlan(db, created.id)).toBe(true);
    expect(deletePlan(db, created.id)).toBe(false);
    expect(getPlan(db, created.id)).toBeNull();
    db.close();
  });

  it("supports Scenario CRUD and cascades deletion when base plan is deleted", () => {
    const db = openDatabase({ filename: ":memory:" });

    expect(() => createScenario(db, "missing-plan", { name: "Alt", overrides: {} })).toThrow(
      NotFoundError,
    );

    const plan = createPlan(db, { name: "Base Plan", plan: makeSamplePlan() });
    const scenario = createScenario(db, plan.id, {
      name: "Save more",
      overrides: { assumptions: { flatTaxRate: 0.15 } },
    });

    expect(listScenarios(db, plan.id)).toHaveLength(1);
    expect(getScenario(db, scenario.id)?.name).toBe("Save more");

    const updated = updateScenario(db, scenario.id, {
      name: "Save even more",
      overrides: { assumptions: { flatTaxRate: 0.1 } },
    });
    expect(updated?.name).toBe("Save even more");
    expect(updated?.overrides).toEqual({ assumptions: { flatTaxRate: 0.1 } });

    expect(deletePlan(db, plan.id)).toBe(true);
    expect(getScenario(db, scenario.id)).toBeNull();
    expect(listScenarios(db, plan.id)).toHaveLength(0);
    expect(deleteScenario(db, scenario.id)).toBe(false);

    db.close();
  });

  it("persists import profiles, raw files, batches, integer-cent transactions, and category overrides in temp DATA_DIR", () => {
    const tempDataDir = mkdtempSync(join(tmpdir(), "tamarack-db-importers-"));
    tempDirs.push(tempDataDir);

    const db = openDatabase({ dataDir: tempDataDir });

    const profileInput: InstitutionProfileInput = {
      id: "maple-chequing-csv",
      version: 1,
      institutionName: "Maple Synthetic Bank",
      format: "csv",
      accountType: "chequing",
      dateFormat: "YYYY-MM-DD",
      amountConvention: "signed",
      columnMapping: {
        date: "Date",
        description: "Description",
        amount: "Amount",
      },
      transferRules: [],
      dividendRules: [],
    };

    const savedProfile = saveImportProfile(db, profileInput, { dataDir: tempDataDir });
    expect(savedProfile.version).toBe(1);
    expect(savedProfile.filePath).toBe("profiles/maple-chequing-csv.json");
    expect(existsSync(join(tempDataDir, "profiles/maple-chequing-csv.json"))).toBe(true);
    expect(
      JSON.parse(readFileSync(join(tempDataDir, "profiles/maple-chequing-csv.json"), "utf8")).id,
    ).toBe("maple-chequing-csv");

    // Re-saving bumps version automatically
    const updatedProfile = saveImportProfile(db, profileInput, { dataDir: tempDataDir });
    expect(updatedProfile.version).toBe(2);
    expect(getImportProfile(db, "maple-chequing-csv")?.version).toBe(2);
    expect(listImportProfiles(db)).toHaveLength(1);

    const hash1 = computeTransactionHash({
      date: "2026-01-05",
      amountCents: -4599,
      normalizedDescription: "PINEWOOD COFFEE #10",
      accountId: "chequing",
    });
    const hash2 = computeTransactionHash({
      date: "2026-01-06",
      amountCents: -1850,
      normalizedDescription: "PINEWOOD COFFEE #12",
      accountId: "chequing",
    });

    const rawCsv = "Date,Description,Amount\n2026-01-05,Pinewood Coffee #10,-45.99\n";
    const recorded = recordImportBatchAndTransactions(db, {
      profileId: "maple-chequing-csv",
      profileVersion: updatedProfile.version,
      accountId: "chequing",
      fileName: "jan-2026.csv",
      rawContent: rawCsv,
      dataDir: tempDataDir,
      reconciliationStatus: "reconciled",
      openingCents: 100000,
      closingCents: 93551,
      duplicateCount: 0,
      transactions: [
        {
          date: "2026-01-05",
          amountCents: -4599,
          description: "Pinewood Coffee #10",
          normalizedDescription: "PINEWOOD COFFEE #10",
          hash: hash1,
          category: "uncategorized",
          kind: "standard",
          sourceRowIndex: 1,
        },
        {
          date: "2026-01-06",
          amountCents: -1850,
          description: "Pinewood Coffee #12",
          normalizedDescription: "PINEWOOD COFFEE #12",
          hash: hash2,
          category: "uncategorized",
          kind: "standard",
          sourceRowIndex: 2,
        },
      ],
    });

    expect(recorded.batch.rawFilePath).toMatch(/^raw-imports\/.+-jan-2026\.csv$/);
    expect(existsSync(join(tempDataDir, recorded.batch.rawFilePath))).toBe(true);
    expect(listImportBatches(db)).toHaveLength(1);
    expect(getExistingTransactionHashes(db, "chequing").has(hash1)).toBe(true);

    // Override first transaction category and save merchant keyword rule -> backfills second uncategorized transaction
    const firstTxId = recorded.transactions[0]?.id ?? "";
    const overrideRes = overrideTransactionCategory(db, firstTxId, {
      category: "dining",
      saveRule: true,
      rulePattern: "PINEWOOD COFFEE",
    });
    expect(overrideRes.transaction.category).toBe("dining");
    expect(overrideRes.transaction.categoryOverridden).toBe(true);
    expect(overrideRes.createdRule?.rule.pattern).toBe("PINEWOOD COFFEE");
    expect(listCategorizationRules(db)).toHaveLength(1);

    const allTx = listTransactions(db, { accountId: "chequing" });
    expect(allTx).toHaveLength(2);
    expect(allTx.every((t) => t.category === "dining")).toBe(true);

    db.close();
  });
});
