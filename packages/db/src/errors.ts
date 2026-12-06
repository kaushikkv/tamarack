/** Error thrown when database input fails schema validation. */
export class DbValidationError extends Error {
  readonly issues: ReadonlyArray<{ path: string; message: string }>;

  constructor(message: string, issues: ReadonlyArray<{ path: string; message: string }> = []) {
    super(message);
    this.name = "DbValidationError";
    this.issues = issues;
  }
}

/** Error thrown when a requested database record does not exist. */
export class NotFoundError extends Error {
  readonly entity: string;
  readonly id: string;

  constructor(entity: string, id: string) {
    super(`${entity} "${id}" not found`);
    this.name = "NotFoundError";
    this.entity = entity;
    this.id = id;
  }
}
