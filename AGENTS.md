# AGENTS.md — Rules for AI agents working on Tamarack

Tamarack is a **local-first Canadian financial planning tool** (TypeScript). It models projections, scenarios, and rent-vs-buy decisions. It is **not financial advice**, and correctness of the money math matters more than polish.

Read in this order before doing anything: `AGENTS.md` → `docs/SPEC.md` → `docs/TEST_CASES.md`.

---

## 1. Hard rules (never violate)

1. **Never invent tax or financial numbers.** Rates, brackets, credits, limits, thresholds, and housing rules come only from `tax-data/` JSON that a human has verified. If a needed value is missing, add a `TODO` (in `tax-data/_drafts/` or a failing/`it.todo` test) and record the question in `docs/QUESTIONS.md`. Do not fill gaps from memory.
2. **No tax or financial constant in TypeScript source.** Everything rule-like lives in `tax-data/`.
3. **Do not edit expected values in `docs/TEST_CASES.md` or in tests to make a failing test pass.** If you believe a case is wrong, write the reason in `docs/QUESTIONS.md` and stop on that item.
4. **The engine is pure.** `packages/engine` must not import from `node:fs`, `node:net`, `fetch`, any database, any UI package, or read environment variables. Inputs in, outputs out.
5. **No network access at runtime in the core** (engine, tax-data loader). Network calls are allowed only in explicitly opt-in modules (LLM provider in `packages/importers`, an optional tax-data checker) and must be user-visible.
6. **Never read, write, print, or commit anything in `data/`, `.env`, `.env.*`, `*.sqlite`, or `*.db`.** Assume real personal financial data may exist there. Use synthetic fixtures only.
7. **The LLM never does money math.** AI features may map file formats, categorise merchants, or narrate results. All arithmetic is deterministic code.
8. **Do not weaken validation** (Zod schemas, tax-data checks) to get tests passing.

---

## 2. Project structure

```
packages/engine      pure projection engine (no I/O)
packages/tax-data    schema + loader + rollforward; reads JSON from /tax-data
packages/importers   (milestone 6) profile executor, LLM mapper, reconciliation
packages/db          (milestone 5) SQLite schema/migrations
apps/web             (milestone 5) local API server + UI
tax-data/<year>/     committed, versioned tax JSON
docs/                SPEC, TEST_CASES, QUESTIONS
data/                git-ignored runtime data (never touch)
```

Keep dependencies pointing one way: `apps/*` → `packages/*`; `engine` depends on nothing internal except types; `tax-data` does not depend on `engine`.

---

## 3. Commands

Run from the repo root. All must work from a clean checkout.

```
pnpm install
pnpm test        # Vitest, all packages
pnpm lint
pnpm build
pnpm dev         # milestone 5+
pnpm clean       # removes node_modules and build output; never deletes data/ without confirmation
```

Node version is in `.nvmrc` (22). Use pnpm via corepack. Do not use `npm install -g` or any global installs. If a tool is missing, add it as a project devDependency.

---

## 4. Workflow

- **Work one milestone at a time**, in the order defined in `docs/SPEC.md` §16. Do not start a later milestone's features early.
- **Test-first for engine and tax logic:** write or enable the failing test from `docs/TEST_CASES.md`, then implement.
- **Test names start with the case ID**, e.g. `TC-MTG-03: first-month interest and principal`.
- **Small, reviewable commits** using Conventional Commits (`feat:`, `fix:`, `test:`, `docs:`, `chore:`, `refactor:`). One logical change per commit.
- **Do not push**, force-push, rewrite history, or change git remotes. Leave pushing to the human.
- **Before declaring a task done:** `pnpm test`, `pnpm lint`, and `pnpm build` all pass, and you list which test-case IDs now pass.
- If a requirement is ambiguous or conflicts with the spec, **ask or write to `docs/QUESTIONS.md`** instead of guessing.
- Show a short plan before large changes (new package, schema changes, refactors across packages).

---

## 5. Code standards

