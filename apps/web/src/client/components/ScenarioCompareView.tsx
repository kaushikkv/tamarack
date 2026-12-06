import { useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { CompareResponse, Plan, StoredScenario } from "../types.js";

interface ScenarioCompareViewProps {
  basePlan: Plan;
  scenarios: StoredScenario[];
  comparison: CompareResponse | null;
  loading: boolean;
  onCreateScenario: (name: string, overrides: unknown) => Promise<void>;
  onUpdateScenario: (id: string, name: string, overrides: unknown) => Promise<void>;
  onDeleteScenario: (id: string) => Promise<void>;
  onRunCompare: () => Promise<void>;
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    maximumFractionDigits: 0,
  }).format(value);
}

export function ScenarioCompareView({
  basePlan,
  scenarios,
  comparison,
  loading,
  onCreateScenario,
  onUpdateScenario,
  onDeleteScenario,
  onRunCompare,
}: ScenarioCompareViewProps) {
  const baseHasHomePurchase = basePlan.events.some((e) => e.type === "homePurchase");
  const baseBuyYears = basePlan.events
    .filter((e) => e.type === "homePurchase")
    .map((e) => e.year)
    .join(", ");
  const baseModeLabel = baseHasHomePurchase ? `Buy (${baseBuyYears})` : "Rent";

  const [newName, setNewName] = useState(() =>
    baseHasHomePurchase ? "Keep Renting (No Home Purchase)" : "Buy a home (Rent vs Buy)",
  );
  const [newOverridesText, setNewOverridesText] = useState(() =>
    JSON.stringify(
      baseHasHomePurchase ? { events: [] } : makeRentVsBuyOverride(basePlan),
      null,
      2,
    ),
  );
  const [jsonError, setJsonError] = useState<string | null>(null);
  const [selectedScenarioId, setSelectedScenarioId] = useState<string>("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editOverridesText, setEditOverridesText] = useState("");

  function makeRentVsBuyOverride(plan: Plan): unknown {
    const firstAccount = plan.accounts[0]?.id ?? "cash";
    const rentExpense = plan.expenses.find((e) => e.category === "housing");
    return {
      events: [
        {
          id: "buy-home",
          type: "homePurchase",
          year: plan.startYear,
          closeMonth: 1,
          purchasePriceToday: 750_000,
          downPaymentFrom: [firstAccount],
          downPaymentAmount: { percent: 0.2 },
          mortgage: {
            nominalRate: plan.assumptions.mortgageRate,
            amortizationYears: 25,
            termYears: 5,
            compounding: "semiAnnual",
          },
          endsExpenseIds: rentExpense ? [rentExpense.id] : [],
          newExpenses: [
            {
              id: "prop-tax",
              name: "Property tax",
              category: "propertyTax",
              amountToday: 5_500,
              frequency: { kind: "annual", month: 1 },
              inflationRate: plan.assumptions.inflation,
            },
          ],
          closingCosts: { landTransferTax: 0, other: 2_500 },
        },
      ],
    };
  }

  function applyPreset(preset: "rentVsBuy" | "keepRenting" | "higherIncome") {
    if (preset === "keepRenting") {
      setNewName("Keep Renting (No Home Purchase)");
      setNewOverridesText(JSON.stringify({ events: [] }, null, 2));
    } else if (preset === "rentVsBuy") {
      setNewName("Buy a home (Rent vs Buy)");
      setNewOverridesText(JSON.stringify(makeRentVsBuyOverride(basePlan), null, 2));
    } else {
      setNewName("Higher Income (+$15k)");
      const firstInc = basePlan.income[0];
      const nextIncome = firstInc
        ? [
            {
              ...firstInc,
              annualAmountToday: firstInc.annualAmountToday + 15_000,
            },
            ...basePlan.income.slice(1),
          ]
        : [];
      setNewOverridesText(JSON.stringify({ income: nextIncome }, null, 2));
    }
    setJsonError(null);
  }

  async function handleCreate() {
    setJsonError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(newOverridesText);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "Invalid JSON");
      return;
    }
    await onCreateScenario(newName.trim() || "Scenario", parsed);
  }

  async function handleSaveEdit(id: string) {
    setJsonError(null);
    let parsed: unknown;
    try {
      parsed = JSON.parse(editOverridesText);
    } catch (err) {
      setJsonError(err instanceof Error ? err.message : "Invalid JSON");
      return;
    }
    await onUpdateScenario(id, editName.trim() || "Scenario", parsed);
    setEditingId(null);
  }

  const activeScenario = scenarios.find((s) => s.id === selectedScenarioId) ?? scenarios[0] ?? null;
  const activeDiff =
    activeScenario && comparison ? (comparison.diffs[activeScenario.id] ?? null) : null;

  const chartData = activeDiff
    ? activeDiff.rows.map((row) => ({
        year: row.year,
        baseNetWorth: Math.round(row.netWorth.a),
        scenarioNetWorth: Math.round(row.netWorth.b),
        netWorthDelta: Math.round(row.netWorth.delta),
      }))
    : [];

  return (
    <div>
      <div className="grid-2">
        <div className="card">
          <div className="row-header">
            <h2>Scenarios &amp; Rent-vs-Buy</h2>
            <button
              className="btn primary"
              type="button"
              disabled={loading || scenarios.length === 0}
              onClick={() => void onRunCompare()}
            >
              {loading ? "Comparing..." : "Compare All Scenarios"}
            </button>
          </div>

          {scenarios.length === 0 && (
            <p style={{ color: "var(--muted)" }}>
              No scenarios yet. Create one on the right (for example, Buy a home vs. keep renting).
            </p>
          )}

          {scenarios.map((scenario) => (
            <div className="item-row" key={scenario.id}>
              <div className="row-header">
                <label style={{ fontWeight: 600, cursor: "pointer" }}>
                  <input
                    type="radio"
                    name="selected-scenario"
                    checked={activeScenario?.id === scenario.id}
                    onChange={() => setSelectedScenarioId(scenario.id)}
                  />{" "}
                  {scenario.name}
                </label>
                <div className="inline-controls">
                  <button
                    className="btn"
                    type="button"
                    onClick={() => {
                      setEditingId(scenario.id);
                      setEditName(scenario.name);
                      setEditOverridesText(JSON.stringify(scenario.overrides, null, 2));
                    }}
                  >
                    Edit
                  </button>
                  <button
                    className="btn danger"
                    type="button"
                    onClick={() => void onDeleteScenario(scenario.id)}
                  >
                    Delete
                  </button>
                </div>
              </div>

              {editingId === scenario.id && (
                <div style={{ marginTop: 8 }}>
                  <div className="field" style={{ marginBottom: 8 }}>
                    <label>Scenario Name</label>
                    <input value={editName} onChange={(e) => setEditName(e.target.value)} />
                  </div>
                  <div className="field" style={{ marginBottom: 8 }}>
                    <label>Overrides (RFC 7386 JSON Merge Patch)</label>
                    <textarea
                      rows={8}
                      value={editOverridesText}
                      onChange={(e) => setEditOverridesText(e.target.value)}
                    />
                  </div>
                  <div className="inline-controls">
                    <button
                      className="btn primary"
                      type="button"
                      onClick={() => void handleSaveEdit(scenario.id)}
                    >
                      Save Scenario
                    </button>
                    <button className="btn" type="button" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="card">
          <h3>Create Scenario</h3>
          <div className="alert info" style={{ marginBottom: 10 }}>
            <strong>Current Base Plan:</strong> {baseModeLabel}
            {baseHasHomePurchase
              ? " — your base plan already includes a home purchase. Use \"Keep Renting\" below to compare buying vs. renting."
              : " — your base plan has no home purchase (renting). Use \"Buy a Home\" below to compare renting vs. buying."}
          </div>
          <div className="inline-controls" style={{ marginBottom: 10 }}>
            {baseHasHomePurchase ? (
              <button className="btn" type="button" onClick={() => applyPreset("keepRenting")}>
                Preset: Keep Renting
              </button>
            ) : (
              <button className="btn" type="button" onClick={() => applyPreset("rentVsBuy")}>
                Preset: Buy a Home (Rent vs Buy)
              </button>
            )}
            <button className="btn" type="button" onClick={() => applyPreset("higherIncome")}>
              Preset: Higher Income
            </button>
          </div>
          {jsonError && <div className="alert error">{jsonError}</div>}
          <div className="field" style={{ marginBottom: 10 }}>
            <label htmlFor="new-scenario-name">Scenario Name</label>
            <input
              id="new-scenario-name"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
          </div>
          <div className="field" style={{ marginBottom: 10 }}>
            <label htmlFor="new-scenario-overrides">Overrides JSON (RFC 7386 Merge Patch)</label>
            <textarea
              id="new-scenario-overrides"
              rows={10}
              value={newOverridesText}
              onChange={(e) => setNewOverridesText(e.target.value)}
            />
          </div>
          <button className="btn primary" type="button" onClick={() => void handleCreate()}>
            Add Scenario
          </button>
        </div>
      </div>

      {comparison && activeScenario && activeDiff && (
        <>
          {comparison.base.warnings.map((w, idx) => (
            <div className="alert warning" key={`base-warn-${idx}`}>
              <strong>Base {w.code}</strong> ({w.year}): {w.message}
            </div>
          ))}
          {(comparison.scenarios[activeScenario.id]?.warnings ?? []).map((w, idx) => (
            <div className="alert warning" key={`sc-warn-${idx}`}>
              <strong>
                {activeScenario.name} {w.code}
              </strong>{" "}
              ({w.year}): {w.message}
            </div>
          ))}

          <div className="card">
            <h3>Summary Comparison: Base vs. {activeScenario.name}</h3>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>Base Plan ({baseModeLabel})</th>
                    <th>{activeScenario.name}</th>
                    <th>Delta (Scenario − Base)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td>Net Worth at Retirement (Age {basePlan.person.retirementAge})</td>
                    <td>{formatCurrency(activeDiff.summary.netWorthAtRetirement.a)}</td>
                    <td>{formatCurrency(activeDiff.summary.netWorthAtRetirement.b)}</td>
                    <td>
                      <strong>
                        {formatCurrency(activeDiff.summary.netWorthAtRetirement.delta)}
                      </strong>
                    </td>
                  </tr>
                  <tr>
                    <td>Net Worth at End (Age {basePlan.person.endAge})</td>
                    <td>{formatCurrency(activeDiff.summary.netWorthAtEnd.a)}</td>
                    <td>{formatCurrency(activeDiff.summary.netWorthAtEnd.b)}</td>
                    <td>
                      <strong>{formatCurrency(activeDiff.summary.netWorthAtEnd.delta)}</strong>
                    </td>
                  </tr>
                  <tr>
                    <td>Lifetime Tax</td>
                    <td>{formatCurrency(activeDiff.summary.lifetimeTax.a)}</td>
                    <td>{formatCurrency(activeDiff.summary.lifetimeTax.b)}</td>
                    <td>
                      <strong>{formatCurrency(activeDiff.summary.lifetimeTax.delta)}</strong>
                    </td>
                  </tr>
                  <tr>
                    <td>First Unfunded Shortfall Year</td>
                    <td>{activeDiff.summary.firstUnfundedShortfallYear.a ?? "None"}</td>
                    <td>{activeDiff.summary.firstUnfundedShortfallYear.b ?? "None"}</td>
                    <td>{activeDiff.summary.firstUnfundedShortfallYear.delta ?? "—"}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <h3>Net Worth Trajectory: Base vs. {activeScenario.name}</h3>
              <div className="chart-box">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="year" />
                    <YAxis tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`} />
                    <Tooltip formatter={(val: number) => formatCurrency(val)} />
                    <Legend />
                    <Line
                      type="monotone"
                      dataKey="baseNetWorth"
                      name={`Base (${baseModeLabel})`}
                      stroke="#526358"
                      dot={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="scenarioNetWorth"
                      name={activeScenario.name}
                      stroke="#1d5c3b"
                      dot={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="card">
              <h3>Net Worth Delta ({activeScenario.name} − Base)</h3>
              <div className="chart-box">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="year" />
                    <YAxis tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`} />
                    <Tooltip formatter={(val: number) => formatCurrency(val)} />
                    <Legend />
                    <Bar dataKey="netWorthDelta" name="Net Worth Delta" fill="#2563eb" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
