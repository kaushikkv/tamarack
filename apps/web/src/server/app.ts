import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import fastifyStatic from "@fastify/static";
import {
  DbValidationError,
  NotFoundError,
  createPlan,
  createScenario,
  deletePlan,
  deleteScenario,
  getPlan,
  listPlans,
  listScenarios,
  toEngineScenario,
  updatePlan,
  updateScenario,
  type DatabaseConnection,
} from "@tamarack/db";
import {
  ALL_WITHDRAWAL_STRATEGIES,
  MissingTaxValueError,
  MonteCarloOptionsSchema,
  NotImplementedError,
  ValidationError,
  WithdrawalStrategySchema,
  applyScenario,
  compareWithdrawalStrategies,
  diffProjections,
  projectPlan,
  runScenarios,
  type PlanInput,
  type ProjectPlanOptions,
  type ProjectionDiff,
} from "@tamarack/engine";
import {
  ImporterParseError,
  ImporterValidationError,
  LlmProviderError,
  ReconciliationError,
  type LlmProvider,
} from "@tamarack/importers";
import {
  NoTaxDataError,
  TaxDataValidationError,
  createTaxRulesProvider,
  loadTaxData,
  type TaxDataWarning,
} from "@tamarack/tax-data";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError, z } from "zod";
import { registerImportRoutes } from "./import-routes.js";
import { runMonteCarloInWorker } from "./workers/monte-carlo-runner.js";

export interface BuildServerOptions {
  db: DatabaseConnection;
  taxDataDir?: string;
  staticDir?: string;
  dataDir?: string;
  llmProvider?: LlmProvider;
}

const CreatePlanBodySchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1),
  plan: z.unknown(),
});

const UpdatePlanBodySchema = z.object({
  name: z.string().min(1).optional(),
  plan: z.unknown().optional(),
});

const CreateScenarioBodySchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1),
  overrides: z.unknown(),
});

const UpdateScenarioBodySchema = z.object({
  name: z.string().min(1).optional(),
  overrides: z.unknown().optional(),
});

const ProjectBodySchema = z
  .object({
    includeDrafts: z.boolean().optional(),
  })
  .optional()
  .default({});

const CompareBodySchema = z
  .object({
    scenarioIds: z.array(z.string().min(1)).optional(),
    includeDrafts: z.boolean().optional(),
  })
  .optional()
  .default({});

const MonteCarloBodySchema = MonteCarloOptionsSchema.extend({
  includeDrafts: z.boolean().optional().default(false),
});

const OptimizeWithdrawalsBodySchema = z
  .object({
    strategies: z.array(WithdrawalStrategySchema).min(1).optional(),
    includeDrafts: z.boolean().optional().default(false),
  })
  .optional()
  .default({});

function parseBody<S extends z.ZodTypeAny>(schema: S, body: unknown): z.output<S> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new ValidationError("Invalid request body", issues);
  }
  return parsed.data as z.output<S>;
}

function planNeedsTaxRules(plan: PlanInput): boolean {
  if (plan.assumptions.taxMode === "canadian") {
    return true;
  }
  return plan.events.some((event) => event.closingCosts.landTransferTax === "auto");
}

function buildTaxProviderForPlan(
  plan: PlanInput,
  taxDataDir: string,
  includeDrafts: boolean,
): {
  options: ProjectPlanOptions;
  taxDataWarnings: ReadonlyArray<TaxDataWarning>;
  taxDataVersions: Record<string, string>;
} {
  const registry = loadTaxData(taxDataDir, { includeDrafts });
  const provider = createTaxRulesProvider(registry, {
    inflation: plan.assumptions.inflation ?? 0.02,
    indexTaxBrackets: plan.assumptions.indexTaxBrackets ?? true,
  });

  const taxDataVersions: Record<string, string> = {};
  for (const [jurisdiction, files] of Object.entries(registry.filesByJurisdiction)) {
    const years = files.map((f) => `${f.year}(${f.status})`);
    taxDataVersions[jurisdiction] = years.join(", ");
  }

  return {
    options: { taxRules: provider },
    taxDataWarnings: provider.warnings,
    taxDataVersions,
  };
}

