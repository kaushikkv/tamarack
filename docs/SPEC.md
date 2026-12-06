# Tamarack — Specification

> Local-first Canadian financial planning: projections, scenarios, and rent-vs-buy modelling.
> **Not financial, tax, or legal advice.** Tamarack is a modelling tool. Outputs depend on
> the assumptions you enter and on tax rules that change every year.

Status: **draft v0.1**. Read `AGENTS.md` first, then this file, then `docs/TEST_CASES.md`.

---

## 1. Goals and non-goals

### Goals
1. Year-by-year projection of income, tax, expenses, account balances, debts, and net worth until a configured end age.
2. Canadian-specific rules: federal + provincial tax (Ontario first), CPP/OAS, RRSP/TFSA/FHSA, mortgage compounding.
3. Model life decisions as **events** and compare **scenarios** side by side (e.g. keep renting vs. buy in 2030).
4. Lumpy and annual expenses (travel, insurance, car replacement), not just monthly ones.
5. Import data from banks/brokerages from files, with LLM-assisted *format discovery* (see §12).
6. Run entirely on the user's machine. No accounts, no telemetry, no required network access.
7. Publishable as an open-source repo; self-hostable via Docker (milestone 8).

### Non-goals (for now)
- Not a budgeting app, not a trading/portfolio-analytics tool.
- No multi-user hosting, no authentication system (single local user; bind to localhost).
- No provinces other than Ontario in milestones 1–5 (the data format must not preclude adding them).
- No US/other-country tax rules.
- No live bank aggregation (Plaid/Flinks etc.). Optional plugins may come later.
- The LLM never computes money. Deterministic code does all arithmetic.

---

## 2. Principles

1. **Deterministic engine.** Same inputs + same tax-data version ⇒ identical outputs, byte for byte. Randomness only through an explicit seeded PRNG.
2. **Pure core.** `packages/engine` has no I/O, no network, no UI, no database imports.
3. **Data, not code, for rules.** Every tax rate, bracket, limit, and indexation rule lives in versioned JSON under `tax-data/`. No tax number appears in TypeScript source.
4. **Test-first on money.** Known-answer tests in `docs/TEST_CASES.md` are the source of truth. If code and test disagree, investigate; do not silently edit the test.
5. **Honest about uncertainty.** Projected (extrapolated) tax years are labelled as such in outputs and UI.
6. **Privacy by default.** Real financial data never enters the repo (`data/` is git-ignored). Development uses synthetic data.

---

## 3. Tech stack

| Concern | Choice |
|---|---|
| Language | TypeScript (strict), ESM |
| Runtime | Node.js 22 (`.nvmrc`) |
| Package manager | pnpm workspaces (via corepack) |
| Tests | Vitest |
| Validation | Zod (plan input, tax-data files, import profiles) |
| Storage (milestone 5) | SQLite via `better-sqlite3` |
| API server (milestone 5) | Fastify, bound to `127.0.0.1` by default |
| UI (milestone 5) | React + Vite + a charting library (Recharts or ECharts) |
| Lint/format | ESLint + Prettier |

Adding any other dependency requires a one-line justification in the PR/commit message.

---

## 4. Repository layout

```
tamarack/
├── AGENTS.md
├── docs/
│   ├── SPEC.md
│   ├── TEST_CASES.md
│   └── QUESTIONS.md            # agents record open questions here
├── packages/
│   ├── engine/                 # pure projection engine (milestones 1–4, 7)
│   ├── tax-data/               # loader + schema; JSON lives in /tax-data
│   ├── importers/              # milestone 6
│   └── db/                     # milestone 5
├── apps/
│   └── web/                    # milestone 5
├── tax-data/                   # versioned JSON (committed)
│   └── 2026/
│       ├── federal.json
│       ├── ON.json
│       ├── cpp-ei.json
│       ├── oas.json
│       └── limits.json
├── data/                       # git-ignored: sqlite, raw imports, profiles
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── package.json
```

Commands (root `package.json` scripts, all must work from a clean checkout):
`pnpm install`, `pnpm test`, `pnpm lint`, `pnpm build`, `pnpm dev`, `pnpm clean`.

