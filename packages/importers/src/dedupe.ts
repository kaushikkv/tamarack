import { createHash } from "node:crypto";
import { ImporterValidationError } from "./errors.js";
import { normalizeDescription, type NormalizedTransaction } from "./executor.js";

export interface TransactionHashInput {
  date: string;
  amountCents: number;
  normalizedDescription: string;
  accountId: string;
}

/**
 * Compute a deterministic SHA-256 hex digest of `(date, amountCents, normalizedDescription, accountId)`.
 */
export function computeTransactionHash(input: TransactionHashInput): string {
  if (!Number.isInteger(input.amountCents)) {
    throw new ImporterValidationError("computeTransactionHash requires integer amountCents", [
      { path: "amountCents", message: "Expected integer cents" },
    ]);
  }
  const date = input.date.trim();
  const accountId = input.accountId.trim();
  const normalizedDesc = normalizeDescription(input.normalizedDescription);

  if (!date || !accountId || !normalizedDesc) {
    throw new ImporterValidationError(
      "computeTransactionHash requires non-empty date, normalizedDescription, and accountId",
    );
  }

  const canonical = JSON.stringify([
    date,
    input.amountCents === 0 ? 0 : input.amountCents,
    normalizedDesc,
    accountId,
  ]);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

export interface PartitionDuplicatesResult<T extends NormalizedTransaction> {
  unique: Array<T & { hash: string }>;
  duplicates: Array<T & { hash: string }>;
}

/**
 * Partition normalized transactions into unique vs. duplicate sets against `existingHashes`
 * (also catching intra-batch duplicates with identical hashes).
 */
export function partitionDuplicates<T extends NormalizedTransaction>(
  transactions: ReadonlyArray<T>,
  accountId: string,
  existingHashes: ReadonlySet<string>,
): PartitionDuplicatesResult<T> {
  const seen = new Set<string>(existingHashes);
  const unique: Array<T & { hash: string }> = [];
  const duplicates: Array<T & { hash: string }> = [];

  for (const tx of transactions) {
    const hash = computeTransactionHash({
      date: tx.date,
      amountCents: tx.amountCents,
      normalizedDescription: tx.normalizedDescription,
      accountId,
    });

    if (seen.has(hash)) {
      duplicates.push({ ...tx, hash });
    } else {
      seen.add(hash);
      unique.push({ ...tx, hash });
    }
  }

  return { unique, duplicates };
}
