CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE monitors (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id              uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name                 text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  url                  text NOT NULL CHECK (char_length(url) <= 2048),
  interval_seconds     integer NOT NULL CHECK (interval_seconds IN (60, 300, 600, 1800)),
  paused               boolean NOT NULL DEFAULT false,
  status               text NOT NULL DEFAULT 'pending' CHECK (status IN ('up', 'down', 'pending', 'paused')),
  consecutive_failures integer NOT NULL DEFAULT 0,
  next_check_at        timestamptz NOT NULL DEFAULT now(),
  last_checked_at      timestamptz,
  last_response_ms     integer,
  last_error           text,
  created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX monitors_user_idx ON monitors (user_id);
CREATE INDEX monitors_due_idx ON monitors (next_check_at) WHERE NOT paused;

CREATE TABLE checks (
  id          bigserial PRIMARY KEY,
  monitor_id  uuid NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
  checked_at  timestamptz NOT NULL DEFAULT now(),
  ok          boolean NOT NULL,
  status_code integer,
  response_ms integer,
  error       text
);
CREATE INDEX checks_monitor_time_idx ON checks (monitor_id, checked_at DESC);
CREATE INDEX checks_time_idx ON checks (checked_at);

-- response_ms_sum / timed_checks let the worker keep an exact running average without re-reading checks.
CREATE TABLE daily_stats (
  monitor_id      uuid NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
  day             date NOT NULL,
  checks          integer NOT NULL DEFAULT 0,
  failures        integer NOT NULL DEFAULT 0,
  avg_response_ms integer,
  response_ms_sum bigint NOT NULL DEFAULT 0,
  timed_checks    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (monitor_id, day)
);
CREATE INDEX daily_stats_day_idx ON daily_stats (day);

CREATE TABLE incidents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  monitor_id  uuid NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
  started_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  reason      text NOT NULL
);
CREATE INDEX incidents_monitor_idx ON incidents (monitor_id, started_at DESC);
CREATE UNIQUE INDEX incidents_one_open_idx ON incidents (monitor_id) WHERE resolved_at IS NULL;

CREATE TABLE status_pages (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
  slug        text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{2,39}$'),
  title       text NOT NULL,
  description text NOT NULL DEFAULT '',
  published   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE status_page_monitors (
  status_page_id uuid NOT NULL REFERENCES status_pages (id) ON DELETE CASCADE,
  monitor_id     uuid NOT NULL REFERENCES monitors (id) ON DELETE CASCADE,
  position       integer NOT NULL,
  PRIMARY KEY (status_page_id, monitor_id)
);
