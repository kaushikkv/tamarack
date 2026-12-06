# Milestone 4 Plan — Scenarios & Diffing

1. **Schema & Stubs (`packages/engine/src/schema.ts`, `src/scenarios.ts`, `src/index.ts`)**:
   - Add `ScenarioSchema` (`id`, `name`, `basePlanId`, `overrides`) and export `Scenario`, `ScenarioRunResult`, `ProjectionDiff`, `DiffYearRow`, `MetricDiff`, `applyScenario`, `runScenarios`, `diffProjections`.
2. **Tests First (`packages/engine/test/scenarios.test.ts`)**:
   - Write `TC-SCN-01` (exact 2026–2028 net worth/delta table), `TC-SCN-02` (deep-frozen base plan immutability, identical base projection, summary diff consistency), and an RFC 7386 merge-patch test (nested object merge, `null` key deletion, array wholesale replacement).
3. **Implementation (`packages/engine/src/scenarios.ts`)**:
   - Pure RFC 7386 merge patch (deep clone, no mutation, Zod validation of resulting `Plan`).
   - `runScenarios` running base and each scenario independently.
   - `diffProjections` computing per-year deltas (`netWorth`, `income`, `tax`, `expenses`, `totalAccountBalance`, `mortgageBalance`) and summary `{ a, b, delta }` metrics (`netWorthAtRetirement`, `netWorthAtEnd`, `lifetimeTax`, `firstUnfundedShortfallYear`).
4. **Verify & Commit**: Run `pnpm test`, `pnpm lint`, `pnpm build`; commit locally with Conventional Commits.
