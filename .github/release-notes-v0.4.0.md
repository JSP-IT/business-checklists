Business Checklists 0.4.0 gives the [JSP Business Suite](https://github.com/JSP-IT/jsp-business-suite) calendars each person's checklist deadlines, and lets the suite fill the app with demo data and remove it again.

## Highlights

- **Suite agenda endpoint** `GET /api/suite/agenda?from=2026-12-01&to=2026-12-31&tz=Europe/Helsinki`: your own and shared open checklists due on each day of up to 92 days, as in the dashboard feed, and the checklists your schedules will create, so recurring checklists show up in advance.
- **Stable ids**: a checklist of a schedule keeps its id when the schedule creates it, and every item has the same id as in the feed of its day, so the suite can combine them.
- **Demo data** `GET`, `POST` and `DELETE /api/suite/demo`: an administrator adds a small café company's checklists in Finnish or English (four demo users, nine templates with schedules, a week of history, and checklists that are overdue, due today or due in the coming weeks, many of them the administrator's own) and removes them again with one click in the suite.
- **Removes only demo data**: every demo row is marked in the database. Real checklists, templates and schedules that refer to demo data are kept and detached, for example a checklist assigned to a demo user becomes shared. Demo users have `.invalid` addresses and can never sign in.
- The feed now marks checklists due before today `danger` and those due later `neutral`, like the agenda.

## Upgrading

The database is migrated automatically on start (a `demo` mark on every table that can hold demo data). The new endpoints need single sign-on like the suite summary; without it the app works exactly as before.

See the [changelog](https://github.com/JSP-IT/business-checklists/blob/main/CHANGELOG.md) for details.

## Assets

- `business-checklists-v0.4.0.tar.gz` and `business-checklists-v0.4.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/business-checklists:0.4.0`.
