import { parseCsvRows, serializeCsvRow } from "./executor.js";
import type { ImportFormat } from "./schema.js";

export interface RedactSampleOptions {
  format?: ImportFormat;
  maxSampleRows?: number;
  knownNames?: ReadonlyArray<string>;
}

export interface RedactedSample {
  format: ImportFormat;
  header: string | null;
  sampleRows: string[];
  redactedPayload: string;
  redactionCount: number;
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isPureDateOrAmount(cell: string): boolean {
  const trimmed = cell.trim();
  if (trimmed.length === 0) {
    return true;
  }
  if (/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(trimmed)) {
    return true;
  }
  if (/^\d{1,2}[-/]\d{1,2}[-/]\d{4}$/.test(trimmed)) {
    return true;
  }
  if (/^[+-]?\$?\(?\d{1,3}(?:,\d{3})*(?:\.\d{1,4})?\)?$/.test(trimmed)) {
    return true;
  }
  if (/^[+-]?\$?\(?\d+\.\d{1,4}\)?$/.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Redact emails, personal names, card numbers, and account numbers inside a text fragment
 * while keeping merchant keywords, dates, and decimal currency figures intact.
 */
export function redactText(
  input: string,
  knownNames: ReadonlyArray<string> = [],
): { text: string; count: number } {
  let working = input;
  let count = 0;

  for (const rawName of knownNames) {
    const cleanName = rawName.trim();
    if (cleanName.length >= 2) {
      const nameRegex = new RegExp(`\\b${escapeRegExp(cleanName)}\\b`, "gi");
      working = working.replace(nameRegex, () => {
        count += 1;
        return "[REDACTED_NAME]";
      });
    }
  }

  // Emails
  working = working.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, () => {
    count += 1;
    return "[REDACTED_EMAIL]";
  });

  // Personal names following e-transfer / recipient / account holder markers
  const transferNamePattern =
    /\b((?:INTERAC\s+)?E-TRANSFER\s+(?:SENT\s+TO|RECEIVED\s+FROM|FROM|TO)|E-TRF\s+(?:TO|FROM)|PAYEE|ACCOUNT\s+HOLDER|CARDHOLDER|CUSTOMER\s+NAME|RECIPIENT|SENDER)\s*[:\-]?\s*([A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+){1,3})/gi;
  working = working.replace(transferNamePattern, (_full, prefix: string) => {
    count += 1;
    return `${prefix} [REDACTED_NAME]`;
  });

  // Honorific-prefixed personal names
  working = working.replace(
    /\b(?:Mr|Mrs|Ms|Mx|Dr)\.?\s+[A-Z][a-zA-Z'-]+(?:\s+[A-Z][a-zA-Z'-]+){1,2}\b/g,
    () => {
      count += 1;
      return "[REDACTED_NAME]";
    },
  );

  // Spaced or hyphenated 13-19 digit card numbers
  working = working.replace(/\b(?:\d{4}[ -]){3}\d{1,7}\b/g, () => {
    count += 1;
    return "[REDACTED_ACCOUNT]";
  });

  // Masked card numbers like ****1234 or XXXX-XXXX-XXXX-9876
  working = working.replace(/(?:[*Xx]{2,}[ -]?){1,3}\d{3,6}\b/g, () => {
    count += 1;
    return "[REDACTED_ACCOUNT]";
  });

  // Canadian transit-account patterns like 00123-4567890
  working = working.replace(/\b\d{3,5}-\d{5,12}\b/g, () => {
    count += 1;
    return "[REDACTED_ACCOUNT]";
  });

  // Explicit ACCT / ACCOUNT / CARD markers followed by account identifiers
  working = working.replace(
    /\b(ACCT|ACCOUNT|CARD)\s*(?:NO\.?|NUMBER|#)?\s*[:#-]?\s*[A-Z0-9*-]{4,20}\b/gi,
    (_full, label: string) => {
      count += 1;
      return `${label} [REDACTED_ACCOUNT]`;
    },
  );

  // Standalone 6+ digit sequences (excluding dates with - or / and decimal amounts with .)
  working = working.replace(/(?<![.\d/-])\b\d{6,19}\b(?![.\d/-])/g, () => {
    count += 1;
    return "[REDACTED_ACCOUNT]";
  });

  return { text: working, count };
}

function detectFormat(rawContent: string, explicitFormat?: ImportFormat): ImportFormat {
  if (explicitFormat) {
    return explicitFormat;
  }
  if (/<OFX>/i.test(rawContent) || /OFXHEADER\s*:/i.test(rawContent)) {
    return "ofx";
  }
  return "csv";
}

function classifySensitiveHeaderColumn(headerName: string): "name" | "account" | "email" | null {
  const h = headerName.trim().toLowerCase();
  if (
    /\b(date|amount|debit|credit|balance|description|details|memo|category|type|currency)\b/.test(h)
  ) {
    return null;
  }
  if (/\b(email|e-mail)\b/.test(h)) {
    return "email";
  }
  if (
    /\b(holder|customer|client|member\s+name|cardholder|user\s*name|owner|full\s*name)\b/.test(h)
  ) {
    return "name";
  }
  if (/\b(account|acct|card|iban|routing|transit|sin|ssn)\b/.test(h)) {
    return "account";
  }
  return null;
}

function redactCsvSample(
  rawContent: string,
  maxSampleRows: number,
  knownNames: ReadonlyArray<string>,
): RedactedSample {
  const rows = parseCsvRows(rawContent);
  if (rows.length === 0) {
    return {
      format: "csv",
      header: null,
      sampleRows: [],
      redactedPayload: "",
      redactionCount: 0,
    };
  }

  const rawHeader = rows[0] ?? [];
  let redactionCount = 0;

  const redactedHeaderCells = rawHeader.map((cell) => {
    const r = redactText(cell, knownNames);
    redactionCount += r.count;
    return r.text;
  });

  const columnClassification = rawHeader.map(classifySensitiveHeaderColumn);
  const dataSlice = rows.slice(1, 1 + maxSampleRows);

  const sampleRows = dataSlice.map((row) => {
    const redactedCells = row.map((cell, idx) => {
      const colKind = columnClassification[idx] ?? null;
      if (colKind === "name" && cell.trim().length > 0) {
        redactionCount += 1;
        return "[REDACTED_NAME]";
      }
      if (colKind === "account" && cell.trim().length > 0) {
        redactionCount += 1;
        return "[REDACTED_ACCOUNT]";
      }
      if (colKind === "email" && cell.trim().length > 0) {
        redactionCount += 1;
        return "[REDACTED_EMAIL]";
      }
      if (isPureDateOrAmount(cell)) {
        return cell;
      }
      const r = redactText(cell, knownNames);
      redactionCount += r.count;
      return r.text;
    });
    return serializeCsvRow(redactedCells);
  });

  const headerLine = serializeCsvRow(redactedHeaderCells);
  const redactedPayload = [headerLine, ...sampleRows].join("\n");

  return {
    format: "csv",
    header: headerLine,
    sampleRows,
    redactedPayload,
    redactionCount,
  };
}

function redactOfxSample(
  rawContent: string,
  maxSampleRows: number,
  knownNames: ReadonlyArray<string>,
): RedactedSample {
  let redactionCount = 0;

  // Limit <STMTTRN> blocks to maxSampleRows before redacting
  let seenStmtTrn = 0;
  let truncated = rawContent.replace(/<STMTTRN>[\s\S]*?<\/STMTTRN>/gi, (block) => {
    seenStmtTrn += 1;
    return seenStmtTrn <= maxSampleRows ? block : "";
  });

  // Redact OFX identifier tags (<ACCTID>, <BANKID>, <BRANCHID>, <USERID>, <FITID>, <TRNUID>)
  const idTags = ["ACCTID", "BANKID", "BRANCHID", "USERID", "FITID", "TRNUID", "ACCTKEY"];
  for (const tag of idTags) {
    const xmlTagRegex = new RegExp(`(<${tag}>)([^<]*)(</${tag}>)`, "gi");
    truncated = truncated.replace(xmlTagRegex, (_m, open: string, _val: string, close: string) => {
      redactionCount += 1;
      return `${open}[REDACTED_ACCOUNT]${close}`;
    });

    const sgmlTagRegex = new RegExp(`(<${tag}>)([^<\\r\\n]+)`, "gi");
    truncated = truncated.replace(sgmlTagRegex, (m, open: string, val: string) => {
      if (val.trim() === "[REDACTED_ACCOUNT]") {
        return m;
      }
      redactionCount += 1;
      return `${open}[REDACTED_ACCOUNT]`;
    });
  }

  // Redact <NAME> and <MEMO> tags
  for (const textTag of ["NAME", "MEMO"]) {
    const xmlTextRegex = new RegExp(`(<${textTag}>)([\\s\\S]*?)(</${textTag}>)`, "gi");
    truncated = truncated.replace(xmlTextRegex, (_m, open: string, val: string, close: string) => {
      const r = redactText(val, knownNames);
      redactionCount += r.count;
      return `${open}${r.text}${close}`;
    });

    const sgmlTextRegex = new RegExp(`(<${textTag}>)([^<\\r\\n]+)`, "gi");
    truncated = truncated.replace(sgmlTextRegex, (_m, open: string, val: string) => {
      const r = redactText(val, knownNames);
      redactionCount += r.count;
      return `${open}${r.text}`;
    });
  }

  const sampleBlocks: string[] = [];
  const blockRegex = /<STMTTRN>[\s\S]*?<\/STMTTRN>/gi;
  let match = blockRegex.exec(truncated);
  while (match !== null) {
    sampleBlocks.push(match[0]);
    match = blockRegex.exec(truncated);
  }

  return {
    format: "ofx",
    header: "OFX/QFX",
    sampleRows: sampleBlocks,
    redactedPayload: truncated.trim(),
    redactionCount,
  };
}

/**
 * Extract a small sample from a CSV or OFX/QFX file, mask account numbers, card numbers,
 * emails, and personal names, and return the exact redacted payload for user review.
 */
export function redactSampleRows(
  rawContent: string,
  options: RedactSampleOptions = {},
): RedactedSample {
  const maxSampleRows = options.maxSampleRows ?? 5;
  const knownNames = options.knownNames ?? [];
  const format = detectFormat(rawContent, options.format);

  if (format === "ofx") {
    return redactOfxSample(rawContent, maxSampleRows, knownNames);
  }
  return redactCsvSample(rawContent, maxSampleRows, knownNames);
}
