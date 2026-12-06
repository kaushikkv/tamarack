import { describe, expect, it } from "vitest";
import {
  ValidationError,
  projectPlan,
  type Plan,
  type PlanInput,
  type YearRow,
} from "../src/index.js";

function makePlan(
  overrides: {
    startYear?: number;
    person?: Partial<Plan["person"]>;
    accounts?: Plan["accounts"];
    income?: Plan["income"];
    expenses?: Plan["expenses"];
    events?: Plan["events"];
    assumptions?: Partial<Plan["assumptions"]>;
    cashFlow?: Partial<Plan["cashFlow"]>;
  } = {},
): Plan {
  const startYear = overrides.startYear ?? 2026;
  return {
    schemaVersion: 1,
    startYear,
    person: {
      birthYear: 1990,
      province: "ON",
      retirementAge: 65,
      endAge: 95,
      cpp: { startAge: 65, mode: "average" },
      oas: { startAge: 65 },
      ...overrides.person,
    },
    accounts: overrides.accounts ?? [],
    income: overrides.income ?? [],
    expenses: overrides.expenses ?? [],
    events: overrides.events ?? [],
    assumptions: {
      inflation: 0,
      baseYear: startYear,
      taxMode: "flat",
      flatTaxRate: 0,
      indexTaxBrackets: true,
      homeAppreciation: 0.03,
      mortgageRate: 0.05,
      ...overrides.assumptions,
    },
    cashFlow: {
      surplusPriority: [],
      shortfallPriority: [],
      ...overrides.cashFlow,
    },
  };
}

