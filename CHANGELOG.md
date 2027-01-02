# Changelog

All notable changes to this project are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Several organizations on one server.** With the new setting `ORGANIZATIONS_PATH`, a folder with a settings file for each
  organization, one server process serves many of them. Each has its own address, database, sign-in and settings.
  Organizations are added, changed and removed while the others go on. The address of one that is stopping answers 503, and
  404 only when nothing uses its data any more: then it can be backed up, restored or deleted. Without the setting nothing
  changes.

## [0.11.0] - 2027-01-01

### Added

- **Tasks from a security review**: *Checklists → Import tasks* also reads a file of corrective actions from Security Audit
  Toolkit. Each proposed task tells the severity, the risk and the due date and has a link that opens the risk. An action
  that has been imported is not made again from a newer file. Nothing is sent back: when the task is done, mark the action
  done in Security Audit Toolkit.

## [0.10.1] - 2027-01-01

### Fixed

- When a change is refused, for example because someone else has just completed the checklist, the reason is told in the
  person's language. Before, it was always in English.

## [0.10.0] - 2027-01-01

### Added

- **Tasks from a stock count**: *Checklists → Import tasks* reads the file of discrepancies that Stock Counter saves. You see
  the proposed tasks first, choose and edit them, and pick a new checklist or an open one. A discrepancy that has been
  imported is shown as such and is never made twice, whoever imports the file. It needs no connection between the apps.

### Changed

- A task from Customer Management, Project Management or Invoicing tells the app by its name in the language
  of the page, also in the PDF.

## [0.9.0] - 2026-12-26

### Added

- **Isolated mode** (`ISOLATED_MODE=true`) for an installation without internet or one that is kept apart from every
  other system: the app makes no connections to other servers, whatever the other settings say. Single sign-on and the
  suite features are off, people sign in with passwords, and administrators see a badge on every page and a notice
  under *Settings*. When everyone has used single sign-on, the setup page gives an administrator a password with a code
  from the server's log.
- The example data that Business Suite adds has the two tasks that Contract Reminder and Document Expiry Tracker
  say they have sent here, and the suite can link them from those apps.
- Today on the Business Suite dashboard can tell your own checklists from the shared ones and those of others.
- Signing out of Business Suite, or of any of its apps, now signs you out here too. Before, this app stayed signed
  in, also for the next person at a shared computer. Those who run single sign-on without the suite set the back-channel
  logout address at their provider. It works for sign-ins made after the update.

### Changed

- In Finnish, this app and the others of Business Suite are called by their Finnish names everywhere, as here
  *Tarkistuslistat*. Earlier the names were partly in English.
- The link back to Business Suite is always in the header and says **Business Suite**, also on a phone, where it was
  only in the menu. The other texts of the app call the suite by the same name.

### Fixed

- The app follows the language chosen in Business Suite. It opened in its own older language. The language you
  choose here now also holds on the dashboard and in the other apps.
- Today on the Business Suite dashboard gets the same overdue checklists and checklists due today that this app
  counts. Managers and administrators did not see there the checklists assigned to other people. Employees still see only
  their own and the shared ones, and calendar subscriptions do not change.
- On small screens the ends of the rows on the *Users* and *History* pages, such as the buttons, could be outside the screen,
  and the page of a template scrolled sideways. Everything now fits, or the table scrolls by itself.
- A grey smudge in the top left corner is gone: it was the shadow of the hidden link that skips to the content.

## [0.8.3] - 2026-12-26

### Changed

- The example data that JSP-IT Business Suite adds is now that of the example company the suite's apps share: Sanna
  Koivisto and Pekka Heinonen are the same people as in the other apps.

## [0.8.2] - 2026-12-14

### Fixed

- Counts of one use the singular in both languages, for example "1 aktiivinen aikataulu" and "1 active schedule"
  instead of "1 aktiivista aikataulua" and "1 active schedules" on the templates page, and likewise for checklists,
  items, required items left, templates in a category and the days to complete a schedule.

### Changed

- The README screenshots now also come in Finnish (`docs/screenshots/fi/`), taken by the same script run.
- Development tools: @testing-library/user-event 14.6.15, jsdom 31.1.0 and @types/node 26.6.12.

## [0.8.1] - 2026-12-13

### Changed

- Updated runtime libraries: jose 6.3.1 (server), lucide-react 1.89.0 and react-router 8.5.4 (web client). No visible changes.
- Development tools: typescript-eslint 8.75.0 and Vite 8.4.2.

## [0.8.0] - 2026-12-13

### Added

- `GET /api/suite/notifications?since=` for the JSP-IT Business Suite dashboard's bell and notification panel: open
  checklists that someone else gave the person, in the app or as a task from another app (`checklist_assigned`,
  info, at the time they were made), the person's open checklists due today (`checklist_due_today`, warning) and late
  (`checklist_overdue`, danger, from the day after the due date), and comments by others on checklists the person is
  responsible for (`comment_on_your_checklist`, info). Stable ids, a later time when a due date moves, at most 100
  items newest first, labels and titles in Finnish and English. Authenticated like the summary, for every role; 400
  for a `since` that is not an RFC 3339 time.
