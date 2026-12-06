import { describe, expect, it } from "vitest";
import {
  NotImplementedError,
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

  it("throws NotImplementedError for Milestone 2+ features", () => {
    const canadianTaxPlan = makePlan({
      assumptions: { taxMode: "canadian" },
    });
    expect(() => projectPlan(canadianTaxPlan)).toThrow(NotImplementedError);

    const annualExpensePlan = makePlan({
      expenses: [
        {
          id: "exp-1",
          name: "Travel",
          category: "travel",
          amountToday: 6_000,
          frequency: { kind: "annual", month: 7 },
          inflationRate: 0.02,
        },
      ],
    });
    expect(() => projectPlan(annualExpensePlan)).toThrow(NotImplementedError);

    const everyNYearsExpensePlan = makePlan({
      expenses: [
        {
          id: "exp-2",
          name: "Car",
          category: "transport",
          amountToday: 30_000,
          frequency: { kind: "everyNYears", n: 3, firstYear: 2028, month: 6 },
          inflationRate: 0.02,
        },
      ],
    });
    expect(() => projectPlan(everyNYearsExpensePlan)).toThrow(NotImplementedError);

    const homeEventPlan = makePlan({
      events: [
        {
          id: "evt-1",
          type: "homePurchase",
          year: 2028,
          closeMonth: 1,
          purchasePriceToday: 800_000,
          downPaymentFrom: ["A"],
          downPaymentAmount: { percent: 0.2 },
          mortgage: {
            nominalRate: 0.05,
            amortizationYears: 25,
            termYears: 5,
            compounding: "semiAnnual",
          },
          endsExpenseIds: [],
          newExpenses: [],
          closingCosts: { landTransferTax: "auto", other: 0 },
        },
      ],
      accounts: [
        {
          id: "A",
          name: "Account A",
          type: "savings",
          openingBalance: 200_000,
          expectedReturn: 0.02,
        },
      ],
    });
    expect(() => projectPlan(homeEventPlan)).toThrow(NotImplementedError);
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
