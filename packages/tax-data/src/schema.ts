import { z } from "zod";
import { TaxDataValidationError } from "./errors.js";

export const IndexationStrategySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("cpi") }),
  z.object({ kind: z.literal("fixed") }),
  z.object({ kind: z.literal("wage") }),
  z.object({ kind: z.literal("round500") }),
  z.object({
    kind: z.literal("custom"),
    table: z.record(z.string(), z.number().finite()),
  }),
]);
export type IndexationStrategy = z.infer<typeof IndexationStrategySchema>;

export const BracketSchema = z.object({
  upTo: z.number().finite().positive().nullable(),
  rate: z.number().finite().min(0).max(1),
  indexation: IndexationStrategySchema.optional(),
});
export type TaxBracket = z.infer<typeof BracketSchema>;

export const BracketsArraySchema = z
  .array(BracketSchema)
  .min(1, "Brackets must not be empty")
  .superRefine((brackets, ctx) => {
    for (let i = 0; i < brackets.length; i++) {
      const current = brackets[i];
      if (!current) continue;
      const isLast = i === brackets.length - 1;

      if (isLast && current.upTo !== null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [i, "upTo"],
          message: "Last bracket must have upTo: null",
        });
      }

      if (!isLast && current.upTo === null) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [i, "upTo"],
          message: "Only the last bracket may have upTo: null",
        });
      }

      if (i > 0) {
        const previous = brackets[i - 1];
        if (!previous) continue;

        if (current.rate < previous.rate) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [i, "rate"],
            message: `Bracket rates must be non-decreasing (${current.rate} < ${previous.rate})`,
          });
        }

        if (previous.upTo !== null && current.upTo !== null && current.upTo <= previous.upTo) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [i, "upTo"],
            message: `Bracket upTo thresholds must be strictly ascending (${current.upTo} <= ${previous.upTo})`,
          });
        }
      }
    }
  });

export const IndexedValueSchema = z.object({
  amount: z.number().finite(),
  indexation: IndexationStrategySchema.optional(),
});
export type IndexedValue = z.infer<typeof IndexedValueSchema>;

export const SurtaxConfigSchema = z.object({
  threshold1: IndexedValueSchema,
  rate1: z.number().finite().min(0).max(1),
  threshold2: IndexedValueSchema,
  rate2: z.number().finite().min(0).max(1),
});
export type SurtaxConfig = z.infer<typeof SurtaxConfigSchema>;

export const HealthPremiumTierSchema = z.object({
  minIncome: z.number().finite().min(0),
  upTo: z.number().finite().positive().nullable(),
  base: z.number().finite().min(0),
  rate: z.number().finite().min(0).max(1),
  cap: z.number().finite().min(0),
  indexation: IndexationStrategySchema.optional(),
});
export type HealthPremiumTier = z.infer<typeof HealthPremiumTierSchema>;

export const VerifiedOnSchema = z.union([
  z.literal("TODO"),
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'verifiedOn must be formatted as YYYY-MM-DD or "TODO"'),
]);

export const TaxDataFileSchema = z.object({
  jurisdiction: z.string().min(1),
  year: z.number().int().min(1900).max(2200),
  status: z.enum(["final", "projected"]),
  sources: z.array(z.string().min(1)),
  verifiedOn: VerifiedOnSchema,
  _note: z.string().optional(),
  brackets: BracketsArraySchema.optional(),
  surtax: SurtaxConfigSchema.optional(),
  healthPremiumTiers: z.array(HealthPremiumTierSchema).min(1).optional(),
  landTransferTaxBrackets: BracketsArraySchema.optional(),
  values: z.record(z.string(), IndexedValueSchema).optional(),
});
export type TaxDataFile = z.infer<typeof TaxDataFileSchema>;

export interface ResolvedBracket {
  upTo: number | null;
  rate: number;
}

export interface ResolvedSurtaxConfig {
  threshold1: number;
  rate1: number;
  threshold2: number;
  rate2: number;
}

export interface ResolvedHealthPremiumTier {
  minIncome: number;
  upTo: number | null;
  base: number;
  rate: number;
  cap: number;
}

export interface ResolvedTaxRules {
  jurisdiction: string;
  year: number;
  status: "final" | "projected";
  anchorYear: number;
  brackets: ResolvedBracket[];
  surtax?: ResolvedSurtaxConfig;
  healthPremiumTiers?: ResolvedHealthPremiumTier[];
  landTransferTaxBrackets?: ResolvedBracket[];
  values: Record<string, number>;
}

export interface TaxDataWarning {
  code: "ThresholdDecreased" | "ThresholdGrowthAbove6Percent";
  jurisdiction: string;
  year: number;
  field: string;
  previousValue: number;
  currentValue: number;
  message: string;
}

export interface TaxDataRegistry {
  filesByJurisdiction: Record<string, TaxDataFile[]>;
}

export interface ParseTaxDataOptions {
  isDraft?: boolean;
  filePath?: string;
}

/** Validate raw JSON as a TaxDataFile, enforcing source and verification metadata rules. */
export function parseTaxDataFile(raw: unknown, options: ParseTaxDataOptions = {}): TaxDataFile {
  const parsed = TaxDataFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new TaxDataValidationError("Invalid tax data file", issues);
  }

  const data = parsed.data;
  const isDraft =
    options.isDraft ?? (options.filePath !== undefined && options.filePath.includes("_drafts"));

  if (!isDraft) {
    if (data.sources.length === 0) {
      throw new TaxDataValidationError("Invalid tax data file", [
        { path: "sources", message: "sources must be a non-empty array" },
      ]);
    }
    if (data.status === "final" && data.verifiedOn === "TODO") {
      throw new TaxDataValidationError("Invalid tax data file", [
        {
          path: "verifiedOn",
          message: 'status "final" cannot have verifiedOn "TODO" outside _drafts',
        },
      ]);
    }
  }

  return data;
}
