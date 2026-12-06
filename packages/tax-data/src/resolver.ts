import { NoTaxDataError, TaxDataValidationError } from "./errors.js";
import type {
  IndexationStrategy,
  ResolvedBracket,
  ResolvedTaxRules,
  TaxDataFile,
  TaxDataRegistry,
  TaxDataWarning,
} from "./schema.js";

export interface TaxRulesProviderOptions {
  inflation: number;
  indexTaxBrackets?: boolean;
  wageGrowth?: number;
}

export interface TaxRulesProvider {
  (jurisdiction: string, year: number): ResolvedTaxRules;
  readonly warnings: ReadonlyArray<TaxDataWarning>;
  getStatus(jurisdiction: string, year: number): "final" | "projected";
}

/** Build a pure in-memory registry grouped by jurisdiction and sorted ascending by year. */
export function buildRegistry(files: ReadonlyArray<TaxDataFile>): TaxDataRegistry {
  const filesByJurisdiction: Record<string, TaxDataFile[]> = {};

  for (const file of files) {
    const list = filesByJurisdiction[file.jurisdiction] ?? [];
    if (list.some((existing) => existing.year === file.year)) {
      throw new TaxDataValidationError("Duplicate tax data file for jurisdiction and year", [
        {
          path: `${file.jurisdiction}.${file.year}`,
          message: `Duplicate tax data entry for ${file.jurisdiction} (${file.year})`,
        },
      ]);
    }
    list.push(file);
    filesByJurisdiction[file.jurisdiction] = list;
  }

  for (const list of Object.values(filesByJurisdiction)) {
    list.sort((a, b) => a.year - b.year);
  }

  return { filesByJurisdiction };
}

function checkThresholdPlausibility(
  jurisdiction: string,
  year: number,
  field: string,
  prevValue: number,
  currValue: number,
  warnings: TaxDataWarning[],
): void {
  if (currValue < prevValue) {
    warnings.push({
      code: "ThresholdDecreased",
      jurisdiction,
      year,
      field,
      previousValue: prevValue,
      currentValue: currValue,
      message: `${jurisdiction} ${year} ${field} decreased from ${prevValue} to ${currValue}`,
    });
    return;
  }

  if (prevValue > 0 && (currValue - prevValue) / prevValue > 0.06) {
    warnings.push({
      code: "ThresholdGrowthAbove6Percent",
      jurisdiction,
      year,
      field,
      previousValue: prevValue,
      currentValue: currValue,
      message: `${jurisdiction} ${year} ${field} grew by more than 6% (${prevValue} -> ${currValue})`,
    });
  }
}

function collectPlausibilityWarnings(registry: TaxDataRegistry): TaxDataWarning[] {
  const warnings: TaxDataWarning[] = [];

  for (const [jurisdiction, files] of Object.entries(registry.filesByJurisdiction)) {
    for (let i = 1; i < files.length; i++) {
      const prev = files[i - 1];
      const curr = files[i];
      if (!prev || !curr) continue;

      const prevBrackets = prev.brackets ?? [];
      const currBrackets = curr.brackets ?? [];
      const bracketCount = Math.min(prevBrackets.length, currBrackets.length);
      for (let b = 0; b < bracketCount; b++) {
        const pb = prevBrackets[b];
        const cb = currBrackets[b];
        if (!pb || !cb || pb.upTo === null || cb.upTo === null) continue;
        checkThresholdPlausibility(
          jurisdiction,
          curr.year,
          `brackets[${b}].upTo`,
          pb.upTo,
          cb.upTo,
          warnings,
        );
      }

      if (prev.values && curr.values) {
        for (const [key, currVal] of Object.entries(curr.values)) {
          const prevVal = prev.values[key];
          if (!prevVal) continue;
          checkThresholdPlausibility(
            jurisdiction,
            curr.year,
            `values.${key}`,
            prevVal.amount,
            currVal.amount,
            warnings,
          );
        }
      }
    }
  }

  return warnings;
}

