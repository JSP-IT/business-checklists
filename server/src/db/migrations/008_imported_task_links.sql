-- Where the source of an imported task opens, such as the risk of a corrective action (docs/corrective-actions.md);
-- '' for none, as in checklists.source_url.
ALTER TABLE checklist_items ADD COLUMN source_url TEXT NOT NULL DEFAULT '';
