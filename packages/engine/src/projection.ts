import { NotImplementedError, ValidationError } from "./errors.js";
import { evaluateHomePurchase, type ActiveMortgage } from "./events/home-purchase.js";
import { computeAnnualExpenses } from "./expenses.js";
import {
  PlanSchema,
  type Expense,
  type IncomeStream,
  type Plan,
  type PlanInput,
} from "./schema.js";
import type { ProjectionResult, RealYearValues, Warning, YearRow } from "./types.js";

const ENGINE_VERSION = "0.2.0";
const MONTHS_PER_YEAR = 12;

function isIncomeActive(stream: IncomeStream, year: number, retirementYear: number): boolean {
  if (year < stream.startYear) {
    return false;
  }
  return stream.endYear !== null ? year <= stream.endYear : year < retirementYear;
}

function deflateRecord(record: Record<string, number>, deflator: number): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(record)) {
    result[key] = value / deflator;
  }
  return result;
}

function assertMilestone2Support(plan: Plan): void {
  if (plan.assumptions.taxMode === "canadian") {
    throw new NotImplementedError("Canadian tax mode", 3);
  }
  for (const event of plan.events) {
    if (event.closingCosts.landTransferTax === "auto") {
      throw new NotImplementedError('Land transfer tax "auto"', 3);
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
  assertMilestone2Support(plan);

  const endYear = plan.person.birthYear + plan.person.endAge;
  const retirementYear = plan.person.birthYear + plan.person.retirementAge;
  const flatTaxRate = plan.assumptions.flatTaxRate ?? 0;

  let balances: Record<string, number> = {};
  for (const account of plan.accounts) {
    balances[account.id] = account.openingBalance;
  }

  const activeExpenses: Expense[] = [...plan.expenses];
  const endedExpenseIds = new Set<string>();
  const mortgages: ActiveMortgage[] = [];
  let homeValue = 0;

  const rows: YearRow[] = [];
  const warnings: Warning[] = [];
  let unfundedWarningEmitted = false;

  for (let year = plan.startYear; year <= endYear; year++) {
    const age = year - plan.person.birthYear;
    const yearsFromBase = year - plan.assumptions.baseYear;

    // Step 1: Activate events at start of year using opening balances
    const openingDraws: Record<string, number> = {};
    for (const event of plan.events) {
      if (event.year !== year) {
        continue;
      }
      const outcome = evaluateHomePurchase(
        event,
        balances,
        year,
        plan.assumptions.baseYear,
        plan.assumptions.homeAppreciation,
        plan.assumptions.mortgageRate,
      );
      if (outcome.warning) {
        warnings.push(outcome.warning);
      }
      if (outcome.purchased) {
        for (const [accountId, draw] of Object.entries(outcome.accountDraws ?? {})) {
          balances[accountId] = Math.max(0, (balances[accountId] ?? 0) - draw);
          openingDraws[accountId] = (openingDraws[accountId] ?? 0) + draw;
        }
        homeValue += outcome.homeValue ?? 0;
        if (outcome.mortgage && outcome.mortgage.balance > 0) {
          mortgages.push(outcome.mortgage);
        }
        for (const endedId of outcome.endedExpenseIds ?? []) {
          endedExpenseIds.add(endedId);
        }
        for (const added of outcome.addedExpenses ?? []) {
          activeExpenses.push(added);
        }
      }
    }

    // Step 2: Income
    let income = 0;
    for (const stream of plan.income) {
      if (isIncomeActive(stream, year, retirementYear)) {
        income += stream.annualAmountToday * Math.pow(1 + stream.growthRate, yearsFromBase);
      }
    }

    // Step 3: Expenses
    const currentExpenses = activeExpenses.filter((expense) => !endedExpenseIds.has(expense.id));
    const { expensesByCategory, totalExpenses } = computeAnnualExpenses(
      currentExpenses,
      year,
      plan.assumptions.baseYear,
    );

    // Step 4: Debt service
    let debtService = 0;
    let interestPaid = 0;
    let principalPaid = 0;
    let mortgageBalance = 0;
    for (const mortgage of mortgages) {
      const yearPayments = mortgage.schedule.slice(
        mortgage.paymentIndex,
        mortgage.paymentIndex + MONTHS_PER_YEAR,
      );
      for (const entry of yearPayments) {
        interestPaid += entry.interest;
        principalPaid += entry.principal;
        debtService += entry.interest + entry.principal;
      }
      mortgage.paymentIndex += yearPayments.length;
      if (yearPayments.length > 0) {
        const lastEntry = yearPayments[yearPayments.length - 1];
        if (lastEntry) {
          mortgage.balance = lastEntry.balance;
        }
      }
      mortgageBalance += mortgage.balance;
    }

    // Step 5: Tax (flat mode only in Milestone 2)
    const tax = income > 0 ? flatTaxRate * income : 0;

    // Step 6: Net cash flow
    const netCashFlow = income - tax - totalExpenses - debtService;

    // Step 8: Growth on opening balances (after start-of-year events) before year-end flows
    const closingBalances: Record<string, number> = {};
    const contributions: Record<string, number> = {};
    const withdrawals: Record<string, number> = {};
    let totalWithdrawals = 0;

    for (const account of plan.accounts) {
      closingBalances[account.id] = (balances[account.id] ?? 0) * (1 + account.expectedReturn);
      contributions[account.id] = 0;
      const startDraw = openingDraws[account.id] ?? 0;
      withdrawals[account.id] = startDraw;
      totalWithdrawals += startDraw;
    }

    let totalContributions = 0;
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

    // Home appreciates at year end on its opening value
    if (homeValue > 0) {
      homeValue = homeValue * (1 + plan.assumptions.homeAppreciation);
    }

    // Step 9: Record nominal and real values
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
      interestPaid: interestPaid / deflator,
      principalPaid: principalPaid / deflator,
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
      interestPaid,
      principalPaid,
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
