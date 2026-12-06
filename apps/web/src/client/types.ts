import type {
  Account,
  Expense,
  HomePurchaseEvent,
  IncomeStream,
  Plan,
  PlanInput,
  ProjectionDiff,
  ProjectionResult,
  Warning,
  YearRow,
} from "@tamarack/engine";

export type {
  Account,
  Expense,
  HomePurchaseEvent,
  IncomeStream,
  Plan,
  PlanInput,
  ProjectionDiff,
  ProjectionResult,
  Warning,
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
