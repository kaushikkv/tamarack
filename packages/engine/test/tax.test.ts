import { resolve } from "node:path";
import { createTaxRulesProvider, loadTaxData, type ResolvedTaxRules } from "@tamarack/tax-data";
import { describe, expect, it } from "vitest";
import {
  MissingTaxValueError,
  bracketTax,
  landTransferTax,
  ontarioHealthPremium,
  ontarioSurtax,
  projectPlan,
  type Plan,
} from "../src/index.js";

const ENGINE_FIXTURES_DIR = resolve(import.meta.dirname, "fixtures");

function loadEngineTestRules() {
  const registry = loadTaxData(ENGINE_FIXTURES_DIR);
  return createTaxRulesProvider(registry, { inflation: 0.02 });
}

function expectWithinCent(actual: number, expected: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(0.01);
}

describe("Milestone 3B: Canadian tax functions", () => {
  const provider = loadEngineTestRules();
  const fed2026 = provider("federal", 2026);
  const on2026 = provider("ON", 2026);

  it("TC-TAX-01: federal bracket tax (before credits)", () => {
    const cases: ReadonlyArray<[number, number]> = [
      [30_000, 4_200.0],
      [58_523, 8_193.22],
      [60_000, 8_496.01],
      [100_000, 16_696.01],
      [150_000, 28_758.53],
      [200_000, 42_315.33],
      [300_000, 72_976.05],
    ];

    for (const [income, expected] of cases) {
      expectWithinCent(bracketTax(income, fed2026.brackets), expected);
    }
  });

  it("TC-TAX-02: Ontario bracket tax (before credits, surtax, premium)", () => {
    const cases: ReadonlyArray<[number, number]> = [
      [30_000, 1_515.0],
      [53_891, 2_721.5],
      [58_523, 3_145.32],
      [60_000, 3_280.47],
      [100_000, 6_940.47],
      [150_000, 12_363.99],
      [200_000, 18_443.99],
      [300_000, 31_403.99],
    ];

    for (const [income, expected] of cases) {
      expectWithinCent(bracketTax(income, on2026.brackets), expected);
    }
  });

  it("TC-TAX-03: Ontario surtax", () => {
    if (!on2026.surtax) {
      throw new Error("Expected surtax in ON fixture");
    }

    const cases: ReadonlyArray<[number, number]> = [
      [5_000, 0.0],
      [6_000, 36.4],
      [8_000, 635.84],
      [20_000, 7_355.84],
    ];

    for (const [basicTax, expected] of cases) {
      expectWithinCent(ontarioSurtax(basicTax, on2026.surtax), expected);
    }
  });

  it("TC-TAX-04: Ontario Health Premium", () => {
    if (!on2026.healthPremiumTiers) {
      throw new Error("Expected healthPremiumTiers in ON fixture");
    }

    const cases: ReadonlyArray<[number, number]> = [
      [15_000, 0.0],
      [60_000, 600.0],
      [120_000, 750.0],
      [300_000, 900.0],
    ];

    for (const [income, expected] of cases) {
      expectWithinCent(ontarioHealthPremium(income, on2026.healthPremiumTiers), expected);
    }
  });

  it("TC-TAX-05: Ontario land transfer tax", () => {
    if (!on2026.landTransferTaxBrackets) {
      throw new Error("Expected landTransferTaxBrackets in ON fixture");
    }

    expectWithinCent(landTransferTax(500_000, on2026.landTransferTaxBrackets), 6_475.0);
    expectWithinCent(landTransferTax(800_000, on2026.landTransferTaxBrackets), 12_475.0);
  });

  // disabled until BPA values are human-verified
  it.skip("TC-TAXFULL-01: taxable income 60,000 (provisional)", () => {
    const fedBpa = fed2026.values["basicPersonalAmount"] ?? 0;
    const onBpa = on2026.values["basicPersonalAmount"] ?? 0;
    const fedTax = Math.max(
      0,
      bracketTax(60_000, fed2026.brackets) - fedBpa * (fed2026.brackets[0]?.rate ?? 0),
    );
    const onBasicTax = Math.max(
      0,
      bracketTax(60_000, on2026.brackets) - onBpa * (on2026.brackets[0]?.rate ?? 0),
    );
    const surtax = on2026.surtax ? ontarioSurtax(onBasicTax, on2026.surtax) : 0;
    const healthPremium = on2026.healthPremiumTiers
      ? ontarioHealthPremium(60_000, on2026.healthPremiumTiers)
      : 0;

    expectWithinCent(fedTax, 6_192.73);
    expectWithinCent(onBasicTax, 2_624.52);
    expectWithinCent(surtax, 0.0);
    expectWithinCent(healthPremium, 600.0);
    expectWithinCent(fedTax + onBasicTax + surtax + healthPremium, 9_417.25);
  });

  // disabled until BPA values are human-verified
  it.skip("TC-TAXFULL-02: taxable income 120,000 (provisional)", () => {
    const fedBpa = fed2026.values["basicPersonalAmount"] ?? 0;
    const onBpa = on2026.values["basicPersonalAmount"] ?? 0;
    const fedTax = Math.max(
      0,
      bracketTax(120_000, fed2026.brackets) - fedBpa * (fed2026.brackets[0]?.rate ?? 0),
    );
    const onBasicTax = Math.max(
      0,
      bracketTax(120_000, on2026.brackets) - onBpa * (on2026.brackets[0]?.rate ?? 0),
    );
    const surtax = on2026.surtax ? ontarioSurtax(onBasicTax, on2026.surtax) : 0;
    const healthPremium = on2026.healthPremiumTiers
      ? ontarioHealthPremium(120_000, on2026.healthPremiumTiers)
      : 0;

    expectWithinCent(fedTax, 18_655.25);
    expectWithinCent(onBasicTax, 8_360.05);
    expectWithinCent(surtax, 837.47);
    expectWithinCent(healthPremium, 750.0);
    expectWithinCent(fedTax + onBasicTax + surtax + healthPremium, 28_602.76);
  });
});

