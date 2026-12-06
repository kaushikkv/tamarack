import { ImporterParseError, ImporterValidationError } from "./errors.js";
import {
  validateProfile,
  type DateFormat,
  type DetectionRule,
  type InstitutionProfileInput,
} from "./schema.js";

export type TransactionKind = "standard" | "transfer" | "dividend";

export interface NormalizedTransaction {
  date: string;
  amountCents: number;
  description: string;
  normalizedDescription: string;
  sourceRowIndex: number;
  kind: TransactionKind;
}

export interface ExtractedBalances {
  openingCents?: number;
  closingCents?: number;
}

export interface ExecuteProfileResult {
  transactions: NormalizedTransaction[];
  extractedBalances?: ExtractedBalances;
}

/** Collapse whitespace runs to a single space, trim, and uppercase for deterministic matching. */
export function normalizeDescription(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").toUpperCase();
}

/**
 * Parse a decimal currency string into exact integer cents without IEEE-754 float multiplication.
 * Supports leading +/-, accounting parentheses `($12.34)`, `$`, and thousands commas.
 */
export function parseAmountToCents(raw: string, rowIndex?: number): number {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new ImporterParseError("Empty amount value", rowIndex);
  }

  let negative = false;
  let working = trimmed;

  if (working.startsWith("(") && working.endsWith(")")) {
    negative = true;
    working = working.slice(1, -1).trim();
  }

  if (working.startsWith("-")) {
    negative = !negative;
    working = working.slice(1).trim();
  } else if (working.startsWith("+")) {
    working = working.slice(1).trim();
  }

  working = working
    .replace(/^(?:CAD|USD)?\s*\$/i, "")
    .replace(/,/g, "")
    .trim();

  if (working.startsWith("-")) {
    negative = !negative;
    working = working.slice(1).trim();
  }

  const match = /^(\d+)(?:\.(\d+))?$/.exec(working);
  if (!match) {
    throw new ImporterParseError(`Invalid currency amount: "${raw}"`, rowIndex);
  }

  const wholePart = match[1] ?? "0";
  const fracPart = match[2] ?? "";

  const wholeDollars = Number(wholePart);
  if (!Number.isSafeInteger(wholeDollars)) {
    throw new ImporterParseError(`Currency amount out of safe integer range: "${raw}"`, rowIndex);
  }

  let centsPart = 0;
  if (fracPart.length === 0) {
    centsPart = 0;
  } else if (fracPart.length === 1) {
    centsPart = Number(fracPart) * 10;
  } else if (fracPart.length === 2) {
    centsPart = Number(fracPart);
  } else {
    const leadingTwo = Number(fracPart.slice(0, 2));
    const thirdDigit = Number(fracPart[2] ?? "0");
    const extraNonZero = fracPart.slice(2).replace(/0/g, "");
    if (extraNonZero.length === 0) {
      centsPart = leadingTwo;
    } else {
      centsPart = thirdDigit >= 5 ? leadingTwo + 1 : leadingTwo;
    }
  }

  const unsignedCents = wholeDollars * 100 + centsPart;
  if (!Number.isSafeInteger(unsignedCents)) {
    throw new ImporterParseError(`Cents value out of safe integer range: "${raw}"`, rowIndex);
  }

  const signedCents = negative ? -unsignedCents : unsignedCents;
  const normalizedZero = signedCents === 0 ? 0 : signedCents;
  if (!Number.isInteger(normalizedZero)) {
    throw new ImporterValidationError("Parsed transaction amount must be integer cents");
  }
  return normalizedZero;
}

function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1) {
    return false;
  }
  const isLeap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  const daysInMonth = [31, isLeap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const maxDay = daysInMonth[month - 1] ?? 31;
  return day <= maxDay;
}

