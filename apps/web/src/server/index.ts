import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { openDatabase } from "@tamarack/db";
import { buildServer } from "./app.js";

function resolveStaticDir(): string | undefined {
  const candidates = [
    resolve(import.meta.dirname, "../client"),
    resolve(import.meta.dirname, "../../dist/client"),
  ];
  return candidates.find((dir) => existsSync(join(dir, "index.html")));
}

function resolveDefaultTaxDataDir(): string {
  const envDir = process.env.TAX_DATA_DIR;
  if (envDir) {
    return resolve(envDir);
  }
  const candidates = [
    resolve(process.cwd(), "tax-data"),
    resolve(process.cwd(), "../../tax-data"),
    resolve(import.meta.dirname, "../../../../tax-data"),
  ];
  return candidates.find((dir) => existsSync(dir)) ?? resolve(process.cwd(), "tax-data");
}

async function main(): Promise<void> {
  const host = process.env.HOST ?? "127.0.0.1";
  const port = Number(process.env.PORT ?? 3000);
  const dataDir = resolve(process.env.DATA_DIR ?? "./data");
  const db = openDatabase({ dataDir });
  const taxDataDir = resolveDefaultTaxDataDir();
  const staticDir = resolveStaticDir();

  const server = buildServer({ db, taxDataDir, staticDir, dataDir });

  const shutdown = async () => {
    await server.close();
    db.close();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  await server.listen({ host, port });
  console.log(`Tamarack API listening on http://${host}:${port}`);
}

void main();
