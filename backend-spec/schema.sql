-- Leo's Team Leader + Budget app, v1 schema (PostgreSQL 15+)
-- Times are timestamptz (UTC), rendered in Europe/Stockholm. Employees are archived (active=false), never hard-deleted.
-- Single owner today; role column keeps employee logins possible later.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE user_role AS ENUM ('owner', 'employee');
CREATE TYPE task_status AS ENUM ('todo', 'in_progress', 'done');
CREATE TYPE task_priority AS ENUM ('low', 'normal', 'high');
CREATE TYPE txn_kind AS ENUM ('income', 'expense');

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext UNIQUE NOT NULL,
  password_hash text NOT NULL,            -- argon2id
  name          text NOT NULL,
  role          user_role NOT NULL DEFAULT 'owner',
  currency      char(3) NOT NULL DEFAULT 'SEK',
  timezone      text NOT NULL DEFAULT 'Europe/Stockholm',
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Server-side sessions: logout/revocation enforced by the server. Only SHA-256 of the cookie token is stored.
CREATE TABLE sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash    text UNIQUE NOT NULL,     -- hex SHA-256 of the random 32-byte token in the cookie
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,     -- sliding: last activity + 30 days, capped at created_at + 90 days
  revoked_at    timestamptz,              -- set on logout / logout-all
  user_agent    text,
  ip            text
);
CREATE INDEX ON sessions (user_id);
CREATE INDEX ON sessions (expires_at);

-- ---------- Team side ----------
CREATE TABLE employees (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_id     uuid UNIQUE REFERENCES users(id) ON DELETE SET NULL, -- future login link
  name        text NOT NULL,
  role_title  text,
  phone       text,
  email       text,
  active      boolean NOT NULL DEFAULT true,
  started_on  date,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON employees (owner_id, active);

CREATE TABLE shifts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employee_id  uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL,
  location     text,
  note         text,
  CHECK (ends_at > starts_at)
);
CREATE INDEX ON shifts (owner_id, starts_at);
CREATE INDEX ON shifts (employee_id, starts_at);

CREATE TABLE tasks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assignee_id  uuid REFERENCES employees(id) ON DELETE SET NULL, -- null = Leo's own task
  title        text NOT NULL,
  description  text,
  status       task_status NOT NULL DEFAULT 'todo',
  priority     task_priority NOT NULL DEFAULT 'normal',
  due_at       timestamptz,
  all_day      boolean NOT NULL DEFAULT false, -- true: time is optional; due_at = Europe/Stockholm midnight of the due date
  completed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON tasks (owner_id, status, due_at);
CREATE INDEX ON tasks (assignee_id);

-- Reusable shift presets (e.g. 07:00-15:00). No rows are seeded.
CREATE TABLE shift_templates (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        text NOT NULL,
  start_time  time NOT NULL,
  end_time    time NOT NULL,              -- earlier than start_time = shift runs past midnight
  location    text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON shift_templates (owner_id);

-- Calendar items for Leo's own schedule (meetings, reminders)
CREATE TABLE events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL,
  starts_at   timestamptz NOT NULL,
  ends_at     timestamptz,
  location    text,
  description text
);
CREATE INDEX ON events (owner_id, starts_at);

CREATE TABLE notes (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employee_id  uuid REFERENCES employees(id) ON DELETE RESTRICT,
  task_id      uuid REFERENCES tasks(id) ON DELETE CASCADE,
  title        text,
  body         text NOT NULL,
  pinned       boolean NOT NULL DEFAULT false,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(employee_id, task_id) <= 1)
);
CREATE INDEX ON notes (owner_id, updated_at DESC);
CREATE INDEX ON notes (employee_id);

-- ---------- Personal money side (owner-only, never exposed to employee role) ----------
CREATE TABLE categories (
  id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name      text NOT NULL,
  kind      txn_kind NOT NULL,
  color     text,
  icon      text,
  archived  boolean NOT NULL DEFAULT false,
  UNIQUE (owner_id, name, kind)
);

CREATE TABLE transactions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id  uuid REFERENCES categories(id) ON DELETE SET NULL,
  kind         txn_kind NOT NULL,
  amount_minor bigint NOT NULL CHECK (amount_minor > 0), -- öre, always positive; kind gives sign
  occurred_on  date NOT NULL,
  description  text,
  source       text NOT NULL DEFAULT 'manual',   -- 'manual' | 'csv' (later: 'bank')
  external_ref text,                              -- dedupe key for future imports
  created_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, source, external_ref)
);
CREATE INDEX ON transactions (owner_id, occurred_on DESC);

CREATE TABLE budgets (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  category_id  uuid NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
  month        date NOT NULL CHECK (date_trunc('month', month) = month), -- first of month
  limit_minor  bigint NOT NULL CHECK (limit_minor >= 0),
  UNIQUE (owner_id, category_id, month)
);
