-- Leo's Customer Service Team Leader assistant, schema (PostgreSQL 15+). Budgeting removed.
-- Times are timestamptz (UTC), rendered in Europe/Stockholm. Employees are archived (active=false), never hard-deleted.
-- Single owner today; role column keeps employee logins possible later.
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE TYPE user_role AS ENUM ('owner', 'employee');
CREATE TYPE task_status AS ENUM ('todo', 'in_progress', 'done');
CREATE TYPE task_priority AS ENUM ('low', 'normal', 'high');
CREATE TYPE item_tag AS ENUM ('general', 'escalation', 'callback', 'one_on_one', 'coaching', 'feedback', 'absence', 'handover'); -- shared by notes and reminders
CREATE TYPE reminder_repeat AS ENUM ('none', 'daily', 'weekly', 'biweekly', 'monthly');

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext UNIQUE NOT NULL,
  password_hash text NOT NULL,            -- argon2id
  name          text NOT NULL,
  role          user_role NOT NULL DEFAULT 'owner',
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

-- ---------- Work areas (arbetsområden) ----------
-- Areas Leo sets up himself, e.g. Telefon, Chatt, Mejl, Back office. Archived rather than deleted when used by shifts/templates.
CREATE TABLE work_areas (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        text NOT NULL,
  color       text,
  min_staff   integer NOT NULL DEFAULT 1 CHECK (min_staff >= 0),
  sort_order  integer NOT NULL DEFAULT 0,
  archived    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, name)
);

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
  last_one_on_one_on      date,                       -- last completed 1:1 (Stockholm date)
  one_on_one_interval_days integer DEFAULT 14 CHECK (one_on_one_interval_days > 0), -- null = default 14
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON employees (owner_id, active);

-- Work areas an employee is trained on / assigned to.
CREATE TABLE employee_work_areas (
  employee_id  uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_area_id uuid NOT NULL REFERENCES work_areas(id) ON DELETE CASCADE,
  PRIMARY KEY (employee_id, work_area_id)
);

CREATE TABLE shifts (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employee_id  uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  starts_at    timestamptz NOT NULL,
  ends_at      timestamptz NOT NULL,
  location     text,
  note         text,
  work_area_id uuid REFERENCES work_areas(id) ON DELETE SET NULL,
  CHECK (ends_at > starts_at)
);
CREATE INDEX ON shifts (owner_id, starts_at);
CREATE INDEX ON shifts (employee_id, starts_at);
CREATE INDEX ON shifts (owner_id, work_area_id, starts_at);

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
  work_area_id uuid REFERENCES work_areas(id) ON DELETE SET NULL,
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
  tag          item_tag NOT NULL DEFAULT 'general',
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (num_nonnulls(employee_id, task_id) <= 1)
);
CREATE INDEX ON notes (owner_id, updated_at DESC);
CREATE INDEX ON notes (employee_id);

-- Reminders / follow-ups: date+time, optional agent, optional repeat, tag.
CREATE TABLE reminders (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employee_id  uuid REFERENCES employees(id) ON DELETE RESTRICT,
  title        text NOT NULL,
  note         text,
  remind_at    timestamptz NOT NULL,
  done         boolean NOT NULL DEFAULT false,
  repeat       reminder_repeat NOT NULL DEFAULT 'none',
  tag          item_tag NOT NULL DEFAULT 'general',
  case_id      text,                      -- optional customer case ID (escalations, callbacks)
  completed_at timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON reminders (owner_id, done, remind_at);
CREATE INDEX ON reminders (employee_id);

-- ---------- Absences (frånvaro) ----------
CREATE TYPE absence_kind AS ENUM ('sick', 'vab', 'vacation', 'leave', 'late', 'other');

CREATE TABLE absences (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
  kind        absence_kind NOT NULL,
  starts_on   date NOT NULL,
  ends_on     date NOT NULL,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_on >= starts_on)
);
CREATE INDEX ON absences (owner_id, starts_on, ends_on);
CREATE INDEX ON absences (employee_id, starts_on DESC);

-- ---------- Daily checklists (dagliga checklistor) ----------
-- Completions are per Stockholm date, so a checklist resets each day.
CREATE TABLE checklists (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        text NOT NULL,
  sort_order  integer NOT NULL DEFAULT 0,
  archived    boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, name)
);

CREATE TABLE checklist_items (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  checklist_id uuid NOT NULL REFERENCES checklists(id) ON DELETE CASCADE,
  label        text NOT NULL,
  sort_order   integer NOT NULL DEFAULT 0,
  active       boolean NOT NULL DEFAULT true
);
CREATE INDEX ON checklist_items (checklist_id);

CREATE TABLE checklist_completions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  item_id      uuid NOT NULL REFERENCES checklist_items(id) ON DELETE CASCADE,
  completed_on date NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (item_id, completed_on)
);

