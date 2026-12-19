# Tasks: PulseWatch

`[P]` = can run in parallel. Owner: **BE** = apps/api, **FE** = apps/web, **LEAD** = infra, CI, docs.

## Phase 0: Foundations (LEAD)
- [x] T001 Constitution, spec, plan, data model, OpenAPI contract
- [ ] T002 Monorepo skeleton, root package.json workspaces, .gitignore, .editorconfig, LICENSE

## Phase 1: Back end (BE) [P with Phase 2]
- [ ] T010 Scaffold apps/api (Fastify, TS, Vitest, ESLint), env validation with Zod
- [ ] T011 SQL migrations (data-model.md) + tiny migration runner executed at start-up
- [ ] T012 Auth: register, login, logout, me; argon2; JWT cookie; rate limit
- [ ] T013 SSRF guard module `src/net/safe-fetch.ts` + unit tests (IPv4, IPv6, DNS rebinding, redirects)
- [ ] T014 Monitors CRUD with ownership checks, 20-per-account limit
- [ ] T015 Worker `src/worker.ts`: claim due monitors (SKIP LOCKED), check, store, daily_stats upsert,
  incidents open/close (2 consecutive failures), prune job
- [ ] T016 Read endpoints: checks series, daily strip, incidents
- [ ] T017 Status page PUT/GET and public endpoint
- [ ] T018 /metrics, /api/health, structured logs
- [ ] T019 Integration tests for routes (Postgres via DATABASE_URL_TEST or testcontainers-free setup)
- [ ] T020 apps/api/Dockerfile (multi-stage, non-root; same image runs server or worker)

## Phase 2: Front end (FE) [P with Phase 1]
- [ ] T030 Scaffold apps/web (Vite, React, TS, Router, TanStack Query), dev proxy to :3000
- [ ] T031 Design system: tokens, dark/light with system default + toggle, typography, components
- [ ] T032 Landing page, sign up, sign in
- [ ] T033 Dashboard: monitor cards with live status, uptime, sparkline, add-monitor dialog, empty state
- [ ] T034 Monitor detail: range switch chart (SVG), 90-day strip, incidents, edit/pause/delete
- [ ] T035 Status page editor with live preview
- [ ] T036 Public status page `/s/:slug` (no auth), overall banner, strips with tooltips
- [ ] T037 Loading skeletons, error states, toasts, keyboard and screen-reader support, mobile layout
- [ ] T038 Mock mode (`VITE_MOCK=1`) serving fixture data matching the contract so the UI runs without API
- [ ] T039 Component tests for the critical pieces; apps/web/Dockerfile (nginx, SPA fallback, `/api` proxy)

## Phase 3: Integration (LEAD)
- [ ] T040 docker-compose (postgres, api, worker, web, prometheus, grafana) + deploy/ configs
- [ ] T041 GitHub Actions: lint, test, build, CodeQL, Trivy (fs + images), gitleaks; Dependabot
- [ ] T042 End-to-end smoke test against the running stack
- [ ] T043 Shiny README with screenshots, architecture diagram, quick start; SECURITY.md
- [ ] T044 Push to GitHub, repo description + topics