---

## 5. Conventions

### 5.1 Time
- The engine steps in **calendar years**. A plan has `startYear` and ends at the year the person reaches `endAge` (default 95).
- `baseYear` (default = `startYear`) is the year in which user-entered amounts are expressed ("today's dollars").
- A year's age = `year − birthYear`.

### 5.2 Money and rounding
- Projection amounts are `number` (float64) in dollars. Imported transactions (milestone 6) use **integer cents**.
- Do not round inside the yearly loop. Round only (a) where the tax rules specify rounding, and (b) at presentation.
- Tests compare with a tolerance of `0.005` unless a case says otherwise (`toBeCloseTo(x, 2)`).

### 5.3 Cash-flow timing convention (important)
Within each year:
- **Growth** is applied to the **opening balance only**.
- **Contributions, withdrawals, and expense payments** occur at **year end**, after growth.
- Therefore: `closing = opening × (1 + r) + contributions − withdrawals`.
- Exception: a life event with `closeMonth` (e.g. a home purchase) is modelled as occurring at the *start* of that year in milestone 2 (`closeMonth` is accepted in the schema but only `1` is supported until a later milestone).

### 5.4 Nominal vs real
- All engine outputs are **nominal**. Each row also includes `real` equivalents: `nominal / (1 + inflation)^(year − baseYear)`.
- Expenses and incomes entered in today's dollars are inflated/grown at their own rates from `baseYear`.

### 5.5 Naming
- Types are PascalCase, functions camelCase, files kebab-case.
- Test names must start with the test-case ID from `docs/TEST_CASES.md`, e.g. `it("TC-PROJ-02: contributions at year end", ...)`.

---

## 6. Domain model (TypeScript sketch)

These are the intended shapes; refine as needed but keep the semantics. Validate all external input with Zod.

```ts
type Province = "ON"; // extend later

interface Person {
  birthYear: number;
  province: Province;
  retirementAge: number;       // default 65
  endAge: number;              // default 95
  cpp: { startAge: number; mode: "average" | "custom"; annualAmountToday?: number };
  oas: { startAge: number };
}

type AccountType =
  | "chequing" | "savings" | "TFSA" | "RRSP" | "FHSA" | "nonRegistered"; // milestone 1–3

interface Account {
  id: string;
  name: string;
  type: AccountType;
  openingBalance: number;
  expectedReturn: number;      // annual, e.g. 0.05
}

interface IncomeStream {
  id: string;
  name: string;
  annualAmountToday: number;   // pre-tax, in baseYear dollars
  growthRate: number;          // nominal growth, e.g. 0.03
  startYear: number;
  endYear: number | null;      // null = until retirement
  taxTreatment: "employment" | "pension" | "other";
}

type Frequency =
  | { kind: "monthly" }
  | { kind: "annual"; month: number }                       // 1–12
  | { kind: "everyNYears"; n: number; firstYear: number; month: number };

interface Expense {
  id: string;
  name: string;
  category: string;            // e.g. "housing", "travel", "insurance"
  amountToday: number;         // per occurrence (monthly: per month)
  frequency: Frequency;
  inflationRate: number;       // may differ per expense
  startYear?: number;
  endYear?: number | null;
}

interface Assumptions {
  inflation: number;           // default 0.02
  baseYear: number;
  taxMode: "flat" | "canadian"; // "flat" in milestone 1
  flatTaxRate?: number;         // used when taxMode = "flat"
  indexTaxBrackets: boolean;    // default true (see §8.4)
  homeAppreciation: number;     // default 0.03
  mortgageRate: number;         // default 0.05
}

type LifeEvent = HomePurchaseEvent; // extend later

interface HomePurchaseEvent {
  id: string;
  type: "homePurchase";
  year: number;
  closeMonth: 1;                       // only 1 supported initially
  purchasePriceToday: number;
  downPaymentFrom: string[];           // account ids, drawn in order
  downPaymentAmount: number | { percent: number };
  mortgage: { nominalRate: number; amortizationYears: number; termYears: number; compounding: "semiAnnual" | "monthly" };
  endsExpenseIds: string[];            // e.g. the rent expense
  newExpenses: Expense[];              // property tax, insurance, maintenance
  closingCosts: { landTransferTax: "auto" | number; other: number };
}

interface Plan {
  schemaVersion: 1;
  person: Person;
  accounts: Account[];
  income: IncomeStream[];
  expenses: Expense[];
  events: LifeEvent[];
  assumptions: Assumptions;
  cashFlow: { surplusPriority: string[]; shortfallPriority: string[] }; // account ids
}

interface Scenario {
  id: string;
  name: string;
  basePlanId: string;
  overrides: unknown;          // JSON-merge-patch style overrides on Plan
}
```

