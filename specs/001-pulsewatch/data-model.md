# Data model

All ids are UUID v4 (`gen_random_uuid()`), all timestamps `timestamptz` in UTC.

## users
`id`, `email` (unique, lowercased), `password_hash`, `created_at`.

## monitors
`id`, `user_id` → users (cascade), `name` (1..80), `url` (http/https, <= 2048), `interval_seconds`
(60 | 300 | 600 | 1800), `paused` bool, `status` (`up` | `down` | `pending` | `paused`),
`consecutive_failures` int, `next_check_at` timestamptz (indexed), `last_checked_at`, `last_response_ms`,
`last_error`, `created_at`.

## checks (raw, pruned after 30 days)
`id` bigserial, `monitor_id` → monitors (cascade), `checked_at`, `ok` bool, `status_code` int null,
`response_ms` int null, `error` text null. Index `(monitor_id, checked_at desc)`.

## daily_stats (kept 90 days)
`monitor_id`, `day` date, `checks` int, `failures` int, `avg_response_ms` int. PK `(monitor_id, day)`.
Updated by the worker with an upsert on every check.

## incidents
`id`, `monitor_id` → monitors (cascade), `started_at`, `resolved_at` null, `reason` text.

## status_pages (one per user in v1)
`id`, `user_id` unique → users (cascade), `slug` (unique, `^[a-z0-9][a-z0-9-]{2,39}$`), `title`,
`description`, `published` bool, `created_at`.

## status_page_monitors
`status_page_id`, `monitor_id`, `position` int. PK `(status_page_id, monitor_id)`.

## Derived values
- `uptime = 1 - failures/checks` over the window.
- Day severity for the strip: `operational` (>= 99.9%), `degraded` (>= 95%), `outage` (< 95%), `nodata`.
- Overall page status: `outage` if any monitor is down, else `degraded` if any monitor is pending or has an
  open incident, else `operational`.