function rowFor(rows: YearRow[], year: number): YearRow {
  const row = rows.find((r) => r.year === year);
  if (!row) {
    throw new Error(`Expected row for year ${year}`);
  }
  return row;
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

describe("Milestone 1: projection core", () => {
  it("TC-PROJ-01: growth only", () => {
    const plan = makePlan({
      accounts: [
        {
          id: "A",
          name: "Account A",
          type: "TFSA",
          openingBalance: 100_000,
          expectedReturn: 0.05,
        },
      ],
    });

    const result = projectPlan(plan);

    expect(rowFor(result.rows, 2026).accountBalances["A"]).toBeCloseTo(105_000.0, 2);
    expect(rowFor(result.rows, 2027).accountBalances["A"]).toBeCloseTo(110_250.0, 2);
    expect(rowFor(result.rows, 2028).accountBalances["A"]).toBeCloseTo(115_762.5, 2);
  });

  it("TC-PROJ-02: contributions at year end", () => {
    const plan = makePlan({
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
      cashFlow: {
        surplusPriority: ["A"],
        shortfallPriority: [],
      },
    });

    const result = projectPlan(plan);

    expect(rowFor(result.rows, 2026).accountBalances["A"]).toBeCloseTo(115_000.0, 2);
    expect(rowFor(result.rows, 2027).accountBalances["A"]).toBeCloseTo(130_750.0, 2);
    expect(rowFor(result.rows, 2028).accountBalances["A"]).toBeCloseTo(147_287.5, 2);
  });

  it("TC-PROJ-03: flat tax, expenses, surplus", () => {
    const plan = makePlan({
      accounts: [
        {
          id: "A",
          name: "Account A",
          type: "TFSA",
          openingBalance: 0,
          expectedReturn: 0.05,
        },
      ],
      income: [
        {
          id: "inc-1",
          name: "Salary",
          annualAmountToday: 100_000,
          growthRate: 0,
          startYear: 2026,
          endYear: null,
          taxTreatment: "employment",
        },
      ],
      expenses: [
        {
          id: "exp-1",
          name: "Living",
          category: "living",
          amountToday: 5_000,
          frequency: { kind: "monthly" },
          inflationRate: 0,
        },
      ],
      assumptions: {
        taxMode: "flat",
        flatTaxRate: 0.2,
      },
      cashFlow: {
        surplusPriority: ["A"],
        shortfallPriority: [],
      },
    });

    const result = projectPlan(plan);

    for (const [year, balance] of [
      [2026, 20_000.0],
      [2027, 41_000.0],
      [2028, 63_050.0],
    ] as const) {
      const row = rowFor(result.rows, year);
      expect(row.tax).toBeCloseTo(20_000.0, 2);
      expect(row.contributions["A"]).toBeCloseTo(20_000.0, 2);
      expect(row.accountBalances["A"]).toBeCloseTo(balance, 2);
    }
  });

  it("TC-PROJ-04: shortfall withdrawn from accounts", () => {
    const plan = makePlan({
      accounts: [
        {
          id: "A",
          name: "Account A",
          type: "savings",
          openingBalance: 100_000,
          expectedReturn: 0,
        },
      ],
      income: [
        {
          id: "inc-1",
          name: "Salary",
          annualAmountToday: 50_000,
          growthRate: 0,
          startYear: 2026,
          endYear: null,
          taxTreatment: "employment",
        },
      ],
      expenses: [
        {
          id: "exp-1",
          name: "Living",
          category: "living",
          amountToday: 5_000,
          frequency: { kind: "monthly" },
          inflationRate: 0,
        },
      ],
      cashFlow: {
        surplusPriority: [],
        shortfallPriority: ["A"],
      },
    });

    const result = projectPlan(plan);

    const y2026 = rowFor(result.rows, 2026);
    expect(y2026.withdrawals["A"]).toBeCloseTo(10_000.0, 2);
    expect(y2026.accountBalances["A"]).toBeCloseTo(90_000.0, 2);
    expect(y2026.unfundedShortfall).toBeCloseTo(0, 2);

    const y2027 = rowFor(result.rows, 2027);
    expect(y2027.withdrawals["A"]).toBeCloseTo(10_000.0, 2);
    expect(y2027.accountBalances["A"]).toBeCloseTo(80_000.0, 2);
    expect(y2027.unfundedShortfall).toBeCloseTo(0, 2);
  });

  it("TC-PROJ-05: account depletion never goes negative", () => {
    const plan = makePlan({
      accounts: [
        {
          id: "A",
          name: "Account A",
          type: "savings",
          openingBalance: 15_000,
          expectedReturn: 0,
        },
      ],
      income: [
        {
          id: "inc-1",
          name: "Salary",
          annualAmountToday: 50_000,
          growthRate: 0,
          startYear: 2026,
          endYear: null,
          taxTreatment: "employment",
        },
      ],
      expenses: [
        {
          id: "exp-1",
          name: "Living",
          category: "living",
          amountToday: 5_000,
          frequency: { kind: "monthly" },
          inflationRate: 0,
        },
      ],
      cashFlow: {
        surplusPriority: [],
        shortfallPriority: ["A"],
      },
    });

    const result = projectPlan(plan);

    const y2026 = rowFor(result.rows, 2026);
    expect(y2026.withdrawals["A"]).toBeCloseTo(10_000.0, 2);
    expect(y2026.accountBalances["A"]).toBeCloseTo(5_000.0, 2);
    expect(y2026.unfundedShortfall).toBeCloseTo(0, 2);

    const y2027 = rowFor(result.rows, 2027);
    expect(y2027.withdrawals["A"]).toBeCloseTo(5_000.0, 2);
    expect(y2027.accountBalances["A"]).toBeCloseTo(0.0, 2);
    expect(y2027.unfundedShortfall).toBeCloseTo(5_000.0, 2);

    const y2028 = rowFor(result.rows, 2028);
    expect(y2028.withdrawals["A"]).toBeCloseTo(0.0, 2);
    expect(y2028.accountBalances["A"]).toBeCloseTo(0.0, 2);
    expect(y2028.unfundedShortfall).toBeCloseTo(10_000.0, 2);

    for (const row of result.rows) {
      for (const balance of Object.values(row.accountBalances)) {
        expect(balance).toBeGreaterThanOrEqual(0);
      }
      expect(row.mortgageBalance).toBe(0);
    }

    const shortfallWarnings = result.warnings.filter((w) => w.code === "UnfundedShortfall");
    expect(shortfallWarnings).toHaveLength(1);
    expect(shortfallWarnings[0]?.year).toBe(2027);
  });

  it("TC-PROJ-06: real vs nominal", () => {
    const plan = makePlan({
      accounts: [
        {
          id: "A",
          name: "Account A",
          type: "TFSA",
          openingBalance: 100_000,
          expectedReturn: 0.05,
        },
      ],
      assumptions: {
        inflation: 0.03,
        baseYear: 2026,
      },
    });

    const result = projectPlan(plan);

    const y2026 = rowFor(result.rows, 2026);
    expect(y2026.accountBalances["A"]).toBeCloseTo(105_000.0, 2);
    expect(y2026.real.accountBalances["A"]).toBeCloseTo(105_000.0, 2);

    const y2027 = rowFor(result.rows, 2027);
    expect(y2027.accountBalances["A"]).toBeCloseTo(110_250.0, 2);
    expect(y2027.real.accountBalances["A"]).toBeCloseTo(107_038.83, 2);

    const y2028 = rowFor(result.rows, 2028);
    expect(y2028.accountBalances["A"]).toBeCloseTo(115_762.5, 2);
    expect(y2028.real.accountBalances["A"]).toBeCloseTo(109_117.26, 2);
  });
});

describe("Milestone 1: safety and validation", () => {
  it("does not mutate the input plan", () => {
    const plan = deepFreeze(
      makePlan({
        accounts: [
          {
            id: "A",
            name: "Account A",
            type: "TFSA",
            openingBalance: 10_000,
            expectedReturn: 0.05,
          },
        ],
        income: [
          {
            id: "inc-1",
            name: "Salary",
            annualAmountToday: 20_000,
            growthRate: 0.02,
            startYear: 2026,
            endYear: null,
            taxTreatment: "employment",
          },
        ],
        cashFlow: { surplusPriority: ["A"], shortfallPriority: ["A"] },
      }),
    );

    const result = projectPlan(plan);
    expect(result.rows.length).toBe(2085 - 2026 + 1);
  });

  it("throws ValidationError when taxMode is canadian without taxRules provider", () => {
    const canadianTaxPlan = makePlan({
      assumptions: { taxMode: "canadian" },
    });
    expect(() => projectPlan(canadianTaxPlan)).toThrow(ValidationError);
  });

  it("throws ValidationError on invalid plan inputs", () => {
    const invalidBalance = {
      ...makePlan(),
      accounts: [
        {
          id: "A",
          name: "Account A",
          type: "TFSA",
          openingBalance: -100,
          expectedReturn: 0.05,
        },
      ],
    } as unknown as PlanInput;

    expect(() => projectPlan(invalidBalance)).toThrow(ValidationError);

    const unknownPriority = makePlan({
      cashFlow: { surplusPriority: ["MISSING"], shortfallPriority: [] },
    });
    expect(() => projectPlan(unknownPriority)).toThrow(ValidationError);
  });
});

describe("Registered-account surplus waterfall and room limits", () => {
  it("overflows annual surplus across TFSA -> FHSA -> RRSP -> nonRegistered", () => {
    const plan = makePlan({
      person: { birthYear: 1990, province: "ON", retirementAge: 65, endAge: 38 },
      accounts: [
        {
          id: "tfsa",
          name: "TFSA",
          type: "TFSA",
          openingBalance: 0,
          expectedReturn: 0,
          annualContributionLimit: 7_000,
          remainingRoom: 7_000,
        },
        {
          id: "fhsa",
          name: "FHSA",
          type: "FHSA",
          openingBalance: 0,
          expectedReturn: 0,
          annualContributionLimit: 8_000,
          remainingRoom: 16_000,
          contributionEndYear: 2027,
        },
        {
          id: "rrsp",
          name: "RRSP",
          type: "RRSP",
          openingBalance: 0,
          expectedReturn: 0,
          annualContributionLimit: 10_000,
        },
        {
          id: "nonreg",
          name: "Non-Registered",
          type: "nonRegistered",
          openingBalance: 0,
          expectedReturn: 0,
        },
      ],
      income: [
        {
          id: "salary",
          name: "Salary",
          annualAmountToday: 40_000,
          growthRate: 0,
          startYear: 2026,
          endYear: null,
          taxTreatment: "employment",
        },
      ],
      cashFlow: {
        surplusPriority: ["tfsa", "fhsa", "rrsp", "nonreg"],
        shortfallPriority: ["nonreg"],
      },
    });

    const result = projectPlan(plan);
    const y2026 = rowFor(result.rows, 2026);
    expect(y2026.contributions["tfsa"]).toBeCloseTo(7_000, 2);
    expect(y2026.contributions["fhsa"]).toBeCloseTo(8_000, 2);
    expect(y2026.contributions["rrsp"]).toBeCloseTo(10_000, 2);
    expect(y2026.contributions["nonreg"]).toBeCloseTo(15_000, 2);
    expect(y2026.totalContributions).toBeCloseTo(40_000, 2);

    // 2027: TFSA remainingRoom is now 0, FHSA still open (8,000), RRSP (10,000), nonreg (22,000)
    const y2027 = rowFor(result.rows, 2027);
    expect(y2027.contributions["tfsa"]).toBeCloseTo(0, 2);
    expect(y2027.contributions["fhsa"]).toBeCloseTo(8_000, 2);
    expect(y2027.contributions["rrsp"]).toBeCloseTo(10_000, 2);
    expect(y2027.contributions["nonreg"]).toBeCloseTo(22_000, 2);

    // 2028: FHSA contributionEndYear (2027) has passed -> $0 to FHSA, overflows to RRSP/nonreg
    const y2028 = rowFor(result.rows, 2028);
    expect(y2028.contributions["tfsa"]).toBeCloseTo(0, 2);
    expect(y2028.contributions["fhsa"]).toBeCloseTo(0, 2);
    expect(y2028.contributions["rrsp"]).toBeCloseTo(10_000, 2);
    expect(y2028.contributions["nonreg"]).toBeCloseTo(30_000, 2);
  });

  it("deducts eligible RRSP and FHSA contributions from taxable income in Canadian tax mode", () => {
    const baseCanadian = makePlan({
      person: { birthYear: 1990, province: "ON", retirementAge: 65, endAge: 36 },
      income: [
        {
          id: "salary",
          name: "Salary",
          annualAmountToday: 100_000,
          growthRate: 0,
          startYear: 2026,
          endYear: null,
          taxTreatment: "employment",
        },
      ],
      expenses: [
        {
          id: "living",
          name: "Living",
          category: "living",
          amountToday: 2_000,
          frequency: { kind: "monthly" },
          inflationRate: 0,
        },
      ],
      assumptions: {
        taxMode: "canadian",
        inflation: 0.02,
      },
    });

    const tfsaOnlyPlan: PlanInput = {
      ...baseCanadian,
      accounts: [
        {
          id: "tfsa",
          name: "TFSA",
          type: "TFSA",
          openingBalance: 0,
          expectedReturn: 0.05,
        },
      ],
      cashFlow: { surplusPriority: ["tfsa"], shortfallPriority: ["tfsa"] },
    };

    const rrspPlan: PlanInput = {
      ...baseCanadian,
      accounts: [
        {
          id: "rrsp",
          name: "RRSP",
          type: "RRSP",
          openingBalance: 0,
          expectedReturn: 0.05,
          annualContributionLimit: 18_000,
        },
        {
          id: "nonreg",
          name: "Non-Reg",
          type: "nonRegistered",
          openingBalance: 0,
          expectedReturn: 0.05,
        },
      ],
      cashFlow: {
        surplusPriority: ["rrsp", "nonreg"],
        shortfallPriority: ["nonreg", "rrsp"],
      },
    };

    const mockTaxRules = (jurisdiction: string, year: number) => {
      if (jurisdiction === "federal") {
        return {
          jurisdiction: "federal",
          year,
          status: "final" as const,
          anchorYear: 2026,
          brackets: [
            { upTo: 58523, rate: 0.14 },
            { upTo: null, rate: 0.205 },
          ],
          values: { basicPersonalAmount: 16452 },
        };
      }
      return {
        jurisdiction: "ON",
        year,
        status: "final" as const,
        anchorYear: 2026,
        brackets: [
          { upTo: 53891, rate: 0.0505 },
          { upTo: null, rate: 0.0915 },
        ],
        surtax: { threshold1: 5818, rate1: 0.2, threshold2: 7446, rate2: 0.36 },
        healthPremiumTiers: [
          { minIncome: 0, upTo: 20000, base: 0, rate: 0, cap: 0 },
          { minIncome: 20000, upTo: null, base: 600, rate: 0, cap: 600 },
        ],
        values: { basicPersonalAmount: 12989 },
      };
    };

    const resTfsaOnly = projectPlan(tfsaOnlyPlan, { taxRules: mockTaxRules });
    const resWithRrsp = projectPlan(rrspPlan, { taxRules: mockTaxRules });

    expect(resWithRrsp.rows[0]?.contributions["rrsp"]).toBeCloseTo(18_000, 2);
    expect(resWithRrsp.rows[0]?.tax ?? 0).toBeLessThan(resTfsaOnly.rows[0]?.tax ?? 0);
  });
});
