import type {
  CompareResponse,
  PlanInput,
  ProjectResponse,
  StoredPlan,
  StoredScenario,
} from "./types.js";

export class ApiError extends Error {
  readonly status: number;
  readonly issues?: ReadonlyArray<{ path: string; message: string }>;

  constructor(
    status: number,
    message: string,
    issues?: ReadonlyArray<{ path: string; message: string }>,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.issues = issues;
  }
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    ...init,
    headers: {
      ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  const payload = (await response.json()) as Record<string, unknown>;
  if (!response.ok) {
    const message =
      typeof payload["message"] === "string"
        ? payload["message"]
        : `Request failed (${response.status})`;
    const issues = Array.isArray(payload["issues"])
      ? (payload["issues"] as Array<{ path: string; message: string }>)
      : undefined;
    throw new ApiError(response.status, message, issues);
  }
  return payload as T;
}

export async function listPlans(): Promise<StoredPlan[]> {
  const data = await requestJson<{ plans: StoredPlan[] }>("/api/plans");
  return data.plans;
}

export async function createPlan(name: string, plan: PlanInput): Promise<StoredPlan> {
  const data = await requestJson<{ plan: StoredPlan }>("/api/plans", {
    method: "POST",
    body: JSON.stringify({ name, plan }),
  });
  return data.plan;
}

export async function updatePlan(
  id: string,
  patch: { name?: string; plan?: PlanInput },
): Promise<StoredPlan> {
  const data = await requestJson<{ plan: StoredPlan }>(`/api/plans/${encodeURIComponent(id)}`, {
    method: "PUT",
    body: JSON.stringify(patch),
  });
  return data.plan;
}

export async function deletePlan(id: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/api/plans/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function listScenarios(planId: string): Promise<StoredScenario[]> {
  const data = await requestJson<{ scenarios: StoredScenario[] }>(
    `/api/plans/${encodeURIComponent(planId)}/scenarios`,
  );
  return data.scenarios;
}

export async function createScenario(
  planId: string,
  input: { name: string; overrides: unknown },
): Promise<StoredScenario> {
  const data = await requestJson<{ scenario: StoredScenario }>(
    `/api/plans/${encodeURIComponent(planId)}/scenarios`,
    {
      method: "POST",
      body: JSON.stringify(input),
    },
  );
  return data.scenario;
}

export async function updateScenario(
  id: string,
  patch: { name?: string; overrides?: unknown },
): Promise<StoredScenario> {
  const data = await requestJson<{ scenario: StoredScenario }>(
    `/api/scenarios/${encodeURIComponent(id)}`,
    {
      method: "PUT",
      body: JSON.stringify(patch),
    },
  );
  return data.scenario;
}

export async function deleteScenario(id: string): Promise<void> {
  await requestJson<{ deleted: boolean }>(`/api/scenarios/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function projectPlanApi(
  planId: string,
  includeDrafts: boolean,
): Promise<ProjectResponse> {
  return requestJson<ProjectResponse>(`/api/plans/${encodeURIComponent(planId)}/project`, {
    method: "POST",
    body: JSON.stringify({ includeDrafts }),
  });
}

export async function comparePlanApi(
  planId: string,
  includeDrafts: boolean,
): Promise<CompareResponse> {
  return requestJson<CompareResponse>(`/api/plans/${encodeURIComponent(planId)}/compare`, {
    method: "POST",
    body: JSON.stringify({ includeDrafts }),
  });
}
