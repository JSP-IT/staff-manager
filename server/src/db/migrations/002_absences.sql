-- Absences and their approval.
--
-- There is no type for illness on purpose: the application does not store anything about health.

CREATE TABLE absence_types (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name_fi    text        NOT NULL CHECK (length(name_fi) BETWEEN 1 AND 60),
  name_en    text        NOT NULL CHECK (length(name_en) BETWEEN 1 AND 60),
  -- A type that is no longer offered stays in the absences that have it.
  active     boolean     NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL
);
CREATE UNIQUE INDEX absence_types_fi_unique ON absence_types (lower(name_fi));
CREATE UNIQUE INDEX absence_types_en_unique ON absence_types (lower(name_en));

INSERT INTO absence_types (name_fi, name_en, created_at) VALUES
  ('Vuosiloma', 'Annual leave', now()),
  ('Tasausvapaa', 'Time off in lieu', now()),
  ('Palkaton vapaa', 'Unpaid leave', now()),
  ('Muu vapaa', 'Other leave', now());

CREATE TABLE absences (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employee_id bigint      NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  type_id     bigint      NOT NULL,
  start_date  date        NOT NULL,
  end_date    date        NOT NULL,
  -- From the person who asked, and from the one who refused or cancelled.
  note        text        NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  reason      text        NOT NULL DEFAULT '' CHECK (length(reason) <= 500),
  status      text        NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  -- Who last approved, refused or cancelled it, and when.
  decided_by  bigint      REFERENCES users (id) ON DELETE SET NULL,
  decided_at  timestamptz,
  version     integer     NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL,
  CONSTRAINT absences_type_fk FOREIGN KEY (type_id) REFERENCES absence_types (id) ON DELETE RESTRICT,
  CONSTRAINT absences_dates CHECK (end_date >= start_date AND end_date - start_date < 366),
  CONSTRAINT absences_decided CHECK (status = 'pending' OR decided_at IS NOT NULL),
  -- A refused or cancelled absence does not stand in the way of a new one.
  CONSTRAINT absences_no_overlap EXCLUDE USING gist (
    int8range(employee_id, employee_id, '[]') WITH &&,
    daterange(start_date, end_date, '[]') WITH &&
  ) WHERE (status IN ('pending', 'approved'))
);
CREATE INDEX absences_employee ON absences (employee_id, start_date);
CREATE INDEX absences_pending ON absences (created_at) WHERE status = 'pending';
CREATE INDEX absences_type ON absences (type_id);
