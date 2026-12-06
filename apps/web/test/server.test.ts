import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { openDatabase } from "@tamarack/db";
import type { PlanInput } from "@tamarack/engine";
import {
  MockLlmProvider,
  type InstitutionProfileInput,
  type LlmProvider,
} from "@tamarack/importers";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/server/app.js";

const ENGINE_FIXTURES_DIR = resolve(import.meta.dirname, "../../../packages/engine/test/fixtures");

function makeSamplePlan(taxMode: "flat" | "canadian" = "flat"): PlanInput {
  return {
    schemaVersion: 1,
    startYear: 2026,
    person: {
      birthYear: 1990,
      province: "ON",
      retirementAge: 65,
      endAge: 38,
    },
    accounts: [
      {
        id: "tfsa",
        name: "TFSA",
        type: "TFSA",
        openingBalance: 100_000,
        expectedReturn: 0.05,
      },
    ],
    income: [
      {
        id: "salary",
        name: "Salary",
        annualAmountToday: 80_000,
        growthRate: 0,
        startYear: 2026,
        endYear: null,
        taxTreatment: "employment",
      },
    ],
    expenses: [
      {
        id: "living",
        name: "Living",
        category: "living",
        amountToday: 3_000,
        frequency: { kind: "monthly" },
        inflationRate: 0,
      },
    ],
    events: [],
    assumptions: {
      inflation: 0.02,
      taxMode,
      ...(taxMode === "flat" ? { flatTaxRate: 0.2 } : {}),
    },
    cashFlow: {
      surplusPriority: ["tfsa"],
      shortfallPriority: ["tfsa"],
    },
  };
}

