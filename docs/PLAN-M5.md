# Milestone 5 Plan — Storage, API & UI

1. **Workspace Scaffold**: Update `vitest.workspace.ts` (`packages/*`, `apps/*`), add root `dev` script (`scripts/dev.mjs`), and scaffold `packages/db` (`@tamarack/db`) and `apps/web` (`@tamarack/web`).
2. **Dependencies**: Install `better-sqlite3`, `fastify`, `@fastify/static`, `react`, `react-dom`, `vite`, `@vitejs/plugin-react`, `recharts`, and `@types/*` (`node`, `better-sqlite3`, `react`, `react-dom`).
3. **`@tamarack/db`**:
   - SQLite path from `DATA_DIR ?? "./data"` (`tamarack.sqlite`), explicit `schema_migrations`, `plans` and `scenarios` tables, Zod validation via `PlanSchema`/`ScenarioSchema`, repository CRUD, and temp-dir/in-memory unit tests.
4. **Fastify API (`apps/web/src/server/`)**:
   - Bind `HOST ?? "127.0.0.1"` / `PORT ?? 3000`; Zod request validation; CRUD endpoints for plans & scenarios, `/api/health`, `/api/plans/:id/project`, `/api/plans/:id/compare`, static serving in production, and `inject()` tests.
5. **React + Vite UI (`apps/web/src/client/`)**:
   - Plan Editor, Projection View (nominal/real toggle, Recharts charts, year table, warnings), Scenario Comparison / Rent-vs-Buy View, plus tax-data status/version badges and non-advice disclaimer.
6. **Verify & Commit**: Verify `pnpm test`, `pnpm lint`, `pnpm build`, and `pnpm dev` startup; commit in Conventional Commits.
