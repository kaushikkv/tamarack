# Tamarack

**Local-first Canadian financial planning tool** — deterministic projections, scenario & rent-vs-buy comparisons, CSV/OFX statement importers, Monte Carlo simulations, and withdrawal-order optimisation.

> **Disclaimer:** Tamarack is **not financial, tax, or legal advice**. See [DISCLAIMER.md](./DISCLAIMER.md). Outputs depend on the assumptions you enter and assume current tax rules continue.

---

## Features

- **Pure Deterministic Projection Engine (`@tamarack/engine`)**: Year-by-year nominal & real projections, lumpy/annual/every-N-years expenses, Canadian semi-annual vs. monthly mortgage compounding, home-purchase life events, and scenario diffing.
- **Versioned Tax Data (`@tamarack/tax-data` & `tax-data/`)**: Federal and Ontario tax rules live in audited JSON files (`tax-data/<year>/`) with explicit `sources`, `verifiedOn` dates, named indexation strategies (`cpi`, `fixed`, `wage`, `round500`, `custom`), and plausibility warnings.
- **Local Statement Importers (`@tamarack/importers`)**: Deterministic RFC-4180 CSV and OFX/QFX (SGML/XML) parsing into exact integer cents, opening/closing balance reconciliation, SHA-256 duplicate detection, rule-first merchant categorisation, and optional LLM-assisted format discovery with mandatory pre-send redaction preview.
- **Monte Carlo & Withdrawal Optimisation**: Reproducible `mulberry32` seeded PRNG, lognormal return sampling, percentile bands (`p5`–`p95`), success probability, and withdrawal-strategy comparisons (`default`, `rrspMeltdown`, `tfsaLast`, `deferCppOas`), executed in Node `worker_threads` on the server.
- **Local Web UI & SQLite Storage (`@tamarack/db`, `@tamarack/web`)**: Fastify API bound to `127.0.0.1` by default, SQLite persistence under `DATA_DIR`, and a React + Recharts interface.

---

## Local Quickstart

Prerequisites: **Node.js 22** (see `.nvmrc`) and `corepack`.

```bash
corepack enable
pnpm install
pnpm test
pnpm dev
```

`pnpm dev` starts the Fastify API server and Vite dev server bound to `127.0.0.1`.

To build and run the production bundle locally:

```bash
pnpm build
pnpm --filter @tamarack/web start
```

---

## Docker Quickstart (Localhost-Only)

### Option A: Pull and Run Pre-Built Image (Docker Hub)

```bash
docker pull kaushikkv/tamarack:latest
mkdir -p data
docker run --rm -p 127.0.0.1:3000:3000 -v "$(pwd)/data:/app/data" kaushikkv/tamarack:latest
```

Then open **http://127.0.0.1:3000**.

To enable optional local Ollama format discovery from inside the container:

```bash
docker run --rm -p 127.0.0.1:3000:3000 \
  -v "$(pwd)/data:/app/data" \
  -e OLLAMA_URL=http://host.docker.internal:11434 \
  kaushikkv/tamarack:latest
```

### Option B: Build Locally with Docker Compose

1. Copy `.env.example` to `.env` if you want to customize optional settings (`PORT`, `LLM_PROVIDER`, `OLLAMA_URL`, `ANTHROPIC_API_KEY`).
2. Start the container with Docker Compose:

```bash
docker compose up --build
# or, if using standalone docker-compose:
docker-compose up --build
```

- The container binds port `3000` on `127.0.0.1:${PORT:-3000}` only (never exposed publicly on the host).
- Persistent SQLite data, approved import profiles, and raw import audit files are stored on the host in `./data` (`/app/data` inside the container).

---

## Architecture Overview

```
tamarack/
├── packages/
│   ├── engine/       # Pure projection, mortgage, tax calc, scenarios, Monte Carlo & optimization (zero I/O)
│   ├── tax-data/     # Tax-data Zod schemas, loader, rollforward & plausibility checks
│   ├── importers/    # CSV/OFX parsers, redactor, reconciliation, dedupe, rule/LLM categoriser
│   └── db/           # SQLite migrations & repositories (better-sqlite3)
├── apps/
│   └── web/          # Fastify API server (with worker_threads) + React/Vite/Recharts UI
├── tax-data/         # Versioned, audited tax JSON (and _drafts/ for unverified figures)
├── docs/             # SPEC.md, TEST_CASES.md, QUESTIONS.md, milestone plans
└── data/             # Git-ignored runtime SQLite, profiles, and raw imports
```

---

## Privacy & Security Guarantees

- **100% local by default**: No user accounts, no telemetry, no analytics, and no runtime network access in `@tamarack/engine` or `@tamarack/tax-data`.
- **Localhost binding**: The Fastify server defaults to `HOST=127.0.0.1`. Docker Compose maps `127.0.0.1:${PORT:-3000}:3000`.
- **No LLM in money math**: Deterministic TypeScript code performs all arithmetic and row parsing.
- **Explicit redaction preview**: Account numbers, card numbers, emails, and personal names are masked before any optional LLM format-discovery call, and the exact redacted payload is shown to the user before sending.
- **Git-ignored runtime data**: `data/`, `.env`, `.env.*`, `*.sqlite`, and `*.db` are excluded from git and Docker build contexts.

---

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening an issue or pull request:

- **All tests, lint, and builds must pass**: `pnpm test`, `pnpm lint`, and `pnpm build`.
- **Keep money math deterministic & tested**: Add or update known-answer tests in `docs/TEST_CASES.md` before changing engine/tax logic.
- **No hardcoded tax constants**: Verified brackets, limits, and credits belong in `tax-data/<year>/` with official sources and `verifiedOn` dates.
- **Synthetic data only**: Never commit personal financial data, `data/`, `.env`, or `*.sqlite`.

---

## License

[MIT](./LICENSE)
