-- The id of the single sign-on provider's session (sid), so that signing out there ends the application's sessions too.
ALTER TABLE sessions ADD COLUMN sid text;
CREATE INDEX sessions_sid ON sessions (sid);
