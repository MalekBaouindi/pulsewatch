# Implementation Plan: PulseWatch

## Technical context
- **Language**: TypeScript everywhere (Node 22+).
- **API**: Fastify 5, Zod validation, `pg` (PostgreSQL 16), `@node-rs/argon2` for hashing, JWT in httpOnly
  cookie, `@fastify/rate-limit`, `prom-client`, pino logs. Tests with Vitest.
- **Worker**: same codebase, separate entry point (`src/worker.ts`), uses `SELECT ... FOR UPDATE SKIP LOCKED`
  to claim due monitors so several workers can run safely.
- **Web**: Vite + React 18 + TypeScript, React Router, TanStack Query, hand-written CSS with design tokens
  (no UI kit), small inline-SVG charts (no chart library). Tests with Vitest + Testing Library.
- **Infra**: Dockerfiles (multi-stage, non-root), docker-compose (postgres, api, worker, web/nginx,
  prometheus, grafana), GitHub Actions, Dependabot.
- **Layout**: npm workspaces monorepo.

## Constitution check
Security (SSRF guard, argon2, rate limit), observability (/metrics, JSON logs), contract first (openapi),
tests, containers, accessible UI: all addressed below.

## Project structure
```
pulsewatch/
  apps/
    api/        Fastify API + worker (src/server.ts, src/worker.ts)
    web/        Vite React front end
  deploy/       prometheus.yml, grafana provisioning + dashboard
  .github/      workflows, dependabot
  specs/001-pulsewatch/   spec, plan, tasks, contracts/openapi.yaml, data-model.md
  docker-compose.yml, README.md, LICENSE
```
Ownership for parallel work: `apps/api/**` (back-end agent), `apps/web/**` (front-end agent). Everything else
(infra, CI, docs) is owned by the lead. The only shared file is the contract.

## Data model
See `data-model.md`.

## Key decisions
1. **Postgres, not SQLite**: concurrent workers, real migrations, closer to production practice.
2. **No chart library**: SVG sparkline/area chart written by hand keeps the bundle tiny and the look custom.
3. **One status page per user** keeps v1 small; table design allows more later.
4. **Daily aggregates table** keeps 90-day strips cheap and lets raw checks be pruned at 30 days.
5. **SSRF guard** resolves DNS itself, rejects non-public IPs, then connects to the resolved IP with the
   original Host/SNI; redirects are followed manually (max 3) and re-validated.

## Run configuration (env)
`DATABASE_URL`, `JWT_SECRET` (required, 32+ chars), `PORT` (default 3000), `NODE_ENV`, `CORS_ORIGIN` (dev),
`COOKIE_SECURE` (default true in production), `WORKER_CONCURRENCY` (default 10), `ALLOW_PRIVATE_TARGETS`
(default false, true only for tests/dev).

## Dev ports
API 3000, web dev server 5173 (proxies `/api` to 3000), Postgres 5432, Prometheus 9090, Grafana 3001.
