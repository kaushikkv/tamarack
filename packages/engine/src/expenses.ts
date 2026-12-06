import type { Expense } from "./schema.js";

export interface AnnualExpensesSummary {
  expensesByCategory: Record<string, number>;
  totalExpenses: number;
}

function isExpenseActive(expense: Expense, year: number): boolean {
  if (expense.startYear !== undefined && year < expense.startYear) {
    return false;
  }
  if (expense.endYear !== undefined && expense.endYear !== null && year > expense.endYear) {
    return false;
  }
  return true;
}

/** Compute the nominal dollar amount for a single expense in a given calendar year. */
export function annualExpenseAmount(expense: Expense, year: number, baseYear: number): number {
  if (!isExpenseActive(expense, year)) {
    return 0;
  }

  const inflated = expense.amountToday * Math.pow(1 + expense.inflationRate, year - baseYear);

  switch (expense.frequency.kind) {
    case "monthly":
      return inflated * 12;
    case "annual":
      return inflated;
    case "everyNYears": {
      const { firstYear, n } = expense.frequency;
      if (year < firstYear || (year - firstYear) % n !== 0) {
        return 0;
      }
      return inflated;
    }
  }
}

/** Compute nominal expenses for a year, bucketed by category. */
export function computeAnnualExpenses(
  expenses: ReadonlyArray<Expense>,
  year: number,
  baseYear: number,
): AnnualExpensesSummary {
  const expensesByCategory: Record<string, number> = {};
  let totalExpenses = 0;

  for (const expense of expenses) {
    const amount = annualExpenseAmount(expense, year, baseYear);
    if (amount === 0) {
      continue;
    }
    expensesByCategory[expense.category] = (expensesByCategory[expense.category] ?? 0) + amount;
    totalExpenses += amount;
  }

  return { expensesByCategory, totalExpenses };
}