-- ---------- Release 2 Drop A ----------
-- employees.birthday: MM-DD; employees.start_date: YYYY-MM-DD (employment start, used for work anniversaries).
ALTER TABLE employees ADD COLUMN birthday text CHECK (birthday ~ '^(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$');
ALTER TABLE employees ADD COLUMN start_date text CHECK (start_date ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$');

-- Snabbsvar: reusable reply templates, copied with one tap.
CREATE TABLE response_templates (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title        text NOT NULL,
  category     text NOT NULL DEFAULT 'general',
  body         text NOT NULL,
  usage_count  integer NOT NULL DEFAULT 0,
  last_used_at timestamptz,
  sort_order   integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON response_templates (owner_id);

-- ---------- Release 2 Drop B ----------
-- Coaching & QA log per employee.
CREATE TABLE coaching_sessions (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id   uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  session_date  text NOT NULL CHECK (session_date ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  case_id       text,
  work_area_id  uuid REFERENCES work_areas(id) ON DELETE SET NULL,
  qa_score      integer CHECK (qa_score BETWEEN 0 AND 100),
  summary       text NOT NULL,
  strengths     text,
  action_items  text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON coaching_sessions (employee_id, session_date);

-- KPI log: per agent (employee_id set) or team-wide (employee_id null).
-- owner_id keeps team-wide rows scoped to their owner.
CREATE TABLE kpi_entries (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entry_date   text NOT NULL CHECK (entry_date ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'),
  employee_id  uuid REFERENCES employees(id) ON DELETE SET NULL,
  work_area_id uuid REFERENCES work_areas(id) ON DELETE SET NULL,
  csat         double precision CHECK (csat BETWEEN 0 AND 100),
  aht_seconds  integer CHECK (aht_seconds >= 0),
  fcr_percent  double precision CHECK (fcr_percent BETWEEN 0 AND 100),
  volume       integer CHECK (volume >= 0),
  notes        text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON kpi_entries (owner_id, entry_date);
CREATE INDEX ON kpi_entries (employee_id, entry_date);

-- Onboarding checklist (introduktion) per employee. completed_at null = not done.
CREATE TABLE onboarding_items (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id    uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  title          text NOT NULL,
  category       text NOT NULL DEFAULT 'general',
  due_day_offset integer,             -- days after the employee's start date
  completed_at   timestamptz,
  sort_order     integer NOT NULL DEFAULT 0,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON onboarding_items (employee_id);

-- ---------- Drop 3A ----------
CREATE TYPE skill_level AS ENUM ('certified', 'training');
CREATE TYPE break_kind AS ENUM ('break', 'lunch');

-- Kompetensmatris: level per employee/work-area link. Existing links are "certified"; no link = not trained.
ALTER TABLE employee_work_areas ADD COLUMN level skill_level NOT NULL DEFAULT 'certified';

CREATE TABLE employee_languages (
  employee_id uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  language    text NOT NULL,             -- e.g. "SV", "EN"
  level       skill_level NOT NULL DEFAULT 'certified',
  PRIMARY KEY (employee_id, language)
);

-- VIP-bevakning: VIP is a flag on follow-ups.
ALTER TABLE reminders ADD COLUMN vip boolean NOT NULL DEFAULT false;

-- Rast- & lunchschema. starts_at/ends_at are local "HH:MM".
CREATE TABLE breaks (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  employee_id  uuid NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  date         text NOT NULL,            -- YYYY-MM-DD (Europe/Stockholm)
  kind         break_kind NOT NULL DEFAULT 'break',
  starts_at    text NOT NULL,            -- HH:MM
  ends_at      text NOT NULL,            -- HH:MM, after starts_at
  work_area_id uuid REFERENCES work_areas(id) ON DELETE SET NULL, -- default: the employee's shift area that day
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at)
);
CREATE INDEX ON breaks (owner_id, date);
CREATE INDEX ON breaks (employee_id, date);

-- Driftstörningslogg. resolved_at null = active.
CREATE TABLE incidents (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL,
  started_at  timestamptz NOT NULL,
  resolved_at timestamptz,
  workaround  text NOT NULL DEFAULT '',
  ticket_id   text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON incidents (owner_id, started_at);

CREATE TABLE incident_work_areas (
  incident_id  uuid NOT NULL REFERENCES incidents(id) ON DELETE CASCADE,
  work_area_id uuid NOT NULL REFERENCES work_areas(id) ON DELETE CASCADE,
  PRIMARY KEY (incident_id, work_area_id)
);

-- ---------- Drop 3B ----------
CREATE TYPE team_pulse_mood AS ENUM ('calm', 'normal', 'busy');          -- Lugnt | Normalt | Hektiskt
CREATE TYPE quick_capture_status AS ENUM ('inbox', 'converted', 'dismissed');

-- Kundtrender: recurring customer contact reasons, counted per ISO week.
CREATE TABLE contact_trends (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  label        text NOT NULL,
  work_area_id uuid REFERENCES work_areas(id) ON DELETE SET NULL,
  archived     boolean NOT NULL DEFAULT false,
  sort_order   integer NOT NULL DEFAULT 0,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON contact_trends (owner_id);

CREATE TABLE contact_trend_counts (
  trend_id   uuid NOT NULL REFERENCES contact_trends(id) ON DELETE CASCADE,
  week_start text NOT NULL,                -- Monday of the ISO week, YYYY-MM-DD
  count      integer NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (trend_id, week_start)
);

-- Team-puls: one rating per date.
CREATE TABLE team_pulses (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  date       text NOT NULL,                -- YYYY-MM-DD
  mood       team_pulse_mood NOT NULL,
  note       text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (owner_id, date)
);

-- Eskaleringskontakter.
CREATE TABLE escalation_contacts (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name       text NOT NULL,
  area       text NOT NULL,                -- e.g. "Teknik" | "Faktura" | "Logistik" | "Akut" | custom
  contact    text NOT NULL,                -- phone, email or channel
  notes      text,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON escalation_contacts (owner_id);

-- Snabbfångst: inbox of quick captures from Idag.
CREATE TABLE quick_captures (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text              text NOT NULL,
  status            quick_capture_status NOT NULL DEFAULT 'inbox',
  converted_to_type text CHECK (converted_to_type IN ('reminder', 'task', 'note')),
  converted_to_id   uuid,                  -- soft reference to the reminder/task/note
  created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON quick_captures (owner_id, status);