---

## 7. Yearly projection algorithm

For each year `y` from `startYear` through the end year, in this exact order:

1. **Activate events** whose `year === y` (e.g. home purchase: withdraw down payment and closing costs, create mortgage, end listed expenses, add new expenses).
2. **Income:** compute each stream's nominal amount: `annualAmountToday × (1 + growth)^(y − baseYear)`, if active in `y`.
3. **Expenses:** compute nominal expense totals by category per §9, inflated from `baseYear`.
4. **Debt service:** add mortgage payments for `y` (principal + interest tracked separately).
5. **Tax:** compute tax on taxable income (`flat` or `canadian` mode).
6. **Net cash flow:** `income − tax − expenses − debt service`.
7. **Surplus** → contributed at year end to accounts per `surplusPriority`. **Shortfall** → withdrawn at year end per `shortfallPriority`. If accounts cannot cover a shortfall, record `unfundedShortfall` for that year. **Balances never go negative** and the engine never silently creates debt.
8. **Growth** on opening balances (per §5.3), then apply flows.
9. **Record** a `YearRow` (nominal and real values) including: `year`, `age`, `income`, `tax`, `expensesByCategory`, `debtService`, `contributions`, `withdrawals`, `unfundedShortfall`, `accountBalances`, `mortgageBalance`, `homeValue`, `netWorth`, `taxYearUsed` and `taxDataStatus` ("final" | "projected").

Output is `ProjectionResult { rows: YearRow[]; warnings: string[]; meta: { engineVersion; taxDataVersions } }`.

---

## 8. Tax data and the tax engine

### 8.1 File layout
One folder per tax year under `tax-data/`, one file per jurisdiction/topic (see §4). Every file validates against a Zod schema in `packages/tax-data`.

### 8.2 Required metadata in every file
```json
{
  "jurisdiction": "federal",
  "year": 2026,
  "status": "final",
  "sources": ["<url of the official CRA / provincial page>"],
  "verifiedOn": "YYYY-MM-DD",
  "...": "jurisdiction-specific fields"
}
```
`status` is `"final"` for published figures. The loader sets `"projected"` on derived (extrapolated) data. `sources` and `verifiedOn` are mandatory; the loader fails if missing or if `verifiedOn` is the literal string `"TODO"` in a file marked `final` (a `TODO` is allowed only in files under `tax-data/_drafts/`).

### 8.3 Indexation strategies
Every threshold or amount that can grow declares a named strategy, never a bare boolean:

