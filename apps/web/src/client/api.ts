import type {
  CategorizeLlmResponse,
  CompareResponse,
  ExecuteImportResponse,
  ImportFormat,
  InstitutionProfileInput,
  MonteCarloOptionsInput,
  MonteCarloResponse,
  OptimizeWithdrawalsResponse,
  PlanInput,
  PreviewExecutionResponse,
  ProjectResponse,
  ProposeProfileResponse,
  RedactPreviewResponse,
  StoredCategorizationRule,
  StoredImportBatch,
  StoredImportProfile,
  StoredPlan,
  StoredScenario,
  StoredTransaction,
  WithdrawalStrategy,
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

export async function listImportProfilesApi(): Promise<StoredImportProfile[]> {
  const data = await requestJson<{ profiles: StoredImportProfile[] }>("/api/imports/profiles");
  return data.profiles;
}

export async function saveImportProfileApi(
  profile: InstitutionProfileInput,
): Promise<StoredImportProfile> {
  const data = await requestJson<{ profile: StoredImportProfile }>("/api/imports/profiles", {
    method: "POST",
    body: JSON.stringify({ profile }),
  });
  return data.profile;
}

export async function previewRedactionApi(input: {
  rawContent: string;
  format?: ImportFormat;
  knownNames?: string[];
}): Promise<RedactPreviewResponse> {
  return requestJson<RedactPreviewResponse>("/api/imports/preview-redaction", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function proposeProfileApi(input: {
  rawContent: string;
  format?: ImportFormat;
  knownNames?: string[];
}): Promise<ProposeProfileResponse> {
  return requestJson<ProposeProfileResponse>("/api/imports/propose-profile", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function previewImportExecutionApi(input: {
  rawContent: string;
  profile: InstitutionProfileInput;
  accountId: string;
  openingCents?: number | null;
  closingCents?: number | null;
}): Promise<PreviewExecutionResponse> {
  return requestJson<PreviewExecutionResponse>("/api/imports/preview-execution", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function executeImportApi(input: {
  rawContent: string;
  fileName: string;
  profileId: string;
  accountId: string;
  openingCents?: number | null;
  closingCents?: number | null;
}): Promise<ExecuteImportResponse> {
  return requestJson<ExecuteImportResponse>("/api/imports/execute", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function listImportBatchesApi(accountId?: string): Promise<StoredImportBatch[]> {
  const qs = accountId ? `?accountId=${encodeURIComponent(accountId)}` : "";
  const data = await requestJson<{ batches: StoredImportBatch[] }>(`/api/imports/batches${qs}`);
  return data.batches;
}

export async function listTransactionsApi(filter?: {
  accountId?: string;
  category?: string;
}): Promise<StoredTransaction[]> {
  const params = new URLSearchParams();
  if (filter?.accountId) params.set("accountId", filter.accountId);
  if (filter?.category) params.set("category", filter.category);
  const qs = params.toString() ? `?${params.toString()}` : "";
  const data = await requestJson<{ transactions: StoredTransaction[] }>(`/api/transactions${qs}`);
  return data.transactions;
}

export async function overrideTransactionCategoryApi(
  id: string,
  input: { category: string; saveRule?: boolean; rulePattern?: string },
): Promise<{ transaction: StoredTransaction; createdRule?: StoredCategorizationRule }> {
  return requestJson<{ transaction: StoredTransaction; createdRule?: StoredCategorizationRule }>(
    `/api/transactions/${encodeURIComponent(id)}/category`,
    {
      method: "PATCH",
      body: JSON.stringify(input),
    },
  );
}

export async function categorizeWithLlmApi(input: {
  descriptions: string[];
  knownNames?: string[];
  approveAndSaveRules: boolean;
}): Promise<CategorizeLlmResponse> {
  return requestJson<CategorizeLlmResponse>("/api/imports/categorize-llm", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export async function runMonteCarloApi(
  planId: string,
  options: MonteCarloOptionsInput & { includeDrafts?: boolean },
): Promise<MonteCarloResponse> {
  return requestJson<MonteCarloResponse>(
    `/api/plans/${encodeURIComponent(planId)}/monte-carlo`,
    {
      method: "POST",
      body: JSON.stringify(options),
    },
  );
}

export async function optimizeWithdrawalsApi(
  planId: string,
  options: { strategies?: WithdrawalStrategy[]; includeDrafts?: boolean } = {},
): Promise<OptimizeWithdrawalsResponse> {
  return requestJson<OptimizeWithdrawalsResponse>(
    `/api/plans/${encodeURIComponent(planId)}/optimize-withdrawals`,
    {
      method: "POST",
      body: JSON.stringify(options),
    },
  );
}
