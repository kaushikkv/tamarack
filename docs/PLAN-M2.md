# Milestone 2 Plan

1. **Test Spec**: Add `TC-MTG-05` (term renewal at same rate leaves payment unchanged within 0.01) to `docs/TEST_CASES.md`.
2. **Tests First (`packages/engine/test/`)**:
   - Add `expenses.test.ts` (`TC-EXP-01`..`03`), `mortgage.test.ts` (`TC-MTG-01`..`05`), `home-purchase.test.ts` (`TC-EVT-01`..`03`), keeping `TC-PROJ-01`..`06` green.
3. **Expenses (`packages/engine/src/expenses.ts`)**:
   - Pure expense calculator supporting `monthly`, `annual`, and `everyNYears` with per-expense inflation and category bucketing.
4. **Mortgage (`packages/engine/src/mortgage.ts`)**:
   - Pure Canadian/monthly compounding functions: `periodicRate`, `payment`, `balanceAfter`, and `amortizationSchedule` with term renewal recomputation.
5. **Home Purchase (`packages/engine/src/events/home-purchase.ts`)**:
   - Pure event handler for `closeMonth: 1`: opening-balance down payment draw, `InsufficientFundsForDownPayment` warning when short, `landTransferTax: "auto"` throwing `NotImplementedError(3)`, mortgage creation, expense ending/adding, and year-end home appreciation.
6. **Engine Integration (`types.ts`, `projection.ts`, `index.ts`)**:
   - Add `interestPaid`, `principalPaid` (with `debtService`, `mortgageBalance`, `homeValue`) to `YearRow`/`RealYearValues`; integrate events, expenses, debt service, and home equity into `projectPlan`.
7. **Verify & Commit**: Run `pnpm test`, `pnpm lint`, `pnpm build`; commit in Conventional Commits without pushing.
