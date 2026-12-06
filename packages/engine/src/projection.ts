import { NotImplementedError, ValidationError } from "./errors.js";
import {
  PlanSchema,
  type Expense,
  type IncomeStream,
  type Plan,
  type PlanInput,
} from "./schema.js";
import type { ProjectionResult, RealYearValues, Warning, YearRow } from "./types.js";

const ENGINE_VERSION = "0.1.0";

function isIncomeActive(stream: IncomeStream, year: number, retirementYear: number): boolean {
  if (year < stream.startYear) {
    return false;
  }
  return stream.endYear !== null ? year <= stream.endYear : year < retirementYear;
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

function deflateRecord(record: Record<string, number>, deflator: number): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(record)) {
    result[key] = value / deflator;
  }
  return result;
}

function assertMilestone1Support(plan: Plan): void {
  if (plan.events.length > 0) {
    throw new NotImplementedError("Life events", 2);
  }
  if (plan.assumptions.taxMode === "canadian") {
    throw new NotImplementedError("Canadian tax mode", 3);
  }
  for (const expense of plan.expenses) {
    if (expense.frequency.kind !== "monthly") {
      throw new NotImplementedError(`Expense frequency "${expense.frequency.kind}"`, 2);
    }
  }
}

function parsePlan(input: PlanInput): Plan {
  const parsed = PlanSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new ValidationError("Invalid plan input", issues);
  }
  return parsed.data;
}

/** Run a deterministic annual financial projection for a validated plan. */
export function projectPlan(planInput: PlanInput): ProjectionResult {
  const plan = parsePlan(planInput);
  assertMilestone1Support(plan);

  const endYear = plan.person.birthYear + plan.person.endAge;
  const retirementYear = plan.person.birthYear + plan.person.retirementAge;
  const flatTaxRate = plan.assumptions.flatTaxRate ?? 0;

  let balances: Record<string, number> = {};
  for (const account of plan.accounts) {
    balances[account.id] = account.openingBalance;
  }

  const rows: YearRow[] = [];
  const warnings: Warning[] = [];
  let unfundedWarningEmitted = false;

  for (let year = plan.startYear; year <= endYear; year++) {
    const age = year - plan.person.birthYear;
    const yearsFromBase = year - plan.assumptions.baseYear;

    // Step 2: Income
    let income = 0;
    for (const stream of plan.income) {
      if (isIncomeActive(stream, year, retirementYear)) {
        income += stream.annualAmountToday * Math.pow(1 + stream.growthRate, yearsFromBase);
      }
    }

    // Step 3: Expenses (monthly only in Milestone 1)
    const expensesByCategory: Record<string, number> = {};
    let totalExpenses = 0;
    for (const expense of plan.expenses) {
      if (!isExpenseActive(expense, year)) {
        continue;
      }
      const annualNominal =
        expense.amountToday * 12 * Math.pow(1 + expense.inflationRate, yearsFromBase);
      expensesByCategory[expense.category] =
        (expensesByCategory[expense.category] ?? 0) + annualNominal;
      totalExpenses += annualNominal;
    }

    // Step 4: Debt service (Milestone 2+)
    const debtService = 0;

    // Step 5: Tax (flat mode only in Milestone 1)
    const tax = income > 0 ? flatTaxRate * income : 0;

    // Step 6: Net cash flow
    const netCashFlow = income - tax - totalExpenses - debtService;

    // Step 8 (growth on opening balances only) before Step 7 year-end flows
    const closingBalances: Record<string, number> = {};
    const contributions: Record<string, number> = {};
    const withdrawals: Record<string, number> = {};
    for (const account of plan.accounts) {
      closingBalances[account.id] = (balances[account.id] ?? 0) * (1 + account.expectedReturn);
      contributions[account.id] = 0;
      withdrawals[account.id] = 0;
    }

    let totalContributions = 0;
    let totalWithdrawals = 0;
    let unfundedShortfall = 0;

    // Step 7: Year-end surplus / shortfall allocation
    if (netCashFlow > 0) {
      const targetId = plan.cashFlow.surplusPriority[0];
      if (targetId !== undefined) {
        closingBalances[targetId] = (closingBalances[targetId] ?? 0) + netCashFlow;
        contributions[targetId] = (contributions[targetId] ?? 0) + netCashFlow;
        totalContributions = netCashFlow;
      }
    } else if (netCashFlow < 0) {
      let remainingShortfall = -netCashFlow;
      for (const accountId of plan.cashFlow.shortfallPriority) {
        if (remainingShortfall <= 0) {
          break;
        }
        const available = closingBalances[accountId] ?? 0;
        const drawn = Math.min(available, remainingShortfall);
        if (drawn > 0) {
          closingBalances[accountId] = available - drawn;
          withdrawals[accountId] = (withdrawals[accountId] ?? 0) + drawn;
          totalWithdrawals += drawn;
          remainingShortfall -= drawn;
        }
      }

      if (remainingShortfall > 0) {
        unfundedShortfall = remainingShortfall;
        if (!unfundedWarningEmitted) {
          warnings.push({
            code: "UnfundedShortfall",
            year,
            amount: unfundedShortfall,
            message: `Unfunded shortfall of ${unfundedShortfall.toFixed(2)} in ${year}`,
          });
          unfundedWarningEmitted = true;
        }
      }
    }

    balances = closingBalances;

    // Step 9: Record nominal and real values
    const mortgageBalance = 0;
    const homeValue = 0;
    let totalAccountBalance = 0;
    for (const balance of Object.values(balances)) {
      totalAccountBalance += balance;
    }
    const netWorth = totalAccountBalance + homeValue - mortgageBalance;

    const deflator = Math.pow(1 + plan.assumptions.inflation, yearsFromBase);
    const real: RealYearValues = {
      income: income / deflator,
      tax: tax / deflator,
      expensesByCategory: deflateRecord(expensesByCategory, deflator),
      totalExpenses: totalExpenses / deflator,
      debtService: debtService / deflator,
      contributions: deflateRecord(contributions, deflator),
      totalContributions: totalContributions / deflator,
      withdrawals: deflateRecord(withdrawals, deflator),
      totalWithdrawals: totalWithdrawals / deflator,
      unfundedShortfall: unfundedShortfall / deflator,
      accountBalances: deflateRecord(balances, deflator),
      mortgageBalance: mortgageBalance / deflator,
      homeValue: homeValue / deflator,
      netWorth: netWorth / deflator,
    };

    rows.push({
      year,
      age,
      income,
      tax,
      expensesByCategory,
      totalExpenses,
      debtService,
      contributions,
      totalContributions,
      withdrawals,
      totalWithdrawals,
      unfundedShortfall,
      accountBalances: { ...balances },
      mortgageBalance,
      homeValue,
      netWorth,
      taxYearUsed: year,
      taxDataStatus: "final",
      real,
    });
  }

  return {
    rows,
    warnings,
    meta: {
      engineVersion: ENGINE_VERSION,
      taxDataVersions: {},
    },
  };
}
