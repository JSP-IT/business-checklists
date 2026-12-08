Business Checklists 0.5.0 takes tasks from the other apps of [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite), such as the action items of a meeting in Meeting Minutes, as checklists that show where they came from.

The suite is now called JSP-IT Business Suite (formerly JSP Business Suite).

## Highlights

- **Suite task endpoints** `GET /api/suite/tasks/targets` and `POST /api/suite/tasks`: another app sends a task with the person's own sign-in, and it becomes a new one-off checklist with the task as its only item, its detail as the description and its due date (today if it has none).
- **Assigned as in the app**: the responsible person is matched by email address to an active user. Managers and administrators can give the checklist to anyone or share it with the team; employees start checklists only for themselves. When the person is not found, the checklist goes to the sender, and the answer says so. Demo users are never matched.
- **Shows its source**: the checklist says, for example, "From Meeting Minutes: Weekly meeting 7.12.2026" with a link that opens in a new tab ("Sovelluksesta Meeting Minutes: ..." in Finnish), and the PDF export has a Source row.
- **No duplicates**: the same `Idempotency-Key` from the same person returns the checklist created earlier, also after it has been edited. Deleting the checklist frees the key.
- Like any other checklist, it shows in the lists, the Today view, history, and the suite's summary, feed and agenda.

## Upgrading

The database is migrated automatically on start (the source and idempotency key of a checklist). The new endpoints need single sign-on like the other suite endpoints; without it the app works exactly as before.

See the [changelog](https://github.com/JSP-IT/business-checklists/blob/main/CHANGELOG.md) for details.

## Assets

- `business-checklists-v0.5.0.tar.gz` and `business-checklists-v0.5.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/business-checklists:0.5.0`.
