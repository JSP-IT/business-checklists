-- Tasks from other apps of JSP-IT Business Suite (POST /api/suite/tasks). A task becomes a one-off checklist with one
-- item. The checklist keeps where it came from (shown on the checklist) and the caller's Idempotency-Key, so the same
-- request from the same person returns the same checklist. Deleting the checklist deletes its key with it.
ALTER TABLE checklists ADD COLUMN source_app TEXT NOT NULL DEFAULT '';
ALTER TABLE checklists ADD COLUMN source_title TEXT NOT NULL DEFAULT '';
ALTER TABLE checklists ADD COLUMN source_url TEXT NOT NULL DEFAULT '';
ALTER TABLE checklists ADD COLUMN suite_key TEXT;
CREATE UNIQUE INDEX checklists_suite_key ON checklists (created_by, suite_key) WHERE suite_key IS NOT NULL;
