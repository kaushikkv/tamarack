# Tamarack — Known-Answer Test Cases

These cases are the source of truth for the engine. Every case has an **ID**; the Vitest test name must start with that ID (e.g. `it("TC-PROJ-02: contributions at year end", …)`).

**If an implementation disagrees with a case, do not edit the expected value to make it pass.** Investigate, and if you believe the case is wrong, add the question to `docs/QUESTIONS.md` and leave the test failing or `it.todo`.

Expected values were computed independently of the implementation (script-verified). Tax-rule inputs came from CRA / provincial sources and must be **re-verified by the human maintainer** before the corresponding tax data is marked `final` (see "Verification status" per section).

---

## 0. Conventions used by all cases

- Calendar years. **`startYear = baseYear = 2026`** unless stated. The 2026 row is the first projection row, and its inflation exponent is 0 (`year − baseYear`).
- **Flow timing** (SPEC §5.3): `closing = opening × (1 + r) + contributions − withdrawals`; growth applies to the opening balance only; flows happen at year end.
- Unless a case says otherwise: inflation = 0, income growth = 0, expense inflation = 0, `taxMode = "flat"`, `flatTaxRate = 0`, one person born 1990, retirement age 65, end age 95. Cases only assert the rows listed.
- Tolerance: `toBeCloseTo(expected, 2)` for projection/mortgage cases; **±0.01** for tax cases.
- Tax-rule values referenced below are **2026** values.

---

## 1. Projection core (Milestone 1)

### TC-PROJ-01 — Growth only
Account `A`, opening 100,000, return 5%. No income, no expenses.

| Year | Closing balance |
|---|---|
| 2026 | 105,000.00 |
| 2027 | 110,250.00 |
| 2028 | 115,762.50 |

### TC-PROJ-02 — Contributions at year end
Account `A`, opening 100,000, return 5%. Income 10,000/yr (employment, growth 0), no expenses, flat tax 0%, surplus priority `[A]`. Surplus (10,000) is contributed at year end.

| Year | Closing balance |
|---|---|
| 2026 | 115,000.00 |
| 2027 | 130,750.00 |
| 2028 | 147,287.50 |

### TC-PROJ-03 — Flat tax, expenses, surplus
Account `A`, opening 0, return 5%. Income 100,000/yr, flat tax 20%, expenses 5,000/month (60,000/yr, no inflation). After-tax income 80,000 − expenses 60,000 = 20,000 surplus → contributed at year end.

| Year | Tax | Surplus contributed | Closing balance |
|---|---|---|---|
| 2026 | 20,000.00 | 20,000.00 | 20,000.00 |
| 2027 | 20,000.00 | 20,000.00 | 41,000.00 |
| 2028 | 20,000.00 | 20,000.00 | 63,050.00 |

### TC-PROJ-04 — Shortfall withdrawn from accounts
Account `A`, opening 100,000, return 0%. Income 50,000/yr, flat tax 0%, expenses 60,000/yr, shortfall priority `[A]`.

| Year | Withdrawal | Closing balance | `unfundedShortfall` |
|---|---|---|---|
| 2026 | 10,000.00 | 90,000.00 | 0 |
| 2027 | 10,000.00 | 80,000.00 | 0 |

### TC-PROJ-05 — Account depletion never goes negative
Same as TC-PROJ-04 but account `A` opening 15,000.

| Year | Withdrawal | Closing balance | `unfundedShortfall` |
|---|---|---|---|
| 2026 | 10,000.00 | 5,000.00 | 0 |
| 2027 | 5,000.00 | 0.00 | 5,000.00 |
| 2028 | 0.00 | 0.00 | 10,000.00 |

Assert: no account balance is ever < 0; no debt is created; a warning is emitted in the first year with an unfunded shortfall.

### TC-PROJ-06 — Real vs nominal
Plan from TC-PROJ-01 with `inflation = 0.03`, `baseYear = 2026`.

| Year | Nominal closing | Real closing |
|---|---|---|
| 2026 | 105,000.00 | 105,000.00 |
| 2027 | 110,250.00 | 107,038.83 |
| 2028 | 115,762.50 | 109,117.26 |

(`real = nominal / 1.03^(year − 2026)`.)

---

## 2. Expenses (Milestone 2)

All cases: `baseYear = 2026`; asserted values are the nominal expense total for that expense in that year.

### TC-EXP-01 — Monthly expense with inflation (rent)
Rent 2,000/month, category `housing`, inflation 3%.

