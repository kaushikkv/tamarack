export type Compounding = "semiAnnual" | "monthly";

export interface AmortizationEntry {
  interest: number;
  principal: number;
  balance: number;
}

export interface AmortizationOptions {
  termYears?: number;
  renewalRate?: number;
}

const MONTHS_PER_YEAR = 12;

/**
 * Effective periodic interest rate per SPEC §10.1:
 * r = (1 + j / c)^(c / p) - 1
 */
export function periodicRate(
  nominal: number,
  compounding: Compounding,
  paymentsPerYear = MONTHS_PER_YEAR,
): number {
  if (nominal === 0) {
    return 0;
  }
  const c = compounding === "semiAnnual" ? 2 : 12;
  return Math.pow(1 + nominal / c, c / paymentsPerYear) - 1;
}

/**
 * Constant monthly payment per SPEC §10.1:
 * payment = P * r / (1 - (1 + r)^(-n))
 */
export function payment(
  principal: number,
  nominal: number,
  years: number,
  compounding: Compounding,
): number {
  const n = years * MONTHS_PER_YEAR;
  if (principal <= 0 || n <= 0) {
    return 0;
  }
  const r = periodicRate(nominal, compounding, MONTHS_PER_YEAR);
  if (r === 0) {
    return principal / n;
  }
  return (principal * r) / (1 - Math.pow(1 + r, -n));
}

/**
 * Remaining balance after k monthly payments per SPEC §10.1:
 * balance_k = P * (1 + r)^k - payment * ((1 + r)^k - 1) / r
 */
export function balanceAfter(
  k: number,
  principal: number,
  nominal: number,
  years: number,
  compounding: Compounding,
): number {
  const n = years * MONTHS_PER_YEAR;
  if (k <= 0) {
    return principal;
  }
  if (k >= n) {
    return 0;
  }
  const r = periodicRate(nominal, compounding, MONTHS_PER_YEAR);
  if (r === 0) {
    return principal - (principal / n) * k;
  }
  const pmt = payment(principal, nominal, years, compounding);
  const factor = Math.pow(1 + r, k);
  return principal * factor - (pmt * (factor - 1)) / r;
}

/**
 * Full monthly amortization schedule, recomputing payment at term boundaries
 * over the remaining amortization at renewalRate (defaulting to nominal).
 */
export function amortizationSchedule(
  principal: number,
  nominal: number,
  years: number,
  compounding: Compounding,
  options: AmortizationOptions = {},
): AmortizationEntry[] {
  const totalMonths = years * MONTHS_PER_YEAR;
  if (principal <= 0 || totalMonths <= 0) {
    return [];
  }

  let currentBalance = principal;
  let currentRate = periodicRate(nominal, compounding, MONTHS_PER_YEAR);
  let currentPayment = payment(principal, nominal, years, compounding);
  const termMonths =
    options.termYears !== undefined ? options.termYears * MONTHS_PER_YEAR : undefined;

  const schedule: AmortizationEntry[] = [];

  for (let month = 1; month <= totalMonths; month++) {
    if (
      termMonths !== undefined &&
      month > 1 &&
      (month - 1) % termMonths === 0 &&
      currentBalance > 0
    ) {
      const remainingYears = (totalMonths - (month - 1)) / MONTHS_PER_YEAR;
      const renewalNominal = options.renewalRate ?? nominal;
      currentRate = periodicRate(renewalNominal, compounding, MONTHS_PER_YEAR);
      currentPayment = payment(currentBalance, renewalNominal, remainingYears, compounding);
    }

    const interest = currentBalance * currentRate;
    const rawPrincipal = currentPayment - interest;
    const principalPaid =
      month === totalMonths ? currentBalance : Math.min(currentBalance, rawPrincipal);
    currentBalance = Math.max(0, currentBalance - principalPaid);

    schedule.push({
      interest,
      principal: principalPaid,
      balance: currentBalance,
    });
  }

  return schedule;
}
