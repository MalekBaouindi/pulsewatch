# Feature Specification: PulseWatch

**Feature Branch**: `001-pulsewatch`
**Created**: 2026-12-19
**Status**: Draft

## Summary
PulseWatch is a free, self-hostable uptime monitor. Anyone can sign up, add the websites or APIs they care
about, see their health in a live dashboard, and publish a clean public status page to share with their users.

## User Scenarios & Testing

### User Story 1 - Watch a website (Priority: P1)
A visitor creates an account, adds a URL, and within a minute sees whether it is up, how fast it answers,
and its uptime over time.

**Why this priority**: this is the whole product. Everything else builds on it.

**Independent Test**: register, add `https://example.com`, wait one interval, see status "up" with a response
time on the dashboard.

**Acceptance Scenarios**:
1. **Given** a signed-in user, **When** they add a valid public URL, **Then** the first check runs within one
   interval and the monitor shows a status, response time and last-checked time.
2. **Given** a monitor whose target returns 5xx, times out, or fails DNS/TLS, **Then** it shows "down" with the
   reason and an incident is opened.
3. **Given** a down monitor that recovers, **Then** the incident is closed with its duration.
4. **Given** a URL that points to a private or loopback address, **Then** creation is rejected with a clear
   message (SSRF protection).

### User Story 2 - Understand history (Priority: P1)
A user opens a monitor and sees a response-time chart (24 h, 7 d, 30 d), a 90-day daily uptime bar strip, and a
list of past incidents.

**Acceptance Scenarios**:
1. **Given** a monitor with history, **When** the user switches the range, **Then** the chart updates.
2. **Given** a day with downtime, **Then** its bar in the 90-day strip is coloured by severity and a tooltip
   shows date, uptime percentage and number of checks.

### User Story 3 - Share a public status page (Priority: P2)
A user chooses which monitors appear on their public page, sets a title, description and a slug, and shares
`/s/<slug>`. Visitors see overall status ("All systems operational", "Partial outage", "Major outage"),
each service with its 90-day bar strip, and recent incidents. No sign-in needed.

**Acceptance Scenarios**:
1. **Given** a published page, **When** anyone opens `/s/<slug>`, **Then** they see current status without auth.
2. **Given** an unpublished or unknown slug, **Then** the response is a 404 page.
3. **Given** a monitor not selected for the page, **Then** it never appears publicly.

### User Story 4 - Operate it (Priority: P3)
An operator runs the stack with one command, scrapes Prometheus metrics, and views a Grafana dashboard.

## Requirements

### Functional
- **FR-001**: Users register and sign in with email and password; sessions persist across reloads.
- **FR-002**: Users create, edit, pause, resume and delete monitors (name, URL, interval 1/5/10/30 minutes,
  timeout 10 s, expected status "2xx/3xx" by default).
- **FR-003**: A background worker runs checks on schedule, independently of the web process.
- **FR-004**: Each check stores timestamp, success flag, HTTP status, response time and an error reason.
- **FR-005**: Consecutive failures (2) open an incident; first success closes it.
- **FR-006**: The dashboard lists monitors with status, 24 h uptime and latest response time, auto-refreshing.
- **FR-007**: Monitor detail shows chart, 90-day strip and incidents.
- **FR-008**: One public status page per user with slug, title, description, chosen monitors, published flag.
- **FR-009**: Public endpoint exposes only data needed for the page (no URLs of monitors unless the owner opts in
  by naming the monitor so).
- **FR-010**: Old raw checks are pruned after 30 days; daily aggregates are kept for 90 days.
- **FR-011**: Limits per account: 20 monitors, minimum interval 1 minute.
- **FR-012**: `/metrics` (Prometheus) and `/api/health` exist.

### Non-functional
- **NFR-001**: SSRF-safe outbound requests (see constitution).
- **NFR-002**: Rate limit auth (10/min/IP) and writes (60/min/user).
- **NFR-003**: p95 API latency under 200 ms on a small VM for dashboard reads.
- **NFR-004**: UI works from 360 px wide, supports dark and light, WCAG AA.

## Edge cases
- Target redirects to a private IP: blocked.
- Target is slow: check aborts at 10 s, recorded as failure "timeout".
- Worker restarts: no duplicate or skipped checks beyond one interval.
- Duplicate slug: 409 with a helpful message.
- Deleting a monitor removes it from the status page and its history.

## Out of scope (v1)
Email/SMS/webhook alerts, teams, custom domains, non-HTTP checks, billing.

## Success criteria
- A new user reaches a working monitor in under 2 minutes.
- `docker compose up` yields a full working stack with Prometheus and Grafana.
- CI (lint, tests, build, CodeQL, Trivy, secret scan) passes on every push.
