# syntax=docker/dockerfile:1.7

# ---------- Stage 1: install all deps ----------
FROM node:20-alpine AS deps
WORKDIR /repo

RUN corepack enable && corepack prepare pnpm@10.5.2 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json biome.json ./
COPY apps/web/package.json ./apps/web/
COPY apps/api/package.json ./apps/api/
COPY packages/contracts/package.json ./packages/contracts/
COPY packages/insights-scoring/package.json ./packages/insights-scoring/
COPY packages/tool-adapters/package.json ./packages/tool-adapters/

RUN pnpm install --frozen-lockfile

# ---------- Stage 2: build ----------
FROM deps AS build
COPY . .
RUN pnpm -F @modeldoctor/api exec prisma generate && pnpm build

# Reuse the exact lockfile and pnpm store from deps for the target architecture.
# Keep only production dependencies and generated artifacts in the runtime.
FROM deps AS production
COPY apps/api/prisma ./apps/api/prisma
RUN CI=true pnpm install --prod --offline --frozen-lockfile && \
    pnpm -F @modeldoctor/api exec prisma generate

FROM node:20-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN addgroup -S app && adduser -S app -G app
COPY --from=production /repo/ ./
COPY --from=build /repo/apps/api/dist ./apps/api/dist
COPY --from=build /repo/apps/web/dist ./apps/web/dist
COPY --from=build /repo/packages/contracts/dist ./packages/contracts/dist
COPY --from=build /repo/packages/insights-scoring/dist ./packages/insights-scoring/dist
COPY --from=build /repo/packages/tool-adapters/dist ./packages/tool-adapters/dist

USER app
EXPOSE 3001
ENV PORT=3001

# Migrations are NOT run here: the Helm chart runs them as an initContainer on the api
# Deployment (deploy/charts/modeldoctor/templates/api/deployment.yaml) — a Helm hook Job
# was tried and rejected (pre-install runs before the chart's own Secret/Postgres exist;
# post-install deadlocks against `helm install --wait`), so a failed migration surfaces
# as the Pod stuck in `Init:...` instead of a failed hook Job.
#
# Deploying without Helm? Run this inside the container before starting it:
#   cd /app/apps/api \
#     && node_modules/.bin/prisma migrate deploy \
#     && node_modules/.bin/tsx prisma/seed.ts
# Call the binaries directly: `pnpm ... exec` fails as the non-root `app` user because
# Corepack tries to reinstall pnpm into a root-owned node_modules, and `prisma db seed`
# forks a shell where node_modules/.bin is not on PATH.
CMD ["node", "apps/api/dist/main.js"]
