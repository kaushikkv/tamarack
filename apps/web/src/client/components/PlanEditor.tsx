import { useEffect, useRef, useState } from "react";
import type { Account, Expense, HomePurchaseEvent, IncomeStream, Plan } from "../types.js";

interface PlanEditorProps {
  planName: string;
  plan: Plan;
  includeDrafts: boolean;
  saving: boolean;
  onChangeName: (name: string) => void;
  onChangePlan: (plan: Plan) => void;
  onChangeIncludeDrafts: (includeDrafts: boolean) => void;
  onSave: () => void;
  onSaveAndProject: () => void;
}

const ACCOUNT_TYPES: ReadonlyArray<Account["type"]> = [
  "chequing",
  "savings",
  "TFSA",
  "RRSP",
  "FHSA",
  "nonRegistered",
];

function parseCsvIds(text: string): string[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

interface CsvIdInputProps {
  id?: string;
  values: ReadonlyArray<string>;
  placeholder?: string;
  onChangeValues: (next: string[]) => void;
}

/**
 * Preserves trailing commas and whitespace while typing comma-separated IDs,
 * syncing only when `values` changes externally (e.g. switching plans).
 */
function CsvIdInput({ id, values, placeholder, onChangeValues }: CsvIdInputProps) {
  const canonical = values.join(", ");
  const [text, setText] = useState(canonical);
  const lastEmittedRef = useRef(canonical);

  useEffect(() => {
    if (canonical !== lastEmittedRef.current) {
      lastEmittedRef.current = canonical;
      setText(canonical);
    }
  }, [canonical]);

  return (
    <input
      id={id}
      value={text}
      placeholder={placeholder}
      onChange={(e) => {
        const nextText = e.target.value;
        const parsed = parseCsvIds(nextText);
        lastEmittedRef.current = parsed.join(", ");
        setText(nextText);
        onChangeValues(parsed);
      }}
    />
  );
}

interface LandTransferTaxInputProps {
  value: "auto" | number;
  onChangeValue: (next: "auto" | number) => void;
}

/** Allows typing "auto" or a dollar amount without clobbering intermediate keystrokes. */
function LandTransferTaxInput({ value, onChangeValue }: LandTransferTaxInputProps) {
  const [text, setText] = useState(String(value));
  const lastEmittedRef = useRef<"auto" | number>(value);

  useEffect(() => {
    if (value !== lastEmittedRef.current) {
      lastEmittedRef.current = value;
      setText(String(value));
    }
  }, [value]);

  return (
    <input
      value={text}
      placeholder='e.g. "auto" or 0'
      onChange={(e) => {
        const nextText = e.target.value;
        setText(nextText);
        const trimmed = nextText.trim();
        if (trimmed === "auto") {
          lastEmittedRef.current = "auto";
          onChangeValue("auto");
        } else if (trimmed !== "" && Number.isFinite(Number(trimmed)) && Number(trimmed) >= 0) {
          const num = Number(trimmed);
          lastEmittedRef.current = num;
          onChangeValue(num);
        }
      }}
      onBlur={() => {
        const trimmed = text.trim();
        if (trimmed === "auto") {
          lastEmittedRef.current = "auto";
          onChangeValue("auto");
        } else {
          const num = Number(trimmed);
          const valid = trimmed !== "" && Number.isFinite(num) && num >= 0 ? num : 0;
          lastEmittedRef.current = valid;
          setText(String(valid));
          onChangeValue(valid);
        }
      }}
    />
  );
}

export function PlanEditor({
  planName,
  plan,
  includeDrafts,
  saving,
  onChangeName,
  onChangePlan,
  onChangeIncludeDrafts,
  onSave,
  onSaveAndProject,
}: PlanEditorProps) {
  function updatePerson<K extends keyof Plan["person"]>(key: K, value: Plan["person"][K]) {
    onChangePlan({
      ...plan,
      person: { ...plan.person, [key]: value },
    });
  }

  function updateAssumptions<K extends keyof Plan["assumptions"]>(
    key: K,
    value: Plan["assumptions"][K],
  ) {
    onChangePlan({
      ...plan,
      assumptions: { ...plan.assumptions, [key]: value },
    });
  }

  function updateAccount(index: number, patch: Partial<Account>) {
    const accounts = plan.accounts.map((acc, i) => (i === index ? { ...acc, ...patch } : acc));
    onChangePlan({ ...plan, accounts });
  }

  function addAccount() {
    const nextIdx = plan.accounts.length + 1;
    const newAccount: Account = {
      id: `acc-${nextIdx}`,
      name: `Account ${nextIdx}`,
      type: "savings",
      openingBalance: 0,
      expectedReturn: 0.04,
    };
    onChangePlan({ ...plan, accounts: [...plan.accounts, newAccount] });
  }

  function removeAccount(index: number) {
    const removedId = plan.accounts[index]?.id;
    const accounts = plan.accounts.filter((_, i) => i !== index);
    onChangePlan({
      ...plan,
      accounts,
      cashFlow: {
        surplusPriority: plan.cashFlow.surplusPriority.filter((id) => id !== removedId),
        shortfallPriority: plan.cashFlow.shortfallPriority.filter((id) => id !== removedId),
      },
    });
  }

  function updateIncome(index: number, patch: Partial<IncomeStream>) {
    const income = plan.income.map((inc, i) => (i === index ? { ...inc, ...patch } : inc));
    onChangePlan({ ...plan, income });
  }

  function addIncome() {
    const nextIdx = plan.income.length + 1;
    const stream: IncomeStream = {
      id: `inc-${nextIdx}`,
      name: `Income ${nextIdx}`,
      annualAmountToday: 60_000,
      growthRate: 0.02,
      startYear: plan.startYear,
      endYear: null,
      taxTreatment: "employment",
    };
    onChangePlan({ ...plan, income: [...plan.income, stream] });
  }

  function removeIncome(index: number) {
    onChangePlan({ ...plan, income: plan.income.filter((_, i) => i !== index) });
  }

  function updateExpense(index: number, patch: Partial<Expense>) {
    const expenses = plan.expenses.map((exp, i) => (i === index ? { ...exp, ...patch } : exp));
    onChangePlan({ ...plan, expenses });
  }

  function addExpense() {
    const nextIdx = plan.expenses.length + 1;
    const expense: Expense = {
      id: `exp-${nextIdx}`,
      name: `Expense ${nextIdx}`,
      category: "living",
      amountToday: 500,
      frequency: { kind: "monthly" },
      inflationRate: 0.02,
    };
    onChangePlan({ ...plan, expenses: [...plan.expenses, expense] });
  }

  function removeExpense(index: number) {
    onChangePlan({ ...plan, expenses: plan.expenses.filter((_, i) => i !== index) });
  }

  function addHomePurchaseEvent() {
    const firstAccount = plan.accounts[0]?.id;
    const rentExpense = plan.expenses.find((e) => e.category === "housing");
    const nextIdx = plan.events.length + 1;
    const event: HomePurchaseEvent = {
      id: `home-${nextIdx}`,
      type: "homePurchase",
      year: plan.startYear + 2,
      closeMonth: 1,
      purchasePriceToday: 750_000,
      downPaymentFrom: firstAccount ? [firstAccount] : [],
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
          id: `prop-tax-${nextIdx}`,
          name: "Property tax",
          category: "propertyTax",
          amountToday: 5_500,
          frequency: { kind: "annual", month: 1 },
          inflationRate: 0.02,
        },
      ],
      closingCosts: { landTransferTax: 0, other: 2_500 },
    };
    onChangePlan({ ...plan, events: [...plan.events, event] });
  }

  function updateEvent(index: number, event: HomePurchaseEvent) {
    const events = plan.events.map((ev, i) => (i === index ? event : ev));
    onChangePlan({ ...plan, events });
  }

  function removeEvent(index: number) {
    onChangePlan({ ...plan, events: plan.events.filter((_, i) => i !== index) });
  }

  return (
    <div>
      <div className="card">
        <div className="row-header">
          <h2>Plan Overview &amp; Person</h2>
          <div className="inline-controls">
            <button className="btn" type="button" disabled={saving} onClick={onSave}>
              {saving ? "Saving..." : "Save Plan"}
            </button>
            <button
              className="btn primary"
              type="button"
              disabled={saving}
              onClick={onSaveAndProject}
            >
              Save &amp; Run Projection
            </button>
          </div>
        </div>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="plan-name">Plan Name</label>
            <input id="plan-name" value={planName} onChange={(e) => onChangeName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="start-year">Start Year</label>
            <input
              id="start-year"
              type="number"
              value={plan.startYear}
              onChange={(e) => onChangePlan({ ...plan, startYear: Number(e.target.value) || 2026 })}
            />
          </div>
          <div className="field">
            <label htmlFor="birth-year">Birth Year</label>
            <input
              id="birth-year"
              type="number"
              value={plan.person.birthYear}
              onChange={(e) => updatePerson("birthYear", Number(e.target.value) || 1990)}
            />
          </div>
          <div className="field">
            <label htmlFor="province">Province</label>
            <select
              id="province"
              value={plan.person.province}
              onChange={(e) => updatePerson("province", e.target.value as "ON")}
            >
              <option value="ON">Ontario (ON)</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="retirement-age">Retirement Age</label>
            <input
              id="retirement-age"
              type="number"
              value={plan.person.retirementAge}
              onChange={(e) => updatePerson("retirementAge", Number(e.target.value) || 65)}
            />
          </div>
          <div className="field">
            <label htmlFor="end-age">End Age</label>
            <input
              id="end-age"
              type="number"
              value={plan.person.endAge}
              onChange={(e) => updatePerson("endAge", Number(e.target.value) || 95)}
            />
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <h3>Assumptions</h3>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="tax-mode">Tax Mode</label>
              <select
                id="tax-mode"
                value={plan.assumptions.taxMode}
                onChange={(e) =>
                  updateAssumptions("taxMode", e.target.value as "flat" | "canadian")
                }
              >
                <option value="flat">Flat Tax</option>
                <option value="canadian">Canadian (Federal + ON)</option>
              </select>
            </div>
            {plan.assumptions.taxMode === "flat" && (
              <div className="field">
                <label htmlFor="flat-tax-rate">Flat Tax Rate</label>
                <input
                  id="flat-tax-rate"
                  type="number"
                  step="0.01"
                  min="0"
                  max="1"
                  value={plan.assumptions.flatTaxRate ?? 0}
                  onChange={(e) => updateAssumptions("flatTaxRate", Number(e.target.value) || 0)}
                />
              </div>
            )}
            <div className="field">
              <label htmlFor="inflation">Inflation</label>
              <input
                id="inflation"
                type="number"
                step="0.005"
                value={plan.assumptions.inflation}
                onChange={(e) => updateAssumptions("inflation", Number(e.target.value) || 0)}
              />
            </div>
            <div className="field">
              <label htmlFor="base-year">Base Year</label>
              <input
                id="base-year"
                type="number"
                value={plan.assumptions.baseYear}
                onChange={(e) =>
                  updateAssumptions("baseYear", Number(e.target.value) || plan.startYear)
                }
              />
            </div>
            <div className="field">
              <label htmlFor="home-appreciation">Home Appreciation</label>
              <input
                id="home-appreciation"
                type="number"
                step="0.005"
                value={plan.assumptions.homeAppreciation}
                onChange={(e) => updateAssumptions("homeAppreciation", Number(e.target.value) || 0)}
              />
            </div>
            <div className="field">
              <label htmlFor="mortgage-rate">Renewal Mortgage Rate</label>
              <input
                id="mortgage-rate"
                type="number"
                step="0.005"
                value={plan.assumptions.mortgageRate}
                onChange={(e) => updateAssumptions("mortgageRate", Number(e.target.value) || 0)}
              />
            </div>
          </div>

          <div className="inline-controls" style={{ marginTop: 12 }}>
            <label>
              <input
                type="checkbox"
                checked={plan.assumptions.indexTaxBrackets}
                onChange={(e) => updateAssumptions("indexTaxBrackets", e.target.checked)}
              />{" "}
              Index tax brackets with inflation
            </label>
            <label>
              <input
                type="checkbox"
                checked={includeDrafts}
                onChange={(e) => onChangeIncludeDrafts(e.target.checked)}
              />{" "}
              Include unverified <code>tax-data/_drafts</code> (Canadian mode testing)
            </label>
          </div>
        </div>

        <div className="card">
          <h3>Cash Flow Priorities</h3>
          <p style={{ fontSize: "0.82rem", color: "var(--muted)", marginTop: 0 }}>
            Comma-separated account IDs. Available IDs:{" "}
            <code>{plan.accounts.map((a) => a.id).join(", ") || "none"}</code>
          </p>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="surplus-priority">Surplus Priority (account IDs)</label>
              <CsvIdInput
                id="surplus-priority"
                values={plan.cashFlow.surplusPriority}
                placeholder="e.g. tfsa, fhsa, rrsp, nonreg"
                onChangeValues={(next) =>
                  onChangePlan({
                    ...plan,
                    cashFlow: {
                      ...plan.cashFlow,
                      surplusPriority: next,
                    },
                  })
                }
              />
            </div>
            <div className="field">
              <label htmlFor="shortfall-priority">Shortfall Priority (account IDs)</label>
              <CsvIdInput
                id="shortfall-priority"
                values={plan.cashFlow.shortfallPriority}
                placeholder="e.g. nonreg, tfsa, rrsp"
                onChangeValues={(next) =>
                  onChangePlan({
                    ...plan,
                    cashFlow: {
                      ...plan.cashFlow,
                      shortfallPriority: next,
                    },
                  })
                }
              />
            </div>
          </div>
        </div>
      </div>

      <div className="card">
        <div className="row-header">
          <h3>Accounts</h3>
          <button className="btn" type="button" onClick={addAccount}>
            + Add Account
          </button>
        </div>
        {plan.accounts.map((account, idx) => (
          <div className="item-row" key={`${account.id}-${idx}`}>
            <div className="row-header">
              <strong>{account.name || account.id}</strong>
              <button className="btn danger" type="button" onClick={() => removeAccount(idx)}>
                Remove
              </button>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>ID</label>
                <input
                  value={account.id}
                  onChange={(e) => updateAccount(idx, { id: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Name</label>
                <input
                  value={account.name}
                  onChange={(e) => updateAccount(idx, { name: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Type</label>
                <select
                  value={account.type}
                  onChange={(e) => updateAccount(idx, { type: e.target.value as Account["type"] })}
                >
                  {ACCOUNT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label>Opening Balance ($)</label>
                <input
                  type="number"
                  min="0"
                  value={account.openingBalance}
                  onChange={(e) =>
                    updateAccount(idx, { openingBalance: Number(e.target.value) || 0 })
                  }
                />
              </div>
              <div className="field">
                <label>Expected Return</label>
                <input
                  type="number"
                  step="0.005"
                  value={account.expectedReturn}
                  onChange={(e) =>
                    updateAccount(idx, { expectedReturn: Number(e.target.value) || 0 })
                  }
                />
              </div>
              {(account.type === "TFSA" || account.type === "RRSP" || account.type === "FHSA") && (
                <>
                  <div className="field">
                    <label>Remaining Room ($, optional)</label>
                    <input
                      type="number"
                      min="0"
                      placeholder="auto / uncapped"
                      value={account.remainingRoom ?? ""}
                      onChange={(e) =>
                        updateAccount(idx, {
                          remainingRoom:
                            e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)),
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>Annual Limit ($, optional)</label>
                    <input
                      type="number"
                      min="0"
                      placeholder="auto from tax-data"
                      value={account.annualContributionLimit ?? ""}
                      onChange={(e) =>
                        updateAccount(idx, {
                          annualContributionLimit:
                            e.target.value === "" ? undefined : Math.max(0, Number(e.target.value)),
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>Contribution End Year (blank = none)</label>
                    <input
                      type="number"
                      placeholder="e.g. 2027"
                      value={account.contributionEndYear ?? ""}
                      onChange={(e) =>
                        updateAccount(idx, {
                          contributionEndYear:
                            e.target.value === "" ? null : Number(e.target.value),
                        })
                      }
                    />
                  </div>
                </>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="row-header">
          <h3>Income Streams</h3>
          <button className="btn" type="button" onClick={addIncome}>
            + Add Income
          </button>
        </div>
        {plan.income.map((stream, idx) => (
          <div className="item-row" key={`${stream.id}-${idx}`}>
            <div className="row-header">
              <strong>{stream.name || stream.id}</strong>
              <button className="btn danger" type="button" onClick={() => removeIncome(idx)}>
                Remove
              </button>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Name</label>
                <input
                  value={stream.name}
                  onChange={(e) => updateIncome(idx, { name: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Annual Amount Today ($)</label>
                <input
                  type="number"
                  min="0"
                  value={stream.annualAmountToday}
                  onChange={(e) =>
                    updateIncome(idx, { annualAmountToday: Number(e.target.value) || 0 })
                  }
                />
              </div>
              <div className="field">
                <label>Growth Rate</label>
                <input
                  type="number"
                  step="0.005"
                  value={stream.growthRate}
                  onChange={(e) => updateIncome(idx, { growthRate: Number(e.target.value) || 0 })}
                />
              </div>
              <div className="field">
                <label>Start Year</label>
                <input
                  type="number"
                  value={stream.startYear}
                  onChange={(e) =>
                    updateIncome(idx, { startYear: Number(e.target.value) || plan.startYear })
                  }
                />
              </div>
              <div className="field">
                <label>End Year (blank = retirement)</label>
                <input
                  type="number"
                  value={stream.endYear ?? ""}
                  onChange={(e) =>
                    updateIncome(idx, {
                      endYear: e.target.value === "" ? null : Number(e.target.value),
                    })
                  }
                />
              </div>
              <div className="field">
                <label>Tax Treatment</label>
                <select
                  value={stream.taxTreatment}
                  onChange={(e) =>
                    updateIncome(idx, {
                      taxTreatment: e.target.value as IncomeStream["taxTreatment"],
                    })
                  }
                >
                  <option value="employment">employment</option>
                  <option value="pension">pension</option>
                  <option value="other">other</option>
                </select>
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="row-header">
          <h3>Expenses</h3>
          <button className="btn" type="button" onClick={addExpense}>
            + Add Expense
          </button>
        </div>
        {plan.expenses.map((expense, idx) => (
          <div className="item-row" key={`${expense.id}-${idx}`}>
            <div className="row-header">
              <strong>
                {expense.name || expense.id} (<code>{expense.id}</code>)
              </strong>
              <button className="btn danger" type="button" onClick={() => removeExpense(idx)}>
                Remove
              </button>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>ID</label>
                <input
                  value={expense.id}
                  onChange={(e) => updateExpense(idx, { id: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Name</label>
                <input
                  value={expense.name}
                  onChange={(e) => updateExpense(idx, { name: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Category</label>
                <input
                  value={expense.category}
                  onChange={(e) => updateExpense(idx, { category: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Amount Today ($)</label>
                <input
                  type="number"
                  min="0"
                  value={expense.amountToday}
                  onChange={(e) => updateExpense(idx, { amountToday: Number(e.target.value) || 0 })}
                />
              </div>
              <div className="field">
                <label>Frequency</label>
                <select
                  value={expense.frequency.kind}
                  onChange={(e) => {
                    const kind = e.target.value as Expense["frequency"]["kind"];
                    if (kind === "monthly") {
                      updateExpense(idx, { frequency: { kind: "monthly" } });
                    } else if (kind === "annual") {
                      updateExpense(idx, { frequency: { kind: "annual", month: 7 } });
                    } else {
                      updateExpense(idx, {
                        frequency: {
                          kind: "everyNYears",
                          n: 3,
                          firstYear: plan.startYear,
                          month: 6,
                        },
                      });
                    }
                  }}
                >
                  <option value="monthly">monthly</option>
                  <option value="annual">annual</option>
                  <option value="everyNYears">everyNYears</option>
                </select>
              </div>
              {expense.frequency.kind === "annual" && (
                <div className="field">
                  <label>Month (1-12)</label>
                  <input
                    type="number"
                    min="1"
                    max="12"
                    value={expense.frequency.month}
                    onChange={(e) =>
                      updateExpense(idx, {
                        frequency: { kind: "annual", month: Number(e.target.value) || 1 },
                      })
                    }
                  />
                </div>
              )}
              {expense.frequency.kind === "everyNYears" && (
                <>
                  <div className="field">
                    <label>Every N Years</label>
                    <input
                      type="number"
                      min="1"
                      value={expense.frequency.n}
                      onChange={(e) =>
                        updateExpense(idx, {
                          frequency: {
                            kind: "everyNYears",
                            n: Number(e.target.value) || 1,
                            firstYear:
                              expense.frequency.kind === "everyNYears"
                                ? expense.frequency.firstYear
                                : plan.startYear,
                            month:
                              expense.frequency.kind === "everyNYears"
                                ? expense.frequency.month
                                : 1,
                          },
                        })
                      }
                    />
                  </div>
                  <div className="field">
                    <label>First Year</label>
                    <input
                      type="number"
                      value={expense.frequency.firstYear}
                      onChange={(e) =>
                        updateExpense(idx, {
                          frequency: {
                            kind: "everyNYears",
                            n: expense.frequency.kind === "everyNYears" ? expense.frequency.n : 1,
                            firstYear: Number(e.target.value) || plan.startYear,
                            month:
                              expense.frequency.kind === "everyNYears"
                                ? expense.frequency.month
                                : 1,
                          },
                        })
                      }
                    />
                  </div>
                </>
              )}
              <div className="field">
                <label>Inflation Rate</label>
                <input
                  type="number"
                  step="0.005"
                  value={expense.inflationRate}
                  onChange={(e) =>
                    updateExpense(idx, { inflationRate: Number(e.target.value) || 0 })
                  }
                />
              </div>
              <div className="field">
                <label>Start Year (blank = plan start)</label>
                <input
                  type="number"
                  placeholder={String(plan.startYear)}
                  value={expense.startYear ?? ""}
                  onChange={(e) =>
                    updateExpense(idx, {
                      startYear: e.target.value === "" ? undefined : Number(e.target.value),
                    })
                  }
                />
              </div>
              <div className="field">
                <label>End Year (blank = end of plan)</label>
                <input
                  type="number"
                  placeholder="until end"
                  value={expense.endYear ?? ""}
                  onChange={(e) =>
                    updateExpense(idx, {
                      endYear: e.target.value === "" ? null : Number(e.target.value),
                    })
                  }
                />
              </div>
            </div>
          </div>
        ))}
      </div>

      <div className="card">
        <div className="row-header">
          <h3>Life Events (Home Purchase)</h3>
          <button className="btn" type="button" onClick={addHomePurchaseEvent}>
            + Add Home Purchase
          </button>
        </div>
        {plan.events.length === 0 && (
          <p style={{ color: "var(--muted)", margin: 0 }}>No life events configured.</p>
        )}
        {plan.events.map((event, idx) => (
          <div className="item-row" key={`${event.id}-${idx}`}>
            <div className="row-header">
              <strong>Home Purchase ({event.year})</strong>
              <button className="btn danger" type="button" onClick={() => removeEvent(idx)}>
                Remove
              </button>
            </div>
            <div className="form-grid">
              <div className="field">
                <label>Event Year</label>
                <input
                  type="number"
                  value={event.year}
                  onChange={(e) =>
                    updateEvent(idx, { ...event, year: Number(e.target.value) || plan.startYear })
                  }
                />
              </div>
              <div className="field">
                <label>Purchase Price Today ($)</label>
                <input
                  type="number"
                  min="1"
                  value={event.purchasePriceToday}
                  onChange={(e) =>
                    updateEvent(idx, {
                      ...event,
                      purchasePriceToday: Number(e.target.value) || 500_000,
                    })
                  }
                />
              </div>
              <div className="field">
                <label>Down Payment ($ or % decimal)</label>
                <input
                  type="number"
                  step="0.01"
                  value={
                    typeof event.downPaymentAmount === "number"
                      ? event.downPaymentAmount
                      : event.downPaymentAmount.percent
                  }
                  onChange={(e) => {
                    const num = Number(e.target.value) || 0;
                    updateEvent(idx, {
                      ...event,
                      downPaymentAmount: num <= 1 ? { percent: Math.max(0.01, num) } : num,
                    });
                  }}
                />
              </div>
              <div className="field">
                <label>Down Payment From (IDs)</label>
                <CsvIdInput
                  values={event.downPaymentFrom}
                  placeholder="e.g. fhsa, tfsa, cash"
                  onChangeValues={(next) =>
                    updateEvent(idx, {
                      ...event,
                      downPaymentFrom: next,
                    })
                  }
                />
              </div>
              <div className="field">
                <label>Mortgage Rate</label>
                <input
                  type="number"
                  step="0.0025"
                  value={event.mortgage.nominalRate}
                  onChange={(e) =>
                    updateEvent(idx, {
                      ...event,
                      mortgage: {
                        ...event.mortgage,
                        nominalRate: Number(e.target.value) || 0,
                      },
                    })
                  }
                />
              </div>
              <div className="field">
                <label>Amortization (years)</label>
                <input
                  type="number"
                  min="1"
                  value={event.mortgage.amortizationYears}
                  onChange={(e) =>
                    updateEvent(idx, {
                      ...event,
                      mortgage: {
                        ...event.mortgage,
                        amortizationYears: Number(e.target.value) || 25,
                      },
                    })
                  }
                />
              </div>
              <div className="field">
                <label>Compounding</label>
                <select
                  value={event.mortgage.compounding}
                  onChange={(e) =>
                    updateEvent(idx, {
                      ...event,
                      mortgage: {
                        ...event.mortgage,
                        compounding: e.target.value as "semiAnnual" | "monthly",
                      },
                    })
                  }
                >
                  <option value="semiAnnual">semiAnnual</option>
                  <option value="monthly">monthly</option>
                </select>
              </div>
              <div className="field">
                <label>Ends Expense IDs</label>
                <CsvIdInput
                  values={event.endsExpenseIds}
                  placeholder="e.g. rent, parking"
                  onChangeValues={(next) =>
                    updateEvent(idx, {
                      ...event,
                      endsExpenseIds: next,
                    })
                  }
                />
              </div>
              <div className="field">
                <label>Land Transfer Tax ($ or &quot;auto&quot;)</label>
                <LandTransferTaxInput
                  value={event.closingCosts.landTransferTax}
                  onChangeValue={(next) =>
                    updateEvent(idx, {
                      ...event,
                      closingCosts: {
                        ...event.closingCosts,
                        landTransferTax: next,
                      },
                    })
                  }
                />
              </div>
              <div className="field">
                <label>Other Closing Costs ($)</label>
                <input
                  type="number"
                  min="0"
                  value={event.closingCosts.other}
                  onChange={(e) =>
                    updateEvent(idx, {
                      ...event,
                      closingCosts: {
                        ...event.closingCosts,
                        other: Number(e.target.value) || 0,
                      },
                    })
                  }
                />
              </div>
            </div>

            <div style={{ marginTop: 12 }}>
              <div className="row-header">
                <strong style={{ fontSize: "0.88rem" }}>
                  Post-Purchase New Expenses ({event.newExpenses.length})
                </strong>
                <button
                  className="btn"
                  type="button"
                  onClick={() => {
                    const nextNum = event.newExpenses.length + 1;
                    updateEvent(idx, {
                      ...event,
                      newExpenses: [
                        ...event.newExpenses,
                        {
                          id: `${event.id}-exp-${nextNum}`,
                          name: `Home Expense ${nextNum}`,
                          category: "housing",
                          amountToday: 250,
                          frequency: { kind: "monthly" },
                          inflationRate: 0.02,
                        },
                      ],
                    });
                  }}
                >
                  + Add Event Expense
                </button>
              </div>
              {event.newExpenses.map((evExp, expIdx) => (
                <div className="item-row" key={`${evExp.id}-${expIdx}`}>
                  <div className="row-header">
                    <span>
                      {evExp.name || evExp.id} (<code>{evExp.id}</code>)
                    </span>
                    <button
                      className="btn danger"
                      type="button"
                      onClick={() =>
                        updateEvent(idx, {
                          ...event,
                          newExpenses: event.newExpenses.filter((_, j) => j !== expIdx),
                        })
                      }
                    >
                      Remove
                    </button>
                  </div>
                  <div className="form-grid">
                    <div className="field">
                      <label>Name</label>
                      <input
                        value={evExp.name}
                        onChange={(e) => {
                          const updated = event.newExpenses.map((item, j) =>
                            j === expIdx ? { ...item, name: e.target.value } : item,
                          );
                          updateEvent(idx, { ...event, newExpenses: updated });
                        }}
                      />
                    </div>
                    <div className="field">
                      <label>Category</label>
                      <input
                        value={evExp.category}
                        onChange={(e) => {
                          const updated = event.newExpenses.map((item, j) =>
                            j === expIdx ? { ...item, category: e.target.value } : item,
                          );
                          updateEvent(idx, { ...event, newExpenses: updated });
                        }}
                      />
                    </div>
                    <div className="field">
                      <label>Amount Today ($)</label>
                      <input
                        type="number"
                        min="0"
                        value={evExp.amountToday}
                        onChange={(e) => {
                          const updated = event.newExpenses.map((item, j) =>
                            j === expIdx
                              ? { ...item, amountToday: Number(e.target.value) || 0 }
                              : item,
                          );
                          updateEvent(idx, { ...event, newExpenses: updated });
                        }}
                      />
                    </div>
                    <div className="field">
                      <label>Frequency</label>
                      <select
                        value={evExp.frequency.kind}
                        onChange={(e) => {
                          const kind = e.target.value as Expense["frequency"]["kind"];
                          const freq: Expense["frequency"] =
                            kind === "monthly"
                              ? { kind: "monthly" }
                              : kind === "annual"
                                ? { kind: "annual", month: 1 }
                                : {
                                    kind: "everyNYears",
                                    n: 5,
                                    firstYear: event.year,
                                    month: 1,
                                  };
                          const updated = event.newExpenses.map((item, j) =>
                            j === expIdx ? { ...item, frequency: freq } : item,
                          );
                          updateEvent(idx, { ...event, newExpenses: updated });
                        }}
                      >
                        <option value="monthly">monthly</option>
                        <option value="annual">annual</option>
                        <option value="everyNYears">everyNYears</option>
                      </select>
                    </div>
                    <div className="field">
                      <label>Inflation Rate</label>
                      <input
                        type="number"
                        step="0.005"
                        value={evExp.inflationRate}
                        onChange={(e) => {
                          const updated = event.newExpenses.map((item, j) =>
                            j === expIdx
                              ? { ...item, inflationRate: Number(e.target.value) || 0 }
                              : item,
                          );
                          updateEvent(idx, { ...event, newExpenses: updated });
                        }}
                      />
                    </div>
                    <div className="field">
                      <label>Start Year (optional)</label>
                      <input
                        type="number"
                        placeholder={String(event.year)}
                        value={evExp.startYear ?? ""}
                        onChange={(e) => {
                          const updated = event.newExpenses.map((item, j) =>
                            j === expIdx
                              ? {
                                  ...item,
                                  startYear:
                                    e.target.value === "" ? undefined : Number(e.target.value),
                                }
                              : item,
                          );
                          updateEvent(idx, { ...event, newExpenses: updated });
                        }}
                      />
                    </div>
                    <div className="field">
                      <label>End Year (optional)</label>
                      <input
                        type="number"
                        placeholder="until end"
                        value={evExp.endYear ?? ""}
                        onChange={(e) => {
                          const updated = event.newExpenses.map((item, j) =>
                            j === expIdx
                              ? {
                                  ...item,
                                  endYear: e.target.value === "" ? null : Number(e.target.value),
                                }
                              : item,
                          );
                          updateEvent(idx, { ...event, newExpenses: updated });
                        }}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
