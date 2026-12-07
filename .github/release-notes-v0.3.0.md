Business Checklists 0.3.0 puts each person's checklists for the day on the [JSP Business Suite](https://github.com/JSP-IT/jsp-business-suite) dashboard's "Today" feed.

## Highlights

- **Suite feed endpoint** `GET /api/suite/feed`: the day's items and today's activity for the JSP Business Suite dashboard feed.
- **Due on the day**: your own and shared open checklists due on the day, with how many items are done.
- **Completed during the day**: the checklists you can see that were completed that day, with who completed them. Employees see their own and shared checklists, managers and administrators all of them, as in the app.
- The suite chooses the day and its time zone (`?date=2026-12-07&tz=Europe/Helsinki`); without them it is today in the server's time zone.

## Upgrading

Nothing to do. The feed uses the existing data and needs single sign-on like the suite summary; without it the app works exactly as before.

See the [changelog](https://github.com/JSP-IT/business-checklists/blob/main/CHANGELOG.md) for details.

## Assets

- `business-checklists-v0.3.0.tar.gz` and `business-checklists-v0.3.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/business-checklists:0.3.0`.
