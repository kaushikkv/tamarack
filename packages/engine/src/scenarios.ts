import { ValidationError } from "./errors.js";
import { projectPlan, type ProjectPlanOptions } from "./projection.js";
import { PlanSchema, ScenarioSchema, type Plan, type PlanInput, type Scenario } from "./schema.js";
import type { ProjectionResult, YearRow } from "./types.js";

export interface MetricDiff {
  a: number;
  b: number;
  delta: number;
}

export interface NullableMetricDiff {
  a: number | null;
  b: number | null;
  delta: number | null;
}

export interface DiffYearRow {
  year: number;
  netWorth: MetricDiff;
  income: MetricDiff;
  tax: MetricDiff;
  expenses: MetricDiff;
  totalAccountBalance: MetricDiff;
  mortgageBalance: MetricDiff;
}

export interface ProjectionDiffSummary {
  netWorthAtRetirement: MetricDiff;
  netWorthAtEnd: MetricDiff;
  lifetimeTax: MetricDiff;
  firstUnfundedShortfallYear: NullableMetricDiff;
}

export interface ProjectionDiff {
  rows: DiffYearRow[];
  summary: ProjectionDiffSummary;
}

export interface ScenarioRunResult {
  base: ProjectionResult;
  scenarios: Record<string, ProjectionResult>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function cloneValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => cloneValue(item));
  }
  if (isPlainObject(value)) {
    const copy: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value)) {
      copy[key] = cloneValue(entry);
    }
    return copy;
  }
  return value;
}

/**
 * RFC 7386 JSON Merge Patch:
 * - plain objects merge recursively
 * - null deletes the target key
 * - arrays and primitives replace wholesale
 */
function applyMergePatch(target: unknown, patch: unknown): unknown {
  if (!isPlainObject(patch)) {
    return cloneValue(patch);
  }

  const result: Record<string, unknown> = {};
  if (isPlainObject(target)) {
    for (const [key, targetValue] of Object.entries(target)) {
      if (!Object.hasOwn(patch, key)) {
        result[key] = cloneValue(targetValue);
      }
    }
  }

  for (const [key, patchValue] of Object.entries(patch)) {
    if (patchValue !== null) {
      const targetValue = isPlainObject(target) ? target[key] : undefined;
      result[key] = applyMergePatch(targetValue, patchValue);
    }
  }

  return result;
}

/** Apply a scenario's RFC 7386 overrides to a plan without mutating inputs. */
export function applyScenario(plan: PlanInput, scenario: Scenario): Plan {
  const parsedScenario = ScenarioSchema.safeParse(scenario);
  if (!parsedScenario.success) {
    const issues = parsedScenario.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new ValidationError("Invalid scenario input", issues);
  }

  const merged =
    parsedScenario.data.overrides === undefined
      ? cloneValue(plan)
      : applyMergePatch(plan, parsedScenario.data.overrides);

  const parsedPlan = PlanSchema.safeParse(merged);
  if (!parsedPlan.success) {
    const issues = parsedPlan.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new ValidationError(
      `Invalid plan after applying scenario "${parsedScenario.data.id}"`,
      issues,
    );
  }

  return parsedPlan.data;
}

/** Run the base plan and each scenario independently without mutating inputs. */
export function runScenarios(
  basePlan: PlanInput,
  scenarios: ReadonlyArray<Scenario>,
  options: ProjectPlanOptions = {},
): ScenarioRunResult {
  const base = projectPlan(basePlan, options);
  const scenarioResults: Record<string, ProjectionResult> = {};

  for (const scenario of scenarios) {
    if (Object.hasOwn(scenarioResults, scenario.id)) {
      throw new ValidationError(`Duplicate scenario id: ${scenario.id}`, [
        { path: "scenarios", message: `Duplicate scenario id: ${scenario.id}` },
      ]);
    }
    const patchedPlan = applyScenario(basePlan, scenario);
    scenarioResults[scenario.id] = projectPlan(patchedPlan, options);
  }

  return { base, scenarios: scenarioResults };
}

