import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  NoTaxDataError,
  TaxDataValidationError,
  buildRegistry,
  createTaxRulesProvider,
  loadTaxData,
  parseTaxDataFile,
  type TaxDataFile,
  type TaxDataRegistry,
} from "../src/index.js";

const FIXTURES_DIR = resolve(import.meta.dirname, "fixtures");
const REPO_TAX_DATA_DIR = resolve(import.meta.dirname, "../../../tax-data");

function only2026Registry(full: TaxDataRegistry): TaxDataRegistry {
  const files: TaxDataFile[] = [];
  for (const list of Object.values(full.filesByJurisdiction)) {
    for (const file of list) {
      if (file.year <= 2026) {
        files.push(file);
      }
    }
  }
  return buildRegistry(files);
}

describe("Milestone 3A: tax-data loader and rollforward", () => {
  it("TC-TAXDATA-01: valid files load", () => {
    const registry = only2026Registry(loadTaxData(FIXTURES_DIR));
    const provider = createTaxRulesProvider(registry, { inflation: 0.02 });

    const fed2026 = provider("federal", 2026);
    const on2026 = provider("ON", 2026);

    expect(fed2026.status).toBe("final");
    expect(fed2026.brackets).toEqual([
      { upTo: 58_523, rate: 0.14 },
      { upTo: 117_045, rate: 0.205 },
      { upTo: null, rate: 0.26 },
    ]);

    expect(on2026.status).toBe("final");
    expect(on2026.brackets).toEqual([
      { upTo: 53_891, rate: 0.0505 },
      { upTo: 150_000, rate: 0.1116 },
      { upTo: 220_000, rate: 0.1216 },
      { upTo: null, rate: 0.1316 },
    ]);
  });

  it("TC-TAXDATA-02: one-year rollforward", () => {
    const registry = only2026Registry(loadTaxData(FIXTURES_DIR));
    const provider = createTaxRulesProvider(registry, { inflation: 0.02 });

    const fed2027 = provider("federal", 2027);
    const on2027 = provider("ON", 2027);

    expect(fed2027.status).toBe("projected");
    expect(fed2027.brackets[0]?.upTo).toBe(59_693);
    expect(fed2027.brackets[1]?.upTo).toBe(119_386);

    expect(on2027.status).toBe("projected");
    expect(on2027.brackets[0]?.upTo).toBe(54_969);
  });

  it("TC-TAXDATA-03: multi-year compounding, rounding once", () => {
    const registry = only2026Registry(loadTaxData(FIXTURES_DIR));
    const provider = createTaxRulesProvider(registry, { inflation: 0.02 });

    const fed2028 = provider("federal", 2028);
    const on2028 = provider("ON", 2028);

    expect(fed2028.status).toBe("projected");
    expect(fed2028.brackets[0]?.upTo).toBe(60_887);

    expect(on2028.status).toBe("projected");
    expect(on2028.brackets[0]?.upTo).toBe(56_068);
  });

  it("TC-TAXDATA-04: fixed thresholds do not move", () => {
    const registry = only2026Registry(loadTaxData(FIXTURES_DIR));
    const provider = createTaxRulesProvider(registry, { inflation: 0.02 });

    const on2027 = provider("ON", 2027);
    const on2028 = provider("ON", 2028);

    expect(on2027.brackets[1]?.upTo).toBe(150_000);
    expect(on2027.brackets[2]?.upTo).toBe(220_000);
    expect(on2028.brackets[1]?.upTo).toBe(150_000);
    expect(on2028.brackets[2]?.upTo).toBe(220_000);
  });

  it("TC-TAXDATA-05: independent resolution per jurisdiction", () => {
    const registry = loadTaxData(FIXTURES_DIR);
    const provider = createTaxRulesProvider(registry, { inflation: 0.02 });

    const fed2027 = provider("federal", 2027);
    const on2027 = provider("ON", 2027);

    expect(fed2027.status).toBe("final");
    expect(fed2027.brackets[0]?.upTo).toBe(59_693);
    expect(on2027.status).toBe("projected");
    expect(on2027.brackets[0]?.upTo).toBe(54_969);
    expect(provider.getStatus("federal", 2027)).toBe("final");
    expect(provider.getStatus("ON", 2027)).toBe("projected");
  });

  it("TC-TAXDATA-06: no anchor throws NoTaxDataError", () => {
    const registry = only2026Registry(loadTaxData(FIXTURES_DIR));
    const provider = createTaxRulesProvider(registry, { inflation: 0.02 });

    expect(() => provider("federal", 2025)).toThrow(NoTaxDataError);
    expect(() => provider("ON", 2025)).toThrow(NoTaxDataError);
  });

  it("TC-TAXDATA-07: schema validation rejects bad inputs", () => {
    const baseValid = {
      jurisdiction: "federal",
      year: 2026,
      status: "final",
      sources: ["https://example.invalid"],
      verifiedOn: "2026-01-01",
      brackets: [
        { upTo: 50_000, rate: 0.15 },
        { upTo: null, rate: 0.25 },
      ],
    };

    // 1. Brackets not strictly ascending
    expect(() =>
      parseTaxDataFile({
        ...baseValid,
        brackets: [
          { upTo: 60_000, rate: 0.15 },
          { upTo: 50_000, rate: 0.2 },
          { upTo: null, rate: 0.25 },
        ],
      }),
    ).toThrow(TaxDataValidationError);

    // 2. Last bracket with a numeric upTo instead of null
    expect(() =>
      parseTaxDataFile({
        ...baseValid,
        brackets: [
          { upTo: 50_000, rate: 0.15 },
          { upTo: 100_000, rate: 0.25 },
        ],
      }),
    ).toThrow(TaxDataValidationError);

    // 3. A rate greater than 1 or less than 0
    expect(() =>
      parseTaxDataFile({
        ...baseValid,
        brackets: [
          { upTo: 50_000, rate: 1.05 },
          { upTo: null, rate: 1.1 },
        ],
      }),
    ).toThrow(TaxDataValidationError);
    expect(() =>
      parseTaxDataFile({
        ...baseValid,
        brackets: [
          { upTo: 50_000, rate: -0.05 },
          { upTo: null, rate: 0.2 },
        ],
      }),
    ).toThrow(TaxDataValidationError);

    // 4. Rates decreasing across brackets
    expect(() =>
      parseTaxDataFile({
        ...baseValid,
        brackets: [
          { upTo: 50_000, rate: 0.25 },
          { upTo: null, rate: 0.15 },
        ],
      }),
    ).toThrow(TaxDataValidationError);

    // 5. Missing sources or verifiedOn
    const { sources: _s, ...missingSources } = baseValid;
    expect(() => parseTaxDataFile(missingSources)).toThrow(TaxDataValidationError);
    expect(() => parseTaxDataFile({ ...baseValid, sources: [] })).toThrow(TaxDataValidationError);

    const { verifiedOn: _v, ...missingVerifiedOn } = baseValid;
    expect(() => parseTaxDataFile(missingVerifiedOn)).toThrow(TaxDataValidationError);

    // 6. status: "final" with verifiedOn: "TODO" outside _drafts
    expect(() =>
      parseTaxDataFile({
        ...baseValid,
        status: "final",
        verifiedOn: "TODO",
      }),
    ).toThrow(TaxDataValidationError);
  });

  it("TC-TAXDATA-08: no-indexation mode and plausibility warnings", () => {
    // 08a: indexTaxBrackets = false holds anchor nominal values
    const baseRegistry = only2026Registry(loadTaxData(FIXTURES_DIR));
    const fixedProvider = createTaxRulesProvider(baseRegistry, {
      inflation: 0.02,
      indexTaxBrackets: false,
    });
    const fed2030 = fixedProvider("federal", 2030);
    expect(fed2030.status).toBe("projected");
    expect(fed2030.brackets[0]?.upTo).toBe(58_523);

    // 08b: decreased bracket or >6% jump emits plausibility warning naming the field
    const fed2026 = parseTaxDataFile({
      jurisdiction: "federal",
      year: 2026,
      status: "final",
      sources: ["fixture"],
      verifiedOn: "2026-01-01",
      brackets: [
        { upTo: 58_523, rate: 0.14 },
        { upTo: null, rate: 0.26 },
      ],
    });

    const fed2027Decreased = parseTaxDataFile({
      jurisdiction: "federal",
      year: 2027,
      status: "final",
      sources: ["fixture"],
      verifiedOn: "2027-01-01",
      brackets: [
        { upTo: 55_000, rate: 0.14 },
        { upTo: null, rate: 0.26 },
      ],
    });

    const decreaseProvider = createTaxRulesProvider(buildRegistry([fed2026, fed2027Decreased]), {
      inflation: 0.02,
    });
    expect(decreaseProvider.warnings.length).toBeGreaterThanOrEqual(1);
    expect(decreaseProvider.warnings[0]?.code).toBe("ThresholdDecreased");
    expect(decreaseProvider.warnings[0]?.field).toContain("brackets[0].upTo");

    const fed2027Spike = parseTaxDataFile({
      jurisdiction: "federal",
      year: 2027,
      status: "final",
      sources: ["fixture"],
      verifiedOn: "2027-01-01",
      brackets: [
        { upTo: 65_000, rate: 0.14 },
        { upTo: null, rate: 0.26 },
      ],
    });

    const spikeProvider = createTaxRulesProvider(buildRegistry([fed2026, fed2027Spike]), {
      inflation: 0.02,
    });
    expect(spikeProvider.warnings.length).toBeGreaterThanOrEqual(1);
    expect(spikeProvider.warnings[0]?.code).toBe("ThresholdGrowthAbove6Percent");
    expect(spikeProvider.warnings[0]?.field).toContain("brackets[0].upTo");
  });

  it("ignores _drafts by default and loads drafts when includeDrafts is true", () => {
    const tempDir = mkdtempSync(join(tmpdir(), "tamarack-taxdata-drafts-"));
    try {
      const draft2026 = join(tempDir, "_drafts", "2026");
      mkdirSync(draft2026, { recursive: true });
      writeFileSync(
        join(draft2026, "federal.json"),
        JSON.stringify({
          jurisdiction: "federal",
          year: 2026,
          status: "projected",
          sources: [],
          verifiedOn: "TODO",
          brackets: [{ upTo: 58523, rate: 0.14 }, { upTo: null, rate: 0.205 }],
          values: { basicPersonalAmount: { amount: 16452 } },
        }),
      );
      writeFileSync(
        join(draft2026, "ON.json"),
        JSON.stringify({
          jurisdiction: "ON",
          year: 2026,
          status: "projected",
          sources: [],
          verifiedOn: "TODO",
          brackets: [{ upTo: 53891, rate: 0.0505 }, { upTo: null, rate: 0.0915 }],
          surtax: {
            threshold1: { amount: 5818 },
            rate1: 0.2,
            threshold2: { amount: 7446 },
            rate2: 0.36,
          },
        }),
      );

      const withoutDrafts = loadTaxData(tempDir);
      expect(Object.keys(withoutDrafts.filesByJurisdiction)).toHaveLength(0);

      const withDrafts = loadTaxData(tempDir, { includeDrafts: true });
      expect(withDrafts.filesByJurisdiction["federal"]?.[0]?.year).toBe(2026);
      expect(withDrafts.filesByJurisdiction["ON"]?.[0]?.surtax?.threshold1.amount).toBe(5818);
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it("loads verified tax-data/2026 files without drafts", () => {
    const registry = loadTaxData(REPO_TAX_DATA_DIR);
    expect(registry.filesByJurisdiction["federal"]?.[0]?.year).toBe(2026);
    expect(registry.filesByJurisdiction["ON"]?.[0]?.year).toBe(2026);
    expect(registry.filesByJurisdiction["limits"]?.[0]?.year).toBe(2026);
  });
});