describe("Milestone 3B: Canadian tax projection integration", () => {
  it("runs a canadian-mode projection using fixtures and marks years past 2026 as projected", () => {
    const provider = loadEngineTestRules();
    const plan: Plan = {
      schemaVersion: 1,
      startYear: 2026,
      person: {
        birthYear: 1990,
        province: "ON",
        retirementAge: 65,
        endAge: 38,
        cpp: { startAge: 65, mode: "average" },
        oas: { startAge: 65 },
      },
      accounts: [
        {
          id: "savings",
          name: "Savings",
          type: "savings",
          openingBalance: 10_000,
          expectedReturn: 0.04,
        },
      ],
      income: [
        {
          id: "salary",
          name: "Salary",
          annualAmountToday: 80_000,
          growthRate: 0.02,
          startYear: 2026,
          endYear: null,
          taxTreatment: "employment",
        },
      ],
      expenses: [
        {
          id: "living",
          name: "Living",
          category: "living",
          amountToday: 3_000,
          frequency: { kind: "monthly" },
          inflationRate: 0.02,
        },
      ],
      events: [],
      assumptions: {
        inflation: 0.02,
        baseYear: 2026,
        taxMode: "canadian",
        indexTaxBrackets: true,
        homeAppreciation: 0.03,
        mortgageRate: 0.05,
      },
      cashFlow: {
        surplusPriority: ["savings"],
        shortfallPriority: ["savings"],
      },
    };

    const result = projectPlan(plan, { taxRules: provider });
    const row2026 = result.rows.find((r) => r.year === 2026);
    const row2027 = result.rows.find((r) => r.year === 2027);
    const row2028 = result.rows.find((r) => r.year === 2028);

    expect(row2026?.taxDataStatus).toBe("final");
    expect(row2026?.taxYearUsedByJurisdiction).toEqual({ federal: 2026, ON: 2026 });
    expect(row2026?.taxDataStatusByJurisdiction).toEqual({ federal: "final", ON: "final" });
    expect(row2026?.tax).toBeGreaterThan(0);

    expect(row2027?.taxDataStatus).toBe("projected");
    expect(row2027?.taxDataStatusByJurisdiction).toEqual({
      federal: "projected",
      ON: "projected",
    });
    expect(row2028?.taxDataStatus).toBe("projected");
  });

  it("throws MissingTaxValueError when a required Canadian tax field is missing", () => {
    const provider = loadEngineTestRules();
    const incompleteProvider = (jurisdiction: string, year: number): ResolvedTaxRules => {
      const rules = provider(jurisdiction, year);
      if (jurisdiction === "ON") {
        const { surtax: _surtax, ...withoutSurtax } = rules;
        return withoutSurtax;
      }
      return rules;
    };

    const plan: Plan = {
      schemaVersion: 1,
      startYear: 2026,
      person: {
        birthYear: 1990,
        province: "ON",
        retirementAge: 65,
        endAge: 36,
        cpp: { startAge: 65, mode: "average" },
        oas: { startAge: 65 },
      },
      accounts: [],
      income: [
        {
          id: "salary",
          name: "Salary",
          annualAmountToday: 80_000,
          growthRate: 0,
          startYear: 2026,
          endYear: null,
          taxTreatment: "employment",
        },
      ],
      expenses: [],
      events: [],
      assumptions: {
        inflation: 0.02,
        baseYear: 2026,
        taxMode: "canadian",
        indexTaxBrackets: true,
        homeAppreciation: 0.03,
        mortgageRate: 0.05,
      },
      cashFlow: { surplusPriority: [], shortfallPriority: [] },
    };

    expect(() => projectPlan(plan, { taxRules: incompleteProvider })).toThrow(MissingTaxValueError);
  });
});
