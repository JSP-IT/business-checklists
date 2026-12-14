Fixes the Finnish and English wording of counts of one. Worth updating when convenient.

## Fixed

- Counts of one use the singular in both languages, for example "1 aktiivinen aikataulu" and "1 active schedule" instead of "1 aktiivista aikataulua" and "1 active schedules" on the templates page, and likewise for checklists, items, required items left, templates in a category and the days to complete a schedule.

## Changed

- The README screenshots now also come in Finnish (`docs/screenshots/fi/`).
- Development tools: @testing-library/user-event 14.6.15, jsdom 31.1.0 and @types/node 26.6.12.

## Update

Pull the new image and restart the container. Nothing else changes: no new settings and no database changes.

Use `ghcr.io/jsp-it/business-checklists:0.8.2` (or `:0.8`), built for `linux/amd64` and `linux/arm64`. Check the downloads with `sha256sum -c SHA256SUMS --ignore-missing`.
