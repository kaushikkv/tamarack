export type WarningCode = "UnfundedShortfall" | "InsufficientFundsForDownPayment";

export interface Warning {
  code: WarningCode;
  year: number;
  message: string;
  amount?: number;
}

export interface RealYearValues {
  income: number;
  tax: number;
  expensesByCategory: Record<string, number>;
  totalExpenses: number;
  debtService: number;
  interestPaid: number;
  principalPaid: number;
  contributions: Record<string, number>;
  totalContributions: number;
  withdrawals: Record<string, number>;
  totalWithdrawals: number;
  unfundedShortfall: number;
  accountBalances: Record<string, number>;
  mortgageBalance: number;
  homeValue: number;
  netWorth: number;
}

export interface YearRow {
  year: number;
  age: number;
  income: number;
  tax: number;
  expensesByCategory: Record<string, number>;
  totalExpenses: number;
  debtService: number;
  interestPaid: number;
  principalPaid: number;
  contributions: Record<string, number>;
  totalContributions: number;
  withdrawals: Record<string, number>;
  totalWithdrawals: number;
  unfundedShortfall: number;
  accountBalances: Record<string, number>;
  mortgageBalance: number;
  homeValue: number;
  netWorth: number;
  taxYearUsed: number;
  taxDataStatus: "final" | "projected";
  taxYearUsedByJurisdiction: Record<string, number>;
  taxDataStatusByJurisdiction: Record<string, "final" | "projected">;
  real: RealYearValues;
}

export interface ProjectionMeta {
  engineVersion: string;
  taxDataVersions: Record<string, string>;
}

export interface ProjectionResult {
  rows: YearRow[];
  warnings: Warning[];
  meta: ProjectionMeta;
}