function diffMetric(a: number, b: number): MetricDiff {
  return { a, b, delta: b - a };
}

function sumAccountBalances(row: YearRow): number {
  let total = 0;
  for (const balance of Object.values(row.accountBalances)) {
    total += balance;
  }
  return total;
}

function getNetWorthAtRetirement(rows: ReadonlyArray<YearRow>, retirementAge: number): number {
  const exact = rows.find((row) => row.age === retirementAge);
  if (exact) {
    return exact.netWorth;
  }
  const atOrAfter = rows.find((row) => row.age >= retirementAge);
  if (atOrAfter) {
    return atOrAfter.netWorth;
  }
  const last = rows[rows.length - 1];
  if (!last) {
    throw new ValidationError("Cannot diff empty projection");
  }
  return last.netWorth;
}

function getSummaryValues(
  result: ProjectionResult,
  retirementAge: number,
): {
  netWorthAtRetirement: number;
  netWorthAtEnd: number;
  lifetimeTax: number;
  firstUnfundedShortfallYear: number | null;
} {
  const lastRow = result.rows[result.rows.length - 1];
  if (!lastRow) {
    throw new ValidationError("Cannot diff empty projection");
  }

  let lifetimeTax = 0;
  let firstUnfundedShortfallYear: number | null = null;

  for (const row of result.rows) {
    lifetimeTax += row.tax;
    if (firstUnfundedShortfallYear === null && row.unfundedShortfall > 0) {
      firstUnfundedShortfallYear = row.year;
    }
  }

  return {
    netWorthAtRetirement: getNetWorthAtRetirement(result.rows, retirementAge),
    netWorthAtEnd: lastRow.netWorth,
    lifetimeTax,
    firstUnfundedShortfallYear,
  };
}

/** Compare two projections year-by-year and summarize key lifetime deltas (`b - a`). */
export function diffProjections(
  a: ProjectionResult,
  b: ProjectionResult,
  retirementAge = 65,
): ProjectionDiff {
  if (a.rows.length !== b.rows.length) {
    throw new ValidationError("Cannot diff projections with different row counts");
  }

  const bByYear = new Map<number, YearRow>();
  for (const row of b.rows) {
    bByYear.set(row.year, row);
  }

  const rows: DiffYearRow[] = [];
  for (const rowA of a.rows) {
    const rowB = bByYear.get(rowA.year);
    if (!rowB) {
      throw new ValidationError(`Year ${rowA.year} missing from comparison projection`);
    }

    rows.push({
      year: rowA.year,
      netWorth: diffMetric(rowA.netWorth, rowB.netWorth),
      income: diffMetric(rowA.income, rowB.income),
      tax: diffMetric(rowA.tax, rowB.tax),
      expenses: diffMetric(rowA.totalExpenses, rowB.totalExpenses),
      totalAccountBalance: diffMetric(sumAccountBalances(rowA), sumAccountBalances(rowB)),
      mortgageBalance: diffMetric(rowA.mortgageBalance, rowB.mortgageBalance),
    });
  }

  const sumA = getSummaryValues(a, retirementAge);
  const sumB = getSummaryValues(b, retirementAge);

  return {
    rows,
    summary: {
      netWorthAtRetirement: diffMetric(sumA.netWorthAtRetirement, sumB.netWorthAtRetirement),
      netWorthAtEnd: diffMetric(sumA.netWorthAtEnd, sumB.netWorthAtEnd),
      lifetimeTax: diffMetric(sumA.lifetimeTax, sumB.lifetimeTax),
      firstUnfundedShortfallYear: {
        a: sumA.firstUnfundedShortfallYear,
        b: sumB.firstUnfundedShortfallYear,
        delta:
          sumA.firstUnfundedShortfallYear !== null && sumB.firstUnfundedShortfallYear !== null
            ? sumB.firstUnfundedShortfallYear - sumA.firstUnfundedShortfallYear
            : null,
      },
    },
  };
}
