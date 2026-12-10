# syntax=docker/dockerfile:1
# Kyma keeper: a worker with no public port. Writes the daily registry and serves streak duties on HyperEVM.
# Build context: the repo root (Railway builder DOCKERFILE, dockerfilePath apps/keeper/Dockerfile).
# KEEPER_MODE defaults to dry (simulate only). Only the owner switches it to live, together with KEEPER_PRIVATE_KEY.
# Exactly one replica per KEEPER_SHARD: two keepers on the same shard would send the same calls.

ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS deps
RUN npm install -g pnpm@12.14.0 --no-fund --no-audit
WORKDIR /app
# every workspace manifest so the frozen lockfile matches, then only @kyma/keeper and its packages (tsx included)
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json apps/web/
COPY apps/indexer/package.json apps/indexer/
COPY apps/keeper/package.json apps/keeper/
COPY packages/core/package.json packages/core/
COPY packages/sdk/package.json packages/sdk/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile --filter "@kyma/keeper..."
COPY tsconfig.base.json ./
COPY packages/core packages/core
COPY packages/sdk packages/sdk
COPY apps/keeper apps/keeper

FROM ${NODE_IMAGE} AS run
ENV NODE_ENV=production \
    KEEPER_MODE=dry
WORKDIR /app
COPY --from=deps --chown=node:node /app ./
# plan files (one JSON per tick) go to the container disk; they are lost on redeploy, which is fine for a log
RUN mkdir -p /app/apps/keeper/plans && chown node:node /app/apps/keeper/plans
WORKDIR /app/apps/keeper
USER node
CMD ["node", "--import", "tsx", "src/index.ts"]