export function parseDateToIso(raw: string, format: DateFormat, rowIndex?: number): string {
  const trimmed = raw.trim();
  let year = 0;
  let month = 0;
  let day = 0;

  if (format === "YYYY-MM-DD") {
    const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(trimmed);
    if (!m) throw new ImporterParseError(`Date "${raw}" does not match YYYY-MM-DD`, rowIndex);
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
  } else if (format === "YYYY/MM/DD") {
    const m = /^(\d{4})\/(\d{1,2})\/(\d{1,2})$/.exec(trimmed);
    if (!m) throw new ImporterParseError(`Date "${raw}" does not match YYYY/MM/DD`, rowIndex);
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
  } else if (format === "MM/DD/YYYY") {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
    if (!m) throw new ImporterParseError(`Date "${raw}" does not match MM/DD/YYYY`, rowIndex);
    month = Number(m[1]);
    day = Number(m[2]);
    year = Number(m[3]);
  } else if (format === "DD/MM/YYYY") {
    const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);
    if (!m) throw new ImporterParseError(`Date "${raw}" does not match DD/MM/YYYY`, rowIndex);
    day = Number(m[1]);
    month = Number(m[2]);
    year = Number(m[3]);
  } else if (format === "YYYYMMDD") {
    const m = /^(\d{4})(\d{2})(\d{2})/.exec(trimmed);
    if (!m) throw new ImporterParseError(`Date "${raw}" does not match YYYYMMDD`, rowIndex);
    year = Number(m[1]);
    month = Number(m[2]);
    day = Number(m[3]);
  }

  if (!isValidCalendarDate(year, month, day)) {
    throw new ImporterParseError(`Invalid calendar date: "${raw}"`, rowIndex);
  }

  const mm = String(month).padStart(2, "0");
  const dd = String(day).padStart(2, "0");
  return `${year}-${mm}-${dd}`;
}

