export interface ValidationIssue {
  path: string;
  message: string;
}

export class ImporterValidationError extends Error {
  readonly issues: ReadonlyArray<ValidationIssue>;

  constructor(message: string, issues: ReadonlyArray<ValidationIssue> = []) {
    super(message);
    this.name = "ImporterValidationError";
    this.issues = issues;
  }
}

export class ImporterParseError extends Error {
  readonly rowIndex?: number;

  constructor(message: string, rowIndex?: number) {
    super(message);
    this.name = "ImporterParseError";
    this.rowIndex = rowIndex;
  }
}

export interface ReconciliationFailureDetails {
  openingCents: number | null;
  closingCents: number | null;
  netChangeCents: number;
  expectedClosingCents: number | null;
  discrepancyCents: number | null;
}

export class ReconciliationError extends Error {
  readonly details: ReconciliationFailureDetails;

  constructor(message: string, details: ReconciliationFailureDetails) {
    super(message);
    this.name = "ReconciliationError";
    this.details = details;
  }
}

export class LlmProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmProviderError";
  }
}
