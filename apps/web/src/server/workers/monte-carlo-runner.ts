import { existsSync } from "node:fs";
import { Worker } from "node:worker_threads";
import type { MonteCarloResult } from "@tamarack/engine";
import type { MonteCarloWorkerInput, MonteCarloWorkerMessage } from "./monte-carlo-worker.js";

function resolveWorkerConfig(): { workerUrl: URL; execArgv?: string[] } {
  const jsUrl = new URL("./monte-carlo-worker.js", import.meta.url);
  if (existsSync(jsUrl)) {
    return { workerUrl: jsUrl };
  }
  const tsUrl = new URL("./monte-carlo-worker.ts", import.meta.url);
  return {
    workerUrl: tsUrl,
    execArgv: ["--import", "tsx"],
  };
}

/** Execute `runMonteCarlo` inside a dedicated Node `worker_threads` worker. */
export function runMonteCarloInWorker(input: MonteCarloWorkerInput): Promise<MonteCarloResult> {
  const { workerUrl, execArgv } = resolveWorkerConfig();

  return new Promise((resolve, reject) => {
    const worker = new Worker(workerUrl, {
      workerData: input,
      ...(execArgv ? { execArgv } : {}),
    });

    let settled = false;

    worker.on("message", (msg: MonteCarloWorkerMessage) => {
      settled = true;
      if (msg.ok) {
        resolve(msg.result);
      } else {
        const err = new Error(msg.message);
        err.name = msg.errorName;
        reject(err);
      }
    });

    worker.on("error", (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });

    worker.on("exit", (code) => {
      if (!settled && code !== 0) {
        settled = true;
        reject(new Error(`Monte Carlo worker exited unexpectedly with code ${code}`));
      }
    });
  });
}
