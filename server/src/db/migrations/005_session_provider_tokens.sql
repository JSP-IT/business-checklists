-- Calls to the JSP-IT Business Suite dashboard (the suite bar, SUITE_URL).
-- The person's access token, refresh token and the access token's expiry, kept with a single sign-on session. They
-- are encrypted with a key derived from the raw session token, which only the browser's cookie holds, so a copy of
-- the database alone does not reveal them. Deleted with the session.
ALTER TABLE sessions ADD COLUMN provider_tokens TEXT NOT NULL DEFAULT '';
