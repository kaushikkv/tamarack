import { describe, expect, it } from "vitest";
import {
  applyScenario,
  diffProjections,
  projectPlan,
  runScenarios,
  type DiffYearRow,
  type Plan,
  type Scenario,
} from "../src/index.js";

function makeBasePlan(): Plan {
  return {
    schemaVersion: 1,
    startYear: 2026,
    person: {
      birthYear: 1990,
      province: "ON",
      retirementAge: 65,
      endAge: 95,
      cpp: { startAge: 65, mode: "average" },
      oas: { startAge: 65 },
    },
    accounts: [
      {
        id: "A",
        name: "Account A",
        type: "TFSA",
        openingBalance: 100_000,
        expectedReturn: 0.05,
      },
    ],
    income: [
      {
        id: "inc-1",
        name: "Salary",
        annualAmountToday: 10_000,
        growthRate: 0,
        startYear: 2026,
        endYear: null,
        taxTreatment: "employment",
      },
    ],
    expenses: [],
    events: [],
    assumptions: {
      inflation: 0,
      baseYear: 2026,
      taxMode: "flat",
      flatTaxRate: 0,
      indexTaxBrackets: true,
      homeAppreciation: 0.03,
      mortgageRate: 0.05,
    },
    cashFlow: {
      surplusPriority: ["A"],
      shortfallPriority: [],
    },
  };
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    Object.freeze(value);
    for (const key of Object.keys(value)) {
      deepFreeze((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function diffRowFor(rows: DiffYearRow[], year: number): DiffYearRow {
  const row = rows.find((r) => r.year === year);
  if (!row) {
    throw new Error(`Expected diff row for year ${year}`);
  }
  return row;
}

describe("Milestone 4: scenarios and diffing", () => {
  it("TC-SCN-01: override and diff", () => {
    const basePlan = makeBasePlan();
    const scenario: Scenario = {
      id: "save-more",
      name: "Save more",
      basePlanId: "base",
      overrides: {
        income: [
          {
            id: "inc-1",
            name: "Salary",
            annualAmountToday: 20_000,
            growthRate: 0,
            startYear: 2026,
            endYear: null,
            taxTreatment: "employment",
          },
        ],
      },
    };

    const runs = runScenarios(basePlan, [scenario]);
    const scenarioResult = runs.scenarios["save-more"];
    if (!scenarioResult) {
      throw new Error("Expected save-more scenario result");
    }

    const diff = diffProjections(runs.base, scenarioResult);

    const y2026 = diffRowFor(diff.rows, 2026);
    expect(y2026.netWorth.a).toBeCloseTo(115_000.0, 2);
    expect(y2026.netWorth.b).toBeCloseTo(125_000.0, 2);
    expect(y2026.netWorth.delta).toBeCloseTo(10_000.0, 2);

    const y2027 = diffRowFor(diff.rows, 2027);
    expect(y2027.netWorth.a).toBeCloseTo(130_750.0, 2);
    expect(y2027.netWorth.b).toBeCloseTo(151_250.0, 2);
    expect(y2027.netWorth.delta).toBeCloseTo(20_500.0, 2);

    const y2028 = diffRowFor(diff.rows, 2028);
    expect(y2028.netWorth.a).toBeCloseTo(147_287.5, 2);
    expect(y2028.netWorth.b).toBeCloseTo(178_812.5, 2);
    expect(y2028.netWorth.delta).toBeCloseTo(31_525.0, 2);
  });

  it("TC-SCN-02: scenarios are isolated", () => {
    const basePlan = makeBasePlan();
    const snapshotBefore = structuredClone(basePlan);
    deepFreeze(basePlan);

    const scenario: Scenario = {
      id: "taxed-higher-income",
      name: "Higher income with tax",
      basePlanId: "base",
      overrides: {
        assumptions: { flatTaxRate: 0.2 },
        income: [
          {
            id: "inc-1",
            name: "Salary",
            annualAmountToday: 30_000,
            growthRate: 0,
            startYear: 2026,
            endYear: null,
            taxTreatment: "employment",
          },
        ],
      },
    };

    const standaloneBase = projectPlan(basePlan);
    const runs = runScenarios(basePlan, [scenario]);
    const scenarioResult = runs.scenarios["taxed-higher-income"];
    if (!scenarioResult) {
      throw new Error("Expected taxed-higher-income scenario result");
    }

    // 1. Running scenarios never mutates the base plan object
    expect(basePlan).toEqual(snapshotBefore);

    // 2. Base projection result is identical whether or not scenarios were run
    expect(runs.base).toEqual(standaloneBase);

    // 3. diffProjections summary values equal the difference of each run's own summary values
    const diff = diffProjections(runs.base, scenarioResult);
    const baseEndNetWorth = runs.base.rows[runs.base.rows.length - 1]?.netWorth ?? 0;
    const scnEndNetWorth = scenarioResult.rows[scenarioResult.rows.length - 1]?.netWorth ?? 0;
    const baseLifetimeTax = runs.base.rows.reduce((sum, r) => sum + r.tax, 0);
    const scnLifetimeTax = scenarioResult.rows.reduce((sum, r) => sum + r.tax, 0);

    expect(diff.summary.netWorthAtEnd.a).toBeCloseTo(baseEndNetWorth, 2);
    expect(diff.summary.netWorthAtEnd.b).toBeCloseTo(scnEndNetWorth, 2);
    expect(diff.summary.netWorthAtEnd.delta).toBeCloseTo(scnEndNetWorth - baseEndNetWorth, 2);

    expect(diff.summary.lifetimeTax.a).toBeCloseTo(baseLifetimeTax, 2);
    expect(diff.summary.lifetimeTax.b).toBeCloseTo(scnLifetimeTax, 2);
    expect(diff.summary.lifetimeTax.delta).toBeCloseTo(scnLifetimeTax - baseLifetimeTax, 2);
    expect(diff.summary.firstUnfundedShortfallYear).toEqual({
      a: null,
      b: null,
      delta: null,
    });
  });

  it("applies RFC 7386 merge-patch (nested merge, null deletion, array replacement)", () => {
    const basePlan: Plan = {
      ...makeBasePlan(),
      assumptions: {
        inflation: 0.02,
        baseYear: 2026,
        taxMode: "flat",
        flatTaxRate: 0.25,
        indexTaxBrackets: true,
        homeAppreciation: 0.03,
        mortgageRate: 0.05,
      },
      expenses: [
        {
          id: "e1",
          name: "Rent",
          category: "housing",
          amountToday: 2_000,
          frequency: { kind: "monthly" },
          inflationRate: 0.02,
        },
        {
          id: "e2",
          name: "Phone",
          category: "telecom",
          amountToday: 100,
          frequency: { kind: "monthly" },
          inflationRate: 0.02,
        },
      ],
    };
    deepFreeze(basePlan);

    const scenario: Scenario = {
      id: "merge-patch-test",
      name: "Merge patch test",
      basePlanId: "base",
      overrides: {
        assumptions: {
          inflation: 0.03,
          flatTaxRate: null,
        },
        expenses: [
          {
            id: "e3",
            name: "Travel",
            category: "travel",
            amountToday: 5_000,
            frequency: { kind: "annual", month: 6 },
            inflationRate: 0.02,
          },
        ],
      },
    };

    const patched = applyScenario(basePlan, scenario);

    // Nested merge kept sibling keys while updating inflation
    expect(patched.assumptions.inflation).toBe(0.03);
    expect(patched.assumptions.taxMode).toBe("flat");
    // Null deleted flatTaxRate
    expect(Object.hasOwn(patched.assumptions, "flatTaxRate")).toBe(false);
    // Array replaced wholesale
    expect(patched.expenses).toHaveLength(1);
    expect(patched.expenses[0]?.id).toBe("e3");
  });
});