/** Deterministic RFC-4180 CSV parser supporting quoted fields, escaped quotes, and CRLF/LF. */
export function parseCsvRows(content: string, delimiter = ","): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  const cleaned = content.startsWith("\uFEFF") ? content.slice(1) : content;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i] ?? "";
    if (inQuotes) {
      if (ch === '"') {
        if (cleaned[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      if (currentField.trim().length === 0) {
        inQuotes = true;
        currentField = "";
      } else {
        currentField += ch;
      }
    } else if (ch === delimiter) {
      currentRow.push(currentField);
      currentField = "";
    } else if (ch === "\r" || ch === "\n") {
      if (ch === "\r" && cleaned[i + 1] === "\n") {
        i += 1;
      }
      currentRow.push(currentField);
      currentField = "";
      if (currentRow.some((cell) => cell.trim().length > 0)) {
        rows.push(currentRow);
      }
      currentRow = [];
    } else {
      currentField += ch;
    }
  }

  if (inQuotes) {
    throw new ImporterParseError("Unterminated quoted field in CSV content");
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    if (currentRow.some((cell) => cell.trim().length > 0)) {
      rows.push(currentRow);
    }
  }

  return rows;
}

export function serializeCsvRow(cells: ReadonlyArray<string>, delimiter = ","): string {
  return cells
    .map((cell) => {
      if (cell.includes(delimiter) || cell.includes('"') || cell.includes("\n")) {
        return `"${cell.replace(/"/g, '""')}"`;
      }
      return cell;
    })
    .join(delimiter);
}

function matchesDetectionRules(
  normalizedDescription: string,
  rules: ReadonlyArray<DetectionRule>,
): boolean {
  for (const rule of rules) {
    if (rule.matchType === "contains") {
      if (normalizedDescription.includes(rule.pattern.toUpperCase())) {
        return true;
      }
    } else {
      const re = new RegExp(rule.pattern, "i");
      if (re.test(normalizedDescription)) {
        return true;
      }
    }
  }
  return false;
}

function classifyTransactionKind(
  normalizedDescription: string,
  transferRules: ReadonlyArray<DetectionRule>,
  dividendRules: ReadonlyArray<DetectionRule>,
): TransactionKind {
  if (matchesDetectionRules(normalizedDescription, transferRules)) {
    return "transfer";
  }
  if (matchesDetectionRules(normalizedDescription, dividendRules)) {
    return "dividend";
  }
  return "standard";
}

function findColumnIndex(headers: ReadonlyArray<string>, columnName: string): number {
  const target = columnName.trim();
  const exactIdx = headers.findIndex((h) => h.trim() === target);
  if (exactIdx !== -1) {
    return exactIdx;
  }
  const ciIdx = headers.findIndex((h) => h.trim().toLowerCase() === target.toLowerCase());
  if (ciIdx !== -1) {
    return ciIdx;
  }
  throw new ImporterParseError(`Column "${columnName}" not found in CSV header`);
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'");
}

function extractOfxTag(block: string, tagName: string): string | null {
  const xmlRegex = new RegExp(`<${tagName}>([\\s\\S]*?)</${tagName}>`, "i");
  const xmlMatch = xmlRegex.exec(block);
  if (xmlMatch && xmlMatch[1] !== undefined) {
    return decodeXmlEntities(xmlMatch[1].trim());
  }

  const sgmlRegex = new RegExp(`<${tagName}>([^<\\r\\n]+)`, "i");
  const sgmlMatch = sgmlRegex.exec(block);
  if (sgmlMatch && sgmlMatch[1] !== undefined) {
    return decodeXmlEntities(sgmlMatch[1].trim());
  }

  return null;
}

function executeCsvProfile(
  rawContent: string,
  profile: ReturnType<typeof validateProfile>,
): ExecuteProfileResult {
  const delimiter = profile.csvOptions?.delimiter ?? ",";
  const skipRows = profile.csvOptions?.skipLeadingRows ?? 0;
  const allRows = parseCsvRows(rawContent, delimiter);

  if (allRows.length <= skipRows) {
    throw new ImporterParseError("CSV file has no header row after skipLeadingRows");
  }

  const headers = allRows[skipRows] ?? [];
  const dateIdx = findColumnIndex(headers, profile.columnMapping.date);
  const descIdx = findColumnIndex(headers, profile.columnMapping.description);
  const amountIdx =
    profile.amountConvention === "signed" && profile.columnMapping.amount
      ? findColumnIndex(headers, profile.columnMapping.amount)
      : -1;
  const debitIdx =
    profile.amountConvention === "debitCredit" && profile.columnMapping.debit
      ? findColumnIndex(headers, profile.columnMapping.debit)
      : -1;
  const creditIdx =
    profile.amountConvention === "debitCredit" && profile.columnMapping.credit
      ? findColumnIndex(headers, profile.columnMapping.credit)
      : -1;

  const transactions: NormalizedTransaction[] = [];

  for (let rowOffset = skipRows + 1; rowOffset < allRows.length; rowOffset++) {
    const row = allRows[rowOffset] ?? [];
    const sourceRowIndex = rowOffset;

    const rawDate = row[dateIdx] ?? "";
    const date = parseDateToIso(rawDate, profile.dateFormat, sourceRowIndex);

    const rawDesc = (row[descIdx] ?? "").trim();
    if (rawDesc.length === 0) {
      throw new ImporterParseError("Transaction description cannot be empty", sourceRowIndex);
    }
    const normalizedDesc = normalizeDescription(rawDesc);

    let amountCents = 0;
    if (profile.amountConvention === "signed") {
      const rawAmount = row[amountIdx] ?? "";
      amountCents = parseAmountToCents(rawAmount, sourceRowIndex);
      if (profile.invertSign) {
        amountCents = amountCents === 0 ? 0 : -amountCents;
      }
    } else {
      const rawDebit = (row[debitIdx] ?? "").trim();
      const rawCredit = (row[creditIdx] ?? "").trim();
      if (rawDebit.length === 0 && rawCredit.length === 0) {
        throw new ImporterParseError(
          "Both debit and credit columns are empty for CSV row",
          sourceRowIndex,
        );
      }
      const debitCents =
        rawDebit.length > 0 ? Math.abs(parseAmountToCents(rawDebit, sourceRowIndex)) : 0;
      const creditCents =
        rawCredit.length > 0 ? Math.abs(parseAmountToCents(rawCredit, sourceRowIndex)) : 0;
      amountCents = creditCents - debitCents;
      if (amountCents === 0) {
        amountCents = 0;
      }
    }

    if (!Number.isInteger(amountCents)) {
      throw new ImporterValidationError("Computed CSV amountCents must be an integer");
    }

    const kind = classifyTransactionKind(
      normalizedDesc,
      profile.transferRules,
      profile.dividendRules,
    );

    transactions.push({
      date,
      amountCents,
      description: rawDesc,
      normalizedDescription: normalizedDesc,
      sourceRowIndex,
      kind,
    });
  }

  return { transactions };
}

function executeOfxProfile(
  rawContent: string,
  profile: ReturnType<typeof validateProfile>,
): ExecuteProfileResult {
  if (!/<OFX>/i.test(rawContent)) {
    throw new ImporterParseError("Invalid OFX/QFX content: missing <OFX> root element");
  }

  const stmtTrnBlocks: string[] = [];
  const closedRegex = /<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi;
  let match = closedRegex.exec(rawContent);
  while (match !== null) {
    if (match[1] !== undefined) {
      stmtTrnBlocks.push(match[1]);
    }
    match = closedRegex.exec(rawContent);
  }

  if (stmtTrnBlocks.length === 0) {
    const parts = rawContent.split(/<STMTTRN>/i).slice(1);
    for (const part of parts) {
      const endCut = part.split(/<\/BANKTRANLIST>|<LEDGERBAL>/i)[0] ?? part;
      stmtTrnBlocks.push(endCut);
    }
  }

  const transactions: NormalizedTransaction[] = [];

  for (let i = 0; i < stmtTrnBlocks.length; i++) {
    const block = stmtTrnBlocks[i] ?? "";
    const rawDate = extractOfxTag(block, "DTPOSTED");
    if (!rawDate) {
      throw new ImporterParseError("Missing <DTPOSTED> in OFX transaction", i);
    }
    const date = parseDateToIso(rawDate, "YYYYMMDD", i);

    const rawAmount = extractOfxTag(block, "TRNAMT");
    if (!rawAmount) {
      throw new ImporterParseError("Missing <TRNAMT> in OFX transaction", i);
    }
    let amountCents = parseAmountToCents(rawAmount, i);
    if (profile.invertSign) {
      amountCents = amountCents === 0 ? 0 : -amountCents;
    }

    const namePart = extractOfxTag(block, "NAME") ?? "";
    const memoPart = extractOfxTag(block, "MEMO") ?? "";
    const trnType = (extractOfxTag(block, "TRNTYPE") ?? "").toUpperCase();

    let combinedDesc = namePart;
    if (memoPart.length > 0 && namePart.toUpperCase() !== memoPart.toUpperCase()) {
      combinedDesc = combinedDesc.length > 0 ? `${namePart} ${memoPart}` : memoPart;
    }
    if (combinedDesc.trim().length === 0) {
      combinedDesc = trnType || "OFX TRANSACTION";
    }

    // Preserve single-field description when only NAME is present so display stays clean
    const displayDesc = namePart.length > 0 && memoPart.length === 0 ? namePart : combinedDesc;
    const normalizedDesc = normalizeDescription(displayDesc);

    let kind = classifyTransactionKind(
      normalizedDesc,
      profile.transferRules,
      profile.dividendRules,
    );
    if (kind === "standard") {
      if (trnType === "XFER") {
        kind = "transfer";
      } else if (trnType === "DIV") {
        kind = "dividend";
      }
    }

    transactions.push({
      date,
      amountCents,
      description: displayDesc,
      normalizedDescription: normalizedDesc,
      sourceRowIndex: i,
      kind,
    });
  }

  const extractedBalances: ExtractedBalances = {};
  const ledgerSectionMatch =
    /<LEDGERBAL>([\s\S]*?)(?:<\/LEDGERBAL>|<AVAILBAL>|<\/STMTRS>|<\/CCSTMTRS>)/i.exec(rawContent);
  if (ledgerSectionMatch && ledgerSectionMatch[1] !== undefined) {
    const rawBal = extractOfxTag(ledgerSectionMatch[1], "BALAMT");
    if (rawBal) {
      extractedBalances.closingCents = parseAmountToCents(rawBal);
    }
  }

  return {
    transactions,
    ...(Object.keys(extractedBalances).length > 0 ? { extractedBalances } : {}),
  };
}

/** Deterministically parse CSV or OFX/QFX content using a validated InstitutionProfile. */
export function executeProfile(
  rawContent: string,
  profileInput: InstitutionProfileInput,
): ExecuteProfileResult {
  const profile = validateProfile(profileInput);
  if (profile.format === "csv") {
    return executeCsvProfile(rawContent, profile);
  }
  return executeOfxProfile(rawContent, profile);
}
