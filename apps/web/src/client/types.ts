import type {
  Account,
  Expense,
  HomePurchaseEvent,
  IncomeStream,
  MonteCarloOptionsInput,
  MonteCarloResult,
  MonteCarloYearBand,
  Plan,
  PlanInput,
  ProjectionDiff,
  ProjectionResult,
  Warning,
  WithdrawalOptimizationResult,
  WithdrawalStrategy,
  WithdrawalStrategyComparison,
  YearRow,
} from "@tamarack/engine";
import type {
  CategorizationRule,
  ImportFormat,
  InstitutionProfile,
  InstitutionProfileInput,
  LlmCategorySuggestion,
  ReconciliationResult,
  ReconciliationStatus,
  RedactedSample,
  TransactionKind,
} from "@tamarack/importers";

export type {
  Account,
  CategorizationRule,
  Expense,
  HomePurchaseEvent,
  ImportFormat,
  IncomeStream,
  InstitutionProfile,
  InstitutionProfileInput,
  LlmCategorySuggestion,
  MonteCarloOptionsInput,
  MonteCarloResult,
  MonteCarloYearBand,
  Plan,
  PlanInput,
  ProjectionDiff,
  ProjectionResult,
  ReconciliationResult,
  ReconciliationStatus,
  RedactedSample,
  TransactionKind,
  Warning,
  WithdrawalOptimizationResult,
  WithdrawalStrategy,
  WithdrawalStrategyComparison,
  YearRow,
};

export interface StoredPlan {
  id: string;
  name: string;
  plan: Plan;
  createdAt: string;
  updatedAt: string;
}

export interface StoredScenario {
  id: string;
  basePlanId: string;
  name: string;
  overrides: unknown;
  createdAt: string;
  updatedAt: string;
}

export interface TaxDataWarning {
  code: string;
  jurisdiction: string;
  year: number;
  field: string;
  previousValue: number;
  currentValue: number;
  message: string;
}

export interface ProjectResponse {
  result: ProjectionResult;
  taxDataWarnings: TaxDataWarning[];
  includeDrafts: boolean;
}

export interface CompareResponse {
  base: ProjectionResult;
  scenarios: Record<string, ProjectionResult>;
  diffs: Record<string, ProjectionDiff>;
  taxDataWarnings: TaxDataWarning[];
  includeDrafts: boolean;
}

export interface StoredImportProfile {
  id: string;
  version: number;
  institutionName: string;
  format: ImportFormat;
  accountType: InstitutionProfile["accountType"];
  profile: InstitutionProfile;
  filePath: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StoredImportBatch {
  id: string;
  profileId: string;
  profileVersion: number;
  accountId: string;
  fileName: string;
  rawFilePath: string;
  reconciliationStatus: ReconciliationStatus;
  openingCents: number | null;
  closingCents: number | null;
  importedCount: number;
  duplicateCount: number;
  importedAt: string;
}

export interface StoredTransaction {
  id: string;
  batchId: string;
  accountId: string;
  date: string;
  amountCents: number;
  description: string;
  normalizedDescription: string;
  hash: string;
  category: string;
  categoryOverridden: boolean;
  kind: TransactionKind;
  sourceRowIndex: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredCategorizationRule {
  id: string;
  rule: CategorizationRule;
  createdAt: string;
  updatedAt: string;
}

export interface RedactPreviewResponse {
  redactedSample: RedactedSample;
  redactedPromptPreview: string;
}

export interface ProposeProfileResponse {
  profile: InstitutionProfile;
  redactedSample: RedactedSample;
  redactedPromptPreview: string;
}

export interface PreviewExecutionRow {
  date: string;
  amountCents: number;
  description: string;
  normalizedDescription: string;
  sourceRowIndex: number;
  kind: TransactionKind;
  hash: string;
  isDuplicate: boolean;
  category: string;
}

export interface PreviewExecutionResponse {
  reconciliation: ReconciliationResult;
  extractedBalances: { openingCents?: number; closingCents?: number } | null;
  rows: PreviewExecutionRow[];
  newCount: number;
  duplicateCount: number;
}

export interface ExecuteImportResponse {
  batch: StoredImportBatch;
  reconciliation: ReconciliationResult;
  importedCount: number;
  duplicateCount: number;
  transactions: StoredTransaction[];
}

export interface CategorizeLlmResponse {
  suggestions: LlmCategorySuggestion[];
  redactedDescriptions: string[];
  redactedPromptPreview: string;
  savedRules: StoredCategorizationRule[];
}

export interface MonteCarloResponse {
  result: MonteCarloResult;
  taxDataWarnings: TaxDataWarning[];
  taxDataVersions: Record<string, string>;
  includeDrafts: boolean;
}

export interface OptimizeWithdrawalsResponse {
  result: WithdrawalOptimizationResult;
  taxDataWarnings: TaxDataWarning[];
  includeDrafts: boolean;
}
