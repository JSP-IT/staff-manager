-- Accounts, employees, teams, employments and the audit log.
--
-- Left out on purpose: identity numbers, bank details, pay, home addresses and anything about health.

-- Accounts that sign in. An employee does not need an account, and an administrator does not need to be an employee.
CREATE TABLE users (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         text        NOT NULL CHECK (email = lower(email)),
  name          text        NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  password_hash text        NOT NULL,
  role          text        NOT NULL CHECK (role IN ('employee', 'supervisor', 'admin')),
  locale        text        NOT NULL DEFAULT 'fi' CHECK (locale IN ('fi', 'en')),
  disabled      boolean     NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL,
  updated_at    timestamptz NOT NULL,
  CONSTRAINT users_email_unique UNIQUE (email)
);

CREATE TABLE sessions (
  token_hash   text PRIMARY KEY,
  user_id      bigint      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL,
  expires_at   timestamptz NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);

CREATE TABLE settings (
  key   text PRIMARY KEY,
  value text NOT NULL
);

CREATE TABLE teams (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name       text        NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX teams_name_unique ON teams (lower(name));

CREATE TABLE employees (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         bigint      REFERENCES users (id) ON DELETE SET NULL,
  name            text        NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  employee_number text        CHECK (length(employee_number) BETWEEN 1 AND 30),
  job_title       text        NOT NULL DEFAULT '' CHECK (length(job_title) <= 120),
  work_email      text        NOT NULL DEFAULT '' CHECK (length(work_email) <= 254),
  work_phone      text        NOT NULL DEFAULT '' CHECK (length(work_phone) <= 40),
  team_id         bigint,
  supervisor_id   bigint      REFERENCES employees (id) ON DELETE SET NULL,
  archived_at     timestamptz,
  -- Counts up on every change, so that two people do not overwrite each other's edits.
  version         integer     NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL,
  updated_at      timestamptz NOT NULL,
  CONSTRAINT employees_user_unique UNIQUE (user_id),
  CONSTRAINT employees_number_unique UNIQUE (employee_number),
  CONSTRAINT employees_team_fk FOREIGN KEY (team_id) REFERENCES teams (id) ON DELETE RESTRICT,
  CONSTRAINT employees_not_own_supervisor CHECK (supervisor_id <> id)
);
CREATE INDEX employees_team ON employees (team_id);
CREATE INDEX employees_supervisor ON employees (supervisor_id);

CREATE TABLE employments (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employee_id  bigint       NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  kind         text         NOT NULL CHECK (kind IN ('permanent', 'fixed_term', 'on_call', 'trainee')),
  start_date   date         NOT NULL,
  end_date     date,
  weekly_hours numeric(4,2) CHECK (weekly_hours > 0 AND weekly_hours <= 80),
  created_at   timestamptz  NOT NULL,
  updated_at   timestamptz  NOT NULL,
  CONSTRAINT employments_dates CHECK (end_date >= start_date),
  -- One employment at a time for a person. The one-person range avoids the btree_gist extension.
  CONSTRAINT employments_no_overlap EXCLUDE USING gist (
    int8range(employee_id, employee_id, '[]') WITH &&,
    daterange(start_date, end_date, '[]') WITH &&
  )
);
CREATE INDEX employments_employee ON employments (employee_id, start_date);

-- Who did what and when. The log names the changed fields but never their values, except a role. People are ids
-- without foreign keys: the log outlives the records, and a deleted person's name does not stay in it.
CREATE TABLE audit_log (
  id        bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at        timestamptz NOT NULL,
  actor_id  bigint,
  action    text        NOT NULL,
  entity    text        NOT NULL,
  entity_id bigint,
  fields    text[]      NOT NULL DEFAULT '{}',
  detail    text        NOT NULL DEFAULT ''
);
CREATE INDEX audit_log_entity ON audit_log (entity, entity_id);

CREATE FUNCTION refuse_audit_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'the audit log cannot be changed';
END $$;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_audit_change();
