-- Tasks imported from a file, such as the discrepancies of a stock count (docs/discrepancy-tasks.md). An imported item
-- keeps the id that its source gave it, and an id is in the app only once, so importing the same file again, also by
-- another person, never makes a second task. Deleting the checklist deletes its items and frees their ids.
ALTER TABLE checklist_items ADD COLUMN source_id TEXT;
CREATE UNIQUE INDEX checklist_items_source_id ON checklist_items (source_id) WHERE source_id IS NOT NULL;