- TypeScript `strict`, ESM, no `any` (use `unknown` + narrowing or Zod parsing at boundaries).
- Validate all external input (plan JSON, tax-data files, import profiles, API requests) with Zod.
- Files kebab-case, types PascalCase, functions camelCase. Prefer small pure functions with explicit inputs/outputs.
- **Money conventions (SPEC §5):** projection amounts are float64 dollars; do not round inside the yearly loop; round only where tax rules specify or at presentation. Imported transactions use integer cents.
- **Timing conventions (SPEC §5.3):** growth on opening balance only; contributions/withdrawals/expenses at year end.
- No `Math.random()` in the engine. Randomness only via the seeded PRNG module (milestone 7).
- Errors: throw typed errors (`NoTaxDataError`, `ValidationError`, …); return structured **warnings** for non-fatal conditions (e.g. `InsufficientFundsForDownPayment`, plausibility warnings). Never swallow them.
- Comments explain *why* a rule exists and cite the source in `tax-data` when relevant, not what the code does.

---

## 6. Dependencies

Approved by default: `typescript`, `vitest`, `zod`, `eslint`, `prettier`, `tsx`. Milestone 5 adds `fastify`, `better-sqlite3`, `react`, `vite`, and a chart library. **Any other dependency needs a one-line justification in the commit message** and a check that it is actively maintained, widely used, and pure-JS or has prebuilt binaries for macOS arm64 and Linux amd64/arm64 (Docker later). Pin versions through the lockfile; commit `pnpm-lock.yaml`.

---

## 7. Tax-data rules

- One folder per year: `tax-data/<year>/<jurisdiction-or-topic>.json`.
- Every file must carry `jurisdiction`, `year`, `status`, `sources[]`, and `verifiedOn`. `status: "final"` requires real `sources` and a real `verifiedOn` date.
- Indexation uses named strategies (`cpi`, `fixed`, `wage`, `round500`, `custom`), never a bare boolean.
- Rollforward and per-jurisdiction resolution follow SPEC §8.4. Round projected thresholds **once**, at the end of compounding.
- When adding a new year, also add or update the known-answer cases in `docs/TEST_CASES.md`.
- Agents may scaffold files and loaders, but **only a human marks data `final`** after checking official sources. Agent-created values go in `tax-data/_drafts/` with `verifiedOn: "TODO"`.

---

## 8. Privacy and security

- Server binds to `127.0.0.1` by default; host/port via `HOST`/`PORT` env vars. Never default to `0.0.0.0` in code (Docker compose sets it explicitly and maps the port to localhost only).
- Configuration via environment variables only; no absolute paths; `DATA_DIR` for all runtime data.
- Fixtures and examples must be **synthetic**. Never include real names, account numbers, or amounts resembling real accounts.
- Redact account numbers and personal names before anything is sent to an LLM provider, and show the user exactly what will be sent.
- No telemetry or analytics.

---

## 9. Terminal and file-system conduct

- Run only commands needed for the task. Do not use `sudo`, modify shell profiles, install global packages, or touch files outside the project folder.
- Do not run destructive commands (`rm -rf`, `git clean -fdx`, `git reset --hard`) without explicit human approval.
- Do not open, cat, or search `data/`, `.env*`, or any `*.sqlite`/`*.db` file.
- Do not download files from the internet into the repo without saying so and recording the source.

---

## 10. Definition of done (per task)

- [ ] Relevant test cases from `docs/TEST_CASES.md` pass, with IDs in test names.
- [ ] `pnpm test`, `pnpm lint`, `pnpm build` pass.
- [ ] No new tax/financial constants in source; no unverified data marked `final`.
- [ ] No secrets, personal data, or `data/` content in the diff.
- [ ] Docs updated if behaviour or schema changed (`docs/SPEC.md`).
- [ ] Open questions recorded in `docs/QUESTIONS.md`.
- [ ] Summary lists: what changed, test IDs passing, anything skipped and why.

---

## 11. Current focus

**Milestone 1** (SPEC §16): monorepo scaffold, TypeScript/Vitest/ESLint/Prettier tooling, `packages/engine` types + Zod schemas, and a single-person flat-tax projection. Required passing cases: **TC-PROJ-01 through TC-PROJ-06**. Do not build UI, database, importers, or the tax-data loader yet.
