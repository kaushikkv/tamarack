import { resolve } from "node:path";
import { createTaxRulesProvider, loadTaxData } from "@tamarack/tax-data";
import { describe, expect, it } from "vitest";
import { ValidationError, projectPlan, type Plan, type YearRow } from "../src/index.js";

const ENGINE_FIXTURES_DIR = resolve(import.meta.dirname, "fixtures");

function makeRentBuyPlan(
  overrides: {
    cashOpening?: number;
    expenses?: Plan["expenses"];
    landTransferTax?: "auto" | number;
  } = {},
): Plan {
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
        id: "cash",
        name: "Cash",
        type: "savings",
        openingBalance: overrides.cashOpening ?? 200_000,
        expectedReturn: 0,
      },
    ],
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
    expenses: overrides.expenses ?? [
      {
        id: "rent",
        name: "Rent",
        category: "housing",
        amountToday: 2_000,
        frequency: { kind: "monthly" },
        inflationRate: 0,
      },
    ],
    events: [
      {
        id: "buy-home",
        type: "homePurchase",
        year: 2026,
        closeMonth: 1,
        purchasePriceToday: 800_000,
        downPaymentFrom: ["cash"],
        downPaymentAmount: 160_000,
        mortgage: {
          nominalRate: 0.05,
          amortizationYears: 25,
          termYears: 5,
          compounding: "semiAnnual",
        },
        endsExpenseIds: ["rent"],
        newExpenses: [
          {
            id: "prop-tax",
            name: "Property tax",
            category: "propertyTax",
            amountToday: 6_000,
            frequency: { kind: "annual", month: 1 },
            inflationRate: 0,
          },
        ],
        closingCosts: {
          landTransferTax: overrides.landTransferTax ?? 0,
          other: 0,
        },
      },
    ],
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
      surplusPriority: ["cash"],
      shortfallPriority: ["cash"],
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

describe("Milestone 2: home purchase events", () => {
  it("TC-EVT-01: successful purchase at start of year", () => {
    const plan = makeRentBuyPlan();
    const result = projectPlan(plan);
    const y2026 = rowFor(result.rows, 2026);

    expect(y2026.expensesByCategory["housing"] ?? 0).toBeCloseTo(0.0, 2);
    expect(y2026.expensesByCategory["propertyTax"] ?? 0).toBeCloseTo(6_000.0, 2);
    expect(y2026.debtService).toBeCloseTo(44_667.26, 2);
    expect(y2026.mortgageBalance).toBeCloseTo(626_705.56, 2);
    expect(y2026.homeValue).toBeCloseTo(824_000.0, 2);
    expect(y2026.accountBalances["cash"]).toBeCloseTo(89_332.74, 2);
    expect(y2026.netWorth).toBeCloseTo(286_627.18, 2);
  });

  it("TC-EVT-02: insufficient funds for the down payment", () => {
    const plan = makeRentBuyPlan({ cashOpening: 100_000 });
    const result = projectPlan(plan);
    const y2026 = rowFor(result.rows, 2026);

    expect(y2026.mortgageBalance).toBeCloseTo(0, 2);
    expect(y2026.homeValue).toBeCloseTo(0, 2);
    expect(y2026.debtService).toBeCloseTo(0, 2);
    expect(y2026.expensesByCategory["housing"] ?? 0).toBeCloseTo(24_000.0, 2);
    expect(y2026.expensesByCategory["propertyTax"] ?? 0).toBeCloseTo(0, 2);
    expect(y2026.accountBalances["cash"]).toBeCloseTo(176_000.0, 2);

    const warning = result.warnings.find((w) => w.code === "InsufficientFundsForDownPayment");
    expect(warning).toBeDefined();
    expect(warning?.year).toBe(2026);
    expect(warning?.amount).toBeCloseTo(60_000.0, 2);

    for (const row of result.rows) {
      expect(row.accountBalances["cash"] ?? 0).toBeGreaterThanOrEqual(0);
    }
  });

  it("TC-EVT-03: rent ends only for listed expenses", () => {
    const plan = makeRentBuyPlan({
      expenses: [
        {
          id: "rent",
          name: "Rent",
          category: "housing",
          amountToday: 2_000,
          frequency: { kind: "monthly" },
          inflationRate: 0,
        },
        {
          id: "phone",
          name: "Phone",
          category: "telecom",
          amountToday: 100,
          frequency: { kind: "monthly" },
          inflationRate: 0,
        },
      ],
    });

    const result = projectPlan(plan);

    for (const row of result.rows) {
      expect(row.expensesByCategory["housing"] ?? 0).toBeCloseTo(0, 2);
      expect(row.expensesByCategory["telecom"] ?? 0).toBeCloseTo(1_200.0, 2);
    }
  });

  it('computes Ontario land transfer tax when landTransferTax is "auto"', () => {
    const registry = loadTaxData(ENGINE_FIXTURES_DIR);
    const taxRules = createTaxRulesProvider(registry, { inflation: 0.02 });
    const plan = makeRentBuyPlan({ landTransferTax: "auto" });

    const result = projectPlan(plan, { taxRules });
    const y2026 = rowFor(result.rows, 2026);

    // 800k purchase: 160k down payment + 12,475 LTT = 172,475 drawn; 200k - 172,475 + 49,332.74 = 76,857.74
    expect(y2026.accountBalances["cash"]).toBeCloseTo(76_857.74, 2);

    expect(() => projectPlan(plan)).toThrow(ValidationError);
  });
});
