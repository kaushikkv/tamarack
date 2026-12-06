# Milestone 3B Plan — Tax Functions & Canadian Tax Wiring

1. **Tax-Data Schema & Drafts (`packages/tax-data`, `tax-data/_drafts/2026/`)**:
   - Extend `TaxDataFileSchema` and `ResolvedTaxRules` with `surtax`, `healthPremiumTiers`, `landTransferTaxBrackets`, and `values.basicPersonalAmount`.
   - Populate `tax-data/_drafts/2026/{federal,ON}.json` and test fixtures using ONLY `TEST_CASES.md` §§6–7 values (`verifiedOn: "TODO"`, `_note` on unverified/missing OHP `$20k–$48k` tiers).
2. **Tests First (`packages/engine/test/tax.test.ts`)**:
   - Write `TC-TAX-01..05` (±0.01), `TC-TAXFULL-01..02` as `it.skip` ("disabled until BPA values are human-verified"), `taxMode: "canadian"` integration test showing `taxDataStatus: "projected"` past 2026, and `landTransferTax: "auto"` test.
3. **Pure Tax Functions (`packages/engine/src/tax/`)**:
   - `bracketTax`, `ontarioSurtax`, `ontarioHealthPremium`, `landTransferTax` using type-only imports from `@tamarack/tax-data` and zero hardcoded tax constants.
4. **Engine Wiring (`packages/engine`)**:
   - Add `MissingTaxValueError`, optional `{ taxRules }` argument to `projectPlan`, `taxMode: "canadian"` tax + BPA credit calculation, per-jurisdiction `taxYearUsed`/`taxDataStatus` on `YearRow`, and `"auto"` LTT in `home-purchase.ts`.
5. **Verify & Commit**: Run `pnpm test`, `pnpm lint`, `pnpm build`; commit locally with Conventional Commits.