describe("Fastify API", () => {
  const closers: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (closers.length > 0) {
      const close = closers.pop();
      if (close) {
        await close();
      }
    }
  });

  function setupServer(
    taxDataDir = ENGINE_FIXTURES_DIR,
    extra: { dataDir?: string; llmProvider?: LlmProvider } = {},
  ) {
    const db = openDatabase(extra.dataDir ? { dataDir: extra.dataDir } : { filename: ":memory:" });
    const app = buildServer({
      db,
      taxDataDir,
      dataDir: extra.dataDir,
      llmProvider: extra.llmProvider,
    });
    closers.push(async () => {
      await app.close();
      db.close();
    });
    return app;
  }

  it("responds to GET /api/health", async () => {
    const app = setupServer();
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it("supports Plan and Scenario CRUD with Zod 400 validation and 404 handling", async () => {
    const app = setupServer();

    // 400 on invalid payload
    const badRes = await app.inject({
      method: "POST",
      url: "/api/plans",
      payload: { name: "", plan: {} },
    });
    expect(badRes.statusCode).toBe(400);
    expect(badRes.json().error).toBe("ValidationError");

    // 404 on missing plan
    const missingRes = await app.inject({ method: "GET", url: "/api/plans/nonexistent" });
    expect(missingRes.statusCode).toBe(404);

    // Create plan
    const createRes = await app.inject({
      method: "POST",
      url: "/api/plans",
      payload: { name: "Ontario Starter", plan: makeSamplePlan() },
    });
    expect(createRes.statusCode).toBe(201);
    const planId = createRes.json().plan.id as string;

    // List & Get
    const listRes = await app.inject({ method: "GET", url: "/api/plans" });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().plans).toHaveLength(1);

    // Update plan
    const updateRes = await app.inject({
      method: "PUT",
      url: `/api/plans/${planId}`,
      payload: { name: "Renamed Plan" },
    });
    expect(updateRes.statusCode).toBe(200);
    expect(updateRes.json().plan.name).toBe("Renamed Plan");

    // Create scenario
    const scCreate = await app.inject({
      method: "POST",
      url: `/api/plans/${planId}/scenarios`,
      payload: { name: "Lower tax", overrides: { assumptions: { flatTaxRate: 0.1 } } },
    });
    expect(scCreate.statusCode).toBe(201);
    const scId = scCreate.json().scenario.id as string;

    // Update & list scenarios
    const scUpdate = await app.inject({
      method: "PUT",
      url: `/api/scenarios/${scId}`,
      payload: { name: "Zero tax", overrides: { assumptions: { flatTaxRate: 0 } } },
    });
    expect(scUpdate.statusCode).toBe(200);
    expect(scUpdate.json().scenario.name).toBe("Zero tax");

    const scList = await app.inject({ method: "GET", url: `/api/plans/${planId}/scenarios` });
    expect(scList.statusCode).toBe(200);
    expect(scList.json().scenarios).toHaveLength(1);

    // Delete scenario & plan
    const scDelete = await app.inject({ method: "DELETE", url: `/api/scenarios/${scId}` });
    expect(scDelete.statusCode).toBe(200);
    const planDelete = await app.inject({ method: "DELETE", url: `/api/plans/${planId}` });
    expect(planDelete.statusCode).toBe(200);
  });

  it("projects flat and canadian plans and compares scenarios via /project and /compare", async () => {
    const app = setupServer(ENGINE_FIXTURES_DIR);

    const flatCreate = await app.inject({
      method: "POST",
      url: "/api/plans",
      payload: { name: "Flat Plan", plan: makeSamplePlan("flat") },
    });
    const flatId = flatCreate.json().plan.id as string;

    await app.inject({
      method: "POST",
      url: `/api/plans/${flatId}/scenarios`,
      payload: {
        id: "save-more",
        name: "Higher income",
        overrides: {
          income: [
            {
              id: "salary",
              name: "Salary",
              annualAmountToday: 100_000,
              growthRate: 0,
              startYear: 2026,
              endYear: null,
              taxTreatment: "employment",
            },
          ],
        },
      },
    });

    const flatProj = await app.inject({
      method: "POST",
      url: `/api/plans/${flatId}/project`,
      payload: {},
    });
    expect(flatProj.statusCode).toBe(200);
    expect(flatProj.json().result.rows).toHaveLength(3);

    const compareRes = await app.inject({
      method: "POST",
      url: `/api/plans/${flatId}/compare`,
      payload: {},
    });
    expect(compareRes.statusCode).toBe(200);
    expect(compareRes.json().diffs["save-more"].summary.netWorthAtEnd.delta).toBeGreaterThan(0);

    // Canadian mode using fixtures
    const cadCreate = await app.inject({
      method: "POST",
      url: "/api/plans",
      payload: { name: "Canadian Plan", plan: makeSamplePlan("canadian") },
    });
    const cadId = cadCreate.json().plan.id as string;

    const cadProj = await app.inject({
      method: "POST",
      url: `/api/plans/${cadId}/project`,
      payload: {},
    });
    expect(cadProj.statusCode).toBe(200);
    expect(cadProj.json().result.rows[0].taxDataStatus).toBe("final");
    expect(cadProj.json().result.rows[1].taxDataStatus).toBe("projected");
    expect(cadProj.json().result.meta.taxDataVersions.federal).toContain("2026(final)");
  });

  it("ignores _drafts unless includeDrafts is explicitly requested for Canadian mode", async () => {
    const tempTaxDir = mkdtempSync(join(tmpdir(), "tamarack-drafts-only-"));
    const draft2026Dir = join(tempTaxDir, "_drafts", "2026");
    mkdirSync(draft2026Dir, { recursive: true });
    writeFileSync(
      join(draft2026Dir, "federal.json"),
      JSON.stringify({
        jurisdiction: "federal",
        year: 2026,
        status: "projected",
        sources: [],
        verifiedOn: "TODO",
        brackets: [{ upTo: null, rate: 0.14 }],
        values: { basicPersonalAmount: { amount: 16452 } },
      }),
    );
    writeFileSync(
      join(draft2026Dir, "ON.json"),
      JSON.stringify({
        jurisdiction: "ON",
        year: 2026,
        status: "projected",
        sources: [],
        verifiedOn: "TODO",
        brackets: [{ upTo: null, rate: 0.0505 }],
        surtax: {
          threshold1: { amount: 5818 },
          rate1: 0.2,
          threshold2: { amount: 7446 },
          rate2: 0.36,
        },
        healthPremiumTiers: [{ minIncome: 0, upTo: null, base: 0, rate: 0, cap: 0 }],
        values: { basicPersonalAmount: { amount: 12989 } },
      }),
    );
    closers.push(async () => {
      rmSync(tempTaxDir, { recursive: true, force: true });
    });
    const app = setupServer(tempTaxDir);

    const cadCreate = await app.inject({
      method: "POST",
      url: "/api/plans",
      payload: { name: "Draft Canadian Plan", plan: makeSamplePlan("canadian") },
    });
    const cadId = cadCreate.json().plan.id as string;

    const withoutDrafts = await app.inject({
      method: "POST",
      url: `/api/plans/${cadId}/project`,
      payload: { includeDrafts: false },
    });
    expect(withoutDrafts.statusCode).toBe(422);
    expect(withoutDrafts.json().error).toBe("NoTaxDataError");

    const withDrafts = await app.inject({
      method: "POST",
      url: `/api/plans/${cadId}/project`,
      payload: { includeDrafts: true },
    });
    expect(withDrafts.statusCode).toBe(200);
    expect(withDrafts.json().includeDrafts).toBe(true);
    expect(withDrafts.json().result.rows[0].taxDataStatus).toBe("projected");
  });

  it("supports end-to-end Milestone 6 importer workflow: redaction preview, LLM proposal, approval, reconciliation block/pass, deduplication, and category overrides", async () => {
    const tempDir = mkdtempSync(join(tmpdir(), "tamarack-web-importers-"));
    closers.push(async () => {
      rmSync(tempDir, { recursive: true, force: true });
    });

    const proposedProfile: InstitutionProfileInput = {
      id: "synthetic-maple-csv",
      version: 1,
      institutionName: "Maple Synthetic Bank",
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

    const mockLlm = new MockLlmProvider([
      JSON.stringify(proposedProfile),
      JSON.stringify({
        suggestions: [{ merchantPattern: "PINEWOOD COFFEE", category: "dining" }],
      }),
    ]);

    const app = setupServer(ENGINE_FIXTURES_DIR, {
      dataDir: tempDir,
      llmProvider: mockLlm,
    });

    const syntheticCsv = [
      "Account Number,Account Holder,Posted Date,Description,Amount",
      '00123-4567890,Alex Rivera,2026-02-01,"INTERAC E-TRANSFER TO JORDAN TAYLOR alex.rivera@example.test",-250.00',
      '00123-4567890,Alex Rivera,2026-02-03,"PINEWOOD COFFEE #15",-6.75',
    ].join("\n");

    // 1. Preview redaction before any LLM call
    const previewRedactRes = await app.inject({
      method: "POST",
      url: "/api/imports/preview-redaction",
      payload: { rawContent: syntheticCsv },
    });
    expect(previewRedactRes.statusCode).toBe(200);
    expect(mockLlm.calls).toHaveLength(0);
    const redactBody = previewRedactRes.json();
    expect(redactBody.redactedSample.redactedPayload).not.toContain("Alex Rivera");
    expect(redactBody.redactedSample.redactedPayload).not.toContain("00123-4567890");
    expect(redactBody.redactedSample.redactedPayload).not.toContain("alex.rivera@example.test");
    expect(redactBody.redactedSample.redactedPayload).not.toContain("JORDAN TAYLOR");

    // 2. Propose profile via LLM (must NOT auto-save)
    const proposeRes = await app.inject({
      method: "POST",
      url: "/api/imports/propose-profile",
      payload: { rawContent: syntheticCsv },
    });
    expect(proposeRes.statusCode).toBe(200);
    expect(mockLlm.calls).toHaveLength(1);
    expect(proposeRes.json().profile.id).toBe("synthetic-maple-csv");

    const profilesBeforeApprove = await app.inject({
      method: "GET",
      url: "/api/imports/profiles",
    });
    expect(profilesBeforeApprove.json().profiles).toHaveLength(0);

    // 3. Preview parsed rows & reconciliation before saving
    const previewExecRes = await app.inject({
      method: "POST",
      url: "/api/imports/preview-execution",
      payload: {
        rawContent: syntheticCsv,
        profile: proposeRes.json().profile,
        accountId: "chequing",
        openingCents: 100000,
        closingCents: 74325,
      },
    });
    expect(previewExecRes.statusCode).toBe(200);
    expect(previewExecRes.json().reconciliation.status).toBe("reconciled");
    expect(previewExecRes.json().rows).toHaveLength(2);

    // 4. Approve and save profile (writes to <tempDir>/profiles/)
    const saveProfileRes = await app.inject({
      method: "POST",
      url: "/api/imports/profiles",
      payload: { profile: proposeRes.json().profile },
    });
    expect(saveProfileRes.statusCode).toBe(201);
    expect(existsSync(join(tempDir, "profiles/synthetic-maple-csv.json"))).toBe(true);

    // 5. Reconciliation mismatch blocks import with HTTP 422 and saves nothing
    const badExecRes = await app.inject({
      method: "POST",
      url: "/api/imports/execute",
      payload: {
        rawContent: syntheticCsv,
        fileName: "feb-2026.csv",
        profileId: "synthetic-maple-csv",
        accountId: "chequing",
        openingCents: 100000,
        closingCents: 99999,
      },
    });
    expect(badExecRes.statusCode).toBe(422);
    expect(badExecRes.json().error).toBe("ReconciliationError");

    const txAfterFailed = await app.inject({ method: "GET", url: "/api/transactions" });
    expect(txAfterFailed.json().transactions).toHaveLength(0);

    // 6. Matching reconciliation succeeds and writes raw file audit trail
    const goodExecRes = await app.inject({
      method: "POST",
      url: "/api/imports/execute",
      payload: {
        rawContent: syntheticCsv,
        fileName: "feb-2026.csv",
        profileId: "synthetic-maple-csv",
        accountId: "chequing",
        openingCents: 100000,
        closingCents: 74325,
      },
    });
    expect(goodExecRes.statusCode).toBe(201);
    expect(goodExecRes.json().importedCount).toBe(2);
    expect(goodExecRes.json().duplicateCount).toBe(0);
    const rawFilePath = goodExecRes.json().batch.rawFilePath as string;
    expect(existsSync(join(tempDir, rawFilePath))).toBe(true);

    // 7. Re-importing identical file detects duplicates and imports 0 duplicates
    const dupExecRes = await app.inject({
      method: "POST",
      url: "/api/imports/execute",
      payload: {
        rawContent: syntheticCsv,
        fileName: "feb-2026-copy.csv",
        profileId: "synthetic-maple-csv",
        accountId: "chequing",
        openingCents: 100000,
        closingCents: 74325,
      },
    });
    expect(dupExecRes.statusCode).toBe(201);
    expect(dupExecRes.json().importedCount).toBe(0);
    expect(dupExecRes.json().duplicateCount).toBe(2);

    // 8. Opt-in LLM categorization caches rules and updates uncategorized transactions
    const llmCatRes = await app.inject({
      method: "POST",
      url: "/api/imports/categorize-llm",
      payload: {
        descriptions: ["PINEWOOD COFFEE #15"],
        approveAndSaveRules: true,
      },
    });
    expect(llmCatRes.statusCode).toBe(200);
    expect(llmCatRes.json().savedRules).toHaveLength(1);

    const txListRes = await app.inject({ method: "GET", url: "/api/transactions" });
    const transactions = txListRes.json().transactions as Array<{
      id: string;
      amountCents: number;
      category: string;
      normalizedDescription: string;
    }>;
    expect(transactions).toHaveLength(2);
    const coffeeTx = transactions.find((t) => t.normalizedDescription.includes("PINEWOOD COFFEE"));
    expect(coffeeTx?.amountCents).toBe(-675);
    expect(coffeeTx?.category).toBe("dining");

    // 9. Manual category override on a transaction
    if (!coffeeTx) throw new Error("Expected coffeeTx");
    const overrideRes = await app.inject({
      method: "PATCH",
      url: `/api/transactions/${coffeeTx.id}/category`,
      payload: { category: "coffee_shops", saveRule: true, rulePattern: "PINEWOOD COFFEE" },
    });
    expect(overrideRes.statusCode).toBe(200);
    expect(overrideRes.json().transaction.category).toBe("coffee_shops");
    expect(overrideRes.json().transaction.categoryOverridden).toBe(true);
  });

  it("runs Monte Carlo via worker_threads and withdrawal optimization via /monte-carlo and /optimize-withdrawals", async () => {
    const app = setupServer(ENGINE_FIXTURES_DIR);

    const createRes = await app.inject({
      method: "POST",
      url: "/api/plans",
      payload: { name: "MC Plan", plan: makeSamplePlan("flat") },
    });
    const planId = createRes.json().plan.id as string;

    const mcRes = await app.inject({
      method: "POST",
      url: `/api/plans/${planId}/monte-carlo`,
      payload: {
        paths: 50,
        seed: 42,
        accountVolatilities: { tfsa: 0.15 },
        inflationVolatility: 0.01,
      },
    });
    expect(mcRes.statusCode).toBe(200);
    const mcBody = mcRes.json();
    expect(mcBody.result.meta.seed).toBe(42);
    expect(mcBody.result.meta.paths).toBe(50);
    expect(mcBody.result.bands).toHaveLength(3);
    expect(mcBody.result.successProbability).toBeGreaterThanOrEqual(0);
    expect(mcBody.result.successProbability).toBeLessThanOrEqual(1);

    const optRes = await app.inject({
      method: "POST",
      url: `/api/plans/${planId}/optimize-withdrawals`,
      payload: {},
    });
    expect(optRes.statusCode).toBe(200);
    const optBody = optRes.json();
    expect(optBody.result.comparisons).toHaveLength(4);
    expect(optBody.result.bestByAfterTaxEstate).toBeTruthy();
  });
});
