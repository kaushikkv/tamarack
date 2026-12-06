import type { Plan } from "./types.js";

/** Synthetic starter plan for exploring projections and rent-vs-buy scenarios. */
export function makeStarterPlan(): Plan {
  return {
    schemaVersion: 1,
    startYear: 2026,
    person: {
      birthYear: 1990,
      province: "ON",
      retirementAge: 65,
      endAge: 95,
      cpp: { startAge: 65, mode: "average" },
      oas: { startAge: 65 },
    },
    accounts: [
      {
        id: "cash",
        name: "Savings / Down Payment",
        type: "savings",
        openingBalance: 180_000,
        expectedReturn: 0.03,
      },
      {
        id: "tfsa",
        name: "TFSA",
        type: "TFSA",
        openingBalance: 60_000,
        expectedReturn: 0.05,
      },
    ],
    income: [
      {
        id: "salary",
        name: "Salary",
        annualAmountToday: 110_000,
        growthRate: 0.02,
        startYear: 2026,
        endYear: null,
        taxTreatment: "employment",
      },
    ],
    expenses: [
      {
        id: "rent",
        name: "Rent",
        category: "housing",
        amountToday: 2_200,
        frequency: { kind: "monthly" },
        inflationRate: 0.02,
      },
      {
        id: "living",
        name: "Living & Food",
        category: "living",
        amountToday: 1_800,
        frequency: { kind: "monthly" },
        inflationRate: 0.02,
      },
      {
        id: "travel",
        name: "Annual Travel",
        category: "travel",
        amountToday: 4_000,
        frequency: { kind: "annual", month: 7 },
        inflationRate: 0.02,
      },
    ],
    events: [],
    assumptions: {
      inflation: 0.02,
      baseYear: 2026,
      taxMode: "flat",
      flatTaxRate: 0.22,
      indexTaxBrackets: true,
      homeAppreciation: 0.03,
      mortgageRate: 0.05,
    },
    cashFlow: {
      surplusPriority: ["tfsa", "cash"],
      shortfallPriority: ["cash", "tfsa"],
    },
  };
}
