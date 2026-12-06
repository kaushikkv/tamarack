import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { TaxDataValidationError } from "./errors.js";
import { buildRegistry } from "./resolver.js";
import { parseTaxDataFile, type TaxDataFile, type TaxDataRegistry } from "./schema.js";

export interface LoadTaxDataOptions {
  includeDrafts?: boolean;
}

function loadYearFolders(rootDir: string, isDraft: boolean, files: TaxDataFile[]): void {
  if (!existsSync(rootDir)) {
    return;
  }

  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === "_drafts") {
      continue;
    }
    if (!/^\d{4}$/.test(entry.name)) {
      continue;
    }

    const folderYear = Number(entry.name);
    const yearDir = join(rootDir, entry.name);

    for (const fileEntry of readdirSync(yearDir, { withFileTypes: true })) {
      if (!fileEntry.isFile() || !fileEntry.name.endsWith(".json")) {
        continue;
      }

      const filePath = join(yearDir, fileEntry.name);
      const rawText = readFileSync(filePath, "utf8");
      let rawJson: unknown;
      try {
        rawJson = JSON.parse(rawText);
      } catch (err) {
        throw new TaxDataValidationError(`Invalid JSON in tax-data file ${filePath}`, [
          {
            path: filePath,
            message: err instanceof Error ? err.message : "Failed to parse JSON",
          },
        ]);
      }

      const parsed = parseTaxDataFile(rawJson, { isDraft, filePath });
      if (parsed.year !== folderYear) {
        throw new TaxDataValidationError(`Year mismatch in ${filePath}`, [
          {
            path: "year",
            message: `File year ${parsed.year} does not match directory year ${folderYear}`,
          },
        ]);
      }
      files.push(parsed);
    }
  }
}

/**
 * Load and validate all tax-data JSON files from `dir/<year>/<name>.json`.
 * Ignores `_drafts/` unless `options.includeDrafts` is true.
 */
export function loadTaxData(dir: string, options: LoadTaxDataOptions = {}): TaxDataRegistry {
  const files: TaxDataFile[] = [];
  loadYearFolders(dir, false, files);

  if (options.includeDrafts) {
    const finalKeys = new Set(files.map((f) => `${f.jurisdiction}:${f.year}`));
    const draftFiles: TaxDataFile[] = [];
    loadYearFolders(join(dir, "_drafts"), true, draftFiles);
    for (const draft of draftFiles) {
      if (!finalKeys.has(`${draft.jurisdiction}:${draft.year}`)) {
        files.push(draft);
      }
    }
  }

  return buildRegistry(files);
}
