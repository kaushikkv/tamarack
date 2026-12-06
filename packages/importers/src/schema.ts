import { z } from "zod";
import { ImporterValidationError } from "./errors.js";

export const ImportFormatSchema = z.enum(["csv", "ofx"]);
export type ImportFormat = z.infer<typeof ImportFormatSchema>;

export const ImportAccountTypeSchema = z.enum([
  "chequing",
  "savings",
  "TFSA",
  "RRSP",
  "FHSA",
  "nonRegistered",
  "creditCard",
]);
export type ImportAccountType = z.infer<typeof ImportAccountTypeSchema>;

export const DateFormatSchema = z.enum([
  "YYYY-MM-DD",
  "MM/DD/YYYY",
  "DD/MM/YYYY",
  "YYYY/MM/DD",
  "YYYYMMDD",
]);
export type DateFormat = z.infer<typeof DateFormatSchema>;

export const AmountConventionSchema = z.enum(["signed", "debitCredit"]);
export type AmountConvention = z.infer<typeof AmountConventionSchema>;

export const DetectionRuleSchema = z
  .object({
    pattern: z.string().min(1),
    matchType: z.enum(["contains", "regex"]).default("contains"),
  })
  .superRefine((rule, ctx) => {
    if (rule.matchType === "regex") {
      try {
        new RegExp(rule.pattern, "i");
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pattern"],
          message: `Invalid regular expression: ${rule.pattern}`,
        });
      }
    }
  });

export type DetectionRule = z.output<typeof DetectionRuleSchema>;
export type DetectionRuleInput = z.input<typeof DetectionRuleSchema>;

export const ColumnMappingSchema = z.object({
  date: z.string().min(1),
  description: z.string().min(1),
  amount: z.string().min(1).optional(),
  debit: z.string().min(1).optional(),
  credit: z.string().min(1).optional(),
  balance: z.string().min(1).optional(),
});

export type ColumnMapping = z.output<typeof ColumnMappingSchema>;
export type ColumnMappingInput = z.input<typeof ColumnMappingSchema>;

export const CsvOptionsSchema = z.object({
  delimiter: z.string().length(1).default(","),
  skipLeadingRows: z.number().int().min(0).default(0),
});

export type CsvOptions = z.output<typeof CsvOptionsSchema>;
export type CsvOptionsInput = z.input<typeof CsvOptionsSchema>;

export const InstitutionProfileSchema = z
  .object({
    id: z.string().min(1),
    version: z.number().int().min(1).default(1),
    institutionName: z.string().min(1),
    format: ImportFormatSchema,
    accountType: ImportAccountTypeSchema,
    dateFormat: DateFormatSchema,
    amountConvention: AmountConventionSchema,
    invertSign: z.boolean().default(false),
    columnMapping: ColumnMappingSchema,
    csvOptions: CsvOptionsSchema.optional(),
    transferRules: z.array(DetectionRuleSchema).default([]),
    dividendRules: z.array(DetectionRuleSchema).default([]),
  })
  .superRefine((profile, ctx) => {
    if (profile.format === "csv") {
      if (profile.amountConvention === "signed" && !profile.columnMapping.amount) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["columnMapping", "amount"],
          message: "CSV profile with signed amountConvention requires columnMapping.amount",
        });
      }
      if (profile.amountConvention === "debitCredit") {
        if (!profile.columnMapping.debit) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["columnMapping", "debit"],
            message: "CSV profile with debitCredit amountConvention requires columnMapping.debit",
          });
        }
        if (!profile.columnMapping.credit) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["columnMapping", "credit"],
            message: "CSV profile with debitCredit amountConvention requires columnMapping.credit",
          });
        }
      }
    }
  });

export type InstitutionProfile = z.output<typeof InstitutionProfileSchema>;
export type InstitutionProfileInput = z.input<typeof InstitutionProfileSchema>;

export const CategorizationRuleSchema = z
  .object({
    id: z.string().min(1),
    pattern: z.string().min(1),
    matchType: z.enum(["keyword", "regex"]).default("keyword"),
    category: z.string().min(1),
    priority: z.number().int().default(0),
    source: z.enum(["user", "llm", "system"]).default("user"),
  })
  .superRefine((rule, ctx) => {
    if (rule.matchType === "regex") {
      try {
        new RegExp(rule.pattern, "i");
      } catch {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["pattern"],
          message: `Invalid regular expression: ${rule.pattern}`,
        });
      }
    }
  });

export type CategorizationRule = z.output<typeof CategorizationRuleSchema>;
export type CategorizationRuleInput = z.input<typeof CategorizationRuleSchema>;

export function validateProfile(input: unknown): InstitutionProfile {
  const parsed = InstitutionProfileSchema.safeParse(input);
  if (!parsed.success) {
    throw new ImporterValidationError(
      "Invalid institution profile",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    );
  }
  return parsed.data;
}

export function validateCategorizationRule(input: unknown): CategorizationRule {
  const parsed = CategorizationRuleSchema.safeParse(input);
  if (!parsed.success) {
    throw new ImporterValidationError(
      "Invalid categorization rule",
      parsed.error.issues.map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    );
  }
  return parsed.data;
}
