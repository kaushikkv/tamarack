import { ValidationError } from "./errors.js";

/**
 * Deterministic 32-bit PRNG (Mulberry32).
 * Returns uniform floats in [0, 1) without calling Math.random().
 */
export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Box-Muller transform producing a standard normal variate Z ~ N(0, 1).
 * Clamps u1 away from 0 to avoid ln(0).
 */
export function sampleStandardNormal(rng: () => number): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

/**
 * Sample an annual lognormal return with arithmetic mean `expectedReturn`
 * and standard deviation `volatility`.
 *
 * When `volatility === 0`, returns `expectedReturn` directly with zero floating-point drift.
 * Otherwise parameterizes log-space sigma_ln = sqrt(ln(1 + (sigma / (1 + mu))^2))
 * so that E[1 + r] = 1 + mu and Std[1 + r] = sigma:
 *   r = exp((ln(1 + mu) - 0.5 * sigma_ln^2) + sigma_ln * Z) - 1
 */
export function sampleLognormalReturn(
  expectedReturn: number,
  volatility: number,
  z: number,
): number {
  if (volatility < 0 || !Number.isFinite(volatility)) {
    throw new ValidationError(`Volatility must be a finite non-negative number, got ${volatility}`);
  }
  if (volatility === 0) {
    return expectedReturn;
  }

  const meanFactor = 1 + expectedReturn;
  if (meanFactor <= 0 || !Number.isFinite(meanFactor)) {
    throw new ValidationError(
      `Expected return must satisfy 1 + expectedReturn > 0 for lognormal sampling, got ${expectedReturn}`,
    );
  }

  const ratio = volatility / meanFactor;
  const sigmaLnSq = Math.log(1 + ratio * ratio);
  const sigmaLn = Math.sqrt(sigmaLnSq);
  const muLn = Math.log(meanFactor) - 0.5 * sigmaLnSq;
  return Math.exp(muLn + sigmaLn * z) - 1;
}

/**
 * Sample an annual inflation rate around `baseInflation`.
 * Returns `baseInflation` directly when `inflationVolatility === 0`.
 */
export function sampleAnnualInflation(
  baseInflation: number,
  inflationVolatility: number,
  z: number,
): number {
  if (inflationVolatility < 0 || !Number.isFinite(inflationVolatility)) {
    throw new ValidationError(
      `Inflation volatility must be a finite non-negative number, got ${inflationVolatility}`,
    );
  }
  if (inflationVolatility === 0) {
    return baseInflation;
  }
  return Math.max(-0.5, baseInflation + inflationVolatility * z);
}
