import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PlanInput } from "@tamarack/engine";
import { afterEach, describe, expect, it } from "vitest";
import {
  DbValidationError,
  NotFoundError,
  createPlan,
  createScenario,
  deletePlan,
  deleteScenario,
  getPlan,
  getScenario,
  listPlans,
  listScenarios,
  openDatabase,
  runMigrations,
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
    expect(migrations.map((m) => m.id)).toEqual(["001_initial"]);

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
});
