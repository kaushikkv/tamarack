import { randomUUID } from "node:crypto";
import {
  PlanSchema,
  ScenarioSchema,
  type Plan,
  type PlanInput,
  type Scenario,
} from "@tamarack/engine";
import type Database from "better-sqlite3";
import { z } from "zod";
import { DbValidationError, NotFoundError } from "./errors.js";

export interface StoredPlan {
  id: string;
  name: string;
  plan: Plan;
  createdAt: string;
  updatedAt: string;
}

export interface StoredScenario {
  id: string;
  basePlanId: string;
  name: string;
  overrides: unknown;
  createdAt: string;
  updatedAt: string;
}

export interface CreatePlanInput {
  id?: string;
  name: string;
  plan: PlanInput;
}

export interface UpdatePlanInput {
  name?: string;
  plan?: PlanInput;
}

export interface CreateScenarioInput {
  id?: string;
  name: string;
  overrides: unknown;
}

export interface UpdateScenarioInput {
  name?: string;
  overrides?: unknown;
}

const CreatePlanSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1),
  plan: PlanSchema,
});

const UpdatePlanSchema = z
  .object({
    name: z.string().min(1).optional(),
    plan: PlanSchema.optional(),
  })
  .refine((data) => data.name !== undefined || data.plan !== undefined, {
    message: "At least one of name or plan must be provided",
  });

const CreateScenarioBodySchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(1),
  overrides: z.unknown(),
});

const UpdateScenarioBodySchema = z
  .object({
    name: z.string().min(1).optional(),
    overrides: z.unknown().optional(),
  })
  .refine((data) => data.name !== undefined || data.overrides !== undefined, {
    message: "At least one of name or overrides must be provided",
  });

interface PlanRow {
  id: string;
  name: string;
  payload: string;
  created_at: string;
  updated_at: string;
}

interface ScenarioRow {
  id: string;
  base_plan_id: string;
  name: string;
  overrides: string;
  created_at: string;
  updated_at: string;
}

function parseOrThrow<S extends z.ZodTypeAny>(
  schema: S,
  input: unknown,
  label: string,
): z.output<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join("."),
      message: issue.message,
    }));
    throw new DbValidationError(`Invalid ${label}`, issues);
  }
  return parsed.data as z.output<S>;
}

