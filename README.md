# ModelDoctor

Troubleshoot model-serving APIs, check answer quality and review performance results from the independent InferRun Benchmark Runner.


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

## Deploy

Single-container deploy:

```bash
docker build -t modeldoctor .
docker run -d \
  -e DATABASE_URL=postgresql://user:pass@host:5432/modeldoctor \
  -e JWT_ACCESS_SECRET=$(openssl rand -base64 48) \
  -e CORS_ORIGINS=https://your.domain \
  -e NODE_ENV=production \
  -p 3001:3001 \
  --name modeldoctor modeldoctor
```

The container runs `prisma migrate deploy` on boot, then serves:

- `/api/*` from NestJS
- everything else from the Vite-built `apps/web/dist` (SPA fallback)

Health check: `GET /api/health` returns 200 with `{"status":"ok","info":{"database":{"status":"up"}},...}` if Postgres is reachable, 503 otherwise (Terminus + Prisma liveness probe).

## Environment variables

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `NODE_ENV` | No | `development` | Logging format, CORS strictness, cookie `secure`/`sameSite` flags |
| `PORT` | No | `3001` | API listener |
| `LOG_LEVEL` | No | `info` | pino log level |
| `CORS_ORIGINS` | No | `http://localhost:5173` | Comma-separated allowlist |
| `DATABASE_URL` | **Yes** (non-test) | — | Postgres connection string |
| `JWT_ACCESS_SECRET` | **Yes** (non-test) | — | Min 32 chars; rotate by restart (invalidates all active access tokens) |
| `JWT_ACCESS_EXPIRES_IN` | No | `15m` | jsonwebtoken-style duration for access tokens |
| `JWT_REFRESH_EXPIRES_DAYS` | No | `7` | Refresh-token TTL (also the `md_refresh` cookie's Max-Age) |
| `DISABLE_FIRST_USER_ADMIN` | No | `false` | When `true`, the first user registered is NOT auto-promoted to the `admin` role |
| `BENCHMARK_DRIVER` | No | `subprocess` | `subprocess` (local guidellm) or `k8s` (creates a `batch/v1/Job`) |
| `CONNECTION_API_KEY_ENCRYPTION_KEY` | **Yes** (non-test) | — | 32-byte AES-256 key, base64-encoded — encrypts user-supplied connection API keys at rest. Also used by the LLM judge provider (`llm_judge_providers.api_key_cipher`). |

In `NODE_ENV=test`, both `DATABASE_URL` and `JWT_ACCESS_SECRET` become optional so unit tests can boot `AppModule` without a real database. The e2e suite sets both itself via `vitest.e2e.config.mts` + testcontainers. Other **Yes** (non-test) keys follow the same rule.

## Performance results

Run [InferRun Benchmark Runner](https://github.com/InferRun/benchmark-runner) independently.
Sign in and open **Results** (/results) to import result.zip or a comparison ZIP (up to 16 MiB).
The platform validates and stores each nested result in PostgreSQL, deduplicated by owner and SHA-256.
The latest 100 results include per-point metrics and gate outcomes. Download the original individual ZIP for HTML, CSV and JUnit evidence.
The comparison wrapper itself is not retained.

CI can POST a multipart file field named file to /api/inferrun/archives/import with a Bearer token.
ModelDoctor has no performance scheduler, execution credentials or Kubernetes job permissions.
Upgrading permanently removes embedded performance runs, templates, baselines, comparisons and related settings.
Stop any running legacy jobs before upgrading. External buckets and volumes are outside this migration.

## Repo layout

```
modeldoctor/
├── apps/
│   ├── web/                # React + Vite + TS frontend (@modeldoctor/web)
│   └── api/                # NestJS 10 backend (@modeldoctor/api): auth, debug-proxy, e2e-test, health
├── packages/
│   └── contracts/          # Shared Zod schemas (@modeldoctor/contracts): auth, health, debug-proxy, errors, ...
├── .github/workflows/      # CI: type-check, lint, test, e2e (with postgres service), docker build
├── docs/superpowers/       # Specs and implementation plans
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

## Optional task dispatch

Open **Runner results → Task dispatch**. Register a runner, copy its one-time token to the execution host and start the independent Runner's `ci/pull.py` with a local plan map. Use HTTPS or an SSH tunnel. This feature needs the PostgreSQL migration shipped with the API. It needs no shared disk, Docker socket, cluster token or message broker on the platform.

An online runner advertises local plan names. Select one to queue a task. A queued task can be cancelled. A runner can hold one active task, renewed every 20 seconds. If the 120-second lease expires, the result is rejected and the task will not be automatically rerun. Check the execution host before submitting a replacement. Revocation invalidates the runner token and cancels outstanding tasks on the platform. Stop live containers separately on the host.

Archived means that a verified ZIP was received. Read the result code separately (0 success, 10 gate failure, 20 measurement error, 30 input or environment error). If delivery fails, import the local ZIP on the Results page. Manual imports do not change expired task status. Hosts without an agent can continue to run standalone tests and import their results.

### HTTP contract

Under `/api/inferrun`, use a user JWT for `POST runners` (name), `GET dispatch`, `POST tasks` (runnerId, plan), `DELETE tasks/:id` (queued only) and `DELETE runners/:id`. A separate opaque runner bearer token only authorizes these agent calls:

- `POST agent/poll` accepts a JSON object with a plans array. It both announces availability and claims work. The response has a nullable task containing id, plan and lease.
- `POST agent/:id/heartbeat` renews the active lease. `POST agent/:id/fail` records execution failure without evidence.
- `POST agent/:id/result` takes the native ZIP as the multipart file field. Repeating the same payload for the same task returns the existing receipt.

All three task-specific calls require the X-Run-Lease header. Keep bearer tokens and leases out of logs. Plan names and execution host identifiers should be non-sensitive aliases. The platform verifies archive consistency but cannot attest how the remote host executed the plan.
