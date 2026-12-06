import { z } from "zod";

export const ProvinceSchema = z.enum(["ON"]);
export type Province = z.infer<typeof ProvinceSchema>;

export const CppConfigSchema = z.object({
  startAge: z.number().int().min(60).max(70),
  mode: z.enum(["average", "custom"]),
  annualAmountToday: z.number().finite().min(0).optional(),
});

export const OasConfigSchema = z.object({
  startAge: z.number().int().min(65).max(70),
});

export const PersonSchema = z.object({
  birthYear: z.number().int(),
  province: ProvinceSchema,
  retirementAge: z.number().int().min(0).max(120).default(65),
  endAge: z.number().int().min(0).max(120).default(95),
  cpp: CppConfigSchema.default({ startAge: 65, mode: "average" }),
  oas: OasConfigSchema.default({ startAge: 65 }),
});
export type Person = z.infer<typeof PersonSchema>;

export const AccountTypeSchema = z.enum([
  "chequing",
  "savings",
  "TFSA",
  "RRSP",
  "FHSA",
  "nonRegistered",
]);
export type AccountType = z.infer<typeof AccountTypeSchema>;

export const AccountSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  type: AccountTypeSchema,
  openingBalance: z.number().finite().min(0),
  expectedReturn: z.number().finite().min(-1),
  annualContributionLimit: z.number().finite().min(0).optional(),
  remainingRoom: z.number().finite().min(0).optional(),
  contributionEndYear: z.number().int().nullable().optional(),
});
export type Account = z.infer<typeof AccountSchema>;

export const IncomeStreamSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  annualAmountToday: z.number().finite().min(0),
  growthRate: z.number().finite().min(-1),
  startYear: z.number().int(),
  endYear: z.number().int().nullable(),
  taxTreatment: z.enum(["employment", "pension", "other"]),
});
export type IncomeStream = z.infer<typeof IncomeStreamSchema>;

export const FrequencySchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("monthly") }),
  z.object({
    kind: z.literal("annual"),
    month: z.number().int().min(1).max(12),
  }),
  z.object({
    kind: z.literal("everyNYears"),
    n: z.number().int().min(1),
    firstYear: z.number().int(),
    month: z.number().int().min(1).max(12),
  }),
]);
export type Frequency = z.infer<typeof FrequencySchema>;

export const ExpenseSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  category: z.string().min(1),
  amountToday: z.number().finite().min(0),
  frequency: FrequencySchema,
  inflationRate: z.number().finite().min(-1),
  startYear: z.number().int().optional(),
  endYear: z.number().int().nullable().optional(),
});
export type Expense = z.infer<typeof ExpenseSchema>;

export const AssumptionsSchema = z.object({
  inflation: z.number().finite().min(-0.5).default(0.02),
  baseYear: z.number().int().optional(),
  taxMode: z.enum(["flat", "canadian"]),
  flatTaxRate: z.number().finite().min(0).max(1).optional(),
  indexTaxBrackets: z.boolean().default(true),
  homeAppreciation: z.number().finite().min(-1).default(0.03),
  mortgageRate: z.number().finite().min(0).default(0.05),
});
export type Assumptions = z.infer<typeof AssumptionsSchema>;

export const MortgageConfigSchema = z.object({
  nominalRate: z.number().finite().min(0),
  amortizationYears: z.number().int().positive(),
  termYears: z.number().int().positive(),
  compounding: z.enum(["semiAnnual", "monthly"]),
});

export const ClosingCostsSchema = z.object({
  landTransferTax: z.union([z.literal("auto"), z.number().finite().min(0)]),
  other: z.number().finite().min(0),
});

export const HomePurchaseEventSchema = z.object({
  id: z.string().min(1),
  type: z.literal("homePurchase"),
  year: z.number().int(),
  closeMonth: z.literal(1),
  purchasePriceToday: z.number().finite().positive(),
  downPaymentFrom: z.array(z.string().min(1)),
  downPaymentAmount: z.union([
    z.number().finite().nonnegative(),
    z.object({ percent: z.number().finite().positive().max(1) }),
  ]),
  mortgage: MortgageConfigSchema,
  endsExpenseIds: z.array(z.string().min(1)),
  newExpenses: z.array(ExpenseSchema),
  closingCosts: ClosingCostsSchema,
});
export type HomePurchaseEvent = z.infer<typeof HomePurchaseEventSchema>;

export const LifeEventSchema = z.discriminatedUnion("type", [HomePurchaseEventSchema]);
export type LifeEvent = z.infer<typeof LifeEventSchema>;

export const CashFlowSchema = z.object({
  surplusPriority: z.array(z.string().min(1)),
  shortfallPriority: z.array(z.string().min(1)),
});

const RawPlanSchema = z.object({
  schemaVersion: z.literal(1),
  startYear: z.number().int(),
  person: PersonSchema,
  accounts: z.array(AccountSchema),
  income: z.array(IncomeStreamSchema),
  expenses: z.array(ExpenseSchema),
  events: z.array(LifeEventSchema),
  assumptions: AssumptionsSchema,
  cashFlow: CashFlowSchema,
});

export const PlanSchema = RawPlanSchema.superRefine((plan, ctx) => {
  const endYear = plan.person.birthYear + plan.person.endAge;
  if (plan.startYear > endYear) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["startYear"],
      message: `startYear (${plan.startYear}) must be <= endYear (${endYear})`,
    });
  }

  const accountIds = new Set<string>();
  for (let i = 0; i < plan.accounts.length; i++) {
    const account = plan.accounts[i];
    if (!account) continue;
    if (accountIds.has(account.id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["accounts", i, "id"],
        message: `Duplicate account id: ${account.id}`,
      });
    }
    accountIds.add(account.id);
  }

  for (let i = 0; i < plan.cashFlow.surplusPriority.length; i++) {
    const id = plan.cashFlow.surplusPriority[i];
    if (id && !accountIds.has(id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cashFlow", "surplusPriority", i],
        message: `Unknown account id in surplusPriority: ${id}`,
      });
    }
  }

  for (let i = 0; i < plan.cashFlow.shortfallPriority.length; i++) {
    const id = plan.cashFlow.shortfallPriority[i];
    if (id && !accountIds.has(id)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["cashFlow", "shortfallPriority", i],
        message: `Unknown account id in shortfallPriority: ${id}`,
      });
    }
  }

  for (let i = 0; i < plan.events.length; i++) {
    const event = plan.events[i];
    if (!event) continue;
    for (let j = 0; j < event.downPaymentFrom.length; j++) {
      const id = event.downPaymentFrom[j];
      if (id && !accountIds.has(id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["events", i, "downPaymentFrom", j],
          message: `Unknown account id in downPaymentFrom: ${id}`,
        });
      }
    }
  }
}).transform((plan) => ({
  ...plan,
  assumptions: {
    ...plan.assumptions,
    baseYear: plan.assumptions.baseYear ?? plan.startYear,
  },
}));

export type PlanInput = z.input<typeof PlanSchema>;
export type Plan = z.output<typeof PlanSchema>;

export const ScenarioSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  basePlanId: z.string().min(1),
  overrides: z.unknown(),
});
export type Scenario = z.infer<typeof ScenarioSchema>;
