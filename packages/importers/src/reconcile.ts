import { ImporterValidationError, ReconciliationError } from "./errors.js";

export interface ReconciliationInput {
  openingCents?: number | null;
  closingCents?: number | null;
  transactions: ReadonlyArray<{ amountCents: number }>;
}

export type ReconciliationStatus = "reconciled" | "unverified" | "failed";

export interface ReconciliationResult {
  status: ReconciliationStatus;
  ok: boolean;
  openingCents: number | null;
  closingCents: number | null;
  netChangeCents: number;
  expectedClosingCents: number | null;
  discrepancyCents: number | null;
  error?: string;
}

function assertOptionalIntegerCents(
  value: number | null | undefined,
  field: string,
): number | null {
  if (value === undefined || value === null) {
    return null;
  }
  if (!Number.isInteger(value)) {
    throw new ImporterValidationError(`${field} must be integer cents`, [
      { path: field, message: `Expected integer cents, received ${value}` },
    ]);
  }
  return value === 0 ? 0 : value;
}

/**
 * Reconcile parsed integer-cent transactions against opening and closing balances.
 * When both openingCents and closingCents are supplied, verifies
 * `openingCents + sum(amountCents) === closingCents`.
 */
export function reconcileTransactions(input: ReconciliationInput): ReconciliationResult {
  const openingCents = assertOptionalIntegerCents(input.openingCents, "openingCents");
  const closingCents = assertOptionalIntegerCents(input.closingCents, "closingCents");

  let netChangeCents = 0;
  for (let i = 0; i < input.transactions.length; i++) {
    const tx = input.transactions[i];
    if (!tx || !Number.isInteger(tx.amountCents)) {
      throw new ImporterValidationError("Transaction amountCents must be an integer", [
        {
          path: `transactions.${i}.amountCents`,
          message: "Expected integer cents",
        },
      ]);
    }
    netChangeCents += tx.amountCents;
  }
  if (netChangeCents === 0) {
    netChangeCents = 0;
  }

  if (openingCents === null || closingCents === null) {
    return {
      status: "unverified",
      ok: true,
      openingCents,
      closingCents,
      netChangeCents,
      expectedClosingCents: null,
      discrepancyCents: null,
    };
  }

  const expectedClosingCents = openingCents + netChangeCents;
  const discrepancyCents = closingCents - expectedClosingCents;

  if (discrepancyCents === 0) {
    return {
      status: "reconciled",
      ok: true,
      openingCents,
      closingCents,
      netChangeCents,
      expectedClosingCents,
      discrepancyCents: 0,
    };
  }

  return {
    status: "failed",
    ok: false,
    openingCents,
    closingCents,
    netChangeCents,
    expectedClosingCents,
    discrepancyCents,
    error: `Reconciliation mismatch: opening (${openingCents}c) + net transactions (${netChangeCents}c) = ${expectedClosingCents}c, expected closing ${closingCents}c (discrepancy: ${discrepancyCents}c)`,
  };
}

/** Assert that reconciliation succeeded (or was unverified), throwing ReconciliationError on mismatch. */
export function assertReconciled(input: ReconciliationInput): ReconciliationResult {
  const result = reconcileTransactions(input);
  if (!result.ok) {
    throw new ReconciliationError(result.error ?? "Reconciliation failed", {
      openingCents: result.openingCents,
      closingCents: result.closingCents,
      netChangeCents: result.netChangeCents,
      expectedClosingCents: result.expectedClosingCents,
      discrepancyCents: result.discrepancyCents,
    });
  }
  return result;
}
