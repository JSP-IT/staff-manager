-- Deleting old data. Nothing is deleted before an administrator has set a time in the settings.

-- When old entries of a balance are deleted, one entry carries their sum, so that the balance stays the same.
ALTER TABLE balance_entries
  ALTER COLUMN days TYPE numeric(6, 1),
  ADD COLUMN carried boolean NOT NULL DEFAULT false,
  DROP CONSTRAINT balance_entries_explained,
  ADD CONSTRAINT balance_entries_explained CHECK (absence_id IS NOT NULL OR note <> '' OR carried);
CREATE UNIQUE INDEX balance_entries_carried ON balance_entries (employee_id, type_id) WHERE carried;

CREATE INDEX absences_end ON absences (end_date);
CREATE INDEX audit_log_at ON audit_log (at);

-- The audit log can lose its oldest entries, but the database itself keeps those of the last eleven months. The
-- shortest time in the settings is a year.
DROP TRIGGER audit_log_append_only ON audit_log;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_audit_change();
CREATE TRIGGER audit_log_keeps_recent BEFORE DELETE ON audit_log
  FOR EACH ROW WHEN (OLD.at > now() - interval '11 months') EXECUTE FUNCTION refuse_audit_change();
