# Business Checklists

[![CI](https://github.com/JSP-IT/business-checklists/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JSP-IT/business-checklists/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/JSP-IT/business-checklists)](https://github.com/JSP-IT/business-checklists/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node.js 24](https://img.shields.io/badge/Node.js-24-5fa04e)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6)
![React 19](https://img.shields.io/badge/React-19-149eca)
![Fastify 5](https://img.shields.io/badge/Fastify-5-000000)
![SQLite](https://img.shields.io/badge/SQLite-embedded-003b57)

> **Part of [Business Suite](https://github.com/JSP-IT/jsp-business-suite)**: JSP-IT business apps as one self-hosted suite, with single sign-on, a shared dashboard and one Docker Compose setup. Business Checklists also works on its own, as described below.

A self-hosted application for **recurring business routines**: opening and closing procedures, weekly cleaning,
monthly reporting, quarterly safety checks and annual inspections. Write a routine once as a **template**, give it
a **schedule**, and the app creates a checklist on every due date, assigns it to the right person, shows what is
**overdue** and keeps a **completion history** that records who ticked off which item and when. Export the history as
**PDF** or **CSV**. The interface is available in **Finnish and English**, in light and dark themes. In Finnish the app
is called *Tarkistuslistat*.

Everything runs on your own server with a single SQLite file. No external AI services, paid APIs or telemetry.

![Today view with counts, the employee's own checklists, shared and overdue checklists](docs/screenshots/dashboard.png)

> **Status: v0.11.0.** Tasks from the corrective actions of a security review. Tells the [Business Suite](https://github.com/JSP-IT/jsp-business-suite) dashboard's notification bell about checklists given to the person, their checklists due today or late and comments on them, and shows the suite's bell and the administrators' messages in the app. Version 0.7.0 added telling the other apps of the suite how the tasks they sent are doing, 0.6.0 moving all the data to another suite installation, 0.5.0 tasks from the other apps of the suite, such as the action items of Meeting Minutes, 0.4.0 the agenda for the suite's calendars and removable demo data, 0.3.0 the suite dashboard's feed and 0.2.0 single sign-on (OpenID Connect). See the [changelog](CHANGELOG.md).

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Usage](#usage)
- [Operating Modes and Deployment Options](#operating-modes-and-deployment-options)
- [Integrations with other JSP-IT applications](#integrations-with-other-jsp-it-applications)
- [Recurrence rules](#recurrence-rules)
- [Configuration](#configuration)
- [Roles and permissions](#roles-and-permissions)
- [Single sign-on and Business Suite](#single-sign-on-and-business-suite)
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
- **Follow-up of stock counts**: import the discrepancies that
  [Stock Counter](https://github.com/JSP-IT/stock-counter) saved in a file. See the proposed tasks first, edit them and
  choose a new or an open checklist. The same discrepancy never becomes a task twice.
- **Follow-up of security reviews**: import the corrective actions of
  [Security Audit Toolkit](https://github.com/JSP-IT/security-audit-toolkit) from a file in the same way. Each task tells the
  severity and the risk, and has a link that opens the risk.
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
  day's checklists, an agenda, removable demo data, tasks from the other apps, the suite's notification bell and
  administrators' messages, and moving to another installation for
  [Business Suite](https://github.com/JSP-IT/jsp-business-suite). See
  [Single sign-on and Business Suite](#single-sign-on-and-business-suite).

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
| ![Tasks proposed from a stock count file, with their texts and the destination](docs/screenshots/import-tasks.png) | ![Tasks proposed from the corrective actions of a security review, with their severities and risks](docs/screenshots/import-corrective-actions.png) |
| Importing tasks from a stock count | Importing tasks from a security review |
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
`ghcr.io/jsp-it/business-checklists:<version>` (for example `0.11.0`, or `0.11` for the latest 0.11 release).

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
tar xzf business-checklists-v0.11.0.tar.gz && cd business-checklists-v0.11.0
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

### Tasks from a stock count

1. In Stock Counter, complete the count, choose the differences to look into under *Make follow-up tasks* and save the
   file. Bring it to your computer.
2. Here, open *Checklists → Import tasks* and choose the file. The page shows a proposed task for each difference, for
   example *Investigate missing stock: Espresso beans 500 g*. Nothing has been created yet.
3. Leave out the tasks you do not need, edit the texts, and choose a new checklist or an open one.
4. Press **Create tasks**. If you import the same file again, the tasks that are there already are shown and are not
   created again.

The file and the rules: [docs/discrepancy-tasks.md](docs/discrepancy-tasks.md). To try it, use the
[example file](docs/examples/stock-counter-discrepancy-tasks.json).

### Tasks from a security review

1. Bring the file of corrective actions that Security Audit Toolkit saved to your computer.
2. Here, open *Checklists → Import tasks* and choose the file. The page shows a proposed task for each action, with its
   severity, risk and due date. Nothing has been created yet.
3. Leave out the tasks you do not need, edit the texts, and choose a new checklist, its due date and who is responsible, or
   an open checklist. The earliest due date of the chosen actions is proposed.
4. Press **Create tasks**. On the checklist each task has a link that opens the risk, if the file has its address.
5. When a task is done here, mark the action done in Security Audit Toolkit too: nothing is sent back.

An action that is here already is shown and not created again, also when it comes in a newer file. The file and the rules:
[docs/corrective-actions.md](docs/corrective-actions.md). To try it, use the
[example file](docs/examples/security-audit-toolkit-corrective-actions.json).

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

## Operating Modes and Deployment Options

Business Checklists works on its own, without Business Suite: one server with its own accounts, used with a
browser. That is the default, and until you set up single sign-on or the suite it connects to no other server.

| Mode | Support | In this app |
| --- | --- | --- |
| Standalone | Supported | The default. The first visitor makes the administrator account; no other service is needed. |
| Server | Supported | The only way to run it: one process or container, with its SQLite file. |
| Local | Not supported | Routines are shared by many people, so nothing is kept only in one browser. The server itself can run on your own computer. |
| Offline | Not supported | Ticking an item needs a connection to the app's server. The internet is not needed. |
| Isolated | Supported | `ISOLATED_MODE=true` stops every outbound connection. See [Isolated mode](#isolated-mode). |
| Headless | Not applicable | There is no command-line tool, as people do the ticking. Scripts can use the [JSON API](#using-the-api). |
| Suite-integrated | Supported | Single sign-on, the dashboard, and tasks from other apps. See [Integrations](#integrations-with-other-jsp-it-applications). |
| Several organizations | Supported | One server for organizations that do not share anything, each with its own address, database and sign-in. Off by default. See [Several organizations on one server](#several-organizations-on-one-server). |

| | |
| --- | --- |
| Needs a server | Yes, your own: Docker, or Node.js 24. One process per database. |
| Internet | Not needed in use, when the single sign-on provider and the dashboard are in your own network or not used |
| Local network | From the browsers to the server |
| Sign-in | Email and password, [single sign-on](#single-sign-on-and-business-suite), or both |
| Where the data is | In one SQLite file on the server (`DATABASE_PATH`; in Docker the volume `business-checklists-data`) |
| Data this app owns | Templates and their versions, schedules, checklists with their notes, comments and history, and categories |
| Synchronization | None. Every browser uses the same server. |
| Backup and restore | See [Backup and restore](#backup-and-restore) |

### Isolated mode

With `ISOLATED_MODE=true` the app opens no connection to any other server, whatever the other settings say.

- **What is off.** Single sign-on, the link to the dashboard, the bell and the messages are off, and the addresses that
  the suite and its other apps call (`/api/suite/…`) answer *not found*, so no tasks come in. The settings that are
  ignored are named in the server's log at start, without their values. `AUTH_LOCAL_LOGIN=false` is ignored too,
  because passwords are the only way to sign in.
- **What shows it.** Administrators see an *Isolated* badge on every page and a notice under *Settings*.
- **If everyone has used single sign-on,** no administrator has a password. The setup page then opens again. It gives a
  password and the administrator role to the person whose email address is typed, or makes a new account if there is
  none with that address. It asks for a code that is only in the server's log and changes at every start:

  ```bash
  docker compose logs business-checklists | grep '"code"'
  ```

  The others get their passwords from that administrator under *Users*.
- **What stays.** Everything else, such as importing tasks from the file of a [stock count](#tasks-from-a-stock-count) or a [security review](#tasks-from-a-security-review), also the checklists that came as tasks from other apps, with their links.
- **A typing error stops the start.** The value is `true` or `false`; anything else is refused, so that an installation
  does not connect out by mistake.

### Several organizations on one server

An accounting office or a group of companies can serve several organizations from one server process. They share the
program and the port, and nothing else: each has its own address, database, accounts, sign-in, settings and background
work. Without the setting `ORGANIZATIONS_PATH` nothing of this is in use, and an installation is for one organization as
always.

`ORGANIZATIONS_PATH` is a folder with a file for each organization. The name of the file, without `.json`, is the name of
the organization: letters `a`–`z`, numbers and hyphens. The file has the same settings as an installation for one
organization, for example `/organizations/acme.json`:

```json
{
  "PUBLIC_URL": "https://checklists.acme.example",
  "OIDC_ISSUER": "https://auth.acme.example/realms/acme",
  "OIDC_CLIENT_SECRET_FILE": "/run/secrets/acme-oidc"
}
```

```bash
docker build -t business-checklists:local .
docker run -d --name business-checklists -p 127.0.0.1:3000:3000 -v business-checklists-data:/data -v ./organizations:/organizations:ro \
  -e ORGANIZATIONS_PATH=/organizations -e TRUST_PROXY=true business-checklists:local
```

| Setting | Where | Meaning |
| --- | --- | --- |
| `ORGANIZATIONS_PATH` | Environment | The folder with the files. |
| `ORGANIZATIONS_DATA_PATH` | Environment | Where the data is, by default `/data`. Each organization has a folder there with its name, and its database `business-checklists.db` in it. `DATABASE_PATH` is not in use. |
| `PUBLIC_URL` | File, required | The address of the organization. Its host chooses the organization, so every organization needs a host of its own. |
| `HOSTS` | File | More hosts that lead to the organization, separated by commas, such as a name that other apps use inside the network. |
| The settings of single sign-on, the suite and the other apps, `AUTH_LOCAL_LOGIN`, `ADMIN_…` | File only | The server does not start when one of them is in its environment, because it would concern everybody. |
| `COOKIE_SECURE`, `SESSION_IDLE_MINUTES`, `SESSION_MAX_HOURS` | Either | In the environment they concern every organization that does not have its own. |
| `ISOLATED_MODE` | Either | In the environment it concerns every organization, and then no file can have it. |

- The folder is read every five seconds. A new file starts an organization, a changed one starts it again, and a removed
  one stops it. The others go on. The data of a removed organization stays until you delete its folder.
- **The reverse proxy must pass on the host** that the person's browser asked for, and let in only the hosts that are in
  use. `X-Forwarded-Host` does not choose the organization.
- A file with an unknown setting, or with an address or a database that another organization already has, is not used: the
  log tells why, and the address answers 404. If such a mistake is made in the file of an organization that runs, it stops
  until the file is corrected.
- An organization that cannot start, for example because its database is away, answers 503 and is tried again every 30
  seconds.
- An organization that is being stopped or started again answers 503 too. When its file has been taken away, 404 tells
  that it has stopped and nothing uses its database any more.
- `/api/health` at any other address tells about the process, and at the organization's address about that organization.
- Every organization makes its first administrator at its own address, so do that right away, or set `AUTH_LOCAL_LOGIN` to `false`.
- The organizations share the memory and the processor, are updated together, and all stop if the process stops. The time zone (`TZ`) is the same for everybody. The
  files can have secrets: let only the server read them. When an organization must not depend on the others in this way,
  give it an installation of its own.

### When something is not available

- **The app's server:** the pages do not work, and nothing is saved in the browser for later. When the server is back, it
  creates the scheduled checklists of the last 7 days that were missed.
- **The internet:** no effect on the app itself.
- **The single sign-on provider:** signing in through it fails with a page that says so. People who are signed in go on,
  and passwords work if they are on.
- **The suite's dashboard:** the bell and the messages are missing; the rest works.
- **An app that sent a task:** the checklist is here and can be completed; only its link to the source does not open.

### Examples

- **A café with one computer:** `docker compose up -d --build` as in [Quick start](#quick-start). It answers only on that
  computer. For the phones of the staff, put a reverse proxy with HTTPS in front of it and set `COOKIE_SECURE=true` and
  `TRUST_PROXY=true`.
- **In the suite:** the suite's Compose file sets `PUBLIC_URL`, `OIDC_ISSUER`, the client secret, `SUITE_URL` and
  `SUITE_INTERNAL_URL` for you, and people sign in once for all the apps.
- **In a network without internet.** Fetch the image on another computer, carry the file over, and start it isolated:

  ```bash
  docker pull ghcr.io/jsp-it/business-checklists:<version>
  docker save -o business-checklists.tar ghcr.io/jsp-it/business-checklists:<version>
  # on the server without internet
  docker load -i business-checklists.tar
  docker run -d --name business-checklists --restart unless-stopped -p 127.0.0.1:3000:3000 \
    -v business-checklists-data:/data -e TZ=Europe/Helsinki -e COOKIE_SECURE=false -e ISOLATED_MODE=true \
    ghcr.io/jsp-it/business-checklists:<version>
  ```

  `COOKIE_SECURE=false` is only for plain HTTP; leave it out when a reverse proxy serves the app over HTTPS.

**Limitations:** one server process per database, and no email, reminders or webhooks in any mode. How the modes work in
the whole suite: [operating modes](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/operating-modes.md).

## Integrations with other JSP-IT applications

Every integration is optional. Business Checklists calls no other business app: the others send tasks here or read
deadlines, and only the suite's dashboard is called from here.

| Application | Integration | Data exchanged | Requirements |
| --- | --- | --- | --- |
| Meeting Minutes, Contract Reminder, Document Expiry Tracker, Handover Log, Business Calendar | **Tasks**, to this app | In: title, details, due date, responsible person's email, and the source's title and link. Back, when the other app asks: open, done or cancelled. | Single sign-on in both; `SUITE_TASK_URLS` in the sending app |
| Business Calendar, Meeting Minutes | **Deadlines**, from this app | Titles, due dates and links of the checklists the person sees, also coming ones of schedules | Single sign-on in both; `SUITE_AGENDA_URLS` in the other app |
| Stock Counter | **Follow-up tasks**, to this app as a file | The chosen discrepancies: product code, name, location, unit, expected and counted quantity, and the count's name and completion time | A version of Stock Counter that has *Make follow-up tasks*. No connection, single sign-on or setting. |
| Security Audit Toolkit | **Corrective actions**, to this app as a file | The actions: title, instructions, due date, severity, the risk's number and title, and a link to it. Nothing goes back: a person marks the action done there. | A version of Security Audit Toolkit that saves the [file](docs/corrective-actions.md). No connection, single sign-on or setting. |
| Business Suite | **Dashboard**, from this app | The person's counts, checklists of the day and notifications | Single sign-on |
| Business Suite | **Bell and messages**, to this app | Number of unread notifications, and the administrators' messages | Single sign-on, `SUITE_URL` |
| Business Suite | **Example data, export and import**, both ways | Example records; all of the app's own data as one JSON document | Single sign-on, administrator |

**Files:** checklists as PDF and CSV and the history as CSV, for any program. Two files can be imported in
the app: the [task file of Stock Counter](docs/discrepancy-tasks.md) and the
[corrective action file of Security Audit Toolkit](docs/corrective-actions.md).

**A decision becomes work.** The board decides that the fire extinguishers are serviced by Friday. The secretary sends the
action item from Meeting Minutes, and Jari finds it in his *My checklists* with a link to the meeting. When he
completes it, Meeting Minutes shows the action item as done.

**A deadline becomes work.** The notice period of the office lease ends in three weeks. The person in charge sends the
deadline from Contract Reminder, and the checklist here is due on the last day to give notice.

**Deadlines side by side.** Business Calendar shows Monday's opening checklist beside the day's meetings and bookings.

- **Configuration:** here only single sign-on and `SUITE_URL`; the addresses of this app are set in the apps that call it.
  See [Configuration](#configuration) and [Single sign-on and Business Suite](#single-sign-on-and-business-suite).
- **Sign-in and roles:** every call has the signed-in person's own access token, and that person's role here applies.
  Everyone with a role may send a task; an employee's task always goes to the employee, while managers and
  administrators can give it to anyone. There are no shared service accounts.
- **Who owns the data:** the checklist made from a task belongs to this app, and the meeting, contract or document to the
  app it came from. Changing one does not change the other. Sending the same task again does not make a second checklist.
- **When the other side is away or this app is isolated:** the sending app says that Business Checklists does not answer,
  and nothing is created. See [When something is not available](#when-something-is-not-available).
- **Limitations:** a task that another app sends becomes a new checklist with one item. It cannot be added to an existing
  checklist. Tasks from a stock count file can.

How the apps of the suite work together: [app connections](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/app-connections.md).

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
| `OIDC_ISSUER` | – | Single sign-on provider, for example `https://auth.example.com/realms/jsp-suite`. Turns single sign-on on; needs `PUBLIC_URL`. See [Single sign-on](#single-sign-on-and-business-suite). |
| `OIDC_CLIENT_ID` | `business-checklists` | The app's client id at the provider. |
| `OIDC_CLIENT_SECRET` | – | The client secret (or `OIDC_CLIENT_SECRET_FILE`, a file that holds it). |
| `OIDC_PROVIDER_NAME` | – | Name on the sign-in button, for example `Business Suite`. |
| `AUTH_LOCAL_LOGIN` | `true` | `false` turns off password sign-in, the first-run setup page and user and password management when single sign-on is on. |
| `SUITE_URL` | – | Address of the Business Suite dashboard. The link back to it is first in the sidebar, or in the top bar on small screens (on phones on a row of its own). With single sign-on it also turns on the [suite bar](#notifications-and-messages-in-the-suite) (the bell and the administrators' messages). |
| `SUITE_INTERNAL_URL` | `SUITE_URL` | The dashboard's address for calls from this server (the suite bar), for example `http://portal:8080` inside the suite's network. |
| `ISOLATED_MODE` | `false` | `true`: no connections to other servers at all, whatever the settings above say. `true` or `false`; anything else stops the start. See [Isolated mode](#isolated-mode). |

Administrators set the **organization name** shown on PDF exports under *Settings*; managers maintain the
categories there.

**Production checklist:** serve over HTTPS through a reverse proxy (Caddy, nginx, Traefik), set
`COOKIE_SECURE=true` and `TRUST_PROXY=true`, set `TZ`, keep the database on an encrypted disk and take backups.

## Roles and permissions

| | Employee | Manager | Administrator |
|---|:-:|:-:|:-:|
| See checklists assigned to them and shared checklists; tick items, add notes and comments, complete | ✓ | ✓ | ✓ |
| Start a checklist from a template for themselves; view templates; export PDF/CSV | ✓ | ✓ | ✓ |
| Import tasks from a file to a new checklist of their own or to an open one of their own | ✓ | ✓ | ✓ |
| Import tasks to a checklist for others or to any open checklist | | ✓ | ✓ |
| See all checklists; start checklists for others; reassign, reschedule, cancel and reopen | | ✓ | ✓ |
| Create and change templates, schedules and categories | | ✓ | ✓ |
| Delete checklists | | | ✓ |
| Manage users and roles, set organization name | | | ✓ |

The server enforces these permissions; the interface only hides what a user cannot do. Checklists assigned to
someone else are not visible to employees at all.

## Single sign-on and Business Suite

The app can sign people in through an OpenID Connect provider such as Keycloak, Microsoft Entra ID or any other
standard provider. In [Business Suite](https://github.com/JSP-IT/jsp-business-suite) this is set up for you:
one sign-in for all the suite's apps, the suite dashboard shows the app's numbers and the person's checklists for
the day, the dashboard's bell tells them about checklists that need them, the suite's calendars show their checklist
deadlines, the app shows the suite's bell and the administrators' messages, other apps such as Meeting Minutes send tasks here
as checklists, an administrator can fill the app with demo data and remove it again, and the suite moves the app's
data to another installation.

Register the app at the provider as a confidential client with:

- redirect URI `PUBLIC_URL/auth/oidc/callback`, post-logout redirect URI `PUBLIC_URL/`;
- back-channel logout URL `<address of the app>/auth/oidc/backchannel-logout`, with the session id (`sid`) in the token.
  The provider calls it, so the address must be one that the provider reaches;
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
- **Signing out** also ends the session at the provider. When the person signs out somewhere else, such as on the suite's
  dashboard or in another app, or an administrator ends their session at the provider, the provider tells the app
  (OpenID Connect Back-Channel Logout), and the session here ends at once. An open page then goes to the sign-in at its
  next request. Sessions with a password, and those in other browsers, stay.
- **Suite summary.** `GET /api/suite/summary` answers the suite dashboard with the numbers of overdue checklists,
  checklists due today, the person's own open checklists and shared open checklists, counted with the person's own
  permissions, each linking to the filtered checklist list. It accepts only the provider's access tokens whose
  audience includes the app's client.
- **Suite notifications.** `GET /api/suite/notifications?since=<RFC 3339 time>` gives the suite dashboard's bell the
  person's own notifications since `since` (default 30 days back), at most 100, newest first: open checklists that
  someone else gave the person, the person's open checklists due today and those that are late, and comments by
  others on checklists the person is responsible for. It is authenticated like the summary, for every role. See
  [Notifications and messages](#notifications-and-messages-in-the-suite).
- **Suite feed.** `GET /api/suite/feed?date=YYYY-MM-DD&tz=<IANA zone>` gives the suite dashboard's "Today" feed the
  open checklists due on the day and the checklists completed during it (up to now), with who completed them: all that
  the person can see in the app, each marked as the person's own or not. Without `date` and `tz` the day is today in the server's time
  zone. It is authenticated like the summary.
- **Suite agenda.** `GET /api/suite/agenda?from=YYYY-MM-DD&to=YYYY-MM-DD&tz=<IANA zone>` gives the suite's calendars
  the person's agenda of up to 92 days: their own and the shared open checklists, and those that the schedules will
  create, so recurring checklists show up in advance. With `scope=all`, for the dashboard's Today, it has every checklist
  the person can see, by the same rule as the numbers of the summary. An overdue checklist stays until it is done. A
  checklist keeps its id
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
  real data. Two of the demo checklists are the tasks that Contract Reminder and Document Expiry Tracker say in their own
  demo data they have sent here; the answer has their addresses, so that the suite can link them from those apps.
- **Suite tasks.** Other apps of the suite send tasks here, for example Meeting Minutes the action items of a
  meeting. `GET /api/suite/tasks/targets` offers one target, a new one-off checklist, and `POST /api/suite/tasks`
  creates it: a checklist that comes from no template or schedule, with the task's title as its title and its one
  required item, the task's detail as its description and the task's due date (today if it has none). Any role may
  send tasks, as any role can start checklists. The responsible person is matched by email address to an active
  user (never to a demo user): managers and administrators can give the checklist to anyone, or share it with the
  team when no one is named; employees start checklists only for themselves, as in the app. When the named person is
  not found or may not be assigned, the checklist goes to the person who sent it, and the answer says so. The
  checklist shows where it came from, for example "From Meeting Minutes: Weekly meeting 7.12.2026" with a link
  ("Sovelluksesta Kokousmuistio: ..." in Finnish), also on its PDF. The same `Idempotency-Key` from the same person
  returns the checklist created earlier instead of a second one; deleting the checklist frees the key. Otherwise the
  checklist is like any other: in the lists, the Today view, history, and the suite summary, feed, agenda and
  notifications. The app sends no emails. These endpoints are authenticated like the summary.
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
and the [API reference](docs/api.md#business-suite-tasks).

### Notifications and messages in the suite

With `SUITE_URL` set and single sign-on on, the app shows the **suite bar**: next to the link back to the dashboard
(in the top bar on small screens) a bell with the person's number of unread notifications in the whole suite, which
opens the dashboard's notification panel, and the suite administrators' messages (a service break, for example) as
banners at the top of the page, each with **Dismiss**. A dismissed message is gone in every app of the suite.

- **What this app tells the bell.** `GET /api/suite/notifications` gives the dashboard the open checklists that
  someone else gave the person, by hand or as a task from another app (at the time they were made; checklists of a
  schedule are left out), the person's open checklists due today (from the start of the day) and those that are late
  (from the day after the due date: a new notification), and comments by others on checklists the person is
  responsible for. A changed due date makes the notification new again. Shared checklists are nobody's own and give
  no notifications. The dashboard keeps what the person has read.
- **How the page gets the bar.** After the page has appeared, it asks this app's own server (`GET /api/suite-bar`,
  with the session cookie), which asks the dashboard (`SUITE_INTERNAL_URL`, else `SUITE_URL`) with the person's own
  access token. The page asks again every five minutes while it is visible; the server keeps the dashboard's answer
  for a minute per session and waits at most 3 seconds for it. Dismissing
  (`POST /api/suite-bar/messages/<id>/dismiss`, with the CSRF header) is forwarded the same way.
- **The person's tokens.** For these calls the app keeps the person's access and refresh tokens from single sign-on
  with the session, encrypted (AES-256-GCM) with a key derived from the session cookie's random token, which only the
  browser holds. They are never sent to the browser or logged, and they are deleted when the person signs out or the
  session ends. An access token that expires within 30 seconds is refreshed at the provider with the app's client id
  and secret first, once per session even for parallel requests. They are kept only with `SUITE_URL` and single
  sign-on.
- **One language in the whole suite.** The app follows the language chosen on the dashboard or in any app: the
  dashboard's links open it in that language (`/auth/oidc/login?lang=fi` or `en`), and the bar's answer turns an open
  page, texts in place. It is saved as the person's language. When the person uses this app's own switch, this server
  tells the dashboard (`PUT /api/suite-bar/language`, at most 3 seconds; a failure does not stop the switch).
- **Nothing breaks.** Without `SUITE_URL` or single sign-on, for a password session or one from before version
  0.8.0, when the token cannot be refreshed, and when the dashboard is down, slow or answers something unexpected,
  the page shows only the link back to the dashboard, as before; it never asks the person to sign in for the bar.
  The dashboard's answer is checked (counts, lengths, `http` and `https` links only, the panel's address only under
  `SUITE_URL`) and its texts are shown as plain text.
- **Accessible.** The bell is a link named "Notifications" with the count in words ("3 unread") for screen readers,
  a polite announcement when the count grows while the page is open, and the banners say "Notice" or "Warning" in
  words; both themes meet WCAG AA.

### Moving to another suite installation

Business Suite moves everything this app holds to another installation, for example from a hosted suite to
your own server: categories, templates with every version, schedules, checklists with their items, notes and
comments, the company name and the people they refer to. The suite's dashboard exports the data of every app into
one package and imports it into the apps of a new, empty installation; the records keep their ids, so links between
the apps keep working. Demo data, passwords and sessions are not moved. People are matched by email address and
sign in to the new installation with single sign-on as before. See the
[suite's README](https://github.com/JSP-IT/jsp-business-suite#readme) and the
[API reference](docs/api.md#business-suite-export-and-import).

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
into `checklist_items`, so later template changes never rewrite history; an imported task is added as an item of its own
with the unique `source_id` of its file; `UNIQUE(schedule_id, occurrence_date)`
makes generation idempotent. Checklists have `comments`; templates have an optional `category`. `users` and
`sessions` handle sign-in; `settings` holds the organization name. Whether a checklist or item is overdue is
computed from its due date and the server's current date, not stored.

## Security

- Single sign-on uses the authorization code flow with PKCE, `state` and `nonce`; ID tokens are checked for their
  signature, issuer, audience, expiry and nonce. The suite endpoints (summary, notifications, feed, agenda, demo data,
  tasks, export and import) accept only signed access tokens for the app's client; they use no cookie, so they need no CSRF header. Users created by single sign-on have no usable password.
- Starting single sign-on and its callback (120 requests a minute), each suite endpoint (600 a minute) and the suite
  bar's routes (600 a minute) are rate-limited per client address; too many requests get 429 with `Retry-After`.
- With `SUITE_URL` and single sign-on, the person's provider tokens are kept with the session, encrypted
  (AES-256-GCM) with a key derived from the session cookie's token, so a copy of the database alone does not reveal
  them. They never reach the browser or the logs and are deleted with the session.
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
- The database file is created with `0600` permissions. Your data stays on your server, unless you connect the
  app to [other applications](#integrations-with-other-jsp-it-applications). In [isolated mode](#isolated-mode) the server
  opens no connections at all.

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

With [several organizations](#several-organizations-on-one-server), the folder `/data/<name>` has the database of one
organization. To restore only one, take its file out of the folder of the organizations, wait until its address answers 404,
copy its data back and return the file. The folder of the files needs a backup too.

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
  installed Edge or Chrome through `playwright-core`). Give a second instance seeded with `--lang fi` (its own
  `DATABASE_PATH` and `PORT`) as a second address to also take the Finnish set into `docs/screenshots/fi/` with
  the same file names, for example `node scripts/screenshots.mjs http://localhost:3000 http://localhost:3001`.

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). All production dependencies use MIT-compatible licenses; CI checks this on every change. See
[docs/dependency-licenses.md](docs/dependency-licenses.md).
