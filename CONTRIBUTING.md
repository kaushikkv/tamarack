# Contributing to Tamarack

Thank you for contributing to Tamarack! Before making changes, please read [AGENTS.md](./AGENTS.md), [docs/SPEC.md](./docs/SPEC.md), and [docs/TEST_CASES.md](./docs/TEST_CASES.md).

---

## Development Workflow

1. **Environment**: Node.js 22 (`.nvmrc`) and `pnpm` via `corepack enable`. Do not install global npm packages.
2. **Verify locally**:
   ```bash
   pnpm install
   pnpm test
   pnpm lint
   pnpm build
   ```
3. **Commit style**: Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `test:`, `docs:`, `chore:`, `refactor:`) with small, single-purpose commits.
4. **Core engineering rules** (see `AGENTS.md`):
   - **Never invent tax or financial numbers.** All rates, brackets, credits, and limits live in `tax-data/` JSON, never hardcoded in TypeScript.
   - **Keep `packages/engine` pure.** No `node:fs`, `node:net`, `node:worker_threads`, `fetch`, database imports, or `process.env` reads.
   - **Test-first on money math.** Add or enable known-answer tests in `docs/TEST_CASES.md` with the case ID prefix (`TC-...`) before implementing.
   - **No real personal data in the repo.** All fixtures and tests must be 100% synthetic. Never commit `data/`, `.env`, or `*.sqlite`.
   - **Validate external inputs with Zod.** Never weaken schemas to make tests pass.

---

## Pull Request Guidelines

1. **Fork & branch**: Create a focused branch from `main` (one logical feature, bugfix, or tax-data update per PR).
2. **Pre-PR checklist**:
   - `pnpm test`, `pnpm lint`, and `pnpm build` all pass with zero errors.
   - New engine or tax logic includes known-answer tests in `docs/TEST_CASES.md` (with `TC-...` IDs in Vitest names).
   - `packages/engine` remains 100% pure (no `node:fs`, `node:net`, `node:worker_threads`, `fetch`, DB, or `process.env`).
   - All fixtures and examples are 100% synthetic; no `data/`, `.env`, or `*.sqlite` files are included.
   - Docs (`README.md`, `docs/SPEC.md`) are updated if behaviour, env vars, or schemas changed.
3. **Describe your changes**: Summarize what changed, list passing `TC-*` test IDs, and note any open questions in `docs/QUESTIONS.md`.

---

## Annual Tax-Data Update Checklist (`docs/SPEC.md` §17)

When a new tax year is published by the CRA and provincial Ministries of Finance:

1. **Create the year directory**: Create `tax-data/<year>/` (e.g., `tax-data/2027/`) with the jurisdiction/topic JSON files (`federal.json`, `ON.json`, etc.).
2. **Verify against official sources**:
   - Confirm every bracket threshold, rate, basic personal amount, surtax threshold, health premium tier, CPP/EI figure, and contribution limit against official CRA (T4127 / T4032 / CRA rates pages) and provincial Ministry of Finance pages.
   - Set `"status": "final"`, populate `"sources"` with official URLs, and set `"verifiedOn": "YYYY-MM-DD"`.
   - Unverified figures must stay in `tax-data/_drafts/<year>/` with `"verifiedOn": "TODO"` and must **never** be marked `final`.
3. **Validate & review plausibility warnings**:
   - Run `pnpm test` (`@tamarack/tax-data` validates schemas, ascending brackets, non-decreasing rates, and emits plausibility warnings if any threshold decreases or grows by more than 6% year-over-year).
4. **Update known-answer test cases**:
   - Add or update independently computed test cases for the new year in `docs/TEST_CASES.md` and enable corresponding Vitest assertions.
5. **Open a Pull Request**:
   - The git diff of `tax-data/<year>/` and `docs/TEST_CASES.md` serves as the permanent audit trail.