| Strategy | Meaning |
|---|---|
| `cpi` | multiply by `(1 + inflation assumption)` each year past the anchor |
| `fixed` | never changes (e.g. Ontario's $150,000 and $220,000 bracket thresholds) |
| `wage` | grows by a wage-growth assumption (e.g. CPP maximum pensionable earnings) |
| `round500` | CPI-indexed, rounded to nearest $500 (e.g. TFSA annual limit) |
| `custom` | per-year override table in the file |

Projected thresholds are rounded to the nearest whole dollar unless the strategy says otherwise.

### 8.4 Resolution rule (per jurisdiction)
For plan year `y` and jurisdiction `j`:
1. If `tax-data/y/j.json` exists → use it (`final`).
2. Otherwise find the **latest** year `a < y` with a file for `j` (the *anchor*) and **roll it forward** `y − a` years using each field's indexation strategy and the plan's inflation assumption (`projected`).
3. If no earlier file exists → throw `NoTaxDataError`.

Resolution is independent per jurisdiction: federal 2027 may be `final` while Ontario 2027 is `projected` from 2026. When a new year's files are added, they automatically become the anchor.

If `assumptions.indexTaxBrackets === false`, step 2 holds all thresholds **fixed** at the anchor's nominal values (a pessimistic "no indexation" stress test). **Default is `true`.**

Rule *structure* (rates, bracket count, credit mechanics) is never extrapolated; the engine assumes the latest known structure continues. The UI states this: "Assumes current tax rules continue."

### 8.5 Validation (loader must enforce)
- Bracket thresholds strictly ascending; the last bracket has `upTo: null`.
- Rates in `[0, 1]`, non-decreasing across brackets.
- Required metadata present (§8.2).
- **Plausibility warnings** (not errors): any threshold that decreases vs. the prior year, or grows by more than 6%, produces a loader warning surfaced in the UI and in `warnings`.

### 8.6 Tax computation (`taxMode: "canadian"`, milestone 3)
Components, each a pure function with its own tests:
1. Bracketed tax: `Σ rate_i × (income slice in bracket i)`, federal and provincial.
2. Non-refundable credits: basic personal amount (with federal high-income reduction), age amount, pension income amount, CPP/EI credits. Credit rate = lowest bracket rate.
3. **Ontario surtax:** `0.20 × max(0, T − s1) + 0.36 × max(0, T − s2)` where `T` is basic Ontario tax after credits; thresholds from `ON.json`.
4. **Ontario Health Premium:** tiered schedule from `ON.json`.
5. Ontario tax reduction (low income).
6. CPP/EI contributions on employment income.
7. OAS clawback (recovery tax) on net income above the threshold.
8. RRSP/RRIF: deduction on contribution, income on withdrawal, RRIF minimum factors by age.
9. TFSA: no tax on growth/withdrawal; track contribution room.
10. FHSA: deduction on contribution, tax-free qualifying withdrawal; track limits.
11. Non-registered: capital gains inclusion rate, eligible/non-eligible dividend treatment (deferred beyond milestone 3).

The engine must **never** hardcode a number from this list; all come from `tax-data/`.

### 8.7 Data that must be verified before it is marked `final`
Federal and Ontario bracket figures, basic personal amounts (federal max/min, Ontario), surtax thresholds, health premium tiers, Ontario tax reduction amount, CPP/EI rates and maximums, OAS clawback threshold and rate, RRSP/TFSA/FHSA limits. Source: CRA payroll formulas (T4127 / T4032) and CRA rates pages, plus Ontario Ministry of Finance. The human maintainer verifies; agents must not invent or "recall" values.

---

## 9. Expenses

- `monthly`: `amountToday × 12` per year, inflated by the expense's `inflationRate` from `baseYear`.
- `annual` (month `m`): one payment per year in month `m`; at year-end timing, it simply contributes `amountToday × (1+infl)^(y−baseYear)` to that year's total.
- `everyNYears`: occurs in `firstYear`, `firstYear + n`, `firstYear + 2n`, … while within `startYear`/`endYear`.
- The yearly total is bucketed by `category`.
- **Smoothing view (presentation only):** the UI may show lumpy expenses as a monthly sinking-fund equivalent; this never changes engine outputs.
- Rent is an ordinary monthly expense with a category of `housing`, ended by the `homePurchase` event.

---

## 10. Mortgage

### 10.1 Canadian fixed-rate compounding
For a quoted nominal annual rate `j` with compounding frequency `c` (semi-annual `c = 2` for Canadian fixed-rate mortgages, `c = 12` for variable-rate/US-style), and `p` payments per year (monthly `p = 12`):

```
periodicRate r = (1 + j/c)^(c/p) − 1
n = amortizationYears × p
payment = P × r / (1 − (1 + r)^(−n))
balance after k payments = P × (1 + r)^k − payment × ((1 + r)^k − 1) / r
```

Each period: `interest = balance × r`, `principal = payment − interest`.

### 10.2 Terms and renewals
`termYears` is the rate term. At term end the balance carries into a renewal at the `mortgageRate` assumption (or a user-specified renewal rate). Stress tests may override the renewal rate.

### 10.3 Later (milestone 2b, verify rules before implementing)
Minimum down payment rules, CMHC/default-insurance premium tiers, maximum insured amortization, stress-test qualifying rate. These are government/insurer rules that change; they must live in `tax-data/<year>/housing.json` with sources, not in code.

---

## 11. Rent → buy (home purchase event)

When a `homePurchase` event activates in year `y` (milestone 2: purchase at the start of `y`):

1. Home value = `purchasePriceToday × (1 + inflation-or-housing-growth)^(y − baseYear)` (nominal price at purchase).
2. **Down payment** is drawn from `downPaymentFrom` accounts in the listed order. If the accounts cannot cover it, the engine records `InsufficientFundsForDownPayment` with the shortfall amount, still runs the plan (no purchase occurs), and adds a warning. **No negative balances.**
3. **Closing costs:** land transfer tax (Ontario: computed from `tax-data/<year>/ON.json` brackets; municipal tax for Toronto is a later option) plus `other`.
4. Mortgage principal = price − down payment (insured-mortgage adjustments come in 2b).
5. Expenses in `endsExpenseIds` stop from year `y` onward.
6. `newExpenses` (property tax, home insurance, maintenance as a % of value) start in year `y`.
7. Home value appreciates annually at `homeAppreciation`; net worth includes `homeValue − mortgageBalance`.
8. Withdrawing from RRSP (Home Buyers' Plan) or FHSA follows their own rules once those accounts are modelled in milestone 3.

A **rent-vs-buy comparison** is expressed as two scenarios (base: keep renting; alt: home purchase) and compared with the scenario diff (§13).

---

## 12. Importers (milestone 6)

### Approach
The LLM discovers a file's *format* once; deterministic code parses every future file of that format.

1. User drops a file from a new institution.
2. The tool takes the header and a few **redacted** sample rows (account numbers, names masked; the user sees exactly what will be sent).
3. An LLM (pluggable provider; local Ollama by default) proposes an **institution profile** (JSON): column mapping, date format, sign convention (single signed amount vs. debit/credit columns), account type, transfer/dividend detection rules.
4. The profile is validated with Zod and shown to the user with a **preview of parsed rows**. Nothing is stored until the user approves.
5. Approved profiles are saved (`data/profiles/` locally; sanitised profiles may be contributed to the repo since they contain no personal data).
6. A deterministic parser executes the profile on all future files. **No LLM in the loop for parsing.**

### Safeguards
- **Reconciliation:** imported rows must reconcile to the file's opening/closing balance when available; mismatches block the import.
- **Duplicate detection:** hash of `(date, amount, normalised description, account)`.
- **Audit trail:** keep the raw file, the profile version used, and a row-level link from each transaction to its source row.
- **Categorisation:** rules first; the LLM only for unmatched merchants, results cached as new rules. User can always override.
- **Formats:** CSV, OFX/QFX first. PDF statements later (text extraction first, LLM only for layout).
- Live aggregators (Plaid, Flinks, SimpleFIN-style) are optional, off-by-default plugins, and out of scope for the core.

---

## 13. Scenarios and diffing

- A `Scenario` is a named set of overrides applied to a base plan with a JSON-merge-patch style. The engine runs `base` and each scenario independently and deterministically.
- `diffProjections(a, b)` returns per-year deltas for net worth, tax, income, expenses, and total balances, plus summary metrics: net worth at retirement, net worth at end, lifetime tax, first year of unfunded shortfall.
- Scenario inputs and outputs are plain JSON so they can be stored in git ("plan as code" YAML/JSON import and export is a later feature).

---

## 14. Monte Carlo and optimisation (milestone 7)

- Seeded PRNG (e.g. mulberry32 or PCG) so runs are reproducible; seed is part of the output metadata.
- Return model: lognormal annual returns with configurable mean/volatility per asset class (start with a single equity/bond blend per account).
- Inflation: fixed or optional stochastic.
- Outputs: percentile bands (p5/p25/p50/p75/p95) of net worth by year, and **success probability** (fraction of paths with no `unfundedShortfall` through `endAge`).
- Runs in worker threads; the single-path deterministic projection stays the default.
- **Withdrawal-order optimisation:** compare strategies (RRSP meltdown, TFSA-last, CPP/OAS deferral) by lifetime tax and after-tax estate value.

---

## 15. Security and privacy

- Server binds to `127.0.0.1` by default; host and port come from `HOST` / `PORT` env vars.
- Configuration via env vars only (`DATA_DIR`, `PORT`, `HOST`, `LLM_PROVIDER`, `OLLAMA_URL`, `ANTHROPIC_API_KEY` optional). No absolute paths in code.
- `.env`, `data/`, `*.sqlite`, `*.db` are git-ignored from the first commit.
- Sample/fixture data in the repo must be synthetic.
- No telemetry. Any outbound network call (LLM provider, optional tax-data checker) is explicit, opt-in, and logged to the user.

---

## 16. Milestones and acceptance criteria

Each milestone is complete only when `pnpm test`, `pnpm lint`, and `pnpm build` pass and the listed test cases are green.

### Milestone 1 — Scaffold + minimal engine *(start here)*
- pnpm workspace, TypeScript strict config, ESLint/Prettier, Vitest, `.nvmrc` respected, root scripts working.
- `packages/engine` with `Plan`, `YearRow`, `ProjectionResult` types and Zod schemas.
- Single-person projection with `taxMode: "flat"`, monthly expenses, income growth, surplus/shortfall handling, nominal + real outputs.
- Passing: **TC-PROJ-01 … TC-PROJ-06**.
- No UI, no database, no tax-data loader yet.

### Milestone 2 — Expenses, mortgage, rent → buy
- `annual` and `everyNYears` expenses with inflation, category bucketing.
- Mortgage module (Canadian compounding), `homePurchase` event incl. down-payment shortfall behaviour, home appreciation, net worth.
- Passing: **TC-EXP-01 … 03, TC-MTG-01 … 04, TC-EVT-01 … 03**.

### Milestone 3 — Tax data + Canadian tax engine
- `tax-data` loader with schema validation, resolution/rollforward rules, plausibility warnings.
- Federal + Ontario bracket tax, surtax, health premium, credits, CPP/EI; then RRSP/TFSA/FHSA rules.
- Passing: **TC-TAXDATA-01 … 08, TC-TAX-01 … 05**; TC-TAXFULL cases enabled only after human verification (see that file).

### Milestone 4 — Scenarios and diffing
- Overrides, `diffProjections`, summary metrics. Passing: **TC-SCN-01 … 02**.

### Milestone 5 — Storage, API, UI
- SQLite persistence, Fastify API on localhost, React UI: plan editor, projection charts, scenario comparison, rent-vs-buy view, data-version/“projected” labels.

### Milestone 6 — Importers
- Profile executor, LLM mapper (pluggable), reconciliation, categorisation, duplicate detection. Synthetic sample files only in the repo.

### Milestone 7 — Monte Carlo and optimisation
- Passing: **TC-MC-01 … 04**; withdrawal-order comparison.

### Milestone 8 — Packaging
- Dockerfile + compose (localhost-only port mapping, `./data` volume), README with quickstart, CONTRIBUTING (including the annual tax-data update checklist), LICENSE, disclaimer.

---

## 17. Annual tax-data update (maintainer checklist)

1. Create `tax-data/<year>/` and add the files with `status: "final"`.
2. Fill `sources` and `verifiedOn` from the official CRA and provincial pages.
3. Run `pnpm test` (the loader validates every file; plausibility warnings are reviewed by the human).
4. Add or update known-answer cases for the new year in `docs/TEST_CASES.md`.
5. Commit via a pull request; the diff is the audit trail.

---

## 18. Open questions
Record new questions in `docs/QUESTIONS.md`; do not guess on tax or financial rules.

1. Which expected-return defaults should ship (by account type)?
2. How should RRSP/FHSA/HBP interact in the home-purchase event?
3. Spouse/joint planning: separate milestone after 5, or earlier?
4. Non-registered accounts (capital gains, dividends): include in milestone 3 or defer?
