import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  AnthropicProvider,
  ImporterValidationError,
  InstitutionProfileSchema,
  MockLlmProvider,
  OllamaProvider,
  ReconciliationError,
  assertReconciled,
  categorizeByRules,
  computeTransactionHash,
  createDefaultLlmProvider,
  executeProfile,
  partitionDuplicates,
  proposeCategoriesWithLlm,
  proposeProfile,
  redactSampleRows,
  reconcileTransactions,
  suggestionsToRules,
  type CategorizationRule,
  type InstitutionProfileInput,
} from "../src/index.js";

const FIXTURES_DIR = resolve(import.meta.dirname, "./fixtures");

function readFixture(name: string): string {
  return readFileSync(resolve(FIXTURES_DIR, name), "utf8");
}

describe("@tamarack/importers", () => {
  it("TC-IMP-01: CSV signed-amount profile execution", () => {
    const csv = readFixture("synthetic-signed.csv");
    const profile: InstitutionProfileInput = {
      id: "maple-bank-chequing",
      version: 1,
      institutionName: "Maple Synthetic Bank",
      format: "csv",
      accountType: "chequing",
      dateFormat: "YYYY-MM-DD",
      amountConvention: "signed",
      columnMapping: {
        date: "Date",
        description: "Description",
        amount: "Amount",
      },
      transferRules: [{ pattern: "TRANSFER TO", matchType: "contains" }],
      dividendRules: [],
    };

    const result = executeProfile(csv, profile);
    expect(result.transactions).toHaveLength(3);

    for (const tx of result.transactions) {
      expect(Number.isInteger(tx.amountCents)).toBe(true);
    }

    expect(result.transactions[0]).toEqual({
      date: "2026-01-05",
      amountCents: 325000,
      description: "Payroll Direct Deposit",
      normalizedDescription: "PAYROLL DIRECT DEPOSIT",
      sourceRowIndex: 1,
      kind: "standard",
    });

    expect(result.transactions[1]).toEqual({
      date: "2026-01-08",
      amountCents: -12455,
      description: "Maple Leaf Grocers   #42",
      normalizedDescription: "MAPLE LEAF GROCERS #42",
      sourceRowIndex: 2,
      kind: "standard",
    });

    expect(result.transactions[2]).toEqual({
      date: "2026-01-15",
      amountCents: -50000,
      description: "Transfer to TFSA",
      normalizedDescription: "TRANSFER TO TFSA",
      sourceRowIndex: 3,
      kind: "transfer",
    });
  });

  it("TC-IMP-02: CSV debit/credit-column profile execution", () => {
    const csv = readFixture("synthetic-debit-credit.csv");
    const profile: InstitutionProfileInput = {
      id: "northern-trust-brokerage",
      version: 1,
      institutionName: "Northern Synthetic Trust",
      format: "csv",
      accountType: "TFSA",
      dateFormat: "MM/DD/YYYY",
      amountConvention: "debitCredit",
      columnMapping: {
        date: "Transaction Date",
        description: "Details",
        debit: "Debit",
        credit: "Credit",
      },
      transferRules: [],
      dividendRules: [{ pattern: "ETF DIST", matchType: "contains" }],
    };

    const result = executeProfile(csv, profile);
    expect(result.transactions).toHaveLength(3);

    expect(result.transactions[0]).toMatchObject({
      date: "2026-01-10",
      amountCents: -8999,
      normalizedDescription: "NORTHERN HYDRO UTILITY",
      sourceRowIndex: 1,
      kind: "standard",
    });

    expect(result.transactions[1]).toMatchObject({
      date: "2026-01-12",
      amountCents: 2500,
      normalizedDescription: "CASHBACK REWARD",
      sourceRowIndex: 2,
      kind: "standard",
    });

    expect(result.transactions[2]).toMatchObject({
      date: "2026-01-20",
      amountCents: 4218,
      normalizedDescription: "CANADIAN EQUITY ETF DIST",
      sourceRowIndex: 3,
      kind: "dividend",
    });
  });

  it("TC-IMP-03: OFX/QFX SGML & XML execution", () => {
    const ofxSgml = readFixture("synthetic-statement.ofx");
    const ofxProfile: InstitutionProfileInput = {
      id: "maple-bank-ofx",
      version: 1,
      institutionName: "Maple Synthetic Bank",
      format: "ofx",
      accountType: "chequing",
      dateFormat: "YYYYMMDD",
      amountConvention: "signed",
      columnMapping: {
        date: "DTPOSTED",
        description: "NAME",
        amount: "TRNAMT",
      },
      transferRules: [{ pattern: "E-TRANSFER", matchType: "contains" }],
      dividendRules: [],
    };

    const sgmlResult = executeProfile(ofxSgml, ofxProfile);
    expect(sgmlResult.extractedBalances?.closingCents).toBe(262545);
    expect(sgmlResult.transactions).toHaveLength(3);
    expect(sgmlResult.transactions.map((t) => t.amountCents)).toEqual([325000, -12455, -50000]);
    expect(sgmlResult.transactions.map((t) => t.date)).toEqual([
      "2026-01-05",
      "2026-01-08",
      "2026-01-15",
    ]);
    expect(sgmlResult.transactions[1]?.normalizedDescription).toBe("MAPLE LEAF GROCERS #42");
    expect(sgmlResult.transactions[2]?.kind).toBe("transfer");
    expect(sgmlResult.transactions.map((t) => t.sourceRowIndex)).toEqual([0, 1, 2]);

    const qfxXml = readFixture("synthetic-statement-v2.qfx");
    const xmlResult = executeProfile(qfxXml, {
      ...ofxProfile,
      id: "maple-savings-qfx",
      accountType: "savings",
    });
    expect(xmlResult.extractedBalances?.closingCents).toBe(115025);
    expect(xmlResult.transactions).toHaveLength(1);
    expect(xmlResult.transactions[0]).toMatchObject({
      date: "2026-01-10",
      amountCents: 15025,
      normalizedDescription: "HIGH INTEREST SAVINGS CREDIT",
      sourceRowIndex: 0,
    });
  });

  it("TC-IMP-04: Reconciliation pass and blocking mismatch", () => {
    const transactions = [
      { amountCents: 325000 },
      { amountCents: -12455 },
      { amountCents: -50000 },
    ];

    const passed = reconcileTransactions({
      openingCents: 0,
      closingCents: 262545,
      transactions,
    });
    expect(passed).toEqual({
      status: "reconciled",
      ok: true,
      openingCents: 0,
      closingCents: 262545,
      netChangeCents: 262545,
      expectedClosingCents: 262545,
      discrepancyCents: 0,
    });

    const failed = reconcileTransactions({
      openingCents: 0,
      closingCents: 262500,
      transactions,
    });
    expect(failed.status).toBe("failed");
    expect(failed.ok).toBe(false);
    expect(failed.discrepancyCents).toBe(-45);
    expect(failed.error).toContain("-45");

    expect(() =>
      assertReconciled({
        openingCents: 0,
        closingCents: 262500,
        transactions,
      }),
    ).toThrow(ReconciliationError);

    const unverified = reconcileTransactions({
      transactions,
    });
    expect(unverified.status).toBe("unverified");
    expect(unverified.ok).toBe(true);
  });

  it("TC-IMP-05: Deterministic duplicate hash", () => {
    const hashA = computeTransactionHash({
      date: "2026-01-08",
      amountCents: -12455,
      normalizedDescription: "Maple Leaf Grocers   #42",
      accountId: "chequing-1",
    });
    const hashB = computeTransactionHash({
      date: "2026-01-08",
      amountCents: -12455,
      normalizedDescription: "MAPLE LEAF GROCERS #42",
      accountId: "chequing-1",
    });
    expect(hashA).toMatch(/^[0-9a-f]{64}$/);
    expect(hashA).toBe(hashB);

    const diffDate = computeTransactionHash({
      date: "2026-01-09",
      amountCents: -12455,
      normalizedDescription: "MAPLE LEAF GROCERS #42",
      accountId: "chequing-1",
    });
    const diffAmount = computeTransactionHash({
      date: "2026-01-08",
      amountCents: -12456,
      normalizedDescription: "MAPLE LEAF GROCERS #42",
      accountId: "chequing-1",
    });
    const diffAccount = computeTransactionHash({
      date: "2026-01-08",
      amountCents: -12455,
      normalizedDescription: "MAPLE LEAF GROCERS #42",
      accountId: "chequing-2",
    });
    expect(new Set([hashA, diffDate, diffAmount, diffAccount]).size).toBe(4);

    const partitioned = partitionDuplicates(
      [
        {
          date: "2026-01-08",
          amountCents: -12455,
          description: "Maple Leaf Grocers #42",
          normalizedDescription: "MAPLE LEAF GROCERS #42",
          sourceRowIndex: 1,
          kind: "standard",
        },
        {
          date: "2026-01-15",
          amountCents: -50000,
          description: "Transfer to TFSA",
          normalizedDescription: "TRANSFER TO TFSA",
          sourceRowIndex: 2,
          kind: "transfer",
        },
      ],
      "chequing-1",
      new Set([hashA]),
    );
    expect(partitioned.duplicates).toHaveLength(1);
    expect(partitioned.unique).toHaveLength(1);
    expect(partitioned.unique[0]?.normalizedDescription).toBe("TRANSFER TO TFSA");
  });

  it("TC-IMP-06: Redaction before LLM discovery", async () => {
    const sensitiveCsv = readFixture("synthetic-sensitive.csv");
    const redactedCsv = redactSampleRows(sensitiveCsv);

    // Ensure no sensitive account numbers, cards, emails, or personal names leak
    expect(redactedCsv.redactedPayload).not.toContain("00123-4567890");
    expect(redactedCsv.redactedPayload).not.toContain("4567890");
    expect(redactedCsv.redactedPayload).not.toContain("4500 1111 2222 3333");
    expect(redactedCsv.redactedPayload).not.toContain("987654321");
    expect(redactedCsv.redactedPayload).not.toContain("alex.rivera@example.test");
    expect(redactedCsv.redactedPayload).not.toContain("Alex Rivera");
    expect(redactedCsv.redactedPayload).not.toContain("JORDAN TAYLOR");
    // Preserve dates and dollar amounts for format discovery
    expect(redactedCsv.redactedPayload).toContain("2026-02-01");
    expect(redactedCsv.redactedPayload).toContain("-250.00");
    expect(redactedCsv.redactionCount).toBeGreaterThan(0);

    // Also verify OFX redaction masks ACCTID, BANKID, emails, and e-transfer names
    const sensitiveOfx = readFixture("synthetic-statement.ofx");
    const redactedOfx = redactSampleRows(sensitiveOfx);
    expect(redactedOfx.redactedPayload).not.toContain("00123456789");
    expect(redactedOfx.redactedPayload).not.toContain("jordan.taylor@example.test");
    expect(redactedOfx.redactedPayload).not.toContain("JORDAN TAYLOR");
    expect(redactedOfx.redactedPayload).toContain("3250.00");

    // Verify MockLlmProvider receives only redacted content and proposeProfile validates with Zod
    const mockProposedProfile: InstitutionProfileInput = {
      id: "synthetic-sensitive-csv",
      version: 1,
      institutionName: "Synthetic Bank",
      format: "csv",
      accountType: "chequing",
      dateFormat: "YYYY-MM-DD",
      amountConvention: "signed",
      columnMapping: {
        date: "Posted Date",
        description: "Description",
        amount: "Amount",
      },
      transferRules: [{ pattern: "E-TRANSFER", matchType: "contains" }],
      dividendRules: [],
    };
    const mockLlm = new MockLlmProvider([JSON.stringify(mockProposedProfile)]);

    const discovery = await proposeProfile(sensitiveCsv, mockLlm);
    expect(discovery.profile.id).toBe("synthetic-sensitive-csv");
    expect(discovery.redactedPromptPreview).toContain(redactedCsv.redactedPayload);
    expect(mockLlm.calls).toHaveLength(1);
    expect(mockLlm.calls[0]?.userPrompt).not.toContain("Alex Rivera");
    expect(mockLlm.calls[0]?.userPrompt).not.toContain("00123-4567890");
    expect(mockLlm.calls[0]?.userPrompt).not.toContain("alex.rivera@example.test");
  });

  it("TC-IMP-07: Rule-first categorisation and LLM rule caching", async () => {
    const initialRules: CategorizationRule[] = [
      {
        id: "rule-groceries",
        pattern: "MAPLE LEAF GROCERS",
        matchType: "keyword",
        category: "groceries",
        priority: 10,
        source: "user",
      },
      {
        id: "rule-utilities",
        pattern: "^NORTHERN\\s+HYDRO",
        matchType: "regex",
        category: "utilities",
        priority: 5,
        source: "user",
      },
    ];

    expect(
      categorizeByRules({ normalizedDescription: "MAPLE LEAF GROCERS #42" }, initialRules),
    ).toBe("groceries");
    expect(
      categorizeByRules({ normalizedDescription: "NORTHERN HYDRO UTILITY" }, initialRules),
    ).toBe("utilities");
    expect(
      categorizeByRules({ normalizedDescription: "PINEWOOD COFFEE SHOP #12" }, initialRules),
    ).toBeNull();

    const mockLlm = new MockLlmProvider([
      JSON.stringify({
        suggestions: [
          {
            merchantPattern: "PINEWOOD COFFEE",
            category: "dining",
          },
        ],
      }),
    ]);

    const llmResult = await proposeCategoriesWithLlm(
      ["PINEWOOD COFFEE SHOP #12 ACCT 987654321"],
      mockLlm,
      { allowedCategories: ["groceries", "dining", "utilities", "other"] },
    );
    expect(mockLlm.calls).toHaveLength(1);
    // Ensure sensitive account numbers inside merchant strings are redacted before LLM call
    expect(mockLlm.calls[0]?.userPrompt).not.toContain("987654321");
    expect(llmResult.suggestions).toEqual([
      { merchantPattern: "PINEWOOD COFFEE", category: "dining" },
    ]);

    const cachedRules = [...initialRules, ...suggestionsToRules(llmResult.suggestions)];
    expect(
      categorizeByRules({ normalizedDescription: "PINEWOOD COFFEE SHOP #99" }, cachedRules),
    ).toBe("dining");
    // No second LLM call needed once rule is cached
    expect(mockLlm.calls).toHaveLength(1);
  });

  it("validates InstitutionProfileSchema and LLM provider selection strictly", () => {
    // Reject CSV debitCredit profile missing credit column
    const invalidCsv = InstitutionProfileSchema.safeParse({
      id: "bad-csv",
      version: 1,
      institutionName: "Bad Bank",
      format: "csv",
      accountType: "chequing",
      dateFormat: "YYYY-MM-DD",
      amountConvention: "debitCredit",
      columnMapping: {
        date: "Date",
        description: "Description",
        debit: "Debit",
      },
      transferRules: [],
      dividendRules: [],
    });
    expect(invalidCsv.success).toBe(false);

    // Reject invalid regex in detection rule
    const invalidRegex = InstitutionProfileSchema.safeParse({
      id: "bad-regex",
      version: 1,
      institutionName: "Bad Bank",
      format: "ofx",
      accountType: "chequing",
      dateFormat: "YYYYMMDD",
      amountConvention: "signed",
      columnMapping: { date: "DTPOSTED", description: "NAME", amount: "TRNAMT" },
      transferRules: [{ pattern: "[unclosed", matchType: "regex" }],
      dividendRules: [],
    });
    expect(invalidRegex.success).toBe(false);

    // Reject non-integer cents in reconciliation
    expect(() =>
      reconcileTransactions({
        openingCents: 0,
        closingCents: 100,
        transactions: [{ amountCents: 12.34 }],
      }),
    ).toThrow(ImporterValidationError);

    // Default provider uses Ollama, switches to Anthropic only when configured
    const defaultProvider = createDefaultLlmProvider({});
    expect(defaultProvider).toBeInstanceOf(OllamaProvider);

    const anthropicProvider = createDefaultLlmProvider({
      LLM_PROVIDER: "anthropic",
      ANTHROPIC_API_KEY: "test-synthetic-key",
    });
    expect(anthropicProvider).toBeInstanceOf(AnthropicProvider);
  });

  it("formats requests for OllamaProvider and AnthropicProvider via injected fetch without network I/O", async () => {
    const capturedUrls: string[] = [];
    const ollama = new OllamaProvider({
      baseUrl: "http://127.0.0.1:11434/",
      model: "llama3.2",
      fetchImpl: async (input) => {
        capturedUrls.push(String(input));
        return new Response(JSON.stringify({ message: { content: '{"suggestions":[]}' } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    const ollamaOut = await ollama.completeJson({
      systemPrompt: "sys",
      userPrompt: "usr",
    });
    expect(capturedUrls[0]).toBe("http://127.0.0.1:11434/api/chat");
    expect(ollamaOut).toBe('{"suggestions":[]}');

    const anthropic = new AnthropicProvider({
      apiKey: "synthetic-key",
      fetchImpl: async (input) => {
        capturedUrls.push(String(input));
        return new Response(
          JSON.stringify({ content: [{ type: "text", text: '{"suggestions":[]}' }] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      },
    });
    const anthropicOut = await anthropic.completeJson({
      systemPrompt: "sys",
      userPrompt: "usr",
    });
    expect(capturedUrls[1]).toBe("https://api.anthropic.com/v1/messages");
    expect(anthropicOut).toBe('{"suggestions":[]}');
  });
});
