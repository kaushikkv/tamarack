import { parentPort, workerData } from "node:worker_threads";
import {
  runMonteCarlo,
  type MonteCarloOptionsInput,
  type MonteCarloResult,
  type PlanInput,
  type ProjectPlanOptions,
} from "@tamarack/engine";
import { createTaxRulesProvider, loadTaxData } from "@tamarack/tax-data";

export interface MonteCarloWorkerInput {
  plan: PlanInput;
  options: MonteCarloOptionsInput;
  taxDataConfig?: {
    taxDataDir: string;
    includeDrafts: boolean;
    inflation: number;
    indexTaxBrackets: boolean;
  };
}

export type MonteCarloWorkerMessage =
  | { ok: true; result: MonteCarloResult }
  | { ok: false; errorName: string; message: string };

function executeWorker(): void {
  const input = workerData as MonteCarloWorkerInput;
  let projectOptions: ProjectPlanOptions = {};

  if (input.taxDataConfig) {
    const registry = loadTaxData(input.taxDataConfig.taxDataDir, {
      includeDrafts: input.taxDataConfig.includeDrafts,
    });
    const provider = createTaxRulesProvider(registry, {
      inflation: input.taxDataConfig.inflation,
      indexTaxBrackets: input.taxDataConfig.indexTaxBrackets,
    });
    projectOptions = { taxRules: provider };
  }

  const result = runMonteCarlo(input.plan, input.options, projectOptions);
  parentPort?.postMessage({ ok: true, result } satisfies MonteCarloWorkerMessage);
}

try {
  executeWorker();
} catch (err) {
  const errorName = err instanceof Error ? err.name : "Error";
  const message = err instanceof Error ? err.message : "Monte Carlo worker failed";
  parentPort?.postMessage({ ok: false, errorName, message } satisfies MonteCarloWorkerMessage);
}
