# PulseWatch Constitution

## Core Principles

### I. Security by default
Every feature ships with its threat model considered. Outbound checks must be SSRF-safe (no private,
loopback, link-local or metadata addresses, re-validated after DNS resolution and on every redirect).
Passwords are hashed with a memory-hard algorithm, sessions use httpOnly SameSite cookies, all inputs are
validated at the boundary, and auth/check endpoints are rate limited. No secret ever lives in the repo.

### II. Observable by design
The service monitors others, so it must be monitorable itself: structured JSON logs, a Prometheus
`/metrics` endpoint, and a `/api/health` endpoint that reports database reachability.

### III. Contract first
The HTTP API is described in `specs/001-pulsewatch/contracts/openapi.yaml`. Back end and front end are
built against that file. A change to behaviour starts with a change to the contract.

### IV. Tested where it matters
Pure logic (status computation, uptime aggregation, URL safety) has unit tests. API routes have
integration tests. CI must be green before anything merges.

### V. Simple to run, simple to ship
`docker compose up` gives a working stack. Containers run as non-root, images are small and scanned in CI,
configuration comes from environment variables, and the same images deploy anywhere.

### VI. Accessible, fast, pleasant UI
Dark and light themes, keyboard navigable, WCAG AA contrast, `prefers-reduced-motion` respected, usable on a
phone. The public status page loads fast and works without sign-in.

## Governance
This constitution wins over convenience. Deviations are written down in the plan with a reason.

**Version**: 1.0.0 | **Ratified**: 2026-12-19
