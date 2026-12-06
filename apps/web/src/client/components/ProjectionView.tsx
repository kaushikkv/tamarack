import { useState } from "react";
import {
  Area,
  AreaChart,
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
import type { ProjectResponse } from "../types.js";

interface ProjectionViewProps {
  data: ProjectResponse | null;
  retirementAge: number;
  loading: boolean;
  onRunProjection: () => void;
}

const LINE_COLORS = ["#1d5c3b", "#2563eb", "#d97706", "#7c3aed", "#0891b2", "#dc2626"];

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    maximumFractionDigits: 0,
  }).format(value);
}

export function ProjectionView({
  data,
  retirementAge,
  loading,
  onRunProjection,
}: ProjectionViewProps) {
  const [dollarMode, setDollarMode] = useState<"nominal" | "real">("nominal");

  if (!data) {
    return (
      <div className="card">
        <h2>Projection</h2>
        <p>Run a projection to view net worth, account balances, and annual cash flows.</p>
        <button className="btn primary" type="button" disabled={loading} onClick={onRunProjection}>
          {loading ? "Running..." : "Run Projection"}
        </button>
      </div>
    );
  }

  const { result, taxDataWarnings, includeDrafts } = data;
  const rows = result.rows;
  const firstRow = rows[0];
  const lastRow = rows[rows.length - 1];
  const retirementRow = rows.find((r) => r.age >= retirementAge) ?? lastRow;

  const accountIds = firstRow ? Object.keys(firstRow.accountBalances) : [];

  const chartData = rows.map((row) => {
    const src = dollarMode === "real" ? row.real : row;
    const totalAccounts = Object.values(src.accountBalances).reduce((sum, b) => sum + b, 0);
    const entry: Record<string, number> = {
      year: row.year,
      netWorth: Math.round(src.netWorth),
      totalAccounts: Math.round(totalAccounts),
      homeValue: Math.round(src.homeValue),
      mortgageBalance: Math.round(src.mortgageBalance),
      income: Math.round(src.income),
      tax: Math.round(src.tax),
      expenses: Math.round(src.totalExpenses),
      debtService: Math.round(src.debtService),
      totalOutflow: Math.round(src.totalExpenses + src.debtService),
    };
    for (const accId of accountIds) {
      entry[`acc_${accId}`] = Math.round(src.accountBalances[accId] ?? 0);
    }
    return entry;
  });

  const lifetimeTax = rows.reduce(
    (sum, r) => sum + (dollarMode === "real" ? r.real.tax : r.tax),
    0,
  );

  const taxVersions = Object.entries(result.meta.taxDataVersions);
  const startNetWorth = firstRow
    ? dollarMode === "real"
      ? firstRow.real.netWorth
      : firstRow.netWorth
    : 0;
  const retireNetWorth = retirementRow
    ? dollarMode === "real"
      ? retirementRow.real.netWorth
      : retirementRow.netWorth
    : 0;
  const endNetWorth = lastRow
    ? dollarMode === "real"
      ? lastRow.real.netWorth
      : lastRow.netWorth
    : 0;

  return (
    <div>
      <div className="card">
        <div className="row-header">
          <div>
            <h2 style={{ marginBottom: 4 }}>Projection Results</h2>
            <div className="inline-controls" style={{ fontSize: "0.84rem", color: "var(--muted)" }}>
              <span>Engine v{result.meta.engineVersion}</span>
              <span>• Assumes current tax rules continue.</span>
              {taxVersions.map(([jurisdiction, label]) => (
                <span key={jurisdiction} className="badge projected">
                  {jurisdiction}: {label}
                </span>
              ))}
              {includeDrafts && (
                <span className="badge projected">Using unverified tax-data/_drafts</span>
              )}
            </div>
          </div>

          <div className="inline-controls">
            <label>
              <input
                type="radio"
                name="dollar-mode"
                checked={dollarMode === "nominal"}
                onChange={() => setDollarMode("nominal")}
              />{" "}
              Nominal
            </label>
            <label>
              <input
                type="radio"
                name="dollar-mode"
                checked={dollarMode === "real"}
                onChange={() => setDollarMode("real")}
              />{" "}
              Real (today&apos;s dollars)
            </label>
            <button
              className="btn primary"
              type="button"
              disabled={loading}
              onClick={onRunProjection}
            >
              {loading ? "Running..." : "Refresh"}
            </button>
          </div>
        </div>
      </div>

      {result.warnings.map((w, idx) => (
        <div className="alert warning" key={`eng-warn-${idx}`}>
          <strong>{w.code}</strong> ({w.year}): {w.message}
        </div>
      ))}

      {taxDataWarnings.map((w, idx) => (
        <div className="alert warning" key={`tax-warn-${idx}`}>
          <strong>{w.code}</strong> ({w.jurisdiction} {w.year}, <code>{w.field}</code>): {w.message}
        </div>
      ))}

      <div className="grid-4">
        <div className="metric-card">
          <div className="metric-label">First Year Net Worth</div>
          <div className="metric-value">{formatCurrency(startNetWorth)}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Net Worth at Age {retirementAge}</div>
          <div className="metric-value">{formatCurrency(retireNetWorth)}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Final Net Worth</div>
          <div className="metric-value">{formatCurrency(endNetWorth)}</div>
        </div>
        <div className="metric-card">
          <div className="metric-label">Lifetime Tax ({dollarMode})</div>
          <div className="metric-value">{formatCurrency(lifetimeTax)}</div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Net Worth &amp; Housing ({dollarMode})</h3>
          <div className="chart-box">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="year" />
                <YAxis tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`} />
                <Tooltip formatter={(val: number) => formatCurrency(val)} />
                <Legend />
                <Area
                  type="monotone"
                  dataKey="netWorth"
                  name="Net Worth"
                  stroke="#1d5c3b"
                  fill="#cbe6d5"
                />
                <Area
                  type="monotone"
                  dataKey="homeValue"
                  name="Home Value"
                  stroke="#2563eb"
                  fill="#dbeafe"
                />
                <Area
                  type="monotone"
                  dataKey="mortgageBalance"
                  name="Mortgage"
                  stroke="#dc2626"
                  fill="#fee2e2"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="card">
          <h3>Annual Cash Flow ({dollarMode})</h3>
          <div className="chart-box">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="year" />
                <YAxis tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`} />
                <Tooltip formatter={(val: number) => formatCurrency(val)} />
                <Legend />
                <Bar dataKey="income" name="Income" fill="#1d5c3b" />
                <Bar dataKey="expenses" name="Expenses" fill="#d97706" />
                <Bar dataKey="tax" name="Tax" fill="#7c3aed" />
                <Bar dataKey="debtService" name="Debt Service" fill="#dc2626" />
                <Bar dataKey="totalOutflow" name="Total Outflow" fill="#0f766e" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {accountIds.length > 0 && (
        <div className="card">
          <h3>Account Balances ({dollarMode})</h3>
          <div className="chart-box">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="year" />
                <YAxis tickFormatter={(v: number) => `$${Math.round(v / 1000)}k`} />
                <Tooltip formatter={(val: number) => formatCurrency(val)} />
                <Legend />
                {accountIds.map((accId, idx) => (
                  <Line
                    key={accId}
                    type="monotone"
                    dataKey={`acc_${accId}`}
                    name={accId}
                    stroke={LINE_COLORS[idx % LINE_COLORS.length]}
                    dot={false}
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="card">
        <h3>Year-by-Year Schedule ({dollarMode})</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Year</th>
                <th>Age</th>
                <th>Income</th>
                <th>Tax</th>
                <th>Expenses</th>
                <th>Debt Service</th>
                <th>Total Outflow</th>
                <th>Shortfall</th>
                <th>Accounts</th>
                <th>Home</th>
                <th>Mortgage</th>
                <th>Net Worth</th>
                <th>Tax Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const src = dollarMode === "real" ? row.real : row;
                const totalAccounts = Object.values(src.accountBalances).reduce(
                  (sum, b) => sum + b,
                  0,
                );
                const statusEntries = Object.entries(row.taxDataStatusByJurisdiction);
                return (
                  <tr key={row.year}>
                    <td>{row.year}</td>
                    <td>{row.age}</td>
                    <td>{formatCurrency(src.income)}</td>
                    <td>{formatCurrency(src.tax)}</td>
                    <td>{formatCurrency(src.totalExpenses)}</td>
                    <td>{formatCurrency(src.debtService)}</td>
                    <td>{formatCurrency(src.totalExpenses + src.debtService)}</td>
                    <td>{formatCurrency(src.unfundedShortfall)}</td>
                    <td>{formatCurrency(totalAccounts)}</td>
                    <td>{formatCurrency(src.homeValue)}</td>
                    <td>{formatCurrency(src.mortgageBalance)}</td>
                    <td>
                      <strong>{formatCurrency(src.netWorth)}</strong>
                    </td>
                    <td>
                      {statusEntries.length > 0 ? (
                        statusEntries.map(([jurisdiction, status]) => (
                          <span
                            key={jurisdiction}
                            className={`badge ${status}`}
                            style={{ marginRight: 4 }}
                          >
                            {jurisdiction} {row.taxYearUsedByJurisdiction[jurisdiction] ?? row.year}
                            : {status}
                          </span>
                        ))
                      ) : (
                        <span className={`badge ${row.taxDataStatus}`}>
                          {row.taxYearUsed}: {row.taxDataStatus}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