/** Build the configured Fastify server instance without binding a TCP port. */
export function buildServer(options: BuildServerOptions): FastifyInstance {
  const app = Fastify({ logger: false });
  const { db } = options;
  const taxDataDir = resolve(options.taxDataDir ?? process.env.TAX_DATA_DIR ?? "./tax-data");

  app.setErrorHandler((err, _request, reply) => {
    if (
      err instanceof ValidationError ||
      err instanceof DbValidationError ||
      err instanceof ImporterValidationError
    ) {
      return reply.status(400).send({
        error: err.name,
        message: err.message,
        issues: err.issues,
      });
    }
    if (err instanceof ImporterParseError) {
      return reply.status(400).send({
        error: err.name,
        message: err.message,
        rowIndex: err.rowIndex,
      });
    }
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: "ValidationError",
        message: "Invalid request payload",
        issues: err.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      });
    }
    if (err instanceof NotFoundError) {
      return reply.status(404).send({
        error: err.name,
        message: err.message,
      });
    }
    if (err instanceof ReconciliationError) {
      return reply.status(422).send({
        error: err.name,
        message: err.message,
        details: err.details,
      });
    }
    if (
      err instanceof NoTaxDataError ||
      err instanceof MissingTaxValueError ||
      err instanceof NotImplementedError ||
      err instanceof TaxDataValidationError
    ) {
      return reply.status(422).send({
        error: err.name,
        message: err.message,
      });
    }
    if (err instanceof LlmProviderError) {
      return reply.status(502).send({
        error: err.name,
        message: err.message,
      });
    }

    const message = err instanceof Error ? err.message : "Internal server error";
    return reply.status(500).send({
      error: "InternalServerError",
      message,
    });
  });

  app.get("/api/health", async () => ({ ok: true }));

  app.get("/api/plans", async () => ({
    plans: listPlans(db),
  }));

  app.post("/api/plans", async (request, reply) => {
    const body = parseBody(CreatePlanBodySchema, request.body);
    const created = createPlan(db, {
      id: body.id,
      name: body.name,
      plan: body.plan as PlanInput,
    });
    return reply.status(201).send({ plan: created });
  });

  app.get<{ Params: { id: string } }>("/api/plans/:id", async (request) => {
    const plan = getPlan(db, request.params.id);
    if (!plan) {
      throw new NotFoundError("Plan", request.params.id);
    }
    return { plan };
  });

  app.put<{ Params: { id: string } }>("/api/plans/:id", async (request) => {
    const body = parseBody(UpdatePlanBodySchema, request.body);
    const updated = updatePlan(db, request.params.id, {
      name: body.name,
      plan: body.plan as PlanInput | undefined,
    });
    if (!updated) {
      throw new NotFoundError("Plan", request.params.id);
    }
    return { plan: updated };
  });

  app.delete<{ Params: { id: string } }>("/api/plans/:id", async (request) => {
    const deleted = deletePlan(db, request.params.id);
    if (!deleted) {
      throw new NotFoundError("Plan", request.params.id);
    }
    return { deleted: true };
  });

  app.get<{ Params: { id: string } }>("/api/plans/:id/scenarios", async (request) => {
    const plan = getPlan(db, request.params.id);
    if (!plan) {
      throw new NotFoundError("Plan", request.params.id);
    }
    return { scenarios: listScenarios(db, request.params.id) };
  });

  app.post<{ Params: { id: string } }>("/api/plans/:id/scenarios", async (request, reply) => {
    const body = parseBody(CreateScenarioBodySchema, request.body);
    const created = createScenario(db, request.params.id, {
      id: body.id,
      name: body.name,
      overrides: body.overrides,
    });
    return reply.status(201).send({ scenario: created });
  });

  app.put<{ Params: { id: string } }>("/api/scenarios/:id", async (request) => {
    const body = parseBody(UpdateScenarioBodySchema, request.body);
    const updated = updateScenario(db, request.params.id, {
      name: body.name,
      overrides: body.overrides,
    });
    if (!updated) {
      throw new NotFoundError("Scenario", request.params.id);
    }
    return { scenario: updated };
  });

  app.delete<{ Params: { id: string } }>("/api/scenarios/:id", async (request) => {
    const deleted = deleteScenario(db, request.params.id);
    if (!deleted) {
      throw new NotFoundError("Scenario", request.params.id);
    }
    return { deleted: true };
  });

  app.post<{ Params: { id: string } }>("/api/plans/:id/project", async (request) => {
    const stored = getPlan(db, request.params.id);
    if (!stored) {
      throw new NotFoundError("Plan", request.params.id);
    }
    const body = parseBody(ProjectBodySchema, request.body ?? {});
    const includeDrafts = Boolean(body.includeDrafts);

    if (planNeedsTaxRules(stored.plan)) {
      const {
        options: runOptions,
        taxDataWarnings,
        taxDataVersions,
      } = buildTaxProviderForPlan(stored.plan, taxDataDir, includeDrafts);
      const result = projectPlan(stored.plan, runOptions);
      return {
        result: {
          ...result,
          meta: {
            ...result.meta,
            taxDataVersions,
          },
        },
        taxDataWarnings,
        includeDrafts,
      };
    }

    const result = projectPlan(stored.plan);
    return {
      result,
      taxDataWarnings: [],
      includeDrafts: false,
    };
  });

  app.post<{ Params: { id: string } }>("/api/plans/:id/compare", async (request) => {
    const stored = getPlan(db, request.params.id);
    if (!stored) {
      throw new NotFoundError("Plan", request.params.id);
    }
    const body = parseBody(CompareBodySchema, request.body ?? {});
    const includeDrafts = Boolean(body.includeDrafts);

    const allScenarios = listScenarios(db, request.params.id);
    const selectedStored = body.scenarioIds
      ? body.scenarioIds.map((scId) => {
          const found = allScenarios.find((s) => s.id === scId);
          if (!found) {
            throw new NotFoundError("Scenario", scId);
          }
          return found;
        })
      : allScenarios;

    const engineScenarios = selectedStored.map(toEngineScenario);
    const needsTaxData =
      planNeedsTaxRules(stored.plan) ||
      engineScenarios.some((sc) => planNeedsTaxRules(applyScenario(stored.plan, sc)));

    let runOptions: ProjectPlanOptions = {};
    let taxDataWarnings: ReadonlyArray<TaxDataWarning> = [];
    let taxDataVersions: Record<string, string> = {};

    if (needsTaxData) {
      const built = buildTaxProviderForPlan(stored.plan, taxDataDir, includeDrafts);
      runOptions = built.options;
      taxDataWarnings = built.taxDataWarnings;
      taxDataVersions = built.taxDataVersions;
    }

    const runs = runScenarios(stored.plan, engineScenarios, runOptions);
    const diffs: Record<string, ProjectionDiff> = {};
    for (const sc of engineScenarios) {
      const scenarioResult = runs.scenarios[sc.id];
      if (scenarioResult) {
        diffs[sc.id] = diffProjections(runs.base, scenarioResult, stored.plan.person.retirementAge);
      }
    }

    return {
      base: {
        ...runs.base,
        meta: {
          ...runs.base.meta,
          taxDataVersions,
        },
      },
      scenarios: runs.scenarios,
      diffs,
      taxDataWarnings,
      includeDrafts: needsTaxData ? includeDrafts : false,
    };
  });

  app.post<{ Params: { id: string } }>("/api/plans/:id/monte-carlo", async (request) => {
    const stored = getPlan(db, request.params.id);
    if (!stored) {
      throw new NotFoundError("Plan", request.params.id);
    }
    const body = parseBody(MonteCarloBodySchema, request.body ?? {});
    const { includeDrafts, ...mcOptions } = body;

    const needsTaxData = planNeedsTaxRules(stored.plan);
    let taxDataWarnings: ReadonlyArray<TaxDataWarning> = [];
    let taxDataVersions: Record<string, string> = {};
    let taxDataConfig:
      | {
          taxDataDir: string;
          includeDrafts: boolean;
          inflation: number;
          indexTaxBrackets: boolean;
        }
      | undefined;

    if (needsTaxData) {
      const built = buildTaxProviderForPlan(stored.plan, taxDataDir, includeDrafts);
      taxDataWarnings = built.taxDataWarnings;
      taxDataVersions = built.taxDataVersions;
      taxDataConfig = {
        taxDataDir,
        includeDrafts,
        inflation: stored.plan.assumptions.inflation ?? 0.02,
        indexTaxBrackets: stored.plan.assumptions.indexTaxBrackets ?? true,
      };
    }

    const result = await runMonteCarloInWorker({
      plan: stored.plan,
      options: mcOptions,
      taxDataConfig,
    });

    return {
      result,
      taxDataWarnings,
      taxDataVersions,
      includeDrafts: needsTaxData ? includeDrafts : false,
    };
  });

  app.post<{ Params: { id: string } }>("/api/plans/:id/optimize-withdrawals", async (request) => {
    const stored = getPlan(db, request.params.id);
    if (!stored) {
      throw new NotFoundError("Plan", request.params.id);
    }
    const body = parseBody(OptimizeWithdrawalsBodySchema, request.body ?? {});
    const includeDrafts = Boolean(body.includeDrafts);
    const strategies = body.strategies ?? ALL_WITHDRAWAL_STRATEGIES;

    const needsTaxData = planNeedsTaxRules(stored.plan);
    let runOptions: ProjectPlanOptions = {};
    let taxDataWarnings: ReadonlyArray<TaxDataWarning> = [];

    if (needsTaxData) {
      const built = buildTaxProviderForPlan(stored.plan, taxDataDir, includeDrafts);
      runOptions = built.options;
      taxDataWarnings = built.taxDataWarnings;
    }

    const result = compareWithdrawalStrategies(stored.plan, strategies, runOptions);
    return {
      result,
      taxDataWarnings,
      includeDrafts: needsTaxData ? includeDrafts : false,
    };
  });

  registerImportRoutes(app, {
    db,
    dataDir: options.dataDir,
    llmProvider: options.llmProvider,
  });

  if (options.staticDir && existsSync(join(options.staticDir, "index.html"))) {
    app.register(fastifyStatic, {
      root: options.staticDir,
      prefix: "/",
    });

    app.setNotFoundHandler((request, reply) => {
      if (request.url.startsWith("/api/")) {
        return reply.status(404).send({
          error: "NotFoundError",
          message: `Route ${request.method} ${request.url} not found`,
        });
      }
      return reply.sendFile("index.html");
    });
  }

  return app;
}
