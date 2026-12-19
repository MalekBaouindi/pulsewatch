<div align="center">

<img src="apps/web/public/favicon.svg" width="72" alt="PulseWatch logo" />

# PulseWatch

**Know before your users do.**
An open-source, self-hostable uptime monitor with beautiful public status pages.

[![CI](https://github.com/MalekBaouindi/pulsewatch/actions/workflows/ci.yml/badge.svg)](https://github.com/MalekBaouindi/pulsewatch/actions/workflows/ci.yml)
[![Security](https://github.com/MalekBaouindi/pulsewatch/actions/workflows/security.yml/badge.svg)](https://github.com/MalekBaouindi/pulsewatch/actions/workflows/security.yml)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178c6?logo=typescript&logoColor=white)
![React](https://img.shields.io/badge/React-18-61dafb?logo=react&logoColor=black)
![Fastify](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169e1?logo=postgresql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-ready-2496ed?logo=docker&logoColor=white)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

**[Live demo](https://malekbaouindi.github.io/pulsewatch/)** (sample data, runs entirely in your browser:
sign in with any email and password, or open the [public status page](https://malekbaouindi.github.io/pulsewatch/s/demo))

<br />

<img src="docs/screenshots/landing-dark.png" alt="PulseWatch landing page" width="860" />

</div>

---

## What it does

Add the websites and APIs you care about. PulseWatch checks them on a schedule, keeps 90 days of history,
opens an incident when something breaks, and gives you a clean public status page to share with your users.
Anyone can sign up and use it, and you can run the whole stack yourself with one command.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/dashboard-dark.png" alt="Dashboard" /><br /><sub><b>Dashboard.</b> Live status, uptime, response time and sparklines, auto-refreshing.</sub></td>
    <td width="50%"><img src="docs/screenshots/monitor-dark.png" alt="Monitor detail" /><br /><sub><b>Monitor detail.</b> Response-time chart with outage regions, 90-day uptime strip, incidents.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/screenshots/status-page-dark.png" alt="Status page editor" /><br /><sub><b>Status page editor.</b> Pick monitors, set a slug, see the live preview.</sub></td>
    <td width="50%"><img src="docs/screenshots/public-page-dark.png" alt="Public status page" /><br /><sub><b>Public status page.</b> No sign-in needed, fast, shareable at <code>/s/&lt;slug&gt;</code>.</sub></td>
  </tr>
</table>

<details>
<summary>Light theme and mobile</summary>
<br />
<img src="docs/screenshots/dashboard-light.png" alt="Dashboard in the light theme" width="640" />
<img src="docs/screenshots/dashboard-mobile-dark.png" alt="Dashboard on a phone" width="220" />
</details>

## Features

- **Monitoring.** HTTP/HTTPS checks every 1, 5, 10 or 30 minutes with a 10 s timeout, response-time tracking
  and clear failure reasons (timeout, DNS, TLS, connection refused, bad status).
- **Incidents.** Two consecutive failures open an incident, the first success closes it, with durations.
- **History.** Response-time charts for 24 h, 7 d and 30 d, plus a 90-day daily uptime strip per monitor.
- **Public status pages.** One per account, with a custom slug, title and description, a live overall
  banner and the monitors you choose. Monitor URLs are never exposed.
- **Polished UI.** Dark and light themes, keyboard accessible, WCAG AA contrast, responsive from 360 px,
  skeleton loaders, toasts, reduced-motion support. Hand-written SVG charts, no chart library.
- **Observable.** Prometheus metrics from the API and the worker, a ready-made Grafana dashboard, structured
  JSON logs and a health endpoint.
- **Secure by default.** SSRF-safe outbound checks, Argon2id, httpOnly sessions, rate limits, strict
  security headers. See [SECURITY.md](SECURITY.md).

## Quick start

You need Docker with Compose.

```bash
git clone https://github.com/MalekBaouindi/pulsewatch.git
cd pulsewatch
cp .env.example .env
# put a long random value in JWT_SECRET, for example: openssl rand -hex 32
docker compose up -d --build
```

Open <http://localhost:8080>, create an account and add your first monitor.

Want a ready-made public page to look at? Seed one with a few well-known sites:

```bash
BASE_URL=http://localhost:8080 ./scripts/seed-demo.sh   # then open /s/demo
```

Add Prometheus and Grafana (Grafana on <http://localhost:3001>, Prometheus on <http://localhost:9090>):

```bash
docker compose --profile monitoring up -d
```

Verify the whole stack end to end (needs `curl` and `jq`):

```bash
BASE_URL=http://localhost:8080 ./scripts/smoke.sh
```

## Architecture

```mermaid
flowchart LR
  user([Visitor / user]) --> web["web<br/>React SPA on nginx"]
  web -->|/api| api["api<br/>Fastify + Zod"]
  api --> db[(PostgreSQL)]
  worker["worker<br/>scheduler + checker"] --> db
  worker -->|"SSRF-safe HTTP checks"| internet((Monitored sites))
  prom[Prometheus] -.->|scrape /metrics| api
  prom -.->|scrape /metrics| worker
  graf[Grafana] -.-> prom
```

- **web.** A Vite + React + TypeScript single-page app served by non-root nginx, which also proxies `/api`.
- **api.** Fastify 5 with Zod validation. It handles auth, monitors, history and status pages.
- **worker.** A separate process that claims due monitors with `SELECT ... FOR UPDATE SKIP LOCKED`, so you
  can run several workers safely. It records checks, maintains daily aggregates, opens and closes
  incidents, and prunes old data (raw checks after 30 days, daily stats after 90).
- **PostgreSQL.** Plain SQL migrations applied at start-up.

## Tech stack

| Layer | Choices |
| --- | --- |
| Front end | React 18, TypeScript, Vite, React Router, TanStack Query, hand-written CSS and SVG |
| Back end | Node 22, Fastify 5, Zod, `pg`, Argon2id, pino, prom-client |
| Data | PostgreSQL 16 |
| Quality | Vitest, Testing Library, an OpenAPI contract test suite, ESLint, over 500 tests |
| DevOps | Docker (multi-stage, non-root), Docker Compose, GitHub Actions, Prometheus, Grafana |
| Security | CodeQL, Trivy (filesystem and images), gitleaks, Dependabot |

## Development

```bash
# 1. a database
docker run -d --name pulsewatch-dev-db -e POSTGRES_USER=pulsewatch -e POSTGRES_PASSWORD=pulsewatch \
  -e POSTGRES_DB=pulsewatch -p 5432:5432 postgres:16-alpine

# 2. the API and the worker (two terminals)
cd apps/api && npm install && cp .env.example .env   # export the variables from .env
npm run dev
npm run dev:worker

# 3. the web app, proxying /api to localhost:3000
cd apps/web && npm install && npm run dev
```

No back end handy? The UI has a mock mode with realistic sample data: `cd apps/web && npm run dev:mock`.
The [live demo](https://malekbaouindi.github.io/pulsewatch/) is that mock build, published with
`BASE_PATH=/pulsewatch/ npm run build:mock`.

Tests: `npm test` inside `apps/api` or `apps/web`. The API integration tests start their own throwaway
PostgreSQL, so no database setup is needed.

### Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | none | PostgreSQL connection string (required) |
| `JWT_SECRET` | none | Session signing key, 32+ characters (required) |
| `COOKIE_SECURE` | true in production | Set to true when served over HTTPS |
| `TRUST_PROXY` | false | Set to true behind a reverse proxy so rate limits see real client IPs |
| `WORKER_CONCURRENCY` | 10 | Parallel checks per worker |
| `ALLOW_PRIVATE_TARGETS` | false | Disables the SSRF guard. Tests and local development only |

All variables are in [`apps/api/.env.example`](apps/api/.env.example).

## Built spec-first

The project was designed before it was coded, following GitHub's
[Spec Kit](https://github.com/github/spec-kit) layout: a [constitution](.specify/memory/constitution.md),
a [feature spec](specs/001-pulsewatch/spec.md), a [plan](specs/001-pulsewatch/plan.md), a
[data model](specs/001-pulsewatch/data-model.md), [tasks](specs/001-pulsewatch/tasks.md) and an
[OpenAPI contract](specs/001-pulsewatch/contracts/openapi.yaml). The back end and the front end were built
in parallel against that contract, and a contract test suite checks every API response against it.

## Roadmap

- Alerts by email, webhook and Slack
- Multiple status pages and custom domains
- TCP, ping and keyword checks
- Teams and shared monitors

## License

[MIT](LICENSE) © Malek Baouindi
