# syntax=docker/dockerfile:1
# Kyma indexer: REST + WebSocket API (api.kyma.fun), state in INDEXER_DATA_DIR (a Railway volume) or Postgres.
# Build context: the repo root (Railway builder DOCKERFILE, dockerfilePath apps/indexer/Dockerfile).
# Runs the TypeScript sources with tsx, like `pnpm --filter @kyma/indexer start`, without the pnpm wrapper process.

ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS deps
RUN npm install -g pnpm@12.14.0 --no-fund --no-audit
WORKDIR /app
# every workspace manifest so the frozen lockfile matches, then only @kyma/indexer and its packages (tsx included)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json apps/web/
COPY apps/indexer/package.json apps/indexer/
COPY apps/keeper/package.json apps/keeper/
COPY packages/core/package.json packages/core/
COPY packages/sdk/package.json packages/sdk/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile --filter "@kyma/indexer..."
COPY tsconfig.base.json ./
COPY packages/core packages/core
COPY packages/sdk packages/sdk
COPY apps/indexer apps/indexer

FROM ${NODE_IMAGE} AS run
ENV NODE_ENV=production \
    PORT=8787 \
    INDEXER_DATA_DIR=/data
WORKDIR /app
COPY --from=deps --chown=node:node /app ./
# without a mounted volume the state still has a writable home (on Railway the volume is mounted at /data, as root:
# set RAILWAY_RUN_UID=0 on the service, see docs/deploy-railway.md)
RUN mkdir -p /data && chown node:node /data
WORKDIR /app/apps/indexer
USER node
EXPOSE 8787
CMD ["node", "--import", "tsx", "src/index.ts"]
