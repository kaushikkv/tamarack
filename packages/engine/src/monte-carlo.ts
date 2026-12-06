import { z } from "zod";
import { ValidationError } from "./errors.js";
import {
  mulberry32,
  sampleAnnualInflation,
  sampleLognormalReturn,
  sampleStandardNormal,
} from "./prng.js";
import {
  ENGINE_VERSION,
  runProjectionInternal,
  type ProjectPlanOptions,
} from "./projection.js";
import { PlanSchema, type PlanInput } from "./schema.js";

export const MonteCarloOptionsSchema = z.object({
  paths: z.number().int().min(1).max(10_000).default(500),
  seed: z.number().int().default(42),
  accountVolatilities: z.record(z.string().min(1), z.number().finite().min(0).max(2)).default({}),
  inflationVolatility: z.number().finite().min(0).max(0.5).default(0),
  useRealDollars: z.boolean().default(false),
});

export type MonteCarloOptionsInput = z.input<typeof MonteCarloOptionsSchema>;
export type MonteCarloOptions = z.output<typeof MonteCarloOptionsSchema>;

export interface MonteCarloYearBand {
  year: number;
  age: number;
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
}

export interface MonteCarloMeta {
  seed: number;
  paths: number;
  engineVersion: string;
}

export interface MonteCarloResult {
  bands: MonteCarloYearBand[];
  successProbability: number;
  meta: MonteCarloMeta;
}

function parseMonteCarloOptions(input: MonteCarloOptionsInput): MonteCarloOptions {
  const parsed = MonteCarloOptionsSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new ValidationError("Invalid Monte Carlo options", issues);
  }
  return parsed.data;
}

function percentile(sorted: ReadonlyArray<number>, p: number): number {
  const n = sorted.length;
  if (n === 0) {
    return 0;
  }
  if (n === 1) {
    return sorted[0] ?? 0;
  }
  const index = p * (n - 1);
  const lo = Math.floor(index);
  const hi = Math.ceil(index);
  const loVal = sorted[lo] ?? 0;
  const hiVal = sorted[hi] ?? loVal;
  if (lo === hi) {
    return loVal;
  }
  const frac = index - lo;
  return loVal * (1 - frac) + hiVal * frac;
}

/**
 * Run a reproducible seeded Monte Carlo simulation over a validated Plan.
 * Reuses the yearly projection step logic with lognormal per-account annual returns
 * and optional stochastic inflation. Never uses Math.random() or I/O.
 */
export function runMonteCarlo(
  planInput: PlanInput,
  optionsInput: MonteCarloOptionsInput = {},
  projectOptions: ProjectPlanOptions = {},
): MonteCarloResult {
  const parsedPlan = PlanSchema.safeParse(planInput);
  if (!parsedPlan.success) {
    const issues = parsedPlan.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new ValidationError("Invalid plan input", issues);
  }
  const plan = parsedPlan.data;
  const options = parseMonteCarloOptions(optionsInput);

  const endYear = plan.person.birthYear + plan.person.endAge;
  const yearCount = endYear - plan.startYear + 1;
  const rng = mulberry32(options.seed);

  const netWorthByYear: number[][] = Array.from({ length: yearCount }, () => []);
  const years: number[] = [];
  const ages: number[] = [];
  for (let i = 0; i < yearCount; i++) {
    const year = plan.startYear + i;
    years.push(year);
    ages.push(year - plan.person.birthYear);
  }

  let successCount = 0;

  for (let pathIdx = 0; pathIdx < options.paths; pathIdx++) {
    const accountReturnsByYear: Array<Record<string, number>> = [];
    const inflationByYear: number[] | undefined =
      options.inflationVolatility > 0 ? [] : undefined;

    for (let yIdx = 0; yIdx < yearCount; yIdx++) {
      const yearReturns: Record<string, number> = {};
      for (const account of plan.accounts) {
        const vol = options.accountVolatilities[account.id] ?? 0;
        if (vol === 0) {
          yearReturns[account.id] = account.expectedReturn;
        } else {
          const z = sampleStandardNormal(rng);
          yearReturns[account.id] = sampleLognormalReturn(account.expectedReturn, vol, z);
        }
      }
      accountReturnsByYear.push(yearReturns);

      if (inflationByYear !== undefined) {
        const zInf = sampleStandardNormal(rng);
        inflationByYear.push(
          sampleAnnualInflation(plan.assumptions.inflation, options.inflationVolatility, zInf),
        );
      }
    }

    const result = runProjectionInternal(plan, projectOptions, {
      accountReturnsByYear,
      inflationByYear,
    });

    let pathSucceeded = true;
    for (let yIdx = 0; yIdx < result.rows.length; yIdx++) {
      const row = result.rows[yIdx];
      if (!row) continue;
      if (row.unfundedShortfall > 0) {
        pathSucceeded = false;
      }
      const value = options.useRealDollars ? row.real.netWorth : row.netWorth;
      netWorthByYear[yIdx]?.push(value);
    }
    if (pathSucceeded) {
      successCount += 1;
    }
  }

  const bands: MonteCarloYearBand[] = [];
  for (let yIdx = 0; yIdx < yearCount; yIdx++) {
    const samples = netWorthByYear[yIdx] ?? [];
    samples.sort((a, b) => a - b);
    bands.push({
      year: years[yIdx] ?? plan.startYear + yIdx,
      age: ages[yIdx] ?? 0,
      p5: percentile(samples, 0.05),
      p25: percentile(samples, 0.25),
      p50: percentile(samples, 0.5),
      p75: percentile(samples, 0.75),
      p95: percentile(samples, 0.95),
    });
  }

  return {
    bands,
    successProbability: successCount / options.paths,
    meta: {
      seed: options.seed,
      paths: options.paths,
      engineVersion: ENGINE_VERSION,
    },
  };
}
