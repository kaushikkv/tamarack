import { describe, expect, it } from "vitest";
import { computeAnnualExpenses, type Expense } from "../src/index.js";

describe("Milestone 2: expenses", () => {
  it("TC-EXP-01: monthly expense with inflation (rent)", () => {
    const rent: Expense = {
      id: "rent",
      name: "Rent",
      category: "housing",
      amountToday: 2_000,
      frequency: { kind: "monthly" },
      inflationRate: 0.03,
    };

    expect(computeAnnualExpenses([rent], 2026, 2026).expensesByCategory["housing"]).toBeCloseTo(
      24_000.0,
      2,
    );
    expect(computeAnnualExpenses([rent], 2027, 2026).expensesByCategory["housing"]).toBeCloseTo(
      24_720.0,
      2,
    );
    expect(computeAnnualExpenses([rent], 2028, 2026).expensesByCategory["housing"]).toBeCloseTo(
      25_461.6,
      2,
    );
    expect(computeAnnualExpenses([rent], 2029, 2026).expensesByCategory["housing"]).toBeCloseTo(
      26_225.45,
      2,
    );
  });

  it("TC-EXP-02: annual (non-monthly) expense", () => {
    const travel: Expense = {
      id: "travel",
      name: "Travel",
      category: "travel",
      amountToday: 6_000,
      frequency: { kind: "annual", month: 7 },
      inflationRate: 0.02,
    };

    expect(computeAnnualExpenses([travel], 2026, 2026).expensesByCategory["travel"]).toBeCloseTo(
      6_000.0,
      2,
    );
    expect(computeAnnualExpenses([travel], 2027, 2026).expensesByCategory["travel"]).toBeCloseTo(
      6_120.0,
      2,
    );
    expect(computeAnnualExpenses([travel], 2028, 2026).expensesByCategory["travel"]).toBeCloseTo(
      6_242.4,
      2,
    );
    expect(computeAnnualExpenses([travel], 2029, 2026).expensesByCategory["travel"]).toBeCloseTo(
      6_367.25,
      2,
    );
  });

  it("TC-EXP-03: every-N-years expense", () => {
    const car: Expense = {
      id: "car",
      name: "Car replacement",
      category: "transport",
      amountToday: 30_000,
      frequency: { kind: "everyNYears", n: 3, firstYear: 2028, month: 6 },
      inflationRate: 0.02,
    };

    const expected: ReadonlyArray<[number, number]> = [
      [2026, 0],
      [2027, 0],
      [2028, 31_212.0],
      [2029, 0],
      [2030, 0],
      [2031, 33_122.42],
      [2032, 0],
      [2033, 0],
      [2034, 35_149.78],
    ];

    for (const [year, amount] of expected) {
      const result = computeAnnualExpenses([car], year, 2026);
      expect(result.expensesByCategory["transport"] ?? 0).toBeCloseTo(amount, 2);
      expect(result.totalExpenses).toBeCloseTo(amount, 2);
    }
  });
});
