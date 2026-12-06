-- Initial schema for Business Checklists.
-- Dates are ISO 8601 strings: calendar dates as YYYY-MM-DD, timestamps as UTC "YYYY-MM-DDTHH:MM:SS.sssZ".

CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  email         TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  name          TEXT    NOT NULL,
  password_hash TEXT    NOT NULL,
  role          TEXT    NOT NULL CHECK (role IN ('admin', 'manager', 'employee')),
  locale        TEXT    NOT NULL DEFAULT 'en' CHECK (locale IN ('en', 'fi')),
  disabled      INTEGER NOT NULL DEFAULT 0 CHECK (disabled IN (0, 1)),
  created_at    TEXT    NOT NULL,
  updated_at    TEXT    NOT NULL
);

CREATE TABLE sessions (
  token_hash   TEXT PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at   TEXT    NOT NULL,
  last_seen_at TEXT    NOT NULL,
  expires_at   TEXT    NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE categories (
  id         INTEGER PRIMARY KEY,
  name       TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  color      TEXT    NOT NULL DEFAULT 'teal'
             CHECK (color IN ('teal', 'blue', 'indigo', 'purple', 'rose', 'orange', 'amber', 'green', 'slate')),
  created_at TEXT    NOT NULL
);

-- A template is a stable identity; its content lives in immutable versions. Editing a template adds a
-- version, so checklists created earlier keep exactly the items they were created with.
CREATE TABLE templates (
  id              INTEGER PRIMARY KEY,
  category_id     INTEGER REFERENCES categories (id) ON DELETE SET NULL,
  current_version INTEGER NOT NULL DEFAULT 1,
  archived_at     TEXT,
  created_by      INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at      TEXT    NOT NULL,
  updated_at      TEXT    NOT NULL
);

CREATE TABLE template_versions (
  id          INTEGER PRIMARY KEY,
  template_id INTEGER NOT NULL REFERENCES templates (id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,
  title       TEXT    NOT NULL,
  description TEXT    NOT NULL DEFAULT '',
  created_by  INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL,
  UNIQUE (template_id, version)
);

CREATE TABLE template_items (
  id           INTEGER PRIMARY KEY,
  version_id   INTEGER NOT NULL REFERENCES template_versions (id) ON DELETE CASCADE,
  position     INTEGER NOT NULL,
  title        TEXT    NOT NULL,
  instructions TEXT    NOT NULL DEFAULT '',
  required     INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0, 1))
);
CREATE INDEX template_items_version ON template_items (version_id, position);

-- Recurrence rule that creates checklists from a template.
CREATE TABLE schedules (
  id                INTEGER PRIMARY KEY,
  template_id       INTEGER NOT NULL REFERENCES templates (id) ON DELETE CASCADE,
  frequency         TEXT    NOT NULL CHECK (frequency IN ('daily', 'weekly', 'monthly', 'yearly')),
  interval          INTEGER NOT NULL DEFAULT 1 CHECK (interval BETWEEN 1 AND 365),
  -- Weekly rules: bit 0 = Monday ... bit 6 = Sunday.
  weekdays          INTEGER NOT NULL DEFAULT 0 CHECK (weekdays BETWEEN 0 AND 127),
  -- Monthly and yearly rules: day of month (clamped to the month's last day) and month (yearly only).
  month_day         INTEGER CHECK (month_day BETWEEN 1 AND 31),
  month             INTEGER CHECK (month BETWEEN 1 AND 12),
  start_date        TEXT    NOT NULL,
  end_date          TEXT,
  -- The checklist is due this many days after the day it is created.
  due_offset_days   INTEGER NOT NULL DEFAULT 0 CHECK (due_offset_days BETWEEN 0 AND 365),
  assignee_id       INTEGER REFERENCES users (id) ON DELETE SET NULL,
  active            INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  last_generated_on TEXT,
  created_at        TEXT    NOT NULL,
  updated_at        TEXT    NOT NULL
);
CREATE INDEX schedules_template ON schedules (template_id);

-- A checklist instance. Title, description and items are copies taken when it was created.
CREATE TABLE checklists (
  id               INTEGER PRIMARY KEY,
  template_id      INTEGER REFERENCES templates (id) ON DELETE SET NULL,
  template_version INTEGER,
  schedule_id      INTEGER REFERENCES schedules (id) ON DELETE SET NULL,
  occurrence_date  TEXT,
  title            TEXT    NOT NULL,
  description      TEXT    NOT NULL DEFAULT '',
  category_id      INTEGER REFERENCES categories (id) ON DELETE SET NULL,
  assignee_id      INTEGER REFERENCES users (id) ON DELETE SET NULL,
  due_date         TEXT    NOT NULL,
  status           TEXT    NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'completed', 'cancelled')),
  completion_note  TEXT    NOT NULL DEFAULT '',
  completed_at     TEXT,
  completed_by     INTEGER REFERENCES users (id) ON DELETE SET NULL,
  completed_by_name TEXT   NOT NULL DEFAULT '',
  created_by       INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at       TEXT    NOT NULL,
  updated_at       TEXT    NOT NULL,
  -- One checklist per schedule and occurrence, even if two generators run at once.
  UNIQUE (schedule_id, occurrence_date)
);
CREATE INDEX checklists_status_due ON checklists (status, due_date);
CREATE INDEX checklists_assignee ON checklists (assignee_id, status);
CREATE INDEX checklists_template ON checklists (template_id);

CREATE TABLE checklist_items (
  id           INTEGER PRIMARY KEY,
  checklist_id INTEGER NOT NULL REFERENCES checklists (id) ON DELETE CASCADE,
  position     INTEGER NOT NULL,
  title        TEXT    NOT NULL,
  instructions TEXT    NOT NULL DEFAULT '',
  required     INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0, 1)),
  done         INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
  done_at      TEXT,
  done_by      INTEGER REFERENCES users (id) ON DELETE SET NULL,
  -- Names are kept as text so the history stays readable after a user account is removed.
  done_by_name TEXT    NOT NULL DEFAULT '',
  note         TEXT    NOT NULL DEFAULT ''
);
CREATE INDEX checklist_items_checklist ON checklist_items (checklist_id, position);

CREATE TABLE comments (
  id           INTEGER PRIMARY KEY,
  checklist_id INTEGER NOT NULL REFERENCES checklists (id) ON DELETE CASCADE,
  user_id      INTEGER REFERENCES users (id) ON DELETE SET NULL,
  author_name  TEXT    NOT NULL,
  body         TEXT    NOT NULL,
  created_at   TEXT    NOT NULL
);
CREATE INDEX comments_checklist ON comments (checklist_id, created_at);
