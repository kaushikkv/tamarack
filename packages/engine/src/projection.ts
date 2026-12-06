import type { ResolvedTaxRules } from "@tamarack/tax-data";
import { MissingTaxValueError, ValidationError } from "./errors.js";
import { evaluateHomePurchase, type ActiveMortgage } from "./events/home-purchase.js";
import { computeAnnualExpenses } from "./expenses.js";
import {
  PlanSchema,
  type Account,
  type Expense,
  type IncomeStream,
  type Plan,
  type PlanInput,
  type Province,
} from "./schema.js";
import { bracketTax, ontarioHealthPremium, ontarioSurtax } from "./tax/index.js";
import type { ProjectionResult, RealYearValues, Warning, YearRow } from "./types.js";

export const ENGINE_VERSION = "0.3.0";
const MONTHS_PER_YEAR = 12;

export type TaxRulesResolver = (jurisdiction: string, year: number) => ResolvedTaxRules;

export interface ProjectPlanOptions {
  taxRules?: TaxRulesResolver;
}

export interface StochasticPathOverrides {
  /** Per-year (indexed from 0 = startYear) map of accountId -> annual return. */
  accountReturnsByYear: ReadonlyArray<Record<string, number>>;
  /** Optional per-year inflation rates (when omitted, uses deterministic plan.assumptions.inflation). */
  inflationByYear?: ReadonlyArray<number>;
}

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

