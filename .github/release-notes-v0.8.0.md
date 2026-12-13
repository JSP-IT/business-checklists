Business Checklists 0.8.0 brings the notifications of [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite) into the app: it tells the dashboard's notification bell what each person must do here, and shows the suite's bell and the administrators' messages on every page. Both are optional; without the suite the app works exactly as before.

## Highlights

- **Notifications for the suite's bell**: the dashboard learns about checklists someone else gave the person (also tasks from other apps), the person's own checklists due today or late, and comments by others on their checklists. A late checklist is a new notification, and so is one whose due date moved. Shared checklists and what the person did themselves are not sent.
- **The bell in the app**: next to the link back to the dashboard (in the top bar on small screens) a bell shows the person's unread notifications in the whole suite and opens the dashboard's notification panel. Screen readers hear the count in words, and a polite announcement tells when it grows while the page is open.
- **Administrators' messages**: a service break or other notice from the suite's administrators appears as a banner at the top of the page, with "Notice" or "Warning" in words, "Read more" and "Dismiss". A dismissed message is gone in every app.
- **Never in the way**: the page asks its own server after it has appeared; the server asks the dashboard with the person's own access token, which never reaches the browser, waits at most 3 seconds and keeps the answer for a minute. When the dashboard is down or slow, the page simply shows the link back to the dashboard, as before.
- **Tokens kept safely**: for these calls the person's tokens from single sign-on are kept with the session, encrypted, refreshed when needed and deleted at sign-out.
- Finnish and English, light and dark themes, WCAG AA.

## Upgrading

The suite bar needs `SUITE_URL` and single sign-on; set `SUITE_INTERNAL_URL` when the server reaches the dashboard at another address than the browser (JSP-IT Business Suite does this for you). The bell and the messages need the suite dashboard 0.11.0 or later. A database migration adds a column to the sessions table on start; people signed in before the upgrade see the bell after their next sign-in.

See the [changelog](https://github.com/JSP-IT/business-checklists/blob/main/CHANGELOG.md) for details.

## Assets

- `business-checklists-v0.8.0.tar.gz` and `business-checklists-v0.8.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/business-checklists:0.8.0`.
