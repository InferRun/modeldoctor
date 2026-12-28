# ModelDoctor

Troubleshooting toolkit for model-serving APIs.

## Private deployment

From the extracted release installer, run `./install.sh --mode docker` and open
[http://localhost:3001](http://localhost:3001). Register the first administrator
before exposing the service. The default Compose deployment uses PostgreSQL,
local report volumes and independent Runner workers. No Kubernetes cluster or
Docker socket mount is needed. A source checkout builds the images locally.

For Kubernetes, run `./install.sh --mode k8s --context <context>` from the release
installer. See the [installation and recovery guide](deploy/compose/README.md)
for offline packaging, storage options, upgrades and limitations.

## Prerequisites

- Node.js **≥ 20**
- pnpm **10** (`corepack enable && corepack prepare pnpm@10 --activate`, or `npm install -g pnpm@10`)
- Docker (for the e2e test suite, which uses testcontainers, and for the production container build)
- Postgres 16 locally (Homebrew `postgresql@18` works; any ≥14 is fine) — see [Start Postgres](#start-postgres-local-dev)
- Vegeta for Load Test (`brew install vegeta` on macOS, or releases at <https://github.com/tsenart/vegeta/releases>)

## Install

```bash
pnpm install
```

## Start Postgres (local dev)

ModelDoctor's backend persists load-test runs and users to Postgres from Phase 4 onward. The backend expects a database reachable at the `DATABASE_URL` you set in `.env` — the default value points at a locally-running Postgres on `localhost:5432`.

Pick whichever local Postgres suits your machine (Homebrew service, native install, docker run, etc.) and provision the role + database once:

```bash
# Example: from any psql session with superuser rights
CREATE ROLE modeldoctor WITH LOGIN PASSWORD 'modeldoctor' CREATEDB;
CREATE DATABASE modeldoctor OWNER modeldoctor;
```

Then apply the Prisma schema:

```bash
DATABASE_URL=postgresql://modeldoctor:modeldoctor@localhost:5432/modeldoctor \
  pnpm -F @modeldoctor/api db:migrate:deploy
```

For everyday `pnpm dev`, copy `apps/api/.env.example` to `apps/api/.env` so NestJS + Prisma CLI both pick up `DATABASE_URL` automatically (`.env` is gitignored). Per-app `.env` follows Vite/Next.js/Turborepo convention; tools auto-discover from cwd, no path-resolve gymnastics.

Running e2e tests (`pnpm test:e2e`) spins up throwaway Postgres containers via testcontainers and does not touch your local database.

## Develop

```bash
pnpm dev
```

Vite serves the frontend on <http://localhost:5173>. NestJS serves the API on <http://localhost:3001>. Vite proxies `/api/*` through to NestJS.

### Running multiple worktrees in parallel

Each worktree has its own `node_modules` and can run `pnpm dev` independently **as long as the ports differ**. Override via env:

```bash
# worktree A (defaults)
pnpm dev

# worktree B (in another shell)
VITE_PORT=5174 API_PORT=3002 pnpm dev
```

`strictPort: true` in Vite and an explicit port in Nest's `main.ts` mean a wrong setting fails loudly instead of auto-falling-back.

## Production build

```bash
pnpm build
pnpm start
```

`pnpm build` compiles `@modeldoctor/contracts` (`tsc`), then `apps/web` (Vite → `apps/web/dist/`), then `apps/api` (Nest → `apps/api/dist/`). `pnpm start` runs the compiled API (`node apps/api/dist/main.js`); in production (`NODE_ENV=production`) it also serves `apps/web/dist` as an SPA fallback via `ServeStaticModule`, so the single process covers both `/api/*` and the web UI.

## Deployment configuration

The [API environment schema](apps/api/src/config/env.schema.ts) validates the
selected driver. Compose generates persistent secrets and runs migrations and
seed before the API starts. The [Helm chart](deploy/charts/modeldoctor/README.md)
uses init containers for those steps. Starting the application image directly
requires provisioning these dependencies separately.

For local development with Kubernetes, see [k3d setup](deploy/k8s/README.md).
The API defaults to the Kubernetes driver.

## Repo layout

```
modeldoctor/
├── apps/
│   ├── web/                # React + Vite + TS frontend (@modeldoctor/web)
│   └── api/                # NestJS 10 backend (@modeldoctor/api): auth, load-test, debug-proxy, e2e-test, health
├── packages/
│   └── contracts/          # Shared Zod schemas (@modeldoctor/contracts): auth, health, load-test, debug-proxy, errors, ...
├── .github/workflows/      # CI: type-check, lint, test, e2e (with postgres service), docker build
├── docs/superpowers/       # Specs and implementation plans
├── tmp/                    # Runtime artifacts (Vegeta request.txt)
├── Dockerfile              # Multi-stage (deps → build → runtime, node:20-alpine, pnpm@10)
├── .dockerignore
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── package.json            # Workspace coordinator
```

## Scripts

| Command | Purpose |
|---------|---------|
| `pnpm dev` | Run Vite + NestJS together |
| `pnpm build` | Build contracts, web, and api |
| `pnpm start` | Run compiled NestJS (`node apps/api/dist/main.js`) |
| `pnpm lint` | Biome lint across all packages |
| `pnpm format` | Biome format across all packages |
| `pnpm type-check` | `tsc --noEmit` across all packages |
| `pnpm test` | Vitest across all packages |
| `pnpm test:e2e` | NestJS e2e suite (supertest + testcontainers Postgres; needs Docker running) |

Before a PR lands, all three must pass:

```bash
pnpm type-check
pnpm lint
pnpm test
```

Conventions and the full debt list live in [`docs/project-standards.md`](docs/project-standards.md).

## License

MIT
