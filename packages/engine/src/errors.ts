/** Error thrown when plan input fails schema or structural validation. */
export class ValidationError extends Error {
  readonly issues: ReadonlyArray<{ path: string; message: string }>;

  constructor(message: string, issues: ReadonlyArray<{ path: string; message: string }> = []) {
    super(message);
    this.name = "ValidationError";
    this.issues = issues;
  }
}

/** Error thrown when a feature scheduled for a later milestone is encountered. */
export class NotImplementedError extends Error {
  readonly feature: string;
  readonly milestone: number;

  constructor(feature: string, milestone: number) {
    super(`${feature} is not implemented yet (Milestone ${milestone})`);
    this.name = "NotImplementedError";
    this.feature = feature;
    this.milestone = milestone;
  }
}
