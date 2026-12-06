import { useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type {
  Account,
  MonteCarloOptionsInput,
  MonteCarloResponse,
  OptimizeWithdrawalsResponse,
} from "../types.js";

export interface MonteCarloViewProps {
  accounts: ReadonlyArray<Account>;
  monteCarlo: MonteCarloResponse | null;
  optimization: OptimizeWithdrawalsResponse | null;
  loading: boolean;
  onRunMonteCarlo: (options: MonteCarloOptionsInput) => Promise<void>;
  onRunOptimization: () => Promise<void>;
}

function formatCad(value: number): string {
  return `$${Math.round(value).toLocaleString("en-CA")}`;
}

export function MonteCarloView({
  accounts,
  monteCarlo,
  optimization,
  loading,
  onRunMonteCarlo,
  onRunOptimization,
}: MonteCarloViewProps) {
  const [paths, setPaths] = useState<number>(500);
  const [seed, setSeed] = useState<number>(42);
  const [inflationVolatility, setInflationVolatility] = useState<number>(0.01);
  const [useRealDollars, setUseRealDollars] = useState<boolean>(false);
  const [volatilities, setVolatilities] = useState<Record<string, number>>(() => {
    const initial: Record<string, number> = {};
    for (const acc of accounts) {
      initial[acc.id] = acc.type === "chequing" || acc.type === "savings" ? 0.01 : 0.14;
    }
    return initial;
  });

  const mcResult = monteCarlo?.result ?? null;
  const optResult = optimization?.result ?? null;

  const chartData = (mcResult?.bands ?? []).map((b) => ({
    year: b.year,
    age: b.age,
    p5: Math.round(b.p5),
    p25: Math.round(b.p25),
    p50: Math.round(b.p50),
    p75: Math.round(b.p75),
    p95: Math.round(b.p95),
    outerBand: [Math.round(b.p5), Math.round(b.p95)] as [number, number],
    innerBand: [Math.round(b.p25), Math.round(b.p75)] as [number, number],
  }));

  const successPct = mcResult ? (mcResult.successProbability * 100).toFixed(1) : null;
  const successClass =
    mcResult === null
      ? "projected"
      : mcResult.successProbability >= 0.85
        ? "final"
        : mcResult.successProbability >= 0.65
          ? "projected"
          : "failed";

  return (
    <div>
      <div className="card">
        <div className="row-header">
          <h2>Monte Carlo Simulation</h2>
          <div className="inline-controls">
            {mcResult && (
              <>
                <span className="badge projected">
                  Seed: {mcResult.meta.seed} · {mcResult.meta.paths} paths
                </span>
                <span className={`badge ${successClass}`}>
                  Success Probability: {successPct}%
                </span>
              </>
            )}
            <button
              className="btn primary"
              type="button"
              disabled={loading}
              onClick={() =>
                void onRunMonteCarlo({
                  paths,
                  seed,
                  accountVolatilities: volatilities,
                  inflationVolatility,
                  useRealDollars,
                })
              }
            >
              {loading ? "Running..." : "Run Monte Carlo"}
            </button>
          </div>
        </div>

        <div className="form-grid" style={{ marginBottom: "12px" }}>
          <div className="field">
            <label htmlFor="mc-paths">Simulation Paths</label>
            <input
              id="mc-paths"
              type="number"
              min={10}
              max={5000}
              step={50}
              value={paths}
              onChange={(e) => setPaths(Math.max(1, Number(e.target.value) || 500))}
            />
          </div>
          <div className="field">
            <label htmlFor="mc-seed">PRNG Seed (Mulberry32)</label>
            <input
              id="mc-seed"
              type="number"
              step={1}
              value={seed}
              onChange={(e) => setSeed(Math.trunc(Number(e.target.value) || 0))}
            />
          </div>
          <div className="field">
            <label htmlFor="mc-inf-vol">Inflation Volatility (σ)</label>
            <input
              id="mc-inf-vol"
              type="number"
              min={0}
              max={0.2}
              step={0.005}
              value={inflationVolatility}
              onChange={(e) => setInflationVolatility(Math.max(0, Number(e.target.value) || 0))}
            />
          </div>
          <div className="field">
            <label htmlFor="mc-real-toggle">Dollar Basis</label>
            <select
              id="mc-real-toggle"
              value={useRealDollars ? "real" : "nominal"}
              onChange={(e) => setUseRealDollars(e.target.value === "real")}
            >
              <option value="nominal">Nominal Dollars</option>
              <option value="real">Real (Today&apos;s) Dollars</option>
            </select>
          </div>
        </div>

        {accounts.length > 0 && (
          <div className="form-grid" style={{ marginBottom: "12px" }}>
            {accounts.map((acc) => (
              <div className="field" key={acc.id}>
                <label htmlFor={`mc-vol-${acc.id}`}>
                  {acc.name} ({acc.type}) Volatility σ
                </label>
                <input
                  id={`mc-vol-${acc.id}`}
                  type="number"
                  min={0}
                  max={1}
                  step={0.01}
                  value={volatilities[acc.id] ?? 0}
                  onChange={(e) =>
                    setVolatilities((prev) => ({
                      ...prev,
                      [acc.id]: Math.max(0, Number(e.target.value) || 0),
                    }))
                  }
                />
              </div>
            ))}
          </div>
        )}

        {mcResult && (
          <>
            <div className="grid-4" style={{ marginTop: "12px" }}>
              <div className="metric-card">
                <div className="metric-label">Success Probability (No Shortfall)</div>
                <div className="metric-value">{successPct}%</div>
              </div>
              <div className="metric-card">
                <div className="metric-label">Median Ending Net Worth (p50)</div>
                <div className="metric-value">
                  {formatCad(mcResult.bands[mcResult.bands.length - 1]?.p50 ?? 0)}
                </div>
              </div>
              <div className="metric-card">
                <div className="metric-label">Downside Ending Net Worth (p5)</div>
                <div className="metric-value">
                  {formatCad(mcResult.bands[mcResult.bands.length - 1]?.p5 ?? 0)}
                </div>
              </div>
              <div className="metric-card">
                <div className="metric-label">Upside Ending Net Worth (p95)</div>
                <div className="metric-value">
                  {formatCad(mcResult.bands[mcResult.bands.length - 1]?.p95 ?? 0)}
                </div>
              </div>
            </div>

            <div className="chart-box" style={{ height: "340px" }}>
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8e2" />
                  <XAxis dataKey="year" />
                  <YAxis tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`} width={78} />
                  <Tooltip
                    formatter={(value: unknown, name: string) => {
                      if (Array.isArray(value) && value.length === 2) {
                        return [
                          `${formatCad(Number(value[0]))} – ${formatCad(Number(value[1]))}`,
                          name,
                        ];
                      }
                      return [formatCad(Number(value)), name];
                    }}
                  />
                  <Legend />
                  <Area
                    type="monotone"
                    dataKey="outerBand"
                    name="p5–p95 Range"
                    stroke="none"
                    fill="#1d5c3b"
                    fillOpacity={0.14}
                  />
                  <Area
                    type="monotone"
                    dataKey="innerBand"
                    name="p25–p75 Range"
                    stroke="none"
                    fill="#1d5c3b"
                    fillOpacity={0.28}
                  />
                  <Line
                    type="monotone"
                    dataKey="p50"
                    name="Median (p50)"
                    stroke="#1d5c3b"
                    strokeWidth={2.5}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="p5"
                    name="p5"
                    stroke="#b94a48"
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                    dot={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="p95"
                    name="p95"
                    stroke="#2c3e8f"
                    strokeDasharray="4 4"
                    strokeWidth={1.5}
                    dot={false}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </>
        )}
      </div>

      <div className="card">
        <div className="row-header">
          <h2>Withdrawal-Order Optimisation</h2>
          <button
            className="btn primary"
            type="button"
            disabled={loading}
            onClick={() => void onRunOptimization()}
          >
            {loading ? "Comparing..." : "Compare Withdrawal Strategies"}
          </button>
        </div>

        {!optResult ? (
          <p style={{ color: "var(--muted)", margin: 0 }}>
            Compare deterministic withdrawal-order strategies (Plan Default, RRSP Meltdown, TFSA
            Last, Defer CPP/OAS) by lifetime tax and estimated after-tax estate value.
          </p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Strategy</th>
                  <th>Shortfall Priority</th>
                  <th>Lifetime Tax</th>
                  <th>Final Net Worth</th>
                  <th>After-Tax Estate</th>
                  <th>First Shortfall Year</th>
                </tr>
              </thead>
              <tbody>
                {optResult.comparisons.map((row) => {
                  const isBestEstate = row.strategy === optResult.bestByAfterTaxEstate;
                  const isBestTax = row.strategy === optResult.bestByLifetimeTax;
                  return (
                    <tr key={row.strategy}>
                      <td>
                        <strong>{row.label}</strong>{" "}
                        {isBestEstate && <span className="badge final">Best Estate</span>}{" "}
                        {isBestTax && <span className="badge projected">Lowest Tax</span>}
                        <div style={{ fontSize: "0.78rem", color: "var(--muted)" }}>
                          {row.description}
                        </div>
                      </td>
                      <td>{row.shortfallPriorityUsed.join(" → ")}</td>
                      <td>{formatCad(row.lifetimeTax)}</td>
                      <td>{formatCad(row.finalNetWorth)}</td>
                      <td>{formatCad(row.afterTaxEstateValue)}</td>
                      <td>{row.firstUnfundedShortfallYear ?? "None"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
