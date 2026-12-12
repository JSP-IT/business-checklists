Business Checklists 0.7.0 tells the other apps of [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite) how the tasks they sent are doing. When a checklist made from an action item of Meeting Minutes is completed, Meeting Minutes can show it and mark the action item done, so nobody has to tick it off twice.

## Highlights

- **Suite task status** `GET /api/suite/tasks?ids=checklist-981,checklist-982`: for 1 to 50 tasks, whether each is `open`, `done` (with the time it was completed) or `cancelled`, with the checklist's current title, address and responsible person.
- **Your own view only**: the answer has only the checklists the person may open in the app. An employee is told about their own and the team's checklists; a deleted checklist is left out.
- Any role, with single sign-on like the other suite endpoints.
- **Rate limits** on single sign-on and on the suite endpoints, sized for a whole organisation behind one reverse proxy; too many requests get 429 with `Retry-After`. Password sign-in keeps its own limit of failed attempts.

## Upgrading

No database changes and no new settings. The new endpoint needs single sign-on like the other suite endpoints; without it the app works exactly as before.

See the [changelog](https://github.com/JSP-IT/business-checklists/blob/main/CHANGELOG.md) for details.

## Assets

- `business-checklists-v0.7.0.tar.gz` and `business-checklists-v0.7.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/business-checklists:0.7.0`.
