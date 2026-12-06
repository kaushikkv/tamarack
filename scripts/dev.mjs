import { spawn } from "node:child_process";

const apiPort = process.env.API_PORT ?? "3001";
const webPort = process.env.PORT ?? "5173";
const host = process.env.HOST ?? "127.0.0.1";

const children = [];
let shuttingDown = false;

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (!child.killed) {
      child.kill("SIGTERM");
    }
  }
  process.exit(exitCode);
}

function launch(name, command, args, env) {
  const child = spawn(command, args, {
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  children.push(child);
  child.on("exit", (code) => {
    if (!shuttingDown) {
      console.error(`[dev] ${name} exited with code ${code ?? 0}`);
      shutdown(code ?? 0);
    }
  });
  return child;
}

process.on("SIGINT", () => shutdown(0));
process.on("SIGTERM", () => shutdown(0));

launch(
  "api",
  "pnpm",
  ["--filter", "@tamarack/web", "exec", "tsx", "watch", "src/server/index.ts"],
  { HOST: host, PORT: apiPort },
);

launch(
  "web",
  "pnpm",
  ["--filter", "@tamarack/web", "exec", "vite", "--host", host, "--port", webPort],
  { API_PORT: apiPort, HOST: host },
);