- **Suite bar**: with `SUITE_URL` and single sign-on, a bell next to the link back to the dashboard (in the top bar on
  small screens) shows the person's unread notifications in the suite and opens the dashboard's notification panel,
  and the suite administrators' messages appear as banners at the top of the page, with the severity in words, "Read
  more" and "Dismiss". A polite live region tells when the count grows. Both themes meet WCAG AA.
- `GET /api/suite-bar` and `POST /api/suite-bar/messages/:id/dismiss` for the web client (session cookie, CSRF header
  for the dismissal); `suiteBar` in `/api/auth/status`. The server asks the dashboard with the person's own access
  token, waits at most 3 seconds, keeps the answer for a minute per session, checks it (counts, lengths, `http(s)`
  links, the panel address only under `SUITE_URL`) and answers 204 when there is no bar; the page then shows only the
  link back to the dashboard, as before. Both routes are rate-limited (600 requests a minute per client address).
- `SUITE_INTERNAL_URL`: the dashboard's address for calls from the server (default `SUITE_URL`).
- With `SUITE_URL` and single sign-on, the person's access and refresh tokens from the provider are kept with the
  session (database migration 005), encrypted with AES-256-GCM under a key derived from the session cookie's token,
  refreshed once per session when they expire within 30 seconds, never sent to the browser or logged, and deleted at
  sign-out. The same mechanism as in Meeting Minutes.

## [0.7.0] - 2026-12-12

### Added

- `GET /api/suite/tasks?ids=checklist-981,checklist-982`: the status of tasks that other apps of the suite sent
  (1 to 50 ids, any role): `open`, `done` with the time it was completed, or `cancelled`, with the checklist's
  current title, address and responsible person. Only checklists the person may open in the app are in the answer,
  in the order of the ids; deleted ones are left out. Meeting Minutes uses it to show the status of its action items
  and mark them done.

### Security

- Rate limits on single sign-on (120 requests a minute per client address for starting it and for the callback) and
  on the JSP-IT Business Suite endpoints (600 a minute per client address and endpoint), answered with 429 and
  `Retry-After`. Behind a reverse proxy that does not forward the client's address, everyone shares one address, so
  the limits are sized for a whole organisation. Password sign-in keeps its own limit of failed attempts.

## [0.6.0] - 2026-12-08

### Added

- `GET /api/suite/export`: everything of the organization's own as one JSON document for moving it to another
  JSP-IT Business Suite installation: categories, templates with their versions, schedules, checklists with their
  items and comments, the company name and the users they refer to (administrators). Records keep their ids; demo
  data, passwords, sessions and single sign-on subjects are never exported.
- `GET /api/suite/import` tells whether the app can take an import, and `POST /api/suite/import` loads an export
  document into an app without records of its own, all or nothing (administrators). Users are matched by email
  address or created without a password; demo data is removed first; the addresses of other suite apps are
  rewritten with `urlRewrites`.

## [0.5.1] - 2026-12-08

### Changed

- Clearer Finnish in the texts for the JSP-IT Business Suite dashboard: a shared checklist is called "Yhteinen tarkistuslista", like "Oma tarkistuslista", and a completed checklist says who completed it as "Kuittasi Maija Virtanen" instead of "Kuittaaja: Maija Virtanen".

## [0.5.0] - 2026-12-08

### Added

- `GET /api/suite/tasks/targets` and `POST /api/suite/tasks`: other apps of the suite, such as Meeting Minutes, send
  tasks that become one-off checklists with one item (any role; assigned by email address to an active user as the
  sender's role allows, otherwise to the sender or shared with the team; `Idempotency-Key` returns the same
  checklist for a repeated request).
- A checklist sent by another app shows where it came from ("From Meeting Minutes: ..." with a link), also on its
  PDF export; `GET /api/checklists/:id` returns it as `source` (migration `004`).

### Changed

- The suite is now called JSP-IT Business Suite (formerly JSP Business Suite).
- A checklist's description keeps its line breaks on the checklist page.

## [0.4.0] - 2026-12-08

### Added

- `GET /api/suite/agenda`: the person's checklists of up to 92 days for the suite's calendars, recurring ones expanded.
- `GET`, `POST` and `DELETE /api/suite/demo`: marked, removable demo data for JSP Business Suite (administrators).

### Changed

- The suite feed's agenda shares the agenda's rules: a checklist of a schedule has the id
  `schedule:<schedule id>:<occurrence date>`, which it keeps when the schedule creates it; a checklist due before
  today is `danger` and one due later `neutral`; a later day also shows the checklists the schedules will create.
- The JSP Business Suite endpoints need no CSRF header: they use only the bearer token, never the session cookie.

