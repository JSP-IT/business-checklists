-- The id of the single sign-on provider's session (sid), so that signing out there ends the app's sessions too.
ALTER TABLE sessions ADD COLUMN sid TEXT NOT NULL DEFAULT '';
CREATE INDEX sessions_sid ON sessions (sid);
