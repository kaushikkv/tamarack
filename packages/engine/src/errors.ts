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

/** Error thrown when a required tax rule or value is missing from resolved tax data. */
export class MissingTaxValueError extends Error {
  readonly field: string;
  readonly jurisdiction: string;
  readonly year: number;

  constructor(field: string, jurisdiction: string, year: number) {
    super(`Missing required tax value "${field}" in ${year}/${jurisdiction}.json`);
    this.name = "MissingTaxValueError";
    this.field = field;
    this.jurisdiction = jurisdiction;
    this.year = year;
  }
}