| Year | Annual total |
|---|---|
| 2026 | 24,000.00 |
| 2027 | 24,720.00 |
| 2028 | 25,461.60 |
| 2029 | 26,225.45 |

### TC-EXP-02 — Annual (non-monthly) expense
Travel 6,000 once per year (July), category `travel`, inflation 2%.

| Year | Annual total |
|---|---|
| 2026 | 6,000.00 |
| 2027 | 6,120.00 |
| 2028 | 6,242.40 |
| 2029 | 6,367.25 |

### TC-EXP-03 — Every-N-years expense
Car replacement 30,000 (today's dollars), `everyNYears { n: 3, firstYear: 2028 }`, category `transport`, inflation 2%.

| Year | Total |
|---|---|
| 2026, 2027 | 0 |
| 2028 | 31,212.00 |
| 2029, 2030 | 0 |
| 2031 | 33,122.42 |
| 2032, 2033 | 0 |
| 2034 | 35,149.78 |

---

## 3. Mortgage (Milestone 2)

Verification status: formula-derived and independently computed. Canadian fixed-rate mortgages compound **semi-annually**; generic (monthly-compounding) calculators give different payments (TC-MTG-02 guards against that mistake).

### TC-MTG-01 — Canadian semi-annual compounding
Principal 500,000; nominal 5.00%; 25-year amortization; monthly payments; `compounding: "semiAnnual"`.

- Effective monthly rate: `(1 + 0.05/2)^(2/12) − 1 = 0.00412392` (to 8 dp)
- Payment: **2,908.02**
- Balance after 60 payments: **442,537.54**

### TC-MTG-02 — Monthly compounding differs
Same loan with `compounding: "monthly"`.

- Payment: **2,922.95** (must differ from TC-MTG-01)

### TC-MTG-03 — First-month split
Principal 640,000; 5.00% semi-annual; 25 years.

- Payment: **3,722.27**
- Month-1 interest: **2,639.31**
- Month-1 principal: **1,082.97**

### TC-MTG-04 — Balance and full amortization
Same loan as TC-MTG-03.

- Balance after 12 payments: **626,705.56**
- Balance after 60 payments: **566,448.05**
- Total interest paid in first 60 payments: **149,784.36**
- Balance after 300 payments: **0.00** (|balance| < 0.01)

### TC-MTG-05 — Term and renewal at same rate
Same loan as TC-MTG-03 with `termYears: 5`; after 60 payments, renew the remaining balance over the remaining 20-year amortization at the same 5.00% semi-annual rate.

- Recomputed payment from payment 61 onward equals **3,722.27** (unchanged within 0.01).

---

## 4. Life events: home purchase (Milestone 2)

Shared setup for TC-EVT-01…03 unless stated: `startYear = baseYear = 2026`; salary 100,000 (growth 0, flat tax 0%); rent 2,000/month (inflation 0); account `cash` opening 200,000, return 0%, in both surplus and shortfall priority; `homeAppreciation = 0.03`; no other income or expenses.

### TC-EVT-01 — Successful purchase at start of year
Event in 2026: price 800,000; down payment 160,000 (20%) from `[cash]`; mortgage 5.00% semi-annual, 25-year amortization (the 640,000 loan from TC-MTG-03); `closingCosts: { landTransferTax: 0, other: 0 }`; ends the rent expense; adds a property-tax expense of 6,000/yr (inflation 0).

2026 row must show:

| Field | Value |
|---|---|
| Rent expense | 0.00 |
| Property tax expense | 6,000.00 |
| Debt service (12 payments) | 44,667.26 |
| Mortgage closing balance | 626,705.56 |
| Home value (closing) | 824,000.00 |
| `cash` closing balance | 89,332.74 |
| Net worth | 286,627.18 |

(`cash` = 200,000 − 160,000 down payment + surplus of 100,000 − 44,667.26 − 6,000 = 49,332.74. Net worth = 89,332.74 + 824,000.00 − 626,705.56.)

### TC-EVT-02 — Insufficient funds for the down payment
Same event, but `cash` opening 100,000 (need 160,000).

Assert:
- No purchase occurs: no mortgage, no home value, rent expense **continues** at 24,000/yr.
- A warning with code `InsufficientFundsForDownPayment` and shortfall amount **60,000.00**.
- `cash` is never negative and is not debited.

### TC-EVT-03 — Rent ends only for listed expenses
Add a second expense "Phone" 100/month, not listed in `endsExpenseIds`, to TC-EVT-01.

Assert: phone expense is 1,200.00 in 2026 and every later year; rent is 0 from 2026 on.

---

## 5. Tax-data loader and rollforward (Milestone 3)

Test fixtures live in `packages/tax-data/test/fixtures/` and are **committed test inputs**, separate from real `tax-data/`. Fixtures use the verified 2026 structure and values below.

Fixture values (2026): federal first bracket upper bound 58,523 and second 117,045; Ontario first bracket upper bound 53,891 with fixed (`fixed` strategy) thresholds at 150,000 and 220,000; all other thresholds `cpi`. Plan inflation = 0.02 unless stated.

### TC-TAXDATA-01 — Valid files load
Federal and Ontario 2026 fixtures load, resolve for year 2026 with `status: "final"`, and expose the bracket tables unchanged.

### TC-TAXDATA-02 — One-year rollforward
Only 2026 files exist. Resolving 2027:

| Item | Expected | Status |
|---|---|---|
| Federal first bracket upper bound | 59,693 (58,523 × 1.02 = 59,693.46) | `projected` |
| Federal second bracket upper bound | 119,386 (117,045 × 1.02 = 119,385.90) | `projected` |
| Ontario first bracket upper bound | 54,969 (53,891 × 1.02 = 54,968.82) | `projected` |

### TC-TAXDATA-03 — Multi-year compounding, rounding once
Resolving 2028 from the 2026 anchor (compound, then round **once** at the end):

| Item | Expected |
|---|---|
| Federal first bracket upper bound | 60,887 (58,523 × 1.02² = 60,887.33) |
| Ontario first bracket upper bound | 56,068 (53,891 × 1.02² = 56,068.20) |

### TC-TAXDATA-04 — `fixed` thresholds do not move
Resolving 2027 and 2028: Ontario thresholds at **150,000** and **220,000** are unchanged.

### TC-TAXDATA-05 — Independent resolution per jurisdiction
Federal 2026 and 2027 files exist; Ontario has only 2026. Resolving 2027:
- Federal → the 2027 file, `status: "final"`.
- Ontario → projected from 2026, `status: "projected"`.
- The result exposes both statuses (for the UI label).

### TC-TAXDATA-06 — No anchor
Only 2026 files exist. Resolving **2025** throws `NoTaxDataError`.

### TC-TAXDATA-07 — Schema validation
Each of these inputs must be rejected with a clear error:
- Brackets not strictly ascending.
- Last bracket with a numeric `upTo` instead of `null`.
- A rate greater than 1 or less than 0.
- Rates decreasing across brackets.
- Missing `sources` or `verifiedOn`.
- `status: "final"` with `verifiedOn: "TODO"`.

### TC-TAXDATA-08 — No-indexation mode and plausibility warnings
- **08a:** with `indexTaxBrackets = false`, resolving 2030 from the 2026 anchor leaves the federal first bracket at **58,523**, `status: "projected"`.
- **08b:** a 2027 file whose first bracket is **lower** than 2026's, or more than **6%** higher, loads but emits a plausibility warning naming the field.

---

## 6. Tax calculation (Milestone 3)

Verification status: the **rates and thresholds used here** are the 2026 figures gathered from CRA-sourced summaries and provincial tables. The maintainer must confirm each against CRA T4127/T4032 and Ontario sources before marking the data `final`. Health-premium tiers between $20,000 and $200,000 were **not independently confirmed** during research; verify them specifically.

2026 figures used:
- Federal: 14% to 58,523; 20.5% to 117,045; 26% to 181,440; 29% to 258,482; 33% above.
- Ontario: 5.05% to 53,891; 9.15% to 107,785; 11.16% to 150,000; 12.16% to 220,000; 13.16% above.
- Ontario surtax: 20% of basic Ontario tax over 5,818, plus 36% of the amount over 7,446.
- Ontario Health Premium: $0 up to $20,000 taxable income; capped at $900 above $200,000.

### TC-TAX-01 — Federal bracket tax (before credits)

| Taxable income | Federal tax |
|---|---|
| 30,000 | 4,200.00 |
| 58,523 | 8,193.22 |
| 60,000 | 8,496.01 |
| 100,000 | 16,696.01 |
| 150,000 | 28,758.53 |
| 200,000 | 42,315.33 |
| 300,000 | 72,976.05 |

### TC-TAX-02 — Ontario bracket tax (before credits, surtax, premium)

| Taxable income | Ontario tax |
|---|---|
| 30,000 | 1,515.00 |
| 53,891 | 2,721.50 |
| 58,523 | 3,145.32 |
| 60,000 | 3,280.47 |
| 100,000 | 6,940.47 |
| 150,000 | 12,363.99 |
| 200,000 | 18,443.99 |
| 300,000 | 31,403.99 |

### TC-TAX-03 — Ontario surtax (function of basic Ontario tax payable)

| Basic Ontario tax | Surtax |
|---|---|
| 5,000 | 0.00 |
| 6,000 | 36.40 |
| 8,000 | 635.84 |
| 20,000 | 7,355.84 |

(`0.20 × max(0, T − 5,818) + 0.36 × max(0, T − 7,446)`; at T = 8,000: 436.40 + 199.44.)

### TC-TAX-04 — Ontario Health Premium

| Taxable income | Premium | Verification |
|---|---|---|
| 15,000 | 0.00 | confirmed (≤ $20,000 → $0) |
| 60,000 | 600.00 | **verify tier** (48,000–72,000: lesser of $600 and $450 + 25% over $48,000) |
| 120,000 | 750.00 | **verify tier** (72,000–200,000: lesser of $750 and $600 + 25% over $72,000) |
| 300,000 | 900.00 | confirmed (cap $900 above $200,000) |

### TC-TAX-05 — Ontario land transfer tax
Provincial brackets assumed: 0.5% to 55,000; 1.0% to 250,000; 1.5% to 400,000; 2.0% to 2,000,000; 2.5% above. No first-time-buyer rebate. **Verify these brackets against the Ontario government source before marking data `final`.**

| Purchase price | Land transfer tax |
|---|---|
| 500,000 | 6,475.00 |
| 800,000 | 12,475.00 |

(800,000: 275 + 1,950 + 2,250 + 8,000.)

---

## 7. Full-return cases — **PROVISIONAL, DISABLED until verified**

These combine federal tax, Ontario tax, surtax, and the health premium for a person with **ordinary taxable income only** (no CPP/EI, no employment-amount credit, no other credits), claiming only the basic personal amount.

**Provisional inputs:**
- Federal basic personal amount: **16,452** (the 2026 maximum; applies in full at these incomes). Credit rate 14%.
- Ontario basic personal amount: **12,989** — **UNVERIFIED** (derived by indexing the 2025 figure; not confirmed against a source). Credit rate 5.05%.

Implement as `it.skip` / `it.todo` tests named `TC-TAXFULL-01` and `TC-TAXFULL-02`. **Do not enable** until the maintainer replaces the provisional BPA values with verified ones and recomputes the totals.

### TC-TAXFULL-01 — Taxable income 60,000 (provisional)

| Component | Value |
|---|---|
| Federal tax after BPA credit | 6,192.73 |
| Ontario basic tax after BPA credit | 2,624.52 |
| Ontario surtax | 0.00 |
| Ontario Health Premium | 600.00 |
| **Total** | **9,417.25** |

### TC-TAXFULL-02 — Taxable income 120,000 (provisional)

| Component | Value |
|---|---|
| Federal tax after BPA credit | 18,655.25 |
| Ontario basic tax after BPA credit | 8,360.05 |
| Ontario surtax | 837.47 |
| Ontario Health Premium | 750.00 |
| **Total** | **28,602.76** |

**Maintainer verification procedure:** recompute each case with CRA's published formulas (T4127/T4032) or the Payroll Deductions Online Calculator, and cross-check against your own filed return for a comparable income. Then update this file with verified values and enable the tests.

---

## 8. Scenarios and diffing (Milestone 4)

### TC-SCN-01 — Override and diff
Base plan: account `A` opening 100,000, return 5%; income 10,000/yr, flat tax 0%, no expenses, surplus priority `[A]` (this is TC-PROJ-02). Scenario "Save more": override income to 20,000/yr.

| Year | Base net worth | Scenario net worth | Delta |
|---|---|---|---|
| 2026 | 115,000.00 | 125,000.00 | 10,000.00 |
| 2027 | 130,750.00 | 151,250.00 | 20,500.00 |
| 2028 | 147,287.50 | 178,812.50 | 31,525.00 |

### TC-SCN-02 — Scenarios are isolated
- Running a scenario never mutates the base plan object (deep-equal before and after).
- The base projection result is identical whether or not scenarios were run.
- `diffProjections(a, b)` summary values equal the difference of each run's own summary values (net worth at end, lifetime tax).

---

## 9. Monte Carlo (Milestone 7)

Property-based; exact values are not asserted.

### TC-MC-01 — Determinism
Same plan + same seed + same path count → identical outputs. Different seed → at least one differing percentile value.

### TC-MC-02 — Zero volatility collapses to the deterministic run
With volatility 0 for every asset class, every path equals the deterministic projection (max abs difference < 1e-9).

### TC-MC-03 — Ordering and bounds
For every year: `p5 ≤ p25 ≤ p50 ≤ p75 ≤ p95`. Success probability ∈ [0, 1].

### TC-MC-04 — Extremes
- Very large assets, trivial expenses → success probability = **1.0**.
- Zero assets and expenses above income every year → success probability = **0.0**.

---

## 10. Importers (Milestone 6)

All importer fixtures live in `packages/importers/test/fixtures/` and use 100% synthetic names, institutions, and account identifiers. Imported amounts are exact integer cents (`Number.isInteger`).

### TC-IMP-01 — CSV signed-amount profile execution
Synthetic chequing CSV (`YYYY-MM-DD`, `amountConvention: "signed"`):
- Row 1: `2026-01-05`, `Payroll Direct Deposit`, `3250.00` → `+325000` cents, `sourceRowIndex: 1`
- Row 2: `2026-01-08`, `Maple Leaf Grocers   #42`, `-124.55` → `-12455` cents, `normalizedDescription: "MAPLE LEAF GROCERS #42"`, `sourceRowIndex: 2`
- Row 3: `2026-01-15`, `Transfer to TFSA`, `-500.00` → `-50000` cents, `kind: "transfer"`, `sourceRowIndex: 3`

### TC-IMP-02 — CSV debit/credit-column profile execution
Synthetic credit/chequing CSV (`MM/DD/YYYY`, `amountConvention: "debitCredit"`):
- Row 1: `01/10/2026`, debit `89.99`, credit empty → `date: "2026-01-10"`, `amountCents: -8999`
- Row 2: `01/12/2026`, debit empty, credit `25.00` → `date: "2026-01-12"`, `amountCents: 2500`
- Row 3: `01/20/2026`, `Canadian Equity ETF Dist`, debit empty, credit `42.18` → `amountCents: 4218`, `kind: "dividend"`

### TC-IMP-03 — OFX/QFX SGML & XML execution
Synthetic OFX statement with `<LEDGERBAL><BALAMT>2625.45`:
- Parses `<STMTTRN>` entries into ISO dates, integer cents (`+325000`, `-12455`, `-50000`), normalized descriptions, `sourceRowIndex`, and `extractedBalances.closingCents = 262545`.

### TC-IMP-04 — Reconciliation pass and blocking mismatch
- Given `openingCents = 0`, transactions `[+325000, -12455, -50000]` (net `+262545`), `closingCents = 262545` → `status: "reconciled"`, `ok: true`, `discrepancyCents: 0`.
- Given `closingCents = 262500` → `status: "failed"`, `ok: false`, `discrepancyCents: -45` (blocks import).

### TC-IMP-05 — Deterministic duplicate hash
- `computeTransactionHash` produces an identical 64-char hex SHA-256 digest for identical `(date, amountCents, normalizedDescription, accountId)` regardless of raw whitespace/casing in description, and distinct digests when any of the 4 fields changes.

### TC-IMP-06 — Redaction before LLM discovery
- Sample CSV and OFX inputs containing synthetic account numbers (`00123-4567890`, `4500 1111 2222 3333`), emails (`alex.rivera@example.test`), and personal names (`E-TRANSFER TO JORDAN TAYLOR`, `Account Holder: Alex Rivera`) have all sensitive values masked in `redactedPayload` while preserving date and amount structure so `proposeProfile` (via `MockLlmProvider`) returns a valid `InstitutionProfile` and `redactedPromptPreview`.

### TC-IMP-07 — Rule-first categorisation and LLM rule caching
- Known merchants match regex/keyword rules deterministically without calling `LlmProvider`.
- Unmatched merchants sent to `proposeCategoriesWithLlm` (redacted, merchant strings only — no amounts or dates) produce rules that match subsequent imports without invoking the LLM again.

---

## 11. Adding new cases
1. Compute the expected value independently (script or by hand), not from the implementation.
2. Record inputs, expected values, and the verification status here first.
3. Then write the test, with the ID at the start of its name.