function assertProviderRequirements(plan: Plan, options: ProjectPlanOptions): void {
  if (plan.assumptions.taxMode === "canadian" && !options.taxRules) {
    throw new ValidationError('taxRules provider is required when taxMode is "canadian"');
  }
  const needsAutoLtt = plan.events.some((event) => event.closingCosts.landTransferTax === "auto");
  if (needsAutoLtt && !options.taxRules) {
    throw new ValidationError('taxRules provider is required when landTransferTax is "auto"');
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

export function computeCanadianYearTax(
  income: number,
  province: Province,
  year: number,
  taxRules: TaxRulesResolver,
): {
  tax: number;
  taxDataStatus: "final" | "projected";
  taxYearUsedByJurisdiction: Record<string, number>;
  taxDataStatusByJurisdiction: Record<string, "final" | "projected">;
} {
  const fedRules = taxRules("federal", year);
  const provRules = taxRules(province, year);

  const fedFirstBracket = fedRules.brackets[0];
  if (!fedFirstBracket) {
    throw new MissingTaxValueError("brackets", "federal", year);
  }
  const provFirstBracket = provRules.brackets[0];
  if (!provFirstBracket) {
    throw new MissingTaxValueError("brackets", province, year);
  }
  if (!provRules.surtax) {
    throw new MissingTaxValueError("surtax", province, year);
  }
  if (!provRules.healthPremiumTiers || provRules.healthPremiumTiers.length === 0) {
    throw new MissingTaxValueError("healthPremiumTiers", province, year);
  }

  const fedBpa = fedRules.values["basicPersonalAmount"];
  if (fedBpa === undefined) {
    throw new MissingTaxValueError("values.basicPersonalAmount", "federal", year);
  }
  const provBpa = provRules.values["basicPersonalAmount"];
  if (provBpa === undefined) {
    throw new MissingTaxValueError("values.basicPersonalAmount", province, year);
  }

  const taxableIncome = Math.max(0, income);
  const fedGross = bracketTax(taxableIncome, fedRules.brackets);
  const fedTax = Math.max(0, fedGross - fedBpa * fedFirstBracket.rate);

  const provGross = bracketTax(taxableIncome, provRules.brackets);
  const provBasicTax = Math.max(0, provGross - provBpa * provFirstBracket.rate);

  const surtax = ontarioSurtax(provBasicTax, provRules.surtax);
  const healthPremium = ontarioHealthPremium(taxableIncome, provRules.healthPremiumTiers, {
    jurisdiction: province,
    year,
  });

  const taxDataStatus: "final" | "projected" =
    fedRules.status === "projected" || provRules.status === "projected" ? "projected" : "final";

  return {
    tax: fedTax + provBasicTax + surtax + healthPremium,
    taxDataStatus,
    taxYearUsedByJurisdiction: {
      federal: fedRules.anchorYear,
      [province]: provRules.anchorYear,
    },
    taxDataStatusByJurisdiction: {
      federal: fedRules.status,
      [province]: provRules.status,
    },
  };
}

function tryResolveLimits(
  taxRules: TaxRulesResolver | undefined,
  year: number,
): ResolvedTaxRules | undefined {
  if (!taxRules) {
    return undefined;
  }
  try {
    return taxRules("limits", year);
  } catch (err) {
    if (err instanceof Error && err.name === "NoTaxDataError") {
      return undefined;
    }
    throw err;
  }
}

function getMaxAccountContribution(
  account: Account,
  year: number,
  limitsRules: ResolvedTaxRules | undefined,
  remainingRoomByAccount: Record<string, number | undefined>,
  fhsaCumulativeByAccount: Record<string, number>,
): number {
  if (
    account.contributionEndYear !== undefined &&
    account.contributionEndYear !== null &&
    year > account.contributionEndYear
  ) {
    return 0;
  }

  let cap = Number.POSITIVE_INFINITY;

  if (account.annualContributionLimit !== undefined) {
    cap = Math.min(cap, account.annualContributionLimit);
  } else if (limitsRules) {
    if (account.type === "FHSA" && limitsRules.values["fhsaAnnual"] !== undefined) {
      cap = Math.min(cap, limitsRules.values["fhsaAnnual"]);
    } else if (
      account.type === "TFSA" &&
      remainingRoomByAccount[account.id] === undefined &&
      limitsRules.values["tfsaAnnual"] !== undefined
    ) {
      cap = Math.min(cap, limitsRules.values["tfsaAnnual"]);
    } else if (
      account.type === "RRSP" &&
      remainingRoomByAccount[account.id] === undefined &&
      limitsRules.values["rrspMax"] !== undefined
    ) {
      cap = Math.min(cap, limitsRules.values["rrspMax"]);
    }
  }

  const room = remainingRoomByAccount[account.id];
  if (room !== undefined) {
    cap = Math.min(cap, Math.max(0, room));
  }

  if (account.type === "FHSA" && limitsRules?.values["fhsaLifetime"] !== undefined) {
    const used = fhsaCumulativeByAccount[account.id] ?? 0;
    cap = Math.min(cap, Math.max(0, limitsRules.values["fhsaLifetime"] - used));
  }

  return Math.max(0, cap);
}

function allocateSurplusWaterfall(
  surplus: number,
  year: number,
  surplusPriority: ReadonlyArray<string>,
  accountById: ReadonlyMap<string, Account>,
  limitsRules: ResolvedTaxRules | undefined,
  remainingRoomByAccount: Record<string, number | undefined>,
  fhsaCumulativeByAccount: Record<string, number>,
): {
  allocated: Record<string, number>;
  totalAllocated: number;
  rrspFhsaDeduction: number;
} {
  const allocated: Record<string, number> = {};
  let remaining = surplus;
  let totalAllocated = 0;
  let rrspFhsaDeduction = 0;

  for (const accountId of surplusPriority) {
    if (remaining <= 0) {
      break;
    }
    const account = accountById.get(accountId);
    if (!account) {
      continue;
    }
    const maxAllowed = getMaxAccountContribution(
      account,
      year,
      limitsRules,
      remainingRoomByAccount,
      fhsaCumulativeByAccount,
    );
    const alreadyAllocated = allocated[accountId] ?? 0;
    const roomLeft = Math.max(0, maxAllowed - alreadyAllocated);
    const contrib = Math.min(remaining, roomLeft);

    if (contrib > 0) {
      allocated[accountId] = alreadyAllocated + contrib;
      remaining -= contrib;
      totalAllocated += contrib;
      if (account.type === "RRSP" || account.type === "FHSA") {
        rrspFhsaDeduction += contrib;
      }
    }
  }

  return { allocated, totalAllocated, rrspFhsaDeduction };
}

/** Run a deterministic annual financial projection for a validated plan. */
export function projectPlan(
  planInput: PlanInput,
  options: ProjectPlanOptions = {},
): ProjectionResult {
  return runProjectionInternal(planInput, options);
}

/**
 * Shared projection runner used by both deterministic `projectPlan` and
 * `runMonteCarlo` (which supplies per-year stochastic return/inflation overrides).
 */
export function runProjectionInternal(
  planInput: PlanInput,
  options: ProjectPlanOptions = {},
  stochastic?: StochasticPathOverrides,
): ProjectionResult {
  const plan = parsePlan(planInput);
  assertProviderRequirements(plan, options);

  const endYear = plan.person.birthYear + plan.person.endAge;
  const retirementYear = plan.person.birthYear + plan.person.retirementAge;
  const flatTaxRate = plan.assumptions.flatTaxRate ?? 0;

  const accountById = new Map<string, Account>(plan.accounts.map((a) => [a.id, a]));
  let balances: Record<string, number> = {};
  const remainingRoomByAccount: Record<string, number | undefined> = {};
  const fhsaCumulativeByAccount: Record<string, number> = {};
  for (const account of plan.accounts) {
    balances[account.id] = account.openingBalance;
    remainingRoomByAccount[account.id] = account.remainingRoom;
    fhsaCumulativeByAccount[account.id] = 0;
  }

  const activeExpenses: Expense[] = [...plan.expenses];
  const endedExpenseIds = new Set<string>();
  const mortgages: ActiveMortgage[] = [];
  let homeValue = 0;

  const rows: YearRow[] = [];
  const warnings: Warning[] = [];
  let unfundedWarningEmitted = false;
  let cumulativeStochasticDeflator = 1;
  let prevEmploymentIncome = 0;

  for (let year = plan.startYear; year <= endYear; year++) {
    const yearIndex = year - plan.startYear;
    const age = year - plan.person.birthYear;
    const yearsFromBase = year - plan.assumptions.baseYear;
    const yearReturns = stochastic?.accountReturnsByYear[yearIndex];
    const yearInflation = stochastic?.inflationByYear?.[yearIndex];
    if (yearInflation !== undefined && yearIndex > 0) {
      cumulativeStochasticDeflator *= 1 + yearInflation;
    }

    const limitsRules = tryResolveLimits(options.taxRules, year);
    if (year > plan.startYear && limitsRules) {
      for (const account of plan.accounts) {
        const currentRoom = remainingRoomByAccount[account.id];
        if (currentRoom === undefined) {
          continue;
        }
        if (account.type === "TFSA" && limitsRules.values["tfsaAnnual"] !== undefined) {
          remainingRoomByAccount[account.id] = currentRoom + limitsRules.values["tfsaAnnual"];
        } else if (account.type === "FHSA" && limitsRules.values["fhsaAnnual"] !== undefined) {
          remainingRoomByAccount[account.id] = currentRoom + limitsRules.values["fhsaAnnual"];
        } else if (
          account.type === "RRSP" &&
          limitsRules.values["rrspRate"] !== undefined &&
          limitsRules.values["rrspMax"] !== undefined
        ) {
          const earnedRoom = Math.min(
            limitsRules.values["rrspMax"],
            limitsRules.values["rrspRate"] * prevEmploymentIncome,
          );
          remainingRoomByAccount[account.id] = currentRoom + earnedRoom;
        }
      }
    }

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
        plan.person.province,
        options.taxRules,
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
    let employmentIncome = 0;
    for (const stream of plan.income) {
      if (isIncomeActive(stream, year, retirementYear)) {
        const streamNominal =
          stream.annualAmountToday * Math.pow(1 + stream.growthRate, yearsFromBase);
        income += streamNominal;
        if (stream.taxTreatment === "employment") {
          employmentIncome += streamNominal;
        }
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

    // Step 5 & 6: Tax and Net Cash Flow (with Canadian RRSP/FHSA contribution deduction)
    let tax = 0;
    let taxDataStatus: "final" | "projected" = "final";
    let taxYearUsedByJurisdiction: Record<string, number> = {};
    let taxDataStatusByJurisdiction: Record<string, "final" | "projected"> = {};
    let netCashFlow = 0;
    let precomputedSurplusAllocation:
      | ReturnType<typeof allocateSurplusWaterfall>
      | undefined;

    if (plan.assumptions.taxMode === "canadian") {
      const taxRules = options.taxRules;
      if (!taxRules) {
        throw new ValidationError('taxRules provider is required when taxMode is "canadian"');
      }
      const computed0 = computeCanadianYearTax(income, plan.person.province, year, taxRules);
      tax = computed0.tax;
      taxDataStatus = computed0.taxDataStatus;
      taxYearUsedByJurisdiction = computed0.taxYearUsedByJurisdiction;
      taxDataStatusByJurisdiction = computed0.taxDataStatusByJurisdiction;
      netCashFlow = income - tax - totalExpenses - debtService;

      if (netCashFlow > 0) {
        const pass1 = allocateSurplusWaterfall(
          netCashFlow,
          year,
          plan.cashFlow.surplusPriority,
          accountById,
          limitsRules,
          remainingRoomByAccount,
          fhsaCumulativeByAccount,
        );
        if (pass1.rrspFhsaDeduction > 0) {
          const taxableAfterDeduction = Math.max(0, income - pass1.rrspFhsaDeduction);
          const computed1 = computeCanadianYearTax(
            taxableAfterDeduction,
            plan.person.province,
            year,
            taxRules,
          );
          tax = computed1.tax;
          netCashFlow = income - tax - totalExpenses - debtService;
          precomputedSurplusAllocation = allocateSurplusWaterfall(
            netCashFlow,
            year,
            plan.cashFlow.surplusPriority,
            accountById,
            limitsRules,
            remainingRoomByAccount,
            fhsaCumulativeByAccount,
          );
        } else {
          precomputedSurplusAllocation = pass1;
        }
      }
    } else {
      tax = income > 0 ? flatTaxRate * income : 0;
      netCashFlow = income - tax - totalExpenses - debtService;
    }

    // Step 8: Growth on opening balances (after start-of-year events) before year-end flows
    const closingBalances: Record<string, number> = {};
    const contributions: Record<string, number> = {};
    const withdrawals: Record<string, number> = {};
    let totalWithdrawals = 0;

    for (const account of plan.accounts) {
      const accountReturn = yearReturns?.[account.id] ?? account.expectedReturn;
      closingBalances[account.id] = (balances[account.id] ?? 0) * (1 + accountReturn);
      contributions[account.id] = 0;
      const startDraw = openingDraws[account.id] ?? 0;
      withdrawals[account.id] = startDraw;
      totalWithdrawals += startDraw;
    }

    let totalContributions = 0;
    let unfundedShortfall = 0;

    // Step 7: Year-end surplus / shortfall allocation
    if (netCashFlow > 0) {
      const allocation =
        precomputedSurplusAllocation ??
        allocateSurplusWaterfall(
          netCashFlow,
          year,
          plan.cashFlow.surplusPriority,
          accountById,
          limitsRules,
          remainingRoomByAccount,
          fhsaCumulativeByAccount,
        );

      for (const [accountId, contrib] of Object.entries(allocation.allocated)) {
        closingBalances[accountId] = (closingBalances[accountId] ?? 0) + contrib;
        contributions[accountId] = (contributions[accountId] ?? 0) + contrib;
        if (remainingRoomByAccount[accountId] !== undefined) {
          remainingRoomByAccount[accountId] = Math.max(
            0,
            (remainingRoomByAccount[accountId] ?? 0) - contrib,
          );
        }
        const acct = accountById.get(accountId);
        if (acct?.type === "FHSA") {
          fhsaCumulativeByAccount[accountId] =
            (fhsaCumulativeByAccount[accountId] ?? 0) + contrib;
        }
      }
      totalContributions = allocation.totalAllocated;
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
    prevEmploymentIncome = employmentIncome;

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

    const deflator =
      stochastic?.inflationByYear !== undefined
        ? cumulativeStochasticDeflator
        : Math.pow(1 + plan.assumptions.inflation, yearsFromBase);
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
      taxDataStatus,
      taxYearUsedByJurisdiction,
      taxDataStatusByJurisdiction,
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
