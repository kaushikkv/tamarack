import { describe, expect, it } from "vitest";
import {
  ALL_WITHDRAWAL_STRATEGIES,
  compareWithdrawalStrategies,
  mulberry32,
  projectPlan,
  runMonteCarlo,
  sampleLognormalReturn,
  sampleStandardNormal,
  type PlanInput,
} from "../src/index.js";

function makeBasePlan(overrides: Partial<PlanInput> = {}): PlanInput {
  return {
    schemaVersion: 1,
    startYear: 2026,
    person: {
      birthYear: 1990,
      province: "ON",
      retirementAge: 65,
      endAge: 46, // 2026..2036 (11 years)
    },
    accounts: [
      {
        id: "tfsa",
        name: "TFSA",
        type: "TFSA",
        openingBalance: 100_000,
        expectedReturn: 0.05,
      },
      {
        id: "rrsp",
        name: "RRSP",
        type: "RRSP",
        openingBalance: 80_000,
        expectedReturn: 0.05,
      },
    ],
    income: [
      {
        id: "salary",
        name: "Salary",
        annualAmountToday: 70_000,
        growthRate: 0.02,
        startYear: 2026,
        endYear: 2030,
        taxTreatment: "employment",
      },
    ],
    expenses: [
      {
        id: "living",
        name: "Living",
        category: "living",
        amountToday: 4_500,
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
      surplusPriority: ["tfsa", "rrsp"],
      shortfallPriority: ["tfsa", "rrsp"],
    },
    ...overrides,
  };
}

describe("Monte Carlo & Withdrawal Optimization (Milestone 7)", () => {
  it("TC-MC-01: Determinism", () => {
    const plan = makeBasePlan();
    const options = {
      paths: 100,
      seed: 12345,
      accountVolatilities: { tfsa: 0.15, rrsp: 0.12 },
      inflationVolatility: 0.01,
    };

    const runA = runMonteCarlo(plan, options);
    const runB = runMonteCarlo(plan, options);
    expect(runA).toEqual(runB);

    const runDifferentSeed = runMonteCarlo(plan, { ...options, seed: 99999 });
    const hasDifference = runA.bands.some((bandA, idx) => {
      const bandB = runDifferentSeed.bands[idx];
      return bandB !== undefined && Math.abs(bandA.p50 - bandB.p50) > 1e-6;
    });
    expect(hasDifference).toBe(true);
  });

  it("TC-MC-02: Zero volatility collapses to the deterministic run", () => {
    const plan = makeBasePlan();
    const deterministic = projectPlan(plan);
    const mc = runMonteCarlo(plan, {
      paths: 50,
      seed: 42,
      accountVolatilities: { tfsa: 0, rrsp: 0 },
      inflationVolatility: 0,
    });

    expect(mc.bands).toHaveLength(deterministic.rows.length);
    let maxAbsDiff = 0;

    for (let i = 0; i < deterministic.rows.length; i++) {
      const detRow = deterministic.rows[i];
      const band = mc.bands[i];
      if (!detRow || !band) continue;
      for (const pVal of [band.p5, band.p25, band.p50, band.p75, band.p95]) {
        maxAbsDiff = Math.max(maxAbsDiff, Math.abs(pVal - detRow.netWorth));
      }
    }

    expect(maxAbsDiff).toBeLessThan(1e-9);
  });

  it("TC-MC-03: Ordering and bounds", () => {
    const plan = makeBasePlan();
    const mc = runMonteCarlo(plan, {
      paths: 200,
      seed: 77,
      accountVolatilities: { tfsa: 0.18, rrsp: 0.15 },
      inflationVolatility: 0.01,
    });

    expect(mc.successProbability).toBeGreaterThanOrEqual(0);
    expect(mc.successProbability).toBeLessThanOrEqual(1);

    for (const band of mc.bands) {
      expect(band.p5).toBeLessThanOrEqual(band.p25);
      expect(band.p25).toBeLessThanOrEqual(band.p50);
      expect(band.p50).toBeLessThanOrEqual(band.p75);
      expect(band.p75).toBeLessThanOrEqual(band.p95);
    }
  });

  it("TC-MC-04: Extremes", () => {
    // Very large assets, trivial expenses -> successProbability = 1.0
    const wealthyPlan = makeBasePlan({
      accounts: [
        {
          id: "tfsa",
          name: "TFSA",
          type: "TFSA",
          openingBalance: 10_000_000,
          expectedReturn: 0.05,
        },
      ],
      income: [],
      expenses: [
        {
          id: "trivial",
          name: "Trivial",
          category: "living",
          amountToday: 100,
          frequency: { kind: "monthly" },
          inflationRate: 0.02,
        },
      ],
      cashFlow: {
        surplusPriority: ["tfsa"],
        shortfallPriority: ["tfsa"],
      },
    });
    const wealthyMc = runMonteCarlo(wealthyPlan, {
      paths: 100,
      seed: 11,
      accountVolatilities: { tfsa: 0.15 },
    });
    expect(wealthyMc.successProbability).toBe(1);

    // Zero assets and expenses above income every year -> successProbability = 0.0
    const brokePlan = makeBasePlan({
      accounts: [
        {
          id: "chequing",
          name: "Chequing",
          type: "chequing",
          openingBalance: 0,
          expectedReturn: 0.01,
        },
      ],
      income: [],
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
      cashFlow: {
        surplusPriority: ["chequing"],
        shortfallPriority: ["chequing"],
      },
    });
    const brokeMc = runMonteCarlo(brokePlan, {
      paths: 50,
      seed: 11,
      accountVolatilities: { chequing: 0.1 },
    });
    expect(brokeMc.successProbability).toBe(0);
  });

  it("compares withdrawal strategies without mutating input plan", () => {
    const plan = makeBasePlan({
      person: {
        birthYear: 1960,
        province: "ON",
        retirementAge: 65,
        endAge: 75, // 2026..2035
      },
      income: [],
      expenses: [
        {
          id: "living",
          name: "Living",
          category: "living",
          amountToday: 1_000,
          frequency: { kind: "monthly" },
          inflationRate: 0,
        },
      ],
      assumptions: {
        inflation: 0,
        taxMode: "flat",
        flatTaxRate: 0.25,
      },
      cashFlow: {
        surplusPriority: ["tfsa", "rrsp"],
        shortfallPriority: ["tfsa", "rrsp"],
      },
    });

    const snapshotBefore = structuredClone(plan);
    const result = compareWithdrawalStrategies(plan, ALL_WITHDRAWAL_STRATEGIES);

    expect(plan).toEqual(snapshotBefore);
    expect(result.comparisons).toHaveLength(4);

    const defaultStrat = result.comparisons.find((c) => c.strategy === "default");
    const rrspMeltdown = result.comparisons.find((c) => c.strategy === "rrspMeltdown");
    const tfsaLast = result.comparisons.find((c) => c.strategy === "tfsaLast");
    expect(rrspMeltdown?.shortfallPriorityUsed[0]).toBe("rrsp");
    expect(tfsaLast?.shortfallPriorityUsed[tfsaLast.shortfallPriorityUsed.length - 1]).toBe("tfsa");
    // Drawing RRSP down earlier leaves higher after-tax estate value than drawing TFSA first
    expect(rrspMeltdown?.afterTaxEstateValue ?? 0).toBeGreaterThan(
      defaultStrat?.afterTaxEstateValue ?? 0,
    );
  });

  it("samples mulberry32 and lognormal returns deterministically", () => {
    const rng1 = mulberry32(42);
    const rng2 = mulberry32(42);
    expect(rng1()).toBe(rng2());
    expect(sampleStandardNormal(rng1)).toBe(sampleStandardNormal(rng2));
    expect(sampleLognormalReturn(0.06, 0, 1.5)).toBe(0.06);
  });
});
