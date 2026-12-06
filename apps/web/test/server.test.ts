import { resolve } from "node:path";
import { openDatabase } from "@tamarack/db";
import type { PlanInput } from "@tamarack/engine";
import { afterEach, describe, expect, it } from "vitest";
import { buildServer } from "../src/server/app.js";

const ENGINE_FIXTURES_DIR = resolve(import.meta.dirname, "../../../packages/engine/test/fixtures");
const REPO_TAX_DATA_DIR = resolve(import.meta.dirname, "../../../tax-data");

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

  function setupServer(taxDataDir = ENGINE_FIXTURES_DIR) {
    const db = openDatabase({ filename: ":memory:" });
    const app = buildServer({ db, taxDataDir });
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
    const app = setupServer(REPO_TAX_DATA_DIR);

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
});
