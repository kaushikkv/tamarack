# Multi-stage Dockerfile for Tamarack (Node 22, pnpm workspaces)
FROM node:22-slim AS builder

ENV PNPM_HOME="/pnpm"
ENV PATH="$PNPM_HOME:$PATH"

RUN apt-get update && apt-get install -y --no-install-recommends \
  python3 \
  make \
  g++ \
  && rm -rf /var/lib/apt/lists/*

RUN corepack enable

WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/engine/package.json packages/engine/
COPY packages/tax-data/package.json packages/tax-data/
COPY packages/importers/package.json packages/importers/
COPY packages/db/package.json packages/db/
COPY apps/web/package.json apps/web/

RUN pnpm install --frozen-lockfile

COPY packages/ packages/
COPY apps/ apps/
COPY tax-data/ tax-data/

RUN pnpm build
RUN CI=true pnpm prune --prod

FROM node:22-slim AS runtime

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=3000
ENV DATA_DIR=/app/data
ENV TAX_DATA_DIR=/app/tax-data

WORKDIR /app

COPY --from=builder --chown=node:node /app/package.json /app/pnpm-workspace.yaml ./
COPY --from=builder --chown=node:node /app/node_modules ./node_modules
COPY --from=builder --chown=node:node /app/packages/engine/package.json ./packages/engine/
COPY --from=builder --chown=node:node /app/packages/engine/dist ./packages/engine/dist
COPY --from=builder --chown=node:node /app/packages/engine/node_modules ./packages/engine/node_modules
COPY --from=builder --chown=node:node /app/packages/tax-data/package.json ./packages/tax-data/
COPY --from=builder --chown=node:node /app/packages/tax-data/dist ./packages/tax-data/dist
COPY --from=builder --chown=node:node /app/packages/tax-data/node_modules ./packages/tax-data/node_modules
COPY --from=builder --chown=node:node /app/packages/importers/package.json ./packages/importers/
COPY --from=builder --chown=node:node /app/packages/importers/dist ./packages/importers/dist
COPY --from=builder --chown=node:node /app/packages/importers/node_modules ./packages/importers/node_modules
COPY --from=builder --chown=node:node /app/packages/db/package.json ./packages/db/
COPY --from=builder --chown=node:node /app/packages/db/dist ./packages/db/dist
COPY --from=builder --chown=node:node /app/packages/db/node_modules ./packages/db/node_modules
COPY --from=builder --chown=node:node /app/apps/web/package.json ./apps/web/
COPY --from=builder --chown=node:node /app/apps/web/dist ./apps/web/dist
COPY --from=builder --chown=node:node /app/apps/web/node_modules ./apps/web/node_modules
COPY --from=builder --chown=node:node /app/tax-data ./tax-data

RUN mkdir -p /app/data && chown -R node:node /app/data

USER node

EXPOSE 3000

CMD ["node", "apps/web/dist/server/index.js"]
