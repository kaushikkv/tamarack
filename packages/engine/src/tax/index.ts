import type {
  ResolvedBracket,
  ResolvedHealthPremiumTier,
  ResolvedSurtaxConfig,
} from "@tamarack/tax-data";
import { MissingTaxValueError } from "../errors.js";

/** Compute progressive marginal tax across ascending tax brackets. */
export function bracketTax(income: number, brackets: ReadonlyArray<ResolvedBracket>): number {
  if (income <= 0) {
    return 0;
  }

  let tax = 0;
  let previousUpTo = 0;

  for (const bracket of brackets) {
    if (income <= previousUpTo) {
      break;
    }
    const upper = bracket.upTo === null ? income : Math.min(income, bracket.upTo);
    const slice = Math.max(0, upper - previousUpTo);
    tax += slice * bracket.rate;

    if (bracket.upTo === null) {
      break;
    }
    previousUpTo = bracket.upTo;
  }

  return tax;
}

/** Compute Ontario two-tier surtax on basic provincial tax payable. */
export function ontarioSurtax(basicTax: number, surtax: ResolvedSurtaxConfig): number {
  if (basicTax <= 0) {
    return 0;
  }
  return (
    surtax.rate1 * Math.max(0, basicTax - surtax.threshold1) +
    surtax.rate2 * Math.max(0, basicTax - surtax.threshold2)
  );
}

/** Compute Ontario Health Premium from tiered taxable-income schedule. */
export function ontarioHealthPremium(
  income: number,
  tiers: ReadonlyArray<ResolvedHealthPremiumTier>,
  context?: { jurisdiction: string; year: number },
): number {
  if (income <= 0) {
    return 0;
  }

  for (const tier of tiers) {
    const withinUpper = tier.upTo === null || income <= tier.upTo;
    if (income >= tier.minIncome && withinUpper) {
      return Math.min(tier.cap, tier.base + tier.rate * Math.max(0, income - tier.minIncome));
    }
  }

  throw new MissingTaxValueError(
    `healthPremiumTiers (uncovered income ${income})`,
    context?.jurisdiction ?? "provincial",
    context?.year ?? 0,
  );
}

/** Compute Ontario provincial land transfer tax from marginal price brackets. */
export function landTransferTax(price: number, brackets: ReadonlyArray<ResolvedBracket>): number {
  return bracketTax(price, brackets);
}
