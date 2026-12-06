import type { ResolvedTaxRules } from "@tamarack/tax-data";
import { MissingTaxValueError, ValidationError } from "../errors.js";
import { amortizationSchedule, type AmortizationEntry } from "../mortgage.js";
import type { Expense, HomePurchaseEvent, Province } from "../schema.js";
import { landTransferTax } from "../tax/index.js";
import type { Warning } from "../types.js";

export interface ActiveMortgage {
  schedule: AmortizationEntry[];
  paymentIndex: number;
  balance: number;
}

export interface HomePurchaseOutcome {
  purchased: boolean;
  homeValue?: number;
  mortgage?: ActiveMortgage;
  endedExpenseIds?: ReadonlyArray<string>;
  addedExpenses?: ReadonlyArray<Expense>;
  accountDraws?: Record<string, number>;
  warning?: Warning;
}

export type TaxRulesLookup = (jurisdiction: string, year: number) => ResolvedTaxRules;

/**
 * Evaluate a home purchase event at the start of `year` against opening account balances.
 * Does not mutate `openingBalances` or the `event` input.
 */
export function evaluateHomePurchase(
  event: HomePurchaseEvent,
  openingBalances: Readonly<Record<string, number>>,
  year: number,
  baseYear: number,
  homeAppreciation: number,
  renewalMortgageRate: number,
  province: Province,
  taxRules?: TaxRulesLookup,
): HomePurchaseOutcome {
  const purchasePrice = event.purchasePriceToday * Math.pow(1 + homeAppreciation, year - baseYear);

  let lttAmount: number;
  if (event.closingCosts.landTransferTax === "auto") {
    if (!taxRules) {
      throw new ValidationError('taxRules provider is required when landTransferTax is "auto"');
    }
    const provRules = taxRules(province, year);
    if (!provRules.landTransferTaxBrackets || provRules.landTransferTaxBrackets.length === 0) {
      throw new MissingTaxValueError("landTransferTaxBrackets", province, year);
    }
    lttAmount = landTransferTax(purchasePrice, provRules.landTransferTaxBrackets);
  } else {
    lttAmount = event.closingCosts.landTransferTax;
  }

  const downPayment =
    typeof event.downPaymentAmount === "number"
      ? event.downPaymentAmount
      : purchasePrice * event.downPaymentAmount.percent;
  const closingCostsTotal = lttAmount + event.closingCosts.other;
  const totalCashRequired = downPayment + closingCostsTotal;

  // Check total funds available across listed accounts without double-counting duplicate IDs.
  const seenAccounts = new Set<string>();
  let totalAvailable = 0;
  for (const accountId of event.downPaymentFrom) {
    if (seenAccounts.has(accountId)) {
      continue;
    }
    seenAccounts.add(accountId);
    totalAvailable += openingBalances[accountId] ?? 0;
  }

  if (totalAvailable < totalCashRequired) {
    const shortfall = totalCashRequired - totalAvailable;
    return {
      purchased: false,
      warning: {
        code: "InsufficientFundsForDownPayment",
        year,
        amount: shortfall,
        message: `Insufficient funds for down payment in ${year}: shortfall of ${shortfall.toFixed(2)}`,
      },
    };
  }

  // Draw down payment and closing costs from opening balances in listed order.
  const accountDraws: Record<string, number> = {};
  let remaining = totalCashRequired;
  for (const accountId of event.downPaymentFrom) {
    if (remaining <= 0) {
      break;
    }
    const alreadyDrawn = accountDraws[accountId] ?? 0;
    const available = Math.max(0, (openingBalances[accountId] ?? 0) - alreadyDrawn);
    const draw = Math.min(available, remaining);
    if (draw > 0) {
      accountDraws[accountId] = alreadyDrawn + draw;
      remaining -= draw;
    }
  }

  const mortgagePrincipal = Math.max(0, purchasePrice - downPayment);
  const schedule = amortizationSchedule(
    mortgagePrincipal,
    event.mortgage.nominalRate,
    event.mortgage.amortizationYears,
    event.mortgage.compounding,
    {
      termYears: event.mortgage.termYears,
      renewalRate: renewalMortgageRate,
    },
  );

  const addedExpenses: Expense[] = event.newExpenses.map((expense) => ({
    ...expense,
    startYear: expense.startYear ?? year,
  }));

  return {
    purchased: true,
    homeValue: purchasePrice,
    mortgage: {
      schedule,
      paymentIndex: 0,
      balance: mortgagePrincipal,
    },
    endedExpenseIds: event.endsExpenseIds,
    addedExpenses,
    accountDraws,
  };
}
