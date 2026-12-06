/** Error thrown when no tax data anchor exists for a jurisdiction and year. */
export class NoTaxDataError extends Error {
  readonly jurisdiction: string;
  readonly year: number;

  constructor(jurisdiction: string, year: number) {
    super(`No tax data found for jurisdiction "${jurisdiction}" at or before year ${year}`);
    this.name = "NoTaxDataError";
    this.jurisdiction = jurisdiction;
    this.year = year;
  }
}

/** Error thrown when a tax-data file fails schema or metadata validation. */
export class TaxDataValidationError extends Error {
  readonly issues: ReadonlyArray<{ path: string; message: string }>;

  constructor(message: string, issues: ReadonlyArray<{ path: string; message: string }> = []) {
    super(message);
    this.name = "TaxDataValidationError";
    this.issues = issues;
  }
}
