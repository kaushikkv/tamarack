# Milestone 1 Plan

1. **Docs & Config**: Keep `.nvmrc` (`22`), update `.gitignore` with `*.tsbuildinfo`, create `docs/QUESTIONS.md`.
2. **Monorepo Scaffold**: Create `pnpm-workspace.yaml` (`packages/*`, `apps/*`), root `package.json` (`private`, `packageManager: "pnpm@12.26.0"`, `engines.node: ">=22"`, scripts `test`, `lint`, `build`, `clean`, `format`), `tsconfig.base.json` (`strict`, `ES2022`, `Bundler`, `noUncheckedIndexedAccess`), `eslint.config.js`, `.prettierrc`, `vitest.workspace.ts`.
3. **Install Dev Tooling**: Install only `typescript`, `vitest`, `zod`, `eslint`, `typescript-eslint`, `prettier`, `tsx`.
4. **Engine Schemas & Types (`packages/engine`)**:
   - `src/errors.ts`: `ValidationError`, `NotImplementedError`.
   - `src/schema.ts`: Zod schemas and inferred types for `Plan`, `Person`, `Account`, `IncomeStream`, `Expense`, `Frequency`, `Assumptions`, `LifeEvent` (SPEC §6), defaults `inflation: 0.02`, `endAge: 95`, `retirementAge: 65`, `baseYear = startYear`.
   - `src/types.ts`: `YearRow`, `ProjectionResult`, `Warning` (SPEC §7).
5. **Tests First (`packages/engine/test/projection.test.ts`)**:
   - `makePlan(overrides)` helper with SPEC §0 defaults.
   - `TC-PROJ-01` through `TC-PROJ-06`, plus immutability, `NotImplementedError`, and Zod validation tests.
6. **Implementation (`packages/engine/src/projection.ts`)**:
   - Pure `projectPlan(plan)` covering `startYear..birthYear+endAge`, monthly expenses, flat tax, opening-balance growth, year-end surplus/shortfall, `UnfundedShortfall` warning on first year, nominal + real outputs.
7. **Verify & Commit**: Run `pnpm test`, `pnpm lint`, `pnpm build`; fix any issues (max 3 attempts); commit in Conventional Commits without pushing.
