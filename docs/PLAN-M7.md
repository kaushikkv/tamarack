# Milestone 7 Plan — Monte Carlo & Withdrawal Optimisation

1. **Pure Engine Modules (`packages/engine`)**:
   - `src/prng.ts`: Deterministic `mulberry32(seed)` PRNG, Box-Muller `sampleStandardNormal`, lognormal annual return sampling `sampleLognormalReturn` (exact `expectedReturn` when `volatility === 0`), and `sampleAnnualInflation`. Never uses `Math.random()` or any I/O.
   - `src/projection.ts`: Extract internal stochastic-path override support (`StochasticYearOverride`) so `runMonteCarlo` reuses the exact yearly projection step logic while `projectPlan` remains unchanged.
   - `src/monte-carlo.ts`: `MonteCarloOptionsSchema`, `MonteCarloYearBand`, `MonteCarloResult`, and `runMonteCarlo(plan, options, taxOptions?)` computing `p5/p25/p50/p75/p95` percentile bands and `successProbability`.
   - `src/optimize.ts`: `WithdrawalStrategySchema` (`"default" | "rrspMeltdown" | "tfsaLast" | "deferCppOas"`), `compareWithdrawalStrategies(plan, strategies, options?)` comparing lifetime tax, final net worth, after-tax estate value, and first unfunded shortfall year without mutating inputs.
   - `test/monte-carlo.test.ts`: Known-answer / property tests `TC-MC-01` through `TC-MC-04` plus `compareWithdrawalStrategies` tests.
2. **Worker Threads & API (`apps/web/src/server/`)**:
   - `workers/monte-carlo-worker.ts` and `workers/monte-carlo-runner.ts` executing `runMonteCarlo` inside Node `worker_threads` so the Fastify server stays non-blocking.
   - `POST /api/plans/:id/monte-carlo` and `POST /api/plans/:id/optimize-withdrawals` with Zod validation and `inject()` tests.
3. **React UI (`apps/web/src/client/`)**:
   - Add **Monte Carlo & Optimization** tab (`MonteCarloView.tsx`) with seed/path/volatility controls, success probability display, Recharts p5–p95 fan chart, and withdrawal-strategy comparison table.
4. **Verify & Commit**:
   - Verify `pnpm test`, `pnpm lint`, `pnpm build`, update `graphify`, and commit with Conventional Commits without pushing.
