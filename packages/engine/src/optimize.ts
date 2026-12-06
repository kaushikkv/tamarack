import { z } from "zod";
import { ValidationError } from "./errors.js";
import {
  computeCanadianYearTax,
  ENGINE_VERSION,
  projectPlan,
  type ProjectPlanOptions,
} from "./projection.js";
import { PlanSchema, type AccountType, type Plan, type PlanInput } from "./schema.js";

export const WithdrawalStrategySchema = z.enum([
  "default",
  "rrspMeltdown",
  "tfsaLast",
  "deferCppOas",
]);

export type WithdrawalStrategy = z.infer<typeof WithdrawalStrategySchema>;

export const ALL_WITHDRAWAL_STRATEGIES: ReadonlyArray<WithdrawalStrategy> = [
  "default",
  "rrspMeltdown",
  "tfsaLast",
  "deferCppOas",
];

export interface WithdrawalStrategyComparison {
  strategy: WithdrawalStrategy;
  label: string;
  description: string;
  lifetimeTax: number;
  finalNetWorth: number;
  afterTaxEstateValue: number;
  firstUnfundedShortfallYear: number | null;
  shortfallPriorityUsed: string[];
}

export interface WithdrawalOptimizationResult {
  comparisons: WithdrawalStrategyComparison[];
  bestByAfterTaxEstate: WithdrawalStrategy;
  bestByLifetimeTax: WithdrawalStrategy;
  meta: {
    engineVersion: string;
  };
}

const RRSP_MELTDOWN_ORDER: ReadonlyArray<AccountType> = [
  "RRSP",
  "nonRegistered",
  "savings",
  "chequing",
  "FHSA",
  "TFSA",
];

const TFSA_LAST_ORDER: ReadonlyArray<AccountType> = [
  "nonRegistered",
  "savings",
  "chequing",
  "RRSP",
  "FHSA",
  "TFSA",
];

function orderAccountsByType(
  plan: Plan,
  preferredTypes: ReadonlyArray<AccountType>,
): string[] {
  const rank = new Map<AccountType, number>();
  preferredTypes.forEach((t, idx) => rank.set(t, idx));
  return [...plan.accounts]
    .sort((a, b) => (rank.get(a.type) ?? 99) - (rank.get(b.type) ?? 99))
    .map((a) => a.id);
}

function buildStrategyPlan(plan: Plan, strategy: WithdrawalStrategy): {
  patchedPlan: Plan;
  label: string;
  description: string;
} {
  const cloned: Plan = structuredClone(plan);

  switch (strategy) {
    case "default":
      return {
        patchedPlan: cloned,
        label: "Plan Default",
        description: "Uses the plan's configured shortfall priority and CPP/OAS start ages.",
      };
    case "rrspMeltdown":
      cloned.cashFlow.shortfallPriority = orderAccountsByType(cloned, RRSP_MELTDOWN_ORDER);
      return {
        patchedPlan: cloned,
        label: "RRSP Meltdown",
        description:
          "Draws RRSP/taxable accounts first before TFSA to reduce terminal RRSP tax exposure.",
      };
    case "tfsaLast":
      cloned.cashFlow.shortfallPriority = orderAccountsByType(cloned, TFSA_LAST_ORDER);
      return {
        patchedPlan: cloned,
        label: "TFSA Last",
        description:
          "Draws non-registered and cash accounts first, preserving tax-free TFSA compounding last.",
      };
    case "deferCppOas":
      cloned.person.cpp = { ...cloned.person.cpp, startAge: 70 };
      cloned.person.oas = { ...cloned.person.oas, startAge: 70 };
      cloned.cashFlow.shortfallPriority = orderAccountsByType(cloned, TFSA_LAST_ORDER);
      return {
        patchedPlan: cloned,
        label: "Defer CPP/OAS to 70",
        description:
          "Defers CPP and OAS start ages to 70 while preserving TFSA last in shortfall order.",
      };
  }
}

function estimateTerminalTax(
  plan: Plan,
  lastAccountBalances: Record<string, number>,
  endYear: number,
  options: ProjectPlanOptions,
): number {
  let rrspEndingBalance = 0;
  for (const account of plan.accounts) {
    if (account.type === "RRSP") {
      rrspEndingBalance += lastAccountBalances[account.id] ?? 0;
    }
  }
  if (rrspEndingBalance <= 0) {
    return 0;
  }

  if (plan.assumptions.taxMode === "canadian" && options.taxRules) {
    return computeCanadianYearTax(
      rrspEndingBalance,
      plan.person.province,
      endYear,
      options.taxRules,
    ).tax;
  }
  const flatRate = plan.assumptions.flatTaxRate ?? 0;
  return rrspEndingBalance * flatRate;
}

/**
 * Compare withdrawal-order strategies deterministically by lifetime tax,
 * final net worth, estimated after-tax estate value, and first shortfall year.
 * Never mutates the input plan.
 */
export function compareWithdrawalStrategies(
  planInput: PlanInput,
  strategies: ReadonlyArray<WithdrawalStrategy> = ALL_WITHDRAWAL_STRATEGIES,
  options: ProjectPlanOptions = {},
): WithdrawalOptimizationResult {
  const parsedPlan = PlanSchema.safeParse(planInput);
  if (!parsedPlan.success) {
    const issues = parsedPlan.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new ValidationError("Invalid plan input", issues);
  }
  const basePlan = parsedPlan.data;

  const parsedStrategies = z.array(WithdrawalStrategySchema).min(1).safeParse(strategies);
  if (!parsedStrategies.success) {
    throw new ValidationError("Invalid withdrawal strategies list");
  }

  const comparisons: WithdrawalStrategyComparison[] = [];

  for (const strategy of parsedStrategies.data) {
    const { patchedPlan, label, description } = buildStrategyPlan(basePlan, strategy);
    const result = projectPlan(patchedPlan, options);
    const lastRow = result.rows[result.rows.length - 1];
    if (!lastRow) {
      throw new ValidationError("Projection returned no rows");
    }

    let lifetimeTax = 0;
    let firstUnfundedShortfallYear: number | null = null;
    for (const row of result.rows) {
      lifetimeTax += row.tax;
      if (firstUnfundedShortfallYear === null && row.unfundedShortfall > 0) {
        firstUnfundedShortfallYear = row.year;
      }
    }

    const terminalTax = estimateTerminalTax(
      patchedPlan,
      lastRow.accountBalances,
      lastRow.year,
      options,
    );
    const afterTaxEstateValue = lastRow.netWorth - terminalTax;

    comparisons.push({
      strategy,
      label,
      description,
      lifetimeTax,
      finalNetWorth: lastRow.netWorth,
      afterTaxEstateValue,
      firstUnfundedShortfallYear,
      shortfallPriorityUsed: [...patchedPlan.cashFlow.shortfallPriority],
    });
  }

  const bestEstate = [...comparisons].sort(
    (a, b) => b.afterTaxEstateValue - a.afterTaxEstateValue,
  )[0];
  const bestTax = [...comparisons].sort((a, b) => a.lifetimeTax - b.lifetimeTax)[0];

  return {
    comparisons,
    bestByAfterTaxEstate: bestEstate?.strategy ?? parsedStrategies.data[0] ?? "default",
    bestByLifetimeTax: bestTax?.strategy ?? parsedStrategies.data[0] ?? "default",
    meta: {
      engineVersion: ENGINE_VERSION,
    },
  };
}
