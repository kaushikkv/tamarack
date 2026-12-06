# Milestone 3A Plan — `@tamarack/tax-data`

1. **Scaffold Package**: Add `packages/tax-data` (`@tamarack/tax-data`, `package.json`, `tsconfig.json`, ambient `node-builtins.d.ts` for `node:fs`/`node:path` without adding dependencies).
2. **Schema & Errors (`src/schema.ts`, `src/errors.ts`)**:
   - Zod schemas for metadata (`jurisdiction`, `year`, `status`, `sources`, `verifiedOn`, `_note`), `IndexationStrategy` (`cpi`, `fixed`, `wage`, `round500`, `custom`), brackets (strictly ascending `upTo`, final `null`, `rate` in `[0,1]`, non-decreasing rates), and indexed `values`.
   - Reject `status: "final"` with `verifiedOn: "TODO"` and empty `sources` outside `_drafts`; export `ResolvedTaxRules` and `NoTaxDataError` / `TaxDataValidationError`.
3. **Resolver & Loader (`src/resolver.ts`, `src/loader.ts`)**:
   - Pure `createTaxRulesProvider(registry, { inflation, indexTaxBrackets })` with independent per-jurisdiction resolution, single-round-at-end compounding, `fixed` / `indexTaxBrackets: false` handling, `NoTaxDataError`, and plausibility `warnings`.
   - Disk `loadTaxData(dir, { includeDrafts })` ignoring `_drafts` by default.
4. **Fixtures, Drafts & Tests**:
   - Fixtures in `packages/tax-data/test/fixtures/` (`2026/federal.json`, `2026/ON.json`, `2027/federal.json`) using TEST_CASES §5 values.
   - Drafts in `tax-data/_drafts/2026/` (`federal.json`, `ON.json`) with TEST_CASES §6 brackets and Ontario surtax thresholds only.
   - Tests first in `packages/tax-data/test/tax-data.test.ts` covering `TC-TAXDATA-01..08`.
5. **Verify & Commit**: Run `pnpm test`, `pnpm lint`, `pnpm build`; commit locally with Conventional Commits.
