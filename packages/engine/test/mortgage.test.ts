import { describe, expect, it } from "vitest";
import { amortizationSchedule, balanceAfter, payment, periodicRate } from "../src/index.js";

describe("Milestone 2: mortgage", () => {
  it("TC-MTG-01: Canadian semi-annual compounding", () => {
    const rate = periodicRate(0.05, "semiAnnual", 12);
    const pmt = payment(500_000, 0.05, 25, "semiAnnual");
    const bal60 = balanceAfter(60, 500_000, 0.05, 25, "semiAnnual");

    expect(rate).toBeCloseTo(0.00412392, 8);
    expect(pmt).toBeCloseTo(2_908.02, 2);
    expect(bal60).toBeCloseTo(442_537.54, 2);
  });

  it("TC-MTG-02: monthly compounding differs", () => {
    const semiAnnualPmt = payment(500_000, 0.05, 25, "semiAnnual");
    const monthlyPmt = payment(500_000, 0.05, 25, "monthly");

    expect(monthlyPmt).toBeCloseTo(2_922.95, 2);
    expect(monthlyPmt).not.toBeCloseTo(semiAnnualPmt, 2);
  });

  it("TC-MTG-03: first-month split", () => {
    const pmt = payment(640_000, 0.05, 25, "semiAnnual");
    const schedule = amortizationSchedule(640_000, 0.05, 25, "semiAnnual");
    const firstMonth = schedule[0];
    if (!firstMonth) {
      throw new Error("Expected first month in schedule");
    }

    expect(pmt).toBeCloseTo(3_722.27, 2);
    expect(firstMonth.interest).toBeCloseTo(2_639.31, 2);
    expect(firstMonth.principal).toBeCloseTo(1_082.97, 2);
  });

  it("TC-MTG-04: balance and full amortization", () => {
    const schedule = amortizationSchedule(640_000, 0.05, 25, "semiAnnual");
    const interestFirst60 = schedule.slice(0, 60).reduce((sum, entry) => sum + entry.interest, 0);

    expect(balanceAfter(12, 640_000, 0.05, 25, "semiAnnual")).toBeCloseTo(626_705.56, 2);
    expect(balanceAfter(60, 640_000, 0.05, 25, "semiAnnual")).toBeCloseTo(566_448.05, 2);
    expect(interestFirst60).toBeCloseTo(149_784.36, 2);
    expect(Math.abs(balanceAfter(300, 640_000, 0.05, 25, "semiAnnual"))).toBeLessThan(0.01);
    expect(Math.abs(schedule[299]?.balance ?? Number.NaN)).toBeLessThan(0.01);
  });

  it("TC-MTG-05: term and renewal at same rate leaves payment unchanged", () => {
    const initialPmt = payment(640_000, 0.05, 25, "semiAnnual");
    const schedule = amortizationSchedule(640_000, 0.05, 25, "semiAnnual", {
      termYears: 5,
      renewalRate: 0.05,
    });

    const payment61 = schedule[60];
    if (!payment61) {
      throw new Error("Expected payment 61 in schedule");
    }
    const recomputedPmt = payment61.interest + payment61.principal;
    expect(Math.abs(recomputedPmt - initialPmt)).toBeLessThan(0.01);
    expect(recomputedPmt).toBeCloseTo(3_722.27, 2);
  });
});