function hydratePlan(row: PlanRow): StoredPlan {
  const rawPayload: unknown = JSON.parse(row.payload);
  const plan = parseOrThrow(PlanSchema, rawPayload, "stored plan");
  return {
    id: row.id,
    name: row.name,
    plan,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function hydrateScenario(row: ScenarioRow): StoredScenario {
  const rawOverrides: unknown = JSON.parse(row.overrides);
  const scenario = parseOrThrow(
    ScenarioSchema,
    {
      id: row.id,
      basePlanId: row.base_plan_id,
      name: row.name,
      overrides: rawOverrides,
    },
    "stored scenario",
  );
  return {
    id: scenario.id,
    basePlanId: scenario.basePlanId,
    name: scenario.name,
    overrides: scenario.overrides,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function toEngineScenario(stored: StoredScenario): Scenario {
  return {
    id: stored.id,
    basePlanId: stored.basePlanId,
    name: stored.name,
    overrides: stored.overrides,
  };
}

export function listPlans(db: Database.Database): StoredPlan[] {
  const rows = db
    .prepare(
      "SELECT id, name, payload, created_at, updated_at FROM plans ORDER BY updated_at DESC, id ASC",
    )
    .all() as PlanRow[];
  return rows.map(hydratePlan);
}

export function getPlan(db: Database.Database, id: string): StoredPlan | null {
  const row = db
    .prepare("SELECT id, name, payload, created_at, updated_at FROM plans WHERE id = ?")
    .get(id) as PlanRow | undefined;
  return row ? hydratePlan(row) : null;
}

export function createPlan(db: Database.Database, input: CreatePlanInput): StoredPlan {
  const parsed = parseOrThrow(CreatePlanSchema, input, "plan");
  const id = parsed.id ?? randomUUID();
  const now = new Date().toISOString();

  db.prepare(
    "INSERT INTO plans (id, name, payload, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
  ).run(id, parsed.name, JSON.stringify(parsed.plan), now, now);

  return {
    id,
    name: parsed.name,
    plan: parsed.plan,
    createdAt: now,
    updatedAt: now,
  };
}

export function updatePlan(
  db: Database.Database,
  id: string,
  input: UpdatePlanInput,
): StoredPlan | null {
  const existing = getPlan(db, id);
  if (!existing) {
    return null;
  }

  const parsed = parseOrThrow(UpdatePlanSchema, input, "plan update");
  const nextName = parsed.name ?? existing.name;
  const nextPlan = parsed.plan ?? existing.plan;
  const now = new Date().toISOString();

  db.prepare("UPDATE plans SET name = ?, payload = ?, updated_at = ? WHERE id = ?").run(
    nextName,
    JSON.stringify(nextPlan),
    now,
    id,
  );

  return {
    id,
    name: nextName,
    plan: nextPlan,
    createdAt: existing.createdAt,
    updatedAt: now,
  };
}

export function deletePlan(db: Database.Database, id: string): boolean {
  const result = db.prepare("DELETE FROM plans WHERE id = ?").run(id);
  return result.changes > 0;
}

export function listScenarios(db: Database.Database, basePlanId: string): StoredScenario[] {
  const rows = db
    .prepare(
      "SELECT id, base_plan_id, name, overrides, created_at, updated_at FROM scenarios WHERE base_plan_id = ? ORDER BY created_at ASC, id ASC",
    )
    .all(basePlanId) as ScenarioRow[];
  return rows.map(hydrateScenario);
}

export function getScenario(db: Database.Database, id: string): StoredScenario | null {
  const row = db
    .prepare(
      "SELECT id, base_plan_id, name, overrides, created_at, updated_at FROM scenarios WHERE id = ?",
    )
    .get(id) as ScenarioRow | undefined;
  return row ? hydrateScenario(row) : null;
}

export function createScenario(
  db: Database.Database,
  basePlanId: string,
  input: CreateScenarioInput,
): StoredScenario {
  const basePlan = getPlan(db, basePlanId);
  if (!basePlan) {
    throw new NotFoundError("Plan", basePlanId);
  }

  const parsedBody = parseOrThrow(CreateScenarioBodySchema, input, "scenario");
  const id = parsedBody.id ?? randomUUID();
  const validatedScenario = parseOrThrow(
    ScenarioSchema,
    {
      id,
      basePlanId,
      name: parsedBody.name,
      overrides: parsedBody.overrides ?? {},
    },
    "scenario",
  );
  const now = new Date().toISOString();

  db.prepare(
    "INSERT INTO scenarios (id, base_plan_id, name, overrides, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)",
  ).run(
    validatedScenario.id,
    validatedScenario.basePlanId,
    validatedScenario.name,
    JSON.stringify(validatedScenario.overrides ?? {}),
    now,
    now,
  );

  return {
    id: validatedScenario.id,
    basePlanId: validatedScenario.basePlanId,
    name: validatedScenario.name,
    overrides: validatedScenario.overrides,
    createdAt: now,
    updatedAt: now,
  };
}

export function updateScenario(
  db: Database.Database,
  id: string,
  input: UpdateScenarioInput,
): StoredScenario | null {
  const existing = getScenario(db, id);
  if (!existing) {
    return null;
  }

  const parsedBody = parseOrThrow(UpdateScenarioBodySchema, input, "scenario update");
  const nextName = parsedBody.name ?? existing.name;
  const nextOverrides =
    parsedBody.overrides !== undefined ? parsedBody.overrides : existing.overrides;

  const validatedScenario = parseOrThrow(
    ScenarioSchema,
    {
      id,
      basePlanId: existing.basePlanId,
      name: nextName,
      overrides: nextOverrides,
    },
    "scenario",
  );
  const now = new Date().toISOString();

  db.prepare("UPDATE scenarios SET name = ?, overrides = ?, updated_at = ? WHERE id = ?").run(
    validatedScenario.name,
    JSON.stringify(validatedScenario.overrides ?? {}),
    now,
    id,
  );

  return {
    id,
    basePlanId: existing.basePlanId,
    name: validatedScenario.name,
    overrides: validatedScenario.overrides,
    createdAt: existing.createdAt,
    updatedAt: now,
  };
}

export function deleteScenario(db: Database.Database, id: string): boolean {
  const result = db.prepare("DELETE FROM scenarios WHERE id = ?").run(id);
  return result.changes > 0;
}
