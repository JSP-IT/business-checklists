Business Checklists 0.6.0 moves with all its data to another [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite) installation, for example from a hosted suite to your own server. The suite exports everything the app holds and imports it into the apps of a new installation. No lock-in.

## Highlights

- **Suite export** `GET /api/suite/export`: one JSON document with everything of the organization's own: categories, templates with every version, schedules, checklists with their items, notes and comments, where tasks from other apps came from, the company name and the people they refer to (email address, name, language, active or not). Records keep their ids, so links between the suite's apps keep working.
- **Suite import** `GET` and `POST /api/suite/import`: the status tells whether the app is empty, and the import loads a document into an empty app, all or nothing. The whole document is checked before anything is written. People are matched by email address, or added without a password and linked at their first single sign-on, which also gives them their role. Addresses of the other suite apps are rewritten to the new installation.
- **Never moved**: demo data, passwords, sessions and single sign-on subjects. Demo data in the new installation does not stand in the way: the import removes it first.
- **Nothing twice**: the schedules keep the day they last created checklists, so the new installation does not create them again, and the import sends nothing.
- Administrators only, with single sign-on like the other suite endpoints.

## Upgrading

No database changes and no new settings. The new endpoints need single sign-on like the other suite endpoints; without it the app works exactly as before.

See the [changelog](https://github.com/JSP-IT/business-checklists/blob/main/CHANGELOG.md) for details.

## Assets

- `business-checklists-v0.6.0.tar.gz` and `business-checklists-v0.6.0.zip`: built server and web client. Run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- `SHA256SUMS`: checksums of the archives.
- Container image: `docker pull ghcr.io/jsp-it/business-checklists:0.6.0`.
