import { useEffect, useState } from "react";
import {
  ApiError,
  comparePlanApi,
  createPlan,
  createScenario,
  deletePlan,
  deleteScenario,
  listPlans,
  listScenarios,
  optimizeWithdrawalsApi,
  projectPlanApi,
  runMonteCarloApi,
  updatePlan,
  updateScenario,
} from "./api.js";
import { ImportView } from "./components/ImportView.js";
import { MonteCarloView } from "./components/MonteCarloView.js";
import { PlanEditor } from "./components/PlanEditor.js";
import { ProjectionView } from "./components/ProjectionView.js";
import { ScenarioCompareView } from "./components/ScenarioCompareView.js";
import { makeStarterPlan } from "./starter-plan.js";
import type {
  CompareResponse,
  MonteCarloOptionsInput,
  MonteCarloResponse,
  OptimizeWithdrawalsResponse,
  Plan,
  ProjectResponse,
  StoredPlan,
  StoredScenario,
} from "./types.js";

type ActiveTab = "editor" | "projection" | "scenarios" | "montecarlo" | "import";

export function App() {
  const [plans, setPlans] = useState<StoredPlan[]>([]);
  const [activePlanId, setActivePlanId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [draftPlan, setDraftPlan] = useState<Plan | null>(null);
  const [scenarios, setScenarios] = useState<StoredScenario[]>([]);
  const [projection, setProjection] = useState<ProjectResponse | null>(null);
  const [comparison, setComparison] = useState<CompareResponse | null>(null);
  const [monteCarlo, setMonteCarlo] = useState<MonteCarloResponse | null>(null);
  const [optimization, setOptimization] = useState<OptimizeWithdrawalsResponse | null>(null);
  const [includeDrafts, setIncludeDrafts] = useState(false);
  const [activeTab, setActiveTab] = useState<ActiveTab>("editor");
  const [busy, setBusy] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  function formatError(err: unknown): string {
    if (err instanceof ApiError) {
      if (err.issues && err.issues.length > 0) {
        const details = err.issues.map((i) => `${i.path || "input"}: ${i.message}`).join("; ");
        return `${err.message} (${details})`;
      }
      return err.message;
    }
    return err instanceof Error ? err.message : "Unexpected error";
  }

  async function refreshPlans(selectId?: string) {
    const loaded = await listPlans();
    setPlans(loaded);
    const chosen =
      (selectId ? loaded.find((p) => p.id === selectId) : undefined) ?? loaded[0] ?? null;
    if (chosen) {
      setActivePlanId(chosen.id);
      setDraftName(chosen.name);
      setDraftPlan(chosen.plan);
      const sc = await listScenarios(chosen.id);
      setScenarios(sc);
    } else {
      setActivePlanId(null);
      setDraftName("");
      setDraftPlan(null);
      setScenarios([]);
    }
  }

  useEffect(() => {
    void refreshPlans().catch((err: unknown) => setErrorBanner(formatError(err)));
  }, []);

  async function handleSelectPlan(planId: string) {
    setErrorBanner(null);
    const found = plans.find((p) => p.id === planId);
    if (!found) return;
    setActivePlanId(found.id);
    setDraftName(found.name);
    setDraftPlan(found.plan);
    setProjection(null);
    setComparison(null);
    setMonteCarlo(null);
    setOptimization(null);
    try {
      const sc = await listScenarios(found.id);
      setScenarios(sc);
    } catch (err) {
      setErrorBanner(formatError(err));
    }
  }

  async function handleCreateStarterPlan() {
    setBusy(true);
    setErrorBanner(null);
    try {
      const created = await createPlan("Sample Ontario Plan", makeStarterPlan());
      setProjection(null);
      setComparison(null);
      await refreshPlans(created.id);
      setActiveTab("editor");
    } catch (err) {
      setErrorBanner(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteActivePlan() {
    if (!activePlanId) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      await deletePlan(activePlanId);
      setProjection(null);
      setComparison(null);
      await refreshPlans();
    } catch (err) {
      setErrorBanner(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSavePlan(): Promise<boolean> {
    if (!activePlanId || !draftPlan) return false;
    setBusy(true);
    setErrorBanner(null);
    try {
      const updated = await updatePlan(activePlanId, {
        name: draftName.trim() || "Untitled Plan",
        plan: draftPlan,
      });
      setDraftName(updated.name);
      setDraftPlan(updated.plan);
      setPlans((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      return true;
    } catch (err) {
      setErrorBanner(formatError(err));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function handleRunProjection() {
    if (!activePlanId) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await projectPlanApi(activePlanId, includeDrafts);
      setProjection(res);
    } catch (err) {
      setErrorBanner(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveAndProject() {
    const saved = await handleSavePlan();
    if (saved) {
      await handleRunProjection();
      setActiveTab("projection");
    }
  }

  async function handleCreateScenario(name: string, overrides: unknown) {
    if (!activePlanId) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      await createScenario(activePlanId, { name, overrides });
      setScenarios(await listScenarios(activePlanId));
    } catch (err) {
      setErrorBanner(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleUpdateScenario(id: string, name: string, overrides: unknown) {
    if (!activePlanId) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      await updateScenario(id, { name, overrides });
      setScenarios(await listScenarios(activePlanId));
    } catch (err) {
      setErrorBanner(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteScenario(id: string) {
    if (!activePlanId) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      await deleteScenario(id);
      setScenarios(await listScenarios(activePlanId));
      setComparison(null);
    } catch (err) {
      setErrorBanner(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRunCompare() {
    if (!activePlanId) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await comparePlanApi(activePlanId, includeDrafts);
      setComparison(res);
    } catch (err) {
      setErrorBanner(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRunMonteCarlo(options: MonteCarloOptionsInput) {
    if (!activePlanId) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await runMonteCarloApi(activePlanId, { ...options, includeDrafts });
      setMonteCarlo(res);
    } catch (err) {
      setErrorBanner(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  async function handleRunOptimization() {
    if (!activePlanId) return;
    setBusy(true);
    setErrorBanner(null);
    try {
      const res = await optimizeWithdrawalsApi(activePlanId, { includeDrafts });
      setOptimization(res);
    } catch (err) {
      setErrorBanner(formatError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-shell">
      <div className="disclaimer-banner">
        <strong>Not financial, tax, or legal advice.</strong>
        <span>
          Tamarack is a local-first modelling tool. Outputs depend on your assumptions and{" "}
          <em>assumes current tax rules continue.</em>
        </span>
      </div>

      <header className="header-bar">
        <div className="header-title">
          <h1>Tamarack</h1>
          <p>Local-first Canadian financial planning</p>
        </div>

        <div className="plan-toolbar">
          {plans.length > 0 && (
            <select
              aria-label="Select plan"
              value={activePlanId ?? ""}
              onChange={(e) => void handleSelectPlan(e.target.value)}
            >
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <button
            className="btn primary"
            type="button"
            disabled={busy}
            onClick={() => void handleCreateStarterPlan()}
          >
            + New Sample Plan
          </button>
          {activePlanId && (
            <button
              className="btn danger"
              type="button"
              disabled={busy}
              onClick={() => void handleDeleteActivePlan()}
            >
              Delete Plan
            </button>
          )}
        </div>
      </header>

      {errorBanner && <div className="alert error">{errorBanner}</div>}

      {!draftPlan && activeTab !== "import" ? (
        <div className="card">
          <h2>Welcome to Tamarack</h2>
          <p>
            No saved plans found yet. Create a sample Ontario plan to edit assumptions, project net
            worth, and compare rent-vs-buy scenarios locally in SQLite, or import bank statements.
          </p>
          <div className="inline-controls">
            <button
              className="btn primary"
              type="button"
              disabled={busy}
              onClick={() => void handleCreateStarterPlan()}
            >
              Create Sample Ontario Plan
            </button>
            <button
              className="btn"
              type="button"
              disabled={busy}
              onClick={() => setActiveTab("import")}
            >
              Open Statement Importer
            </button>
          </div>
        </div>
      ) : (
        <>
          <nav className="tabs">
            {draftPlan && (
              <>
                <button
                  className={`tab-btn ${activeTab === "editor" ? "active" : ""}`}
                  type="button"
                  onClick={() => setActiveTab("editor")}
                >
                  Plan Editor
                </button>
                <button
                  className={`tab-btn ${activeTab === "projection" ? "active" : ""}`}
                  type="button"
                  onClick={() => setActiveTab("projection")}
                >
                  Projection
                </button>
                <button
                  className={`tab-btn ${activeTab === "scenarios" ? "active" : ""}`}
                  type="button"
                  onClick={() => setActiveTab("scenarios")}
                >
                  Scenarios &amp; Rent-vs-Buy
                </button>
                <button
                  className={`tab-btn ${activeTab === "montecarlo" ? "active" : ""}`}
                  type="button"
                  onClick={() => setActiveTab("montecarlo")}
                >
                  Monte Carlo &amp; Optimization
                </button>
              </>
            )}
            <button
              className={`tab-btn ${activeTab === "import" ? "active" : ""}`}
              type="button"
              onClick={() => setActiveTab("import")}
            >
              Import
            </button>
          </nav>

          {draftPlan && activeTab === "editor" && (
            <PlanEditor
              planName={draftName}
              plan={draftPlan}
              includeDrafts={includeDrafts}
              saving={busy}
              onChangeName={setDraftName}
              onChangePlan={setDraftPlan}
              onChangeIncludeDrafts={setIncludeDrafts}
              onSave={() => void handleSavePlan()}
              onSaveAndProject={() => void handleSaveAndProject()}
            />
          )}

          {draftPlan && activeTab === "projection" && (
            <ProjectionView
              data={projection}
              retirementAge={draftPlan.person.retirementAge}
              loading={busy}
              onRunProjection={() => void handleRunProjection()}
            />
          )}

          {draftPlan && activeTab === "scenarios" && (
            <ScenarioCompareView
              basePlan={draftPlan}
              scenarios={scenarios}
              comparison={comparison}
              loading={busy}
              onCreateScenario={handleCreateScenario}
              onUpdateScenario={handleUpdateScenario}
              onDeleteScenario={handleDeleteScenario}
              onRunCompare={handleRunCompare}
            />
          )}

          {draftPlan && activeTab === "montecarlo" && (
            <MonteCarloView
              accounts={draftPlan.accounts}
              monteCarlo={monteCarlo}
              optimization={optimization}
              loading={busy}
              onRunMonteCarlo={handleRunMonteCarlo}
              onRunOptimization={handleRunOptimization}
            />
          )}

          {activeTab === "import" && <ImportView planAccounts={draftPlan?.accounts ?? []} />}
        </>
      )}
    </div>
  );
}
