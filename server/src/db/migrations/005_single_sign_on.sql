-- Single sign-on, and example data that JSP-IT Business Suite adds and removes.

-- An account that came with single sign-on has no password.
ALTER TABLE users
  ALTER COLUMN password_hash DROP NOT NULL,
  ADD COLUMN oidc_subject text CONSTRAINT users_subject_unique UNIQUE;

-- The person's tokens from the provider, encrypted with a key that only the session cookie gives.
ALTER TABLE sessions ADD COLUMN provider text;

-- Example people and teams. Their employments and absences are found through them.
ALTER TABLE teams ADD COLUMN demo boolean NOT NULL DEFAULT false;
ALTER TABLE employees ADD COLUMN demo boolean NOT NULL DEFAULT false;
