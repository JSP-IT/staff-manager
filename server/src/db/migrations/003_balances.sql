-- Leave balances. A balance is the sum of its entries, and the application never changes an entry afterwards.

-- Days of the week that use the balance, 1 = Monday. Empty: absences of this type have no balance.
ALTER TABLE absence_types ADD COLUMN balance_weekdays smallint[] NOT NULL DEFAULT '{}'
  CONSTRAINT absence_type_weekdays CHECK (balance_weekdays <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[]);

CREATE TABLE balance_entries (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  employee_id bigint        NOT NULL REFERENCES employees (id) ON DELETE CASCADE,
  type_id     bigint        NOT NULL,
  -- Added days are positive and used ones negative.
  days        numeric(4, 1) NOT NULL CHECK (days <> 0),
  -- The absence that used the days or gave them back, or null for a change by an administrator.
  absence_id  bigint        REFERENCES absences (id) ON DELETE CASCADE,
  note        text          NOT NULL DEFAULT '' CHECK (length(note) <= 200),
  created_by  bigint        REFERENCES users (id) ON DELETE SET NULL,
  created_at  timestamptz   NOT NULL,
  CONSTRAINT balance_entries_type_fk FOREIGN KEY (type_id) REFERENCES absence_types (id) ON DELETE RESTRICT,
  CONSTRAINT balance_entries_explained CHECK (absence_id IS NOT NULL OR note <> '')
);
CREATE INDEX balance_entries_employee ON balance_entries (employee_id, type_id);
CREATE INDEX balance_entries_type ON balance_entries (type_id);
-- An absence uses days once and gives them back once.
CREATE UNIQUE INDEX balance_entries_absence ON balance_entries (absence_id, (days > 0)) WHERE absence_id IS NOT NULL;
