# syntax=docker/dockerfile:1
# =============================================================================
# OSIRIS web (Next.js) — multi-stage build.
# Build context: solution/  (so the shared contracts/ can be bundled)
#   docker build -f apps/web/Dockerfile .
# No secrets are copied or baked in: configuration comes from the environment
# at runtime (docker-compose.yml).
# =============================================================================
ARG NODE_IMAGE=node:26-alpine@sha256:5f34ae846dc28d3666d2929d94301a3cf79ca946c36f467525ee869dfb171e33

# --- 1. Dependencies (cached while package-lock.json is unchanged) -----------
FROM ${NODE_IMAGE} AS deps
WORKDIR /app/apps/web
COPY apps/web/package.json apps/web/package-lock.json ./
RUN npm ci --no-audit --no-fund

# --- 2. Build -----------------------------------------------------------------
FROM ${NODE_IMAGE} AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
# Shared API contracts: imported by the server code and bundled at build time.
COPY contracts/schemas ./contracts/schemas
COPY --from=deps /app/apps/web/node_modules ./apps/web/node_modules
COPY apps/web ./apps/web
WORKDIR /app/apps/web
RUN npm run contracts:check && npm run build

# --- 3. Runtime: standalone server, non-root, read-only files -----------------
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build /app/apps/web/.next/standalone ./
COPY --from=build /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build /app/apps/web/public ./apps/web/public
USER node
EXPOSE 8000
CMD ["node", "apps/web/server.js"]
