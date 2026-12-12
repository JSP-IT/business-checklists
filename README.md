# Business Checklists

[![CI](https://github.com/JSP-IT/business-checklists/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JSP-IT/business-checklists/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/JSP-IT/business-checklists)](https://github.com/JSP-IT/business-checklists/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> **Part of [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite)**: nine JSP-IT business apps as one self-hosted suite, with single sign-on, a shared dashboard and one Docker Compose setup. Business Checklists also works on its own, as described below.

A self-hosted application for **recurring business routines**: opening and closing procedures, weekly cleaning,
monthly reporting, quarterly safety checks and annual inspections. Write a routine once as a **template**, give it
a **schedule**, and the app creates a checklist on every due date, assigns it to the right person, shows what is
**overdue** and keeps a **completion history** that records who ticked off which item and when. Export the history as
**PDF** or **CSV**. The interface is available in **Finnish and English**, in light and dark themes.

Everything runs on your own server with a single SQLite file. No external AI services, paid APIs or telemetry.

![Today view with counts, the employee's own checklists, shared and overdue checklists](docs/screenshots/dashboard.png)

> **Status: v0.7.0.** Tells the other apps of [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite) how the tasks they sent are doing, so Meeting Minutes can show it on its action items and mark them done when the checklist is completed. Version 0.6.0 added moving all the data to another suite installation, 0.5.0 tasks from the other apps of the suite, such as the action items of Meeting Minutes, 0.4.0 the agenda for the suite's calendars and removable demo data, 0.3.0 the suite dashboard's feed and 0.2.0 single sign-on (OpenID Connect). See the [changelog](CHANGELOG.md).

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Usage](#usage)
- [Recurrence rules](#recurrence-rules)
- [Configuration](#configuration)
- [Roles and permissions](#roles-and-permissions)
- [Single sign-on and JSP-IT Business Suite](#single-sign-on-and-jsp-it-business-suite)
- [Architecture](#architecture)
- [Security](#security)
- [Backup and restore](#backup-and-restore)
- [Development](#development)
- [License](#license)

## Features

- **Templates**: checklists with a title, description, category and ordered items. Each item can have instructions
  and be required or optional. Duplicate, archive and restore templates.
- **Template versions**: every change to the title, description or items creates a new version. Checklists keep
  the version they were created from, so the history always shows what people actually checked, and the version
  history of a template can be viewed at any time.
- **Schedules**: daily, weekly (chosen weekdays), monthly (day of the month) and yearly routines, every *n*
  days, weeks, months or years, with a start date, an optional end date, a due date offset and a default assignee.
  A preview shows the next dates before you save. Schedules can be paused.
- **Automatic checklists**: the server creates a checklist for every due date, without duplicates, also after a
  restart or a short downtime.
- **Assignments**: assign a checklist to a person or leave it **shared** so that anyone can pick it up.
- **Working through a checklist**: tick items off on a phone or a desktop; each item records who did it and when.
  Add notes to items and comments to the checklist. A checklist can be completed when all required items are
  done; optional items left open are marked *not done*.
- **Overdue tracking**: open checklists past their due date are shown as **overdue** on the Today view and in the
  lists.
- **History**: completed checklists with search and filters by category, template, person and date range.
- **Exports**: a checklist as an A4 **PDF** (with the organization name, every item, who did it and when) or **CSV**,
  and the whole filtered history as CSV (one row per item), in Finnish or English. CSV files open directly in
  Excel; values that look like formulas are neutralized.
- **Categories**: colour-coded categories (each with a name, never colour alone) to group templates and filter
  checklists.
- **Localization**: Finnish and English user interface and exports; each user picks their language.
- **Accessibility**: semantic HTML, labelled form controls with linked hints and errors, native checkboxes and
  progress bars, visible focus, status shown with text and icon (never colour alone), skip link, reduced-motion
  support.
- **Responsive**: large touch targets and a collapsible navigation menu for phones and tablets.
- **Security**: sign-in with scrypt-hashed passwords, three roles, CSRF protection, strict Content-Security-Policy,
  input validation on every endpoint. See [Security](#security).
- **Single sign-on**: optional sign-in through an OpenID Connect provider such as Keycloak, and a summary, the
  day's checklists, an agenda, removable demo data, tasks from the other apps and moving to another installation for
  [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite). See
  [Single sign-on and JSP-IT Business Suite](#single-sign-on-and-jsp-it-business-suite).

## Screenshots

| | |
|---|---|
| ![A checklist in progress with instructions, notes and who did what](docs/screenshots/checklist.png) | ![Checklists with search and filters](docs/screenshots/checklists.png) |
| A checklist in progress | Checklists with search and filters |
| ![Completion history](docs/screenshots/history.png) | ![Templates by category](docs/screenshots/templates.png) |
| Completion history | Templates |
| ![Template editor with items and version history](docs/screenshots/template-editor.png) | ![Schedule editor with a preview of the next dates](docs/screenshots/schedule-editor.png) |
| Template editor | Schedule editor with preview |
| ![Today view in dark theme, Finnish](docs/screenshots/dashboard-dark-fi.png) | ![Settings and categories in dark theme, Finnish](docs/screenshots/settings-dark-fi.png) |
| Today view (dark theme, Finnish) | Settings and categories (dark theme, Finnish) |
| ![Today view on a phone](docs/screenshots/mobile-dashboard.png) | ![Ticking items off on a phone](docs/screenshots/mobile-checklist.png) |
| Mobile: Today | Mobile: checklist |
| ![Sign-in page](docs/screenshots/sign-in.png) | |
| Sign-in | |

## Quick start

### With Docker

```bash
git clone https://github.com/JSP-IT/business-checklists.git
cd business-checklists
docker compose up -d --build
```

Open <http://localhost:3000>. On the first visit the app asks you to create the first administrator account.
The database lives in the `business-checklists-data` volume.

Ready-made images for `linux/amd64` and `linux/arm64` are published with each release as
`ghcr.io/jsp-it/business-checklists:<version>` (for example `0.7.0`, or `0.7` for the latest 0.7 release).

To try it with sample data instead, load it before creating any account (`--lang fi` loads the Finnish
version):

```bash
docker compose exec business-checklists node dist/seed-cli.js --lang en
```

### From source (Node.js 24 or later)

```bash
npm ci
npm run build
npm run seed     # optional: sample data, see below (npm run seed -- --lang fi for Finnish)
npm start        # http://127.0.0.1:3000
```

### From a release archive

Download `business-checklists-vX.Y.Z.tar.gz` from [Releases](https://github.com/JSP-IT/business-checklists/releases),
check it against `SHA256SUMS`, then:

```bash
tar xzf business-checklists-v0.7.0.tar.gz && cd business-checklists-v0.7.0
npm ci --omit=dev --workspace=server
cd server && NODE_ENV=production COOKIE_SECURE=false node dist/index.js
```

### Sample data

`npm run seed` loads a fictional bakery and café, *Kaneli Bakery Oy*, with five categories and seven templates
(opening and closing procedures, weekly office cleaning, quality checks, monthly administration, a quarterly
safety check and an annual inspection), their schedules, two weeks of completed history, today's checklists in
progress and an overdue closing checklist from yesterday. Dates are relative to today. With `--lang fi` the
templates, checklists and the accounts' interface language are in Finnish.

| Account | Password | Role |
|---|---|---|
| `admin@example.com` | `admin-demo-2026` | Administrator |
| `manager@example.com` | `manager-demo-2026` | Manager |
| `employee@example.com` | `employee-demo-2026` | Employee |
| `jari@example.com` | `employee-demo-2026` | Employee |

The seed refuses to run on a database that already has users. **Do not use the sample accounts in production.**

## Usage

### For managers: set up a routine

1. **Create a template.** *Templates → New template*. Give it a title and category, then add the items in the
   order they are done. Mark items that must not be skipped as *required* and add instructions where needed
   ("Use the staff entrance, alarm code in the safe").
2. **Add a schedule.** On the template page, *Add schedule*: choose how often, from which date, how many days
   people have to finish it, and who is responsible (or nobody, to share it). Check the preview of the next dates
   and save. A template can have several schedules, for example weekdays for one person and weekends for another.
3. **Follow up.** The Today view shows overdue checklists and what was completed this week. *Checklists* lists
   everything open, with filters; reassign, reschedule or cancel a checklist from its page.
4. **Review the history.** *History* shows completed checklists. Open one to see who did each item, or export the
   filtered history as CSV for a spreadsheet or an audit.

### For employees: do the work

1. Open **Today**. *My checklists* are assigned to you; *Shared* checklists can be done by anyone.
2. Open a checklist and tick items off as you go. Open *Instructions* when you need them and add a note to an
   item if something was unusual ("Fridge 2 at +6 °C, called maintenance").
3. When every required item is done, click **Complete checklist** and add an optional note.
4. Need a checklist that is not scheduled? *Checklists → New checklist* starts one from any template.

### Practical examples

| Routine | Schedule |
|---|---|
| Opening procedure of a shop or café | Weekly, Mon–Sat, due the same day, assigned to the opening shift |
| Closing procedure | Daily, shared, so whoever closes ticks it off |
| Office cleaning | Weekly on Friday, due in 2 days |
| Payroll material to the accountant | Monthly on day 5 |
| Monthly VAT return check | Monthly on day 12 |
| Fire extinguisher and first aid kit check | Every 3 months on day 1 |
| Annual inspection, insurance review, inventory | Yearly on a chosen date |
| Onboarding a new employee, opening a new site | No schedule: start a checklist manually when needed |

### Using the API

The web client uses a JSON API that you can also script against. Sign in to get a session cookie; every
state-changing request must include the header `X-Requested-With: business-checklists`.

```bash
H='X-Requested-With: business-checklists'
curl -c jar -H "$H" -H 'Content-Type: application/json' \
  -d '{"email":"manager@example.com","password":"manager-demo-2026"}' http://localhost:3000/api/auth/login

# A template with two items, checked every Monday and Thursday
curl -b jar -H "$H" -H 'Content-Type: application/json' \
  -d '{"title":"Freezer temperature log","items":[{"title":"Read freezer 1"},{"title":"Read freezer 2"}]}' \
  http://localhost:3000/api/templates
curl -b jar -H "$H" -H 'Content-Type: application/json' \
  -d '{"frequency":"weekly","weekdays":[1,4],"startDate":"2026-06-01"}' \
  http://localhost:3000/api/templates/1/schedules

# Overdue checklists, and the completion history of June as CSV in Finnish
curl -b jar 'http://localhost:3000/api/checklists?status=overdue'
curl -b jar -o history.csv 'http://localhost:3000/api/checklists/export.csv?status=completed&from=2026-06-01&to=2026-06-30&lang=fi'
```

All endpoints are listed in [docs/api.md](docs/api.md).

## Recurrence rules

A schedule creates one checklist for every date that matches its rule, from the start date up to the optional
end date. The *interval* counts from the start date.

| Frequency | Matches | Interval | Example |
|---|---|---|---|
| Daily | every *n*th day | 1–365 | every day; every 2 days |
| Weekly | the chosen weekdays of every *n*th week | 1–52 | Mon, Wed and Fri every week; Monday every 2 weeks |
| Monthly | the chosen day of every *n*th month | 1–24 | the 5th of every month; the 1st every 3 months |
| Yearly | the chosen day and month of every *n*th year | 1–10 | every 31 March |

- **Short months:** a monthly rule on day 29, 30 or 31 falls on the **last day** of shorter months (day 31 is
  30 April, 28 or 29 February). A yearly rule on 29 February falls on 28 February in common years.
- **Weeks start on Monday.** "Every 2 weeks" counts weeks from the Monday of the start date's week.
- **Due date:** the checklist is due on the occurrence date plus the *due in* days (0 = the same day). It becomes
  overdue on the day after its due date.
- **Creation:** checklists are created up to today. The server checks on start-up, every 10 minutes and whenever
  the Today view or the lists are opened. If the server has been down, it creates the missed checklists of the
  last 7 days. Each date is created only once, even with several servers or restarts.
- **Changes:** a new or changed schedule does not create checklists for past dates. A changed template affects
  only checklists created after the change; existing ones keep their version.
- **Assignee:** if the default assignee's account is disabled, new checklists are shared instead.
- **Pausing and archiving:** paused schedules and archived templates create nothing until they are resumed or
  restored. Ending or deleting a schedule keeps the checklists it already created.
- **Time zone:** "today" is the server's local date. Set `TZ` (for example `Europe/Helsinki`).

## Configuration

All settings are environment variables; see [.env.example](.env.example).

| Variable | Default | Description |
|---|---|---|
| `HOST` | `127.0.0.1` (`0.0.0.0` in production) | Address to listen on |
| `PORT` | `3000` | Port |
| `DATABASE_PATH` | `./data/business-checklists.db` | SQLite database file, created on first start |
| `CLIENT_DIR` | `../client/dist` | Built web client to serve; empty to serve the API only |
| `COOKIE_SECURE` | `true` when `NODE_ENV=production` | Mark the session cookie `Secure` (requires HTTPS) |
| `TRUST_PROXY` | `false` | Trust `X-Forwarded-*` headers from a reverse proxy |
| `SESSION_IDLE_MINUTES` | `480` | Sign out after this much inactivity |
| `SESSION_MAX_HOURS` | `168` | Maximum session length |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `ADMIN_NAME` | – | Create the first administrator on start-up (only when there are no users) |
| `TZ` | system | Time zone that decides what "today" is for schedules and overdue checklists |
| `LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info`, `debug` |
| `PUBLIC_URL` | – | The app's public address, for example `https://checklists.example.com`. Required with `OIDC_ISSUER`: the sign-in redirect addresses and the suite summary, feed, agenda and task links are built from it. |
| `OIDC_ISSUER` | – | Single sign-on provider, for example `https://auth.example.com/realms/jsp-suite`. Turns single sign-on on; needs `PUBLIC_URL`. See [Single sign-on](#single-sign-on-and-jsp-it-business-suite). |
| `OIDC_CLIENT_ID` | `business-checklists` | The app's client id at the provider. |
| `OIDC_CLIENT_SECRET` | – | The client secret (or `OIDC_CLIENT_SECRET_FILE`, a file that holds it). |
| `OIDC_PROVIDER_NAME` | – | Name on the sign-in button, for example `JSP-IT Business Suite`. |
| `AUTH_LOCAL_LOGIN` | `true` | `false` turns off password sign-in, the first-run setup page and user and password management when single sign-on is on. |
| `SUITE_URL` | – | Address of the JSP-IT Business Suite dashboard, linked from the navigation. |

Administrators set the **organization name** shown on PDF exports under *Settings*; managers maintain the
categories there.

**Production checklist:** serve over HTTPS through a reverse proxy (Caddy, nginx, Traefik), set
`COOKIE_SECURE=true` and `TRUST_PROXY=true`, set `TZ`, keep the database on an encrypted disk and take backups.

## Roles and permissions

| | Employee | Manager | Administrator |
|---|:-:|:-:|:-:|
| See checklists assigned to them and shared checklists; tick items, add notes and comments, complete | ✓ | ✓ | ✓ |
| Start a checklist from a template for themselves; view templates; export PDF/CSV | ✓ | ✓ | ✓ |
| See all checklists; start checklists for others; reassign, reschedule, cancel and reopen | | ✓ | ✓ |
| Create and change templates, schedules and categories | | ✓ | ✓ |
| Delete checklists | | | ✓ |
| Manage users and roles, set organization name | | | ✓ |

The server enforces these permissions; the interface only hides what a user cannot do. Checklists assigned to
someone else are not visible to employees at all.

## Single sign-on and JSP-IT Business Suite

The app can sign people in through an OpenID Connect provider such as Keycloak, Microsoft Entra ID or any other
standard provider. In [JSP-IT Business Suite](https://github.com/JSP-IT/jsp-business-suite) this is set up for you:
one sign-in for all the suite's apps, the suite dashboard shows the app's numbers and the person's checklists for
the day, the suite's calendars show their checklist deadlines, other apps such as Meeting Minutes send tasks here
as checklists, an administrator can fill the app with demo data and remove it again, and the suite moves the app's
data to another installation.

Register the app at the provider as a confidential client with:

- redirect URI `PUBLIC_URL/auth/oidc/callback`, post-logout redirect URI `PUBLIC_URL/`;
- PKCE (`S256`) and the scopes `openid profile email`;
- the person's roles for the client in the claim `resource_access.<client id>.roles` (Keycloak's client roles):
  `employee`, `manager` or `admin`. With several roles the most privileged one counts.

Then set `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` and `PUBLIC_URL` (see
[Configuration](#configuration)). The sign-in page gets a single sign-on button.

- **People and roles.** At each sign-in the app finds the person's user by the provider's subject, or links an
  existing user with the same email address if the provider has verified it, or creates a new user. The name, email
  address and role come from the provider at every sign-in, so a role changed under *Users* lasts only until the
  person's next sign-in. A person without any of the three roles gets no access. A user disabled in the app stays
  out.
- **Single sign-on only.** With `AUTH_LOCAL_LOGIN=false` there is no password sign-in and no first-run setup page:
  people, passwords and roles are managed at the provider, and `ADMIN_EMAIL` and `ADMIN_PASSWORD` are not used. The
  first person with the `admin` role administers the app. The sign-in page then goes straight to the provider and
  back to the page the person wanted, so a person already signed in there gets in without a click. It stays, with
  its button, after signing out (with a notice), when the session has ended, and for a minute after it last went to
  the provider, so that a browser that does not keep the app's cookies cannot loop.
- **Signing out** also ends the session at the provider.
- **Suite summary.** `GET /api/suite/summary` answers the suite dashboard with the numbers of overdue checklists,
  checklists due today, the person's own open checklists and shared open checklists, counted with the person's own
  permissions, each linking to the filtered checklist list. It accepts only the provider's access tokens whose
  audience includes the app's client.
- **Suite feed.** `GET /api/suite/feed?date=YYYY-MM-DD&tz=<IANA zone>` gives the suite dashboard's "Today" feed the
  person's own and shared open checklists due on the day, and the checklists the person can see that were completed
  during the day (up to now), with who completed them. Without `date` and `tz` the day is today in the server's time
  zone. It is authenticated like the summary.
- **Suite agenda.** `GET /api/suite/agenda?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=<IANA zone>` gives the suite's calendars
  the person's agenda of up to 92 days: the same checklists as the feed's agenda on every day of the range, and the
  checklists that the schedules will create, so recurring checklists show up in advance. A checklist keeps its id
  when its schedule creates it, and has the feed's id on the same day. It is authenticated like the summary.
- **Suite demo data.** `GET /api/suite/demo` tells anyone with a role whether demo data is there; `POST` (with an
  optional `?tz=<IANA zone>`) adds a fresh set and `DELETE` removes it, for administrators only. The demo is a small
  café company (Example Ltd / Esimerkki Oy) in the language of `Accept-Language`: four demo users, nine templates
  with schedules, a week of history, and checklists that are overdue, due today or due in the coming weeks, many of
  them the administrator's own. Every demo row is marked in the database, so `DELETE` removes exactly the demo data:
  real checklists, templates and schedules that refer to demo data are kept and detached (a checklist of a demo
  user becomes shared, a template in a demo category uncategorized). Demo users have `.invalid` email addresses and
  cannot sign in, with a password or with single sign-on. The demo fills in the company name only when it is empty,
  and removing the demo empties it again. Demo data never sends anything: the app has no email, reminders or
  webhooks, and its only background job, which creates the checklists of schedules, marks the checklists of demo
  schedules as demo data too, so they are removed with it. The suite summary, feed and agenda show demo data like
  real data.
- **Suite tasks.** Other apps of the suite send tasks here, for example Meeting Minutes the action items of a
  meeting. `GET /api/suite/tasks/targets` offers one target, a new one-off checklist, and `POST /api/suite/tasks`
  creates it: a checklist that comes from no template or schedule, with the task's title as its title and its one
  required item, the task's detail as its description and the task's due date (today if it has none). Any role may
  send tasks, as any role can start checklists. The responsible person is matched by email address to an active
  user (never to a demo user): managers and administrators can give the checklist to anyone, or share it with the
  team when no one is named; employees start checklists only for themselves, as in the app. When the named person is
  not found or may not be assigned, the checklist goes to the person who sent it, and the answer says so. The
  checklist shows where it came from, for example "From Meeting Minutes: Weekly meeting 7.12.2026" with a link
  ("Sovelluksesta Meeting Minutes: ..." in Finnish), also on its PDF. The same `Idempotency-Key` from the same person
  returns the checklist created earlier instead of a second one; deleting the checklist frees the key. Otherwise the
  checklist is like any other: in the lists, the Today view, history, and the suite summary, feed and agenda. The
  app sends no notifications. These endpoints are authenticated like the summary.
- **Suite task status.** `GET /api/suite/tasks?ids=checklist-981,checklist-982` (1 to 50 ids) tells the app that sent
  tasks how they are doing: `open`, `done` (completed, with the time) or `cancelled`, with the checklist's current
  title, address and responsible person. Meeting Minutes uses it to show the status on its action items and to mark
  an action item done when its checklist is completed. Any role; only the checklists the person may open in the app
  are in the answer, so an employee is told only about their own and the team's checklists, and a deleted checklist
  is left out.
- **Suite export and import.** `GET /api/suite/export` gives everything of the organization's own as one JSON
  document, `GET /api/suite/import` tells whether the app is empty, and `POST /api/suite/import` loads a document
  into an empty app, all or nothing. Administrators only; authenticated like the summary.

See the suite's [integration contract](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/integration.md)
and the [API reference](docs/api.md#jsp-it-business-suite-tasks).

### Moving to another suite installation

JSP-IT Business Suite moves everything this app holds to another installation, for example from a hosted suite to
your own server: categories, templates with every version, schedules, checklists with their items, notes and
comments, the company name and the people they refer to. The suite's dashboard exports the data of every app into
one package and imports it into the apps of a new, empty installation; the records keep their ids, so links between
the apps keep working. Demo data, passwords and sessions are not moved. People are matched by email address and
sign in to the new installation with single sign-on as before. See the
[suite's README](https://github.com/JSP-IT/jsp-business-suite#readme) and the
[API reference](docs/api.md#jsp-it-business-suite-export-and-import).

## Architecture

```mermaid
flowchart LR
  B[Browser<br/>React SPA] -- "JSON over HTTPS<br/>session cookie + CSRF header" --> S[Node.js server<br/>Fastify]
  S --> V[Zod validation]
  S --> A[Auth: sessions, roles,<br/>rate limiting]
  S --> T[Template and<br/>schedule services]
  S --> C[Checklist service]
  G[Generator<br/>every 10 min] --> C
  C --> R[Recurrence rules]
  T --> D[(SQLite<br/>node:sqlite)]
  C --> D
  S --> E[Exports:<br/>PDF pdfkit / CSV]
```

- **Client** (`client/`): React 19 single-page app built with Vite. React Router for navigation, a small typed
  i18n layer (`client/src/i18n`), CSS custom properties for the light and dark themes, lucide icons. No inline
  styles or scripts, so it runs under a strict Content-Security-Policy.
- **Server** (`server/`): Node.js 24 with Fastify. Each route validates its input with Zod, checks the role and
  calls the services in `server/src/services`, which use prepared SQL statements on the built-in `node:sqlite`
  module (no native add-ons). The server also serves the built client.
- **Recurrence** (`server/src/services/recurrence.ts`): pure functions that decide whether a date matches a rule,
  shared by the generator and the schedule preview, and unit-tested for month ends, leap years and intervals.
- **Database**: one SQLite file in WAL mode with foreign keys on. Schema changes are numbered SQL files in
  `server/src/db/migrations`, applied automatically at start-up, each in a transaction, and recorded in
  `schema_migrations`.
- **Exports**: PDFs are drawn with pdfkit using the built-in Helvetica fonts, which cover Finnish characters. CSV
  uses a semicolon in Finnish and a comma in English, and starts with a byte order mark for Excel.

```
business-checklists/
├── client/            React web client (Vite)
│   ├── src/pages/     Today, checklists, checklist, history, templates, users, settings
│   ├── src/i18n/      English and Finnish messages
│   └── test/          Component and page tests (Vitest, Testing Library)
├── server/            Fastify API and static file server
│   ├── src/db/        SQLite connection and migrations
│   ├── src/routes/    HTTP routes
│   ├── src/services/  Templates, schedules, recurrence, checklists, dates
│   ├── src/export/    PDF and CSV renderers
│   └── test/          Unit and integration tests
├── scripts/           License check, screenshots, build helpers
└── docs/              API reference, dependency licenses, screenshots
```

**Data model:** a `template` has immutable `template_versions`, each with its `template_items`. `schedules` belong
to a template. A `checklist` copies the title, description and items of the template version it was created from
into `checklist_items`, so later template changes never rewrite history; `UNIQUE(schedule_id, occurrence_date)`
makes generation idempotent. Checklists have `comments`; templates have an optional `category`. `users` and
`sessions` handle sign-in; `settings` holds the organization name. Whether a checklist or item is overdue is
computed from its due date and the server's current date, not stored.

## Security

- Single sign-on uses the authorization code flow with PKCE, `state` and `nonce`; ID tokens are checked for their
  signature, issuer, audience, expiry and nonce. The suite endpoints (summary, feed, agenda, demo data, tasks,
  export and import) accept only signed access tokens for the app's client; they use no cookie, so they need no CSRF header. Users created by single sign-on have no usable password.
- Passwords are hashed with scrypt (N=2¹⁷, r=8, p=1) and a random salt; minimum length 10 characters.
- Sessions use a random 256-bit token in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` in production). Only
  the token's SHA-256 hash is stored. Sessions expire after inactivity and after a maximum age, and end when a
  user is disabled, their role changes or their password is reset.
- Failed sign-ins are rate-limited per IP address and per account. Unknown accounts take as long to check as
  real ones.
- Every state-changing request needs the `X-Requested-With: business-checklists` header, which browsers cannot
  send cross-site without CORS (not enabled), on top of the `SameSite=Strict` cookie.
- Employees can only read and change checklists assigned to them or shared; other checklists return *not found*.
- All input is validated (types, lengths, real calendar dates, ids, control characters); SQL uses bound
  parameters only; search wildcards are escaped. CSV exports neutralize spreadsheet formulas.
- Strict security headers: Content-Security-Policy without inline scripts or styles, `X-Frame-Options: DENY`,
  `nosniff`, `Referrer-Policy: no-referrer`, HSTS when cookies are `Secure`; API responses are `no-store`.
- The database file is created with `0600` permissions. Your data never leaves your server.

See [SECURITY.md](SECURITY.md) for how to report a vulnerability and the deployment recommendations.

## Backup and restore

The whole state is the SQLite database. Back it up while the app runs with SQLite's online backup:

```bash
sqlite3 data/business-checklists.db ".backup 'backup-$(date +%F).db'"
# Docker (writes /data/backup.db inside the volume):
docker compose exec business-checklists node -e "new (require('node:sqlite').DatabaseSync)('/data/business-checklists.db').exec(\"VACUUM INTO '/data/backup.db'\")"
```

To restore, stop the app and replace the database file (remove any `-wal` and `-shm` files next to it).
Backups contain your completion history: store them encrypted.

## Development

```bash
npm ci
npm run dev        # API on :3000 (watch mode) and Vite on :5173 with an /api proxy
npm test           # server and client tests
npm run lint
npm run typecheck
npm run licenses   # production dependency license check
```

- Server tests (`server/test`): unit tests for dates, recurrence rules (intervals, month ends, leap years),
  validation and exports, and integration tests that drive the HTTP API end to end: templates and versions,
  schedules and idempotent generation, catch-up after downtime, completing checklists with required items,
  employee visibility, roles, history filters, PDF and CSV exports, sessions and CSRF, and single sign-on and the
  suite summary, feed, agenda, demo data, tasks, export and import (a full round trip into an empty app) against a
  fake OpenID Connect provider that runs inside the tests (no network access).
- Client tests (`client/test`): translations, accessible components, schedule descriptions and page behaviour
  with a mocked API, including where a checklist sent by another suite app came from.
- Screenshots: `npm run seed && npm start`, then `node scripts/screenshots.mjs http://localhost:3000` (uses an
  installed Edge or Chrome through `playwright-core`).

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). All production dependencies use MIT-compatible licenses; CI checks this on every change. See
[docs/dependency-licenses.md](docs/dependency-licenses.md).