## [0.3.0] - 2026-12-07

### Added

- `GET /api/suite/feed`: the day's items and today's activity for the JSP Business Suite dashboard feed.
- The feed shows the person's own and shared open checklists due on the day, and the checklists the person can see
  that were completed during the day, with who completed them. `?date=YYYY-MM-DD&tz=<IANA zone>` chooses the day;
  without them it is today in the server's time zone.

## [0.2.1] - 2026-12-06

### Changed

- With single sign-on on and password sign-in off (`AUTH_LOCAL_LOGIN=false`), the sign-in page goes straight to
  single sign-on and back to the page the person wanted, so a person already signed in to JSP Business Suite gets in
  without a click. After signing out the page stays, with a notice. It also stays, with its button, when the session
  has ended or when it already went to single sign-on in the last minute.

## [0.2.0] - 2026-12-06

Single sign-on and JSP Business Suite integration.

### Added

- Single sign-on with any OpenID Connect provider (`OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`,
  `PUBLIC_URL`): the authorization code flow with PKCE, a single sign-on button on the sign-in page and sign-out at
  the provider. People are linked to users by the provider's subject or by a verified email address, or created at
  their first sign-in, and get their role (`employee`, `manager` or `admin`) from the provider's client roles.
- `AUTH_LOCAL_LOGIN=false` for single sign-on only: no password sign-in, first-run setup, password changes or
  adding users in the app, and no `ADMIN_EMAIL` needed.
- `GET /api/suite/summary` for the JSP Business Suite dashboard: overdue checklists, checklists due today, the
  person's own open checklists and shared open checklists, with the person's own permissions.
- `SUITE_URL` shows a link back to the suite dashboard.
- A *Due today* filter in the checklist list (`status=today`).
- Container images for `linux/amd64` and `linux/arm64` on GitHub Container Registry
  (`ghcr.io/jsp-it/business-checklists`).

### Changed

- The database gets a column for the single sign-on subject of users and the ID token of sessions (migration 2,
  applied automatically).
- The Docker image builds on the build machine's platform and needs no emulation for other platforms.

## [0.1.0] - 2026-12-05

First release.

### Added

- Checklist templates with title, description, category and ordered items; items can be required or optional and
  have instructions. Duplicate, archive and restore templates.
- Template versioning: content changes create a new version, checklists keep the version they were created from,
  and earlier versions can be viewed.
- Recurring schedules: daily, weekly on chosen weekdays, monthly on a day of the month and yearly, every *n*
  periods, with start and end dates, due date offset, default assignee, pause and a preview of the next dates.
- Automatic, idempotent creation of scheduled checklists on start-up, every 10 minutes and on demand, with a
  catch-up of up to 7 days after downtime.
- Checklists assigned to a person or shared; ticking items records who did them and when; item notes, comments,
  completion with a note once required items are done, cancel and reopen.
- Overdue state for checklists and items past their due date.
- Today view with counts, own, shared and overdue checklists, recently completed checklists and the next 7 days.
- Checklist list and completion history with search and filters by status, category, template, person and date
  range.
- PDF and CSV export of a checklist and CSV export of the filtered history, in Finnish or English, with protection
  against spreadsheet formula injection.
- Colour-coded categories with names.
- Finnish and English user interface; light, dark and system themes; responsive layout for phones and tablets.
- Sign-in with roles (employee, manager, administrator), first-run setup, user management, profile and password
  change, organization name setting.
- SQLite storage with automatic migrations, Finnish and English sample data (`npm run seed`), Docker image and
  Compose example.

[Unreleased]: https://github.com/JSP-IT/business-checklists/compare/v0.11.0...HEAD
[0.11.0]: https://github.com/JSP-IT/business-checklists/compare/v0.10.1...v0.11.0
[0.10.1]: https://github.com/JSP-IT/business-checklists/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/JSP-IT/business-checklists/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/JSP-IT/business-checklists/compare/v0.8.3...v0.9.0
[0.8.3]: https://github.com/JSP-IT/business-checklists/compare/v0.8.2...v0.8.3
[0.8.2]: https://github.com/JSP-IT/business-checklists/compare/v0.8.1...v0.8.2
[0.8.1]: https://github.com/JSP-IT/business-checklists/compare/v0.8.0...v0.8.1
[0.8.0]: https://github.com/JSP-IT/business-checklists/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/JSP-IT/business-checklists/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/JSP-IT/business-checklists/compare/v0.5.1...v0.6.0
[0.5.1]: https://github.com/JSP-IT/business-checklists/compare/v0.5.0...v0.5.1
[0.5.0]: https://github.com/JSP-IT/business-checklists/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/JSP-IT/business-checklists/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/JSP-IT/business-checklists/compare/v0.2.1...v0.3.0
[0.2.1]: https://github.com/JSP-IT/business-checklists/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/JSP-IT/business-checklists/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/JSP-IT/business-checklists/releases/tag/v0.1.0
