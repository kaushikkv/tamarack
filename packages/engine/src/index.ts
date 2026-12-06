export { MissingTaxValueError, NotImplementedError, ValidationError } from "./errors.js";
export { bracketTax, landTransferTax, ontarioHealthPremium, ontarioSurtax } from "./tax/index.js";
export {
  evaluateHomePurchase,
  type ActiveMortgage,
  type HomePurchaseOutcome,
} from "./events/home-purchase.js";
export {
  annualExpenseAmount,
  computeAnnualExpenses,
  type AnnualExpensesSummary,
} from "./expenses.js";
export {
  amortizationSchedule,
  balanceAfter,
  payment,
  periodicRate,
  type AmortizationEntry,
  type AmortizationOptions,
  type Compounding,
} from "./mortgage.js";
export { projectPlan, type ProjectPlanOptions, type TaxRulesResolver } from "./projection.js";
export {
  AccountSchema,
  AccountTypeSchema,
  AssumptionsSchema,
  CashFlowSchema,
  ClosingCostsSchema,
  CppConfigSchema,
  ExpenseSchema,
  FrequencySchema,
  HomePurchaseEventSchema,
  IncomeStreamSchema,
  LifeEventSchema,
  MortgageConfigSchema,
  OasConfigSchema,
  PersonSchema,
  PlanSchema,
  ProvinceSchema,
  type Account,
  type AccountType,
  type Assumptions,
  type Expense,
  type Frequency,
  type HomePurchaseEvent,
  type IncomeStream,
  type LifeEvent,
  type Person,
  type Plan,
  type PlanInput,
  type Province,
} from "./schema.js";
export type {
  ProjectionMeta,
  ProjectionResult,
  RealYearValues,
  Warning,
  WarningCode,
  YearRow,
} from "./types.js";
