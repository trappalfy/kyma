# syntax=docker/dockerfile:1
# Kyma web: Next.js standalone server.
# Build context: the repo root (Railway builder DOCKERFILE, dockerfilePath apps/web/Dockerfile).
# NEXT_PUBLIC_* values are inlined at build time, so they come in as build args (Railway passes service variables
# as build args for every ARG declared here). Server-only variables (GEO_*, GEOIP_DB_PATH) are read at runtime.

ARG NODE_IMAGE=node:22-bookworm-slim

FROM ${NODE_IMAGE} AS build
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm install -g pnpm@12.14.0 --no-fund --no-audit
WORKDIR /app

# 1. dependencies: every workspace manifest so the frozen lockfile matches, then only @kyma/web and its packages
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY apps/web/package.json apps/web/
COPY apps/indexer/package.json apps/indexer/
COPY apps/keeper/package.json apps/keeper/
COPY packages/core/package.json packages/core/
COPY packages/sdk/package.json packages/sdk/
COPY packages/ui/package.json packages/ui/
RUN pnpm install --frozen-lockfile --filter "@kyma/web..."

# 2. sources
COPY tsconfig.base.json ./
COPY packages packages
COPY apps/web apps/web

# 3. region database (DB-IP Country Lite, CC BY 4.0). A failed download must not fail the build: the region check
#    then lets everyone in and logs it, see apps/web/lib/geo.ts.
RUN mkdir -p apps/web/geo && node apps/web/scripts/fetch-geoip.mjs apps/web/geo/country.mmdb --force --optional

# 4. build. Unset NEXT_PUBLIC_* args that arrive empty, so the code defaults in lib/env.ts apply instead of "".
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_APP_LIVE
ARG NEXT_PUBLIC_X_URL
ARG NEXT_PUBLIC_TOKEN_TICKER
ARG NEXT_PUBLIC_TOKEN_CA
ARG NEXT_PUBLIC_TOKEN_URL
ARG NEXT_PUBLIC_API_URL
ARG NEXT_PUBLIC_WS_URL
ARG NEXT_PUBLIC_PRIVY_APP_ID
ARG NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID
ARG NEXT_PUBLIC_RELAY_API
ARG NEXT_PUBLIC_HL_INFO_URL
ARG NEXT_PUBLIC_HYPEREVM_RPC_URL
ARG NEXT_PUBLIC_ELYSIUM_RPC_URL
ARG NEXT_PUBLIC_ELYSIUM_EXPLORER_URL
ARG NEXT_PUBLIC_HL_EXPLORER_URL
ARG NEXT_PUBLIC_VAULT_ADDRESS
ARG NEXT_PUBLIC_REGISTRY_ADDRESS
ARG NEXT_PUBLIC_STREAKS_ADDRESS
ARG NEXT_PUBLIC_MARKET_ADDRESS
RUN set -e; \
    for v in $(env | grep -E '^NEXT_PUBLIC_[A-Z0-9_]*=$' | cut -d= -f1); do unset "$v"; done; \
    NEXT_STANDALONE=1 NODE_ENV=production pnpm --filter @kyma/web build

# 5. runtime: only the standalone server, its traced node_modules, static assets and the region database
FROM ${NODE_IMAGE} AS run
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000 \
    GEOIP_DB_PATH=/app/apps/web/geo/country.mmdb
WORKDIR /app
COPY --from=build --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=build --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=node:node /app/apps/web/public ./apps/web/public
COPY --from=build --chown=node:node /app/apps/web/geo ./apps/web/geo
USER node
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