function rollForwardAmount(
  anchorAmount: number,
  strategy: IndexationStrategy | undefined,
  anchorYear: number,
  targetYear: number,
  options: Required<Pick<TaxRulesProviderOptions, "inflation" | "indexTaxBrackets">> & {
    wageGrowth: number;
  },
): number {
  if (!options.indexTaxBrackets || targetYear === anchorYear) {
    return anchorAmount;
  }

  const yearsElapsed = targetYear - anchorYear;
  const effectiveStrategy = strategy ?? { kind: "cpi" };

  switch (effectiveStrategy.kind) {
    case "fixed":
      return anchorAmount;
    case "cpi":
      return Math.round(anchorAmount * Math.pow(1 + options.inflation, yearsElapsed));
    case "wage":
      return Math.round(anchorAmount * Math.pow(1 + options.wageGrowth, yearsElapsed));
    case "round500":
      return Math.round((anchorAmount * Math.pow(1 + options.inflation, yearsElapsed)) / 500) * 500;
    case "custom": {
      const override = effectiveStrategy.table[String(targetYear)];
      return override !== undefined ? override : anchorAmount;
    }
  }
}

function resolveJurisdictionYear(
  registry: TaxDataRegistry,
  jurisdiction: string,
  year: number,
  options: Required<Pick<TaxRulesProviderOptions, "inflation" | "indexTaxBrackets">> & {
    wageGrowth: number;
  },
): ResolvedTaxRules {
  const files = registry.filesByJurisdiction[jurisdiction];
  if (!files || files.length === 0) {
    throw new NoTaxDataError(jurisdiction, year);
  }

  const exact = files.find((file) => file.year === year);
  if (exact) {
    const brackets: ResolvedBracket[] = (exact.brackets ?? []).map((bracket) => ({
      upTo: bracket.upTo,
      rate: bracket.rate,
    }));
    const values: Record<string, number> = {};
    for (const [key, entry] of Object.entries(exact.values ?? {})) {
      values[key] = entry.amount;
    }
    return {
      jurisdiction,
      year,
      status: exact.status,
      anchorYear: exact.year,
      brackets,
      values,
    };
  }

  let anchor: TaxDataFile | undefined;
  for (const file of files) {
    if (file.year < year) {
      anchor = file;
    } else {
      break;
    }
  }

  if (!anchor) {
    throw new NoTaxDataError(jurisdiction, year);
  }

  const brackets: ResolvedBracket[] = (anchor.brackets ?? []).map((bracket) => ({
    upTo:
      bracket.upTo === null
        ? null
        : rollForwardAmount(bracket.upTo, bracket.indexation, anchor.year, year, options),
    rate: bracket.rate,
  }));

  const values: Record<string, number> = {};
  for (const [key, entry] of Object.entries(anchor.values ?? {})) {
    values[key] = rollForwardAmount(entry.amount, entry.indexation, anchor.year, year, options);
  }

  return {
    jurisdiction,
    year,
    status: "projected",
    anchorYear: anchor.year,
    brackets,
    values,
  };
}

/**
 * Create a pure tax-rules resolver backed by an in-memory registry.
 * Exposes plausibility `warnings` and per-jurisdiction `getStatus(jurisdiction, year)`.
 */
export function createTaxRulesProvider(
  registry: TaxDataRegistry,
  options: TaxRulesProviderOptions,
): TaxRulesProvider {
  const resolvedOptions = {
    inflation: options.inflation,
    indexTaxBrackets: options.indexTaxBrackets ?? true,
    wageGrowth: options.wageGrowth ?? options.inflation,
  };

  const warnings = Object.freeze(collectPlausibilityWarnings(registry));

  const provider = ((jurisdiction: string, year: number): ResolvedTaxRules =>
    resolveJurisdictionYear(registry, jurisdiction, year, resolvedOptions)) as TaxRulesProvider;

  Object.defineProperty(provider, "warnings", {
    value: warnings,
    enumerable: true,
    writable: false,
  });

  provider.getStatus = (jurisdiction: string, year: number): "final" | "projected" =>
    resolveJurisdictionYear(registry, jurisdiction, year, resolvedOptions).status;

  return provider;
}
