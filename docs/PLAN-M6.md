# Milestone 6 Plan — Importers

1. **Test Cases & Plan**: Record Milestone 6 plan in `docs/PLAN-M6.md` and add deterministic importer test cases (`TC-IMP-01` … `TC-IMP-07`) to `docs/TEST_CASES.md`.
2. **`@tamarack/importers` (`packages/importers`)**:
   - `InstitutionProfileSchema` and `CategorizationRuleSchema` with strict Zod validation (CSV column mapping vs. OFX, `"signed"` vs. `"debitCredit"`, date formats, transfer/dividend detection rules).
   - `redactSampleRows`: mask account/card numbers, emails, and personal names before any LLM call, returning exact `redactedPayload` preview without clobbering dates or amounts.
   - Pluggable `LlmProvider` (`OllamaProvider`, `AnthropicProvider`, `MockLlmProvider`) + `proposeProfile` (validates response with Zod; never auto-saves).
   - `executeProfile`: deterministic CSV (RFC-4180) and OFX/QFX (SGML v1 + XML v2) parser producing integer-cent (`Number.isInteger`) transactions, ISO dates, normalized descriptions, and `sourceRowIndex`.
   - `reconcileTransactions`: enforce `openingCents + sum(amountCents) === closingCents` when balances are available, returning a blocking failure on mismatch.
   - `computeTransactionHash`: deterministic SHA-256 of `(date, amountCents, normalizedDescription, accountId)`.
   - Rule-based merchant categoriser (`categorizeByRules`) + opt-in LLM fallback (`proposeCategoriesWithLlm`) that caches approved mappings as rules.
   - Synthetic CSV and OFX fixtures under `packages/importers/test/fixtures/` + unit tests.
3. **`@tamarack/db` (`packages/db`)**:
   - Migration `002_importers` (`import_profiles`, `import_batches`, `transactions`, `categorization_rules`), repositories, and `<DATA_DIR>/profiles/` + `<DATA_DIR>/raw-imports/` storage (temp dirs only in tests).
4. **Fastify API (`apps/web/src/server/`)**:
   - Endpoints for redaction preview, LLM profile proposal, profile approval/listing, execution preview, batch execution (blocking on reconciliation mismatch, skipping duplicate hashes), transaction listing, and category overrides/rules, covered by `inject()` tests.
5. **React UI (`apps/web/src/client/`)**:
   - Add **Import** tab with file upload, exact redacted-payload preview before any LLM call, parsed-rows + reconciliation preview before saving, batch history, and transaction list with category overrides.
6. **Verify & Commit**: Run `pnpm test`, `pnpm lint`, `pnpm build`, update `graphify`, and commit with Conventional Commits without pushing.
