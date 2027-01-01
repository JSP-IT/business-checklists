# API reference

The web client talks to the server through this JSON API. You can use it for scripts and integrations.

- **Base URL:** the server address, for example `http://localhost:3000`. All paths start with `/api`.
- **Authentication:** sign in with `POST /api/auth/login`. The server sets the `bc_session` cookie, which you send
  with every following request.
- **CSRF:** every `POST`, `PUT`, `PATCH` and `DELETE` request must carry the header
  `X-Requested-With: business-checklists`. Requests without it are rejected with `403`. The Business Suite
  endpoints under `/api/suite/` use a bearer token instead of the session cookie and need no such header.
- **Dates** are `YYYY-MM-DD` in the server's local time zone. **Timestamps** are ISO 8601 in UTC.
- **Roles:** *employee* < *manager* < *admin*. The column *Role* gives the lowest role that may call the endpoint.
  Employees only see checklists assigned to them or shared (unassigned); other checklists return `404`.

## Errors

Errors are JSON: `{ "error": "<code>", "message": "<text>" }`.

| Status | `error` | Meaning |
|---|---|---|
| 400 | `validation` | Invalid input; `issues` lists the fields (`path`, `message`) |
| 401 | `unauthenticated`, `invalid_credentials` | No valid session, or wrong email or password |
| 403 | `csrf`, `forbidden` | Missing CSRF header, or the role is not sufficient |
| 404 | `not_found` | No such object, or the user may not see it |
| 409 | see below | The request conflicts with the current state |
| 429 | `rate_limited` | Too many failed sign-ins, or too many requests to single sign-on (120 a minute per client address for `/auth/oidc/login` and for `/auth/oidc/callback`), to a suite endpoint or to a suite bar route (600 a minute per client address and route); try again later. The response has `Retry-After`. |

Conflict codes: `required_items_open` (complete every required item first), `not_open` (the checklist is completed
or cancelled), `already_open`, `template_archived`, `unknown_user` (the responsible person is not an active user),
`unknown_category`, `category_exists`, `not_a_destination` (tasks cannot be imported to this checklist), and the user management codes `email_taken` and `last_admin`.

## Authentication and profile

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/health` | – | `{ "status": "ok" }` |
| GET | `/api/auth/status` | – | `{ setupRequired, user, organizationName, localLogin, sso, suiteUrl, suiteBar, canChangePassword }`. `suiteBar` is `true` when the suite bar may be shown (see [Suite bar](#suite-bar)). `sso` is `{ providerName }` when single sign-on is on, otherwise `null`. With single sign-on only (`AUTH_LOCAL_LOGIN=false`) also `ssoAuto` and `signedOut`: `ssoAuto` is `true` when nobody is signed in and the sign-in page should go straight to `/auth/oidc/login`; the response then sets the 60-second cookie `bc_sso_auto`, and while it lasts `ssoAuto` is `false` (loop guard). `signedOut` is `true` after sign-out (cookie `bc_signed_out`, 10 minutes, cleared at the next signed-in status), and then `ssoAuto` is `false`. `setupCode` is `true` when setup asks for a code from the server's log, and `isolated` is `true` for administrators in isolated mode; otherwise they are left out. |
| POST | `/api/auth/setup` | – | First administrator `{ name, email, password, locale }`; only on an empty database. `404` with `AUTH_LOCAL_LOGIN=false`. In isolated mode, when there are users but no administrator has a password, it needs `code` from the server's log (`400` with `wrong_setup_code` otherwise); if the email address is an existing user's, that user gets the password. |
| POST | `/api/auth/login` | – | `{ email, password }`. `404` with `AUTH_LOCAL_LOGIN=false`. |
| POST | `/api/auth/logout` | – | Ends the session. For a single sign-on session the response has `logoutUrl`, the provider's sign-out address, where the client goes next. With single sign-on only it sets the `bc_signed_out` cookie, so the sign-in page shows a notice instead of going to the provider again. |
| GET | `/api/me` | employee | The signed-in user |
| PATCH | `/api/me` | employee | `{ name?, locale?, fromSuite? }`. `locale` is `en` or `fi`; with a [suite bar](#suite-bar) a new one is also told to the dashboard, unless `fromSuite` is `true` (the page got it from the bar). |
| POST | `/api/me/password` | employee | `{ currentPassword, newPassword }` (at least 10 characters). `404` for users without a password and with `AUTH_LOCAL_LOGIN=false`. |

## Single sign-on

These are outside `/api` and available when `OIDC_ISSUER` is set (otherwise `404`). The first two are browser navigations.

| Method | Path | Description |
|---|---|---|
| GET | `/auth/oidc/login?next=<path>&lang=<fi or en>` | Starts sign-in at the provider (authorization code flow with PKCE). `next` is a local path to return to. `lang`, optional, is the language chosen in the suite: it goes to the provider as `ui_locales` and is saved for the person before the first page. Another value is ignored. |
| GET | `/auth/oidc/callback` | The provider returns here (`PUBLIC_URL/auth/oidc/callback`). Starts a session and redirects to `next`, or shows why sign-in failed (`400`, `403` or `503`). |
| POST | `/auth/oidc/backchannel-logout` | The provider tells that a session has ended there (OpenID Connect Back-Channel Logout 1.0): a form with `logout_token`. Ends the app's sessions of the token's `sid`, or without it all the single sign-on sessions of its `sub`. `200` with an empty body, also when there were none; `400` with `error: "invalid_request"` for a token that is not valid; `503` with `error: "unavailable"` when the provider's keys cannot be read. |

## Business Suite summary

`GET /api/suite/summary` gives the [Business Suite](https://github.com/JSP-IT/jsp-business-suite) dashboard the
person's numbers (integration contract version 1). It needs single sign-on (`404` otherwise) and a bearer access
token of the provider whose audience includes the app's client; it uses no session cookie or CSRF header. The
role comes from the token. `Accept-Language` chooses Finnish or English labels.

```
GET /api/suite/summary
Authorization: Bearer <access token>
Accept-Language: fi
```

```json
{
  "contract": 1,
  "app": "business-checklists",
  "items": [
    { "id": "overdue", "label": "Overdue checklists", "value": 2, "tone": "danger", "url": "https://checklists.example.com/checklists?status=overdue" },
    { "id": "due_today", "label": "Due today", "value": 1, "tone": "warning", "url": "https://checklists.example.com/checklists?status=today" },
    { "id": "my_open", "label": "My open checklists", "value": 4, "tone": "neutral", "url": "https://checklists.example.com/checklists?status=active&assignee=me" },
    { "id": "shared_open", "label": "Shared open checklists", "value": 1, "tone": "neutral", "url": "https://checklists.example.com/checklists?status=active&assignee=unassigned" }
  ]
}
```

The counts follow the person's permissions like the checklist list: employees count their own and shared
checklists. `overdue` and `due_today` are `neutral` when zero. Errors: `401` with `WWW-Authenticate: Bearer` for a
missing or invalid token, `403` for a person without a role in the app or a disabled user, `503` when the provider
cannot be reached.

## Business Suite notifications

`GET /api/suite/notifications` gives the suite dashboard's bell and notification panel what the person must do or
know in this app. It is authenticated like the summary, with the same errors, and every role may use it. `since`
(optional, an RFC 3339 time with an offset, default 30 days back) is the oldest time wanted; anything else gives
`400` with `error: "validation"`. The app does not keep what the person has read: the dashboard does.

```
GET /api/suite/notifications?since=2026-11-13T08:00:00Z
Authorization: Bearer <access token>
Accept-Language: en
```

```json
{
  "contract": 1,
  "app": "business-checklists",
  "kinds": [
    { "id": "checklist_assigned", "label": "Checklists given to you by someone else" },
    { "id": "checklist_due_today", "label": "Your checklists due today" },
    { "id": "checklist_overdue", "label": "Your overdue checklists" },
    { "id": "comment_on_your_checklist", "label": "Comments by others on your checklists" }
  ],
  "items": [
    { "id": "checklist_due_today:41", "kind": "checklist_due_today", "severity": "warning", "title": "Checklist due today: Closing routine", "detail": "2 of 6 items done", "time": "2026-12-13T00:00:00+02:00", "url": "https://checklists.example.com/checklists/41" },
    { "id": "comment_on_your_checklist:118", "kind": "comment_on_your_checklist", "severity": "info", "title": "New comment on your checklist: Monthly fire safety check", "detail": "Maija Virtanen: The extinguisher in the storeroom was moved.", "time": "2026-12-12T15:40:12+02:00", "url": "https://checklists.example.com/checklists/37" },
    { "id": "checklist_overdue:35", "kind": "checklist_overdue", "severity": "danger", "title": "Checklist overdue, was due 10 Dec 2026: Weekly cleaning", "detail": "0 of 8 items done", "time": "2026-12-11T00:00:00+02:00", "url": "https://checklists.example.com/checklists/35" },
    { "id": "checklist_assigned:37", "kind": "checklist_assigned", "severity": "info", "title": "Checklist given to you: Monthly fire safety check", "detail": "From Maija Virtanen, due 15 Dec 2026", "time": "2026-12-08T09:12:45+02:00", "url": "https://checklists.example.com/checklists/37" }
  ]
}
```

- `checklist_assigned` (`info`): an open checklist of the person that someone else started for them, in the app or
  as a task from another app of the suite. `time` is when it was made. Checklists that a schedule creates are not
  included: they show up as due. A checklist given to the person later, by changing the responsible person, keeps
  the time it was made.
- `checklist_due_today` (`warning`): the person's own open checklist is due today. `time` is the start of the day in
  the server's time zone (`TZ`).
- `checklist_overdue` (`danger`): the person's own open checklist is past its due date. `time` is the start of the
  day after the due date, so it is a new notification, with its own `id`, after the "due today" one. A due date
  moved later gives either kind a later `time`, which makes it new again in the dashboard.
- `comment_on_your_checklist` (`info`): someone else commented on a checklist the person is responsible for, at the
  time of the comment. The `id` is the comment's. `detail` is the author and the comment on one line, shortened to
  200 characters.
- Shared checklists (with no responsible person) are nobody's own and give no notifications. A completed or
  cancelled checklist is no longer given, due or late, but comments on it still count; a deleted checklist gives none.
- `kinds` lists every kind the app can send to the person (the same for every role). Items are newest first, at most
  100, never before `since` or in the future.

## Suite bar

With `SUITE_URL` and single sign-on, the web client shows the suite's notification bell and the administrators'
messages. It asks these routes with the session cookie; the server asks the dashboard
(`SUITE_INTERNAL_URL`, else `SUITE_URL`) with the person's own access token, which never reaches the browser.
`/api/auth/status` has `suiteBar: true` when the bar may be shown.

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/suite-bar` | employee | `{ unread, unreadText, complete, panelUrl, messages: [{ id, severity, text, link }], language? }`, checked and cleaned from the dashboard's answer: `unread` a whole number, `unreadText` at most 40 characters, `panelUrl` only under `SUITE_URL` (else `SUITE_URL/notifications`), at most 10 messages with `severity` `info` or `warning`, `text` 1 to 500 characters and `link` an `http(s)` address or `null`. `language` is `fi` or `en`, and missing when the person has not chosen one in the suite. `204` when there is no bar: no `SUITE_URL` or single sign-on, no token in the session (a password session or one from before 0.8.0, or a failed refresh), or the dashboard refused, did not answer within 3 seconds or answered something else. The answer is kept for a minute per session. `Cache-Control: no-store`. |
| POST | `/api/suite-bar/messages/:id/dismiss` | employee | Dismisses the message at the dashboard (and so in every app) and forgets the kept answer. Needs the CSRF header like every change. Always `204`, also when the dashboard cannot be reached. |

Both routes are rate-limited (600 requests a minute per client address and route).

## Business Suite feed

`GET /api/suite/feed` gives the suite dashboard's "Today" feed the person's checklists for a day. It is
authenticated like the summary above, with the same errors. `date` (`YYYY-MM-DD`) and `tz` (an IANA time zone such
as `Europe/Helsinki`) choose the day; without them it is today in the server's time zone (`TZ`). An invalid `date`
or `tz` gives `400` with `error: "validation"`.

```
GET /api/suite/feed?date=2026-12-07&tz=Europe/Helsinki
Authorization: Bearer <access token>
Accept-Language: en
```

```json
{
  "contract": 1,
  "app": "business-checklists",
  "date": "2026-12-07",
  "items": [
    { "id": "checklist:12:due", "kind": "agenda", "time": "2026-12-07T00:00:00+02:00", "allDay": true, "title": "Checklist due: Opening routine", "detail": "Your checklist, 2 of 6 items done", "tone": "warning", "url": "https://checklists.example.com/checklists/12", "mine": true },
    { "id": "checklist:9:completed", "kind": "activity", "time": "2026-12-07T08:41:12+02:00", "allDay": false, "title": "Checklist completed: Cash register check", "detail": "Completed by Shop Employee", "tone": "good", "url": "https://checklists.example.com/checklists/9", "mine": false }
  ]
}
```

- `agenda` (all day): open checklists due on the date that the person can see like in the checklist list (employees:
  their own and shared ones; managers and admins: all), own ones first, then shared ones, and on a later date also the checklists that the schedules will create (see the agenda below). `tone` is
  `danger` for a date before today in `tz`, `warning` for today and `neutral` for later dates; the title of an overdue one says so. A checklist of a
  schedule has the id `schedule:<schedule id>:<occurrence date>`, other checklists `checklist:<id>:due`.
- `activity` (`good`): checklists completed during the day, up to now, that the person can see like in the
  checklist list, with who completed them.
- `mine` is `true` for a checklist that is assigned to the person or that they completed, compared by the user, and
  `false` for a shared one and another person's.
- At most 50 items, sorted by `time`. Titles are cut to 160 characters.

## Business Suite agenda

`GET /api/suite/agenda` gives the suite's calendars the person's checklists of a range of days. It is authenticated
like the summary, with the same errors. `from` and `to` (`YYYY-MM-DD`,
inclusive, `to` not before `from`, at most 92 days) are required; `tz` (an IANA time zone) defines the days and
defaults to the server's time zone. Anything else gives `400` with `error: "validation"`.

`scope` (optional) chooses whose checklists. Without it there are the person's own and the shared ones, for a personal
calendar. `scope=all`, which the dashboard's Today uses, gives every checklist that the person can see in the app, as in
the feed: with it the items before today are as many as the summary's `overdue`, and the items of today as many as
`due_today`, as long as the range covers them. Any other value is ignored.

```
GET /api/suite/agenda?from=2026-12-01&to=2026-12-31&tz=Europe/Helsinki
Authorization: Bearer <access token>
Accept-Language: en
```

```json
{
  "contract": 1,
  "app": "business-checklists",
  "from": "2026-12-01",
  "to": "2026-12-31",
  "items": [
    { "id": "checklist:12:due", "kind": "agenda", "time": "2026-12-07T00:00:00+02:00", "allDay": true, "title": "Checklist due: Opening routine", "detail": "Your checklist, 2 of 6 items done", "tone": "warning", "url": "https://checklists.example.com/checklists/12", "mine": true },
    { "id": "schedule:3:2026-12-11", "kind": "agenda", "time": "2026-12-11T00:00:00+02:00", "allDay": true, "title": "Checklist due: Weekly office maintenance", "detail": "Shared with the team, recurring, 5 items", "tone": "neutral", "url": "https://checklists.example.com/templates/7", "mine": false }
  ]
}
```

- Every item is an all-day `agenda` item at the start of its due date in `tz`, as in the feed: the open checklists
  due in the range, and the checklists that active schedules of active templates
  will create after today and that will be due in the range (recurring checklists expanded). Those link to their
  template until the schedule creates them.
- Ids are stable: a checklist of a schedule is `schedule:<schedule id>:<occurrence date>` before and after the
  schedule creates it, and every item has the same id as in the feed of its day.
- An open checklist stays on its due date with the tone `danger` until it is completed or cancelled. With `scope=all` its
  title says that it is overdue; without it the title stays the same, as calendars keep it.
- At most 500 items, sorted by `time` and then `id`: the first ones, or with `scope=all` the ones nearest to now.

## Business Suite demo data

`/api/suite/demo` lets the suite fill the app with example data and remove it again. It is authenticated like the
summary. `GET` needs any role in the app; `POST` and `DELETE` need the `admin` role (`403` otherwise). All three
answer:

```json
{ "contract": 1, "app": "business-checklists", "demo": { "present": true, "items": 257, "records": {
  "task-contract-deadline": "https://checklists.example.com/checklists/41",
  "task-document-renewal": "https://checklists.example.com/checklists/42" } } }
```

`items` is the number of demo records stored now (rows of every kind, including checklist items and comments).
`records` has the addresses of the demo checklists that the demo data of other apps refers to, so that the suite can
link them there; a checklist that is gone is left out, and without demo data there is no `records`.

| Method | Path | Description |
|---|---|---|
| GET | `/api/suite/demo` | Whether demo data is there. |
| POST | `/api/suite/demo?tz=<IANA zone>` | Replaces any demo data with a fresh set in the language of `Accept-Language` (`fi` or `en`, default `en`), dated relative to today in `tz` (default: the server's time zone; an invalid zone gives `400`). |
| DELETE | `/api/suite/demo` | Removes the demo data and nothing else. |

- The demo is a small café company: four demo users (Maija Virtanen, Juha Nieminen, Sanna Koivisto and Pekka
  Heinonen, with `@demo.invalid` addresses), the five sample categories (existing categories with the same name are
  used as they are), nine templates with eight schedules, a week of history and 20–30 checklists: completed ones,
  one completed earlier today, overdue ones, ones due today, this week, this month and later, with comments. The
  administrator who adds it is responsible for several checklists and schedules. The company name is filled in only
  when it is empty.
- Two of the checklists are tasks that Contract Reminder and Document Expiry Tracker say in their own demo data they
  have sent here: the notice deadline of the office lease and the renewal of an expired inspection. They name the app
  they came from, without a link to it.
- Every row the demo creates is marked (`demo` column, migration `003`), and so are the checklists that demo
  schedules create later. Real data is never changed when the demo is added. The app sends no email, reminders or
  webhooks, so demo data never notifies anyone; the suite endpoints show it like real data.
- `DELETE` removes exactly the marked rows. Real rows that refer to them are kept and detached as when the referred
  row is deleted: a checklist or schedule of a demo user becomes shared, a checklist of a demo template or schedule
  keeps its own copy of the items, a template in a demo category becomes uncategorized, and a company name filled in
  by the demo is emptied (one saved in the app is kept). Comments on demo checklists and versions of demo templates
  go with them.
- Demo users have no password and no single sign-on subject, and cannot sign in: password sign-in refuses them even
  if an administrator sets a password, and single sign-on never links a person to them by email address.

## Business Suite tasks

Other apps of the suite send tasks here, for example Meeting Minutes its action items. A task becomes a new one-off
checklist (not from a template or schedule) with one item. The endpoints are authenticated like the summary, with
the same errors (`401`, `403` for no role or a deactivated user, `404` without single sign-on), and need no CSRF
header. Every role can start checklists in the app, so every role may send tasks; how the checklist is assigned
follows the role, as in the app's own *Start a checklist*.

```
GET /api/suite/tasks/targets
Authorization: Bearer <access token>
Accept-Language: en
```

```json
{
  "contract": 1,
  "app": "business-checklists",
  "name": "Business Checklists",
  "targets": [
    { "id": "new", "title": "New one-off checklist", "detail": "A checklist with the task as its only item" }
  ]
}
```

`new` is the only target (Finnish: "Uusi kertaluonteinen tarkistuslista"). An existing checklist is
not offered, because the sending app follows the task by its checklist.

```
POST /api/suite/tasks
Authorization: Bearer <access token>
Content-Type: application/json
Idempotency-Key: meeting-minutes:action:41:business-checklists
```

```json
{
  "target": "new",
  "title": "Order the year-end inventory list",
  "detail": "Agreed in the weekly meeting.",
  "due": "2026-12-15",
  "assignee": "sara.nieminen@example.com",
  "source": { "app": "meeting-minutes", "title": "Weekly meeting 7.12.2026", "url": "https://meetings.example.com/meetings/12" }
}
```

| Field | Rules | Becomes |
|---|---|---|
| `target` | Required, `^[A-Za-z0-9_.:-]{1,80}$`; anything but `new` gives `404 unknown_target` | |
| `title` | Required, 1–160 characters after trimming | The checklist's title and its one (required) item |
| `detail` | Optional, at most 2000 characters, or `null` | The checklist's description |
| `due` | Optional `YYYY-MM-DD` or `null` | The due date; without one, today in the server's time zone |
| `assignee` | Optional email address, `""` or `null` | The responsible person, see below |
| `source` | Optional or `null`: `app` (required, `^[a-z0-9-]{1,40}$`), `title` (at most 200), `url` (`http`/`https`, at most 500) | Shown on the checklist |

Unknown fields are ignored. An invalid body gives `400` with `error: "validation"` and the fields that failed.

- **Assignment.** The `assignee` is matched case-insensitively to an active user of the app by email. Example
  (demo) users never match, as the new checklist is not example data. A manager or administrator can give the
  checklist to anyone matched; when no one is named, it is shared with the team (unassigned). An employee starts
  checklists only for themselves, so their task goes to them whoever is named. When the named person is not found
  or may not be assigned, the checklist goes to the caller (the person behind the token).
- **Source.** The checklist shows "From Meeting Minutes: Weekly meeting 7.12.2026" ("Sovelluksesta Kokousmuistio:
  ...") with a link to `url` that opens in a new tab, and the PDF export has a *Source* row. The app's name comes
  from the suite's apps (`meeting-minutes` is Meeting Minutes); an unknown app is shown by its id.
  `GET /api/checklists/:id` returns it as `source: { app, appName, title, url }`, or `null` for a checklist started
  in the app.
- **Idempotency.** With `Idempotency-Key` (optional, `^[A-Za-z0-9_.:-]{1,80}$`; an invalid key gives `400`), the
  same key from the same person returns the checklist created earlier with `200` instead of creating another one.
  The key is stored with the checklist: it stays when the checklist is edited, and once the checklist is deleted the
  key creates a new one.
- The checklist then is like any other: it shows in the app's lists, the Today view and history, and in the suite
  summary, feed and agenda. The app sends no notifications.

Response `201` (`200` for a repeated key):

```json
{
  "contract": 1,
  "app": "business-checklists",
  "task": {
    "id": "checklist-981",
    "title": "Order the year-end inventory list",
    "url": "https://checklists.example.com/checklists/981",
    "assignee": "sara.nieminen@example.com",
    "assignment": "assignee"
  }
}
```

`assignee` is the email address of the person the checklist went to, or `null` when it is shared with the team.
`assignment` tells which: `assignee` (the person named), `caller` (the person behind the token) or `unassigned`. For
a repeated key the answer describes the checklist as it is now, with its current title and responsible person.

### Task status

The app that sent tasks asks how they are doing (a pull model), for example Meeting Minutes, which shows the status
on its action items and marks an action item done when its checklist is completed.

```
GET /api/suite/tasks?ids=checklist-981,checklist-982
Authorization: Bearer <access token>
```

```json
{
  "contract": 1,
  "app": "business-checklists",
  "tasks": [
    {
      "id": "checklist-981",
      "title": "Order the year-end inventory list",
      "url": "https://checklists.example.com/checklists/981",
      "assignee": "sara.nieminen@example.com",
      "status": "done",
      "doneAt": "2026-12-14T13:20:00.000Z"
    }
  ]
}
```

- Any role. `ids` are 1 to 50 task ids as `POST /api/suite/tasks` gave them, separated by commas; repeated ids count
  once. A missing, empty or invalid list (an id outside `^[A-Za-z0-9_.:-]{1,80}$`), or more than 50 ids, gives `400`
  with `error: "validation"`.
- The answer has, in the order of `ids`, the checklists that exist and that the person may open in the app: managers
  and administrators every checklist, employees their own and the team's. A deleted checklist, one the person may
  not open and an id of another form are left out.
- `status` is `open`, `done` (the checklist was completed) or `cancelled`. `doneAt` is when the checklist was
  completed (UTC), or `null` unless `status` is `done`; a reopened checklist is `open` again. `title`, `url` and
  `assignee` are as in the `POST` answer, as the checklist is now.

## Tasks from a stock count

These import the discrepancies that Stock Counter saved in a file. The file is defined in
[discrepancy-tasks.md](discrepancy-tasks.md). They use the session cookie and the CSRF header like the other endpoints of
the web client, and are there without single sign-on and in isolated mode too.

| Method | Path | Role | Description |
|---|---|---|---|
| POST | `/api/discrepancy-tasks/preview` | employee | `{ file, lang? }`: what the file proposes, in the language `lang` (default the user's). Creates nothing. The body is at most 1 MB. |
| POST | `/api/discrepancy-tasks/import` | employee | `{ file, destination, tasks }`: creates the chosen tasks, all or none. The body is at most 6 MB. |

`file` is the content of the file as JSON. The preview answers:

```json
{
  "count": { "name": "Varasto, joulukuu 2026", "completedAt": "2026-12-30T14:05:00.000Z" },
  "checklistTitle": "Stock count discrepancies: Varasto, joulukuu 2026",
  "tasks": [
    {
      "sourceId": "stock-counter:discrepancy:3f2a9c0d5b7e4816a1c4d8e2f6079b35-12",
      "kind": "missing",
      "product": { "sku": "KAH-003", "barcode": "", "name": "Espressopavut 500 g", "location": "Hylly A", "unit": "kpl" },
      "expected": "20 kpl",
      "counted": "18 kpl",
      "difference": "−2 kpl",
      "title": "Investigate missing stock: Espressopavut 500 g",
      "instructions": "Stock count: Varasto, joulukuu 2026\nProduct: Espressopavut 500 g\n…",
      "imported": null
    }
  ],
  "destinations": [{ "id": 12, "title": "Warehouse week", "dueDate": "2026-12-31", "assigneeName": null }]
}
```

- `kind` is `missing`, `surplus` or `not_listed`. `expected` and `counted` are `null` as in the file.
- `imported` is `null` for a new task. For one that is in the app already it is `{ "checklist": { id, title, status } }`, or
  `{ "checklist": null }` when the user may not open the checklist.
- `destinations` has the open checklists that the user may add the tasks to, by due date, at most 500.

The import takes the same file with the choices:

```json
{
  "file": { "format": "stock-counter-discrepancy-tasks", "…": "…" },
  "destination": { "type": "new", "title": "Stock count follow-up", "dueDate": "2027-01-08", "assigneeId": null },
  "tasks": [
    { "sourceId": "stock-counter:discrepancy:3f2a9c0d5b7e4816a1c4d8e2f6079b35-12", "title": "Look for the espresso beans", "instructions": "Shelf A, then the café" }
  ]
}
```

- `destination` is `{ "type": "new", title, dueDate, assigneeId? }` or `{ "type": "existing", checklistId }`. A new checklist
  of an employee is always their own. Employees can add only to their own open checklists: a shared one gives `403`, someone
  else's `404`.
- `tasks` has 1 to 200 tasks of the file. `title` is 1–300 characters and `instructions` at most 4000.
- The answer is `{ checklistId, created, alreadyImported }`: `201` when tasks were created, `200` when all of them were in the
  app already. Then `created` is 0, `checklistId` is `null` and no checklist is made. `alreadyImported` lists the
  `sourceId`s that were left out.

Errors with `400`: `unsupported_format` (another kind of file), `unsupported_version` (from a newer Stock Counter),
`invalid_file` (`message` tells the field), `unknown_task` (a chosen task is not in the file) and `validation`. With `409`:
`not_open`, `not_a_destination` and `unknown_user`. With `413`: the body is too large.

An item of `GET /api/checklists/:id` has `sourceApp`: `stock-counter` or `security-audit-toolkit` for an imported one,
otherwise `null`. Its `sourceUrl` is the address that opens the risk of a corrective action, or `null`.

## Tasks from corrective actions

These import the corrective actions of Security Audit Toolkit. The file is defined in
[corrective-actions.md](corrective-actions.md). Everything that is not told here is as in
[Tasks from a stock count](#tasks-from-a-stock-count): the roles, the limits of the body, `imported`, `destinations`, the
body and the answer of the import, and the errors.

| Method | Path | Role | Description |
|---|---|---|---|
| POST | `/api/corrective-actions/preview` | employee | `{ file, lang? }`: what the file proposes. Creates nothing. |
| POST | `/api/corrective-actions/import` | employee | `{ file, destination, tasks }`: creates the chosen tasks, all or none. |

The preview answers:

```json
{
  "exportedAt": "2027-01-01T10:00:00.000Z",
  "checklistTitle": "Corrective actions of a security review",
  "tasks": [
    {
      "sourceId": "security-audit-toolkit:action:7c1f0a52-3d0b-4f6e-9a57-2b8f4c6d1e90",
      "severity": "critical",
      "risk": { "number": 12, "title": "Remote access lacks two-step sign-in" },
      "dueOn": "2027-02-01",
      "url": "https://audit.example.com/o/1/risks/12",
      "title": "Require two-step sign-in for remote access",
      "instructions": "Turn on two-step sign-in …\n\nSeverity: critical\nRisk R-12: Remote access lacks two-step sign-in\nDue: 1 Feb 2027",
      "shortened": false,
      "imported": null
    }
  ],
  "destinations": []
}
```

- `dueOn` and `url` are `null` as in the file. `shortened` is `true` when the instructions of the file did not fit.
- The import takes the link of each task from `file`, so `tasks` has only `sourceId`, `title` and `instructions`.
- `400` with `invalid_actions` means that something in the file is wrong. `message` is a sentence about the first problem, in
  the language `lang` of the preview, otherwise in the user's.

## Business Suite export and import

The suite moves an organization's data from one installation to another (for example from a hosted suite to its own
server) with these endpoints: its dashboard gathers every app's export into one package and later feeds it to the
apps of an empty installation. They are authenticated like the summary, with the same errors (`401`, `403` for no
role or a deactivated user, `404` without single sign-on), need the `admin` role (`403` otherwise) and no CSRF
header.

| Method | Path | Description |
|---|---|---|
| GET | `/api/suite/export` | The whole export document, `application/json`. |
| GET | `/api/suite/import` | Whether the app can take an import. |
| POST | `/api/suite/import` | Loads an export document into the empty app. Body up to 64 MB; the token is checked before the body is read. |

### Export document

```json
{
  "contract": 1,
  "app": "business-checklists",
  "format": "business-checklists-suite-export",
  "formatVersion": 1,
  "appVersion": "0.8.0",
  "exportedAt": "2026-12-08T10:15:00.000Z",
  "users": [
    { "ref": "u1", "email": "maija@example.com", "name": "Maija Virtanen", "active": true, "prefs": { "locale": "fi" } }
  ],
  "data": {
    "settings": { "organizationName": "Example Ltd" },
    "categories": [], "templates": [], "templateVersions": [], "templateItems": [],
    "schedules": [], "checklists": [], "checklistItems": [], "comments": []
  },
  "counts": { "categories": 5, "templates": 9, "schedules": 8, "checklists": 240, "comments": 31 }
}
```

- `users` lists every user of the app except demo users, sorted by email address (in lower case, the identity
  across installations); `ref` (`u1`, `u2`, ...) follows that order. `active` is `false` for a deactivated user and
  `prefs` holds the user's language. Roles, passwords, sessions and single sign-on subjects are never exported: the
  role comes from single sign-on.
- `data` has the company name and one array per table, each sorted by `id`, with the records' own ids. Fields are
  the table's columns in camelCase; a user is given by `ref` (or `null`), the names kept with the history
  (`completedByName`, `doneByName`, `authorName`) stay as they are:

| Array | Fields |
|---|---|
| `categories` | `id`, `name`, `color`, `createdAt` |
| `templates` | `id`, `categoryId`, `currentVersion`, `archivedAt`, `createdBy`, `createdAt`, `updatedAt` |
| `templateVersions` | `id`, `templateId`, `version`, `title`, `description`, `createdBy`, `createdAt` |
| `templateItems` | `id`, `versionId`, `position`, `title`, `instructions`, `required` |
| `schedules` | `id`, `templateId`, `frequency`, `interval`, `weekdays` (1 = Monday), `monthDay`, `month`, `startDate`, `endDate`, `dueOffsetDays`, `assignee`, `active`, `lastGeneratedOn`, `createdAt`, `updatedAt` |
| `checklists` | `id`, `templateId`, `templateVersion`, `scheduleId`, `occurrenceDate`, `title`, `description`, `categoryId`, `assignee`, `dueDate`, `status`, `completionNote`, `completedAt`, `completedBy`, `completedByName`, `createdBy`, `createdAt`, `updatedAt`, `sourceApp`, `sourceTitle`, `sourceUrl`, `suiteKey` (a task's `Idempotency-Key`) |
| `checklistItems` | `id`, `checklistId`, `position`, `title`, `instructions`, `required`, `done`, `doneAt`, `doneBy`, `doneByName`, `note`, `sourceId` (of an [imported task](discrepancy-tasks.md), otherwise `null`; missing in the exports of older versions), `sourceUrl` (of a [corrective action](corrective-actions.md)'s risk, otherwise `""`; missing in the exports of older versions) |
| `comments` | `id`, `checklistId`, `user`, `authorName`, `body`, `createdAt` |

- Demo data is never exported. Real records are exported as `DELETE /api/suite/demo` would leave them: a reference
  to a demo record is `null` (a checklist of a demo template or user), and what removing the demo would delete with
  it (a comment on a demo checklist) is left out. A company name the demo filled in is `""`.
- `schedules[].lastGeneratedOn` comes along, so the new installation does not create the same checklists again.
- The same database gives the same document apart from `exportedAt`. `counts` are the numbers of exported records
  of the main kinds.

### Import status

```json
{
  "contract": 1,
  "app": "business-checklists",
  "empty": true,
  "blocking": {},
  "demo": false,
  "accepts": [{ "format": "business-checklists-suite-export", "formatVersions": [1] }],
  "importedFrom": null
}
```

`empty` is `true` when the app has no categories, templates, schedules, checklists or comments of its own; users,
the company name and demo data do not count. `blocking` gives the counts of the own records that make it non-empty.
`demo` tells whether demo data is there, and `importedFrom` is the `exportId` of the last successful import.

### Import

```json
{
  "contract": 1,
  "exportId": "5b0c7c9e-2f4e-4a51-9d1c-7f0b8c4a2e11",
  "document": { "...": "the export document" },
  "urlRewrites": [{ "from": "https://meetings.old.example", "to": "https://meetings.new.example" }]
}
```

- The whole document is checked before anything is written, and the import is one transaction: on any error
  nothing changes.
- `400 { "error": "unsupported_format" }`: `format` is not `business-checklists-suite-export` or `formatVersion`
  is newer than the app knows. `400 { "error": "invalid_document", "detail": "..." }`: wrong types, values the app
  would refuse, duplicate ids, references to records or users that are not in the document, or an invalid
  `exportId` or `urlRewrites`. `409 { "error": "not_empty", "blocking": { ... } }`: the app has records of its own.
- Demo data does not block: the import removes it first, as `DELETE /api/suite/demo` does.
- Users are matched by email address without regard to case (for example the administrator who runs the import).
  Others are created with the exported name, language and active state, the `employee` role, no password and no
  single sign-on subject; their first single sign-on links them by their verified email address and gives them their
  role.
- Records keep their ids; new records get ids after them. The company name is replaced by the imported one.
- `urlRewrites` change the start of the source address (`sourceUrl`) of a checklist or an item: a leading `from`
  is replaced with `to`, the longest `from` first. Other text is left alone.
- The import sends nothing: the app has no email, reminders or webhooks.

Response `200`:

```json
{
  "contract": 1,
  "app": "business-checklists",
  "imported": { "categories": 5, "templates": 9, "schedules": 8, "checklists": 240, "comments": 31 },
  "users": { "matched": 1, "created": 6 }
}
```

## Today view

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/dashboard` | employee | `{ today, counts: { overdue, dueToday, open, completedThisWeek }, mine, shared, overdue, recentlyCompleted, upcoming }`. `upcoming` lists scheduled dates of the next 7 days. Also creates any due checklists first. |

## Checklists

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/checklists` | employee | List with paging, see the query below |
| POST | `/api/checklists` | employee | Start a checklist `{ templateId, dueDate, assigneeId?, title? }`. Employees always start it for themselves. |
| GET | `/api/checklists/:id` | employee | Details with items, comments and `permissions: { canWork, canManage, canDelete }` |
| PATCH | `/api/checklists/:id` | manager | `{ title?, dueDate?, assigneeId? }` (`null` = shared) |
| DELETE | `/api/checklists/:id` | admin | Delete permanently |
| PATCH | `/api/checklists/:id/items/:itemId` | employee | `{ done?, note? }`. Ticking records who and when; unticking clears it. |
| POST | `/api/checklists/:id/complete` | employee | `{ note? }`. `409 required_items_open` if a required item is open. |
| POST | `/api/checklists/:id/cancel` | manager | `{ note? }` |
| POST | `/api/checklists/:id/reopen` | manager | Reopen a completed or cancelled checklist |
| POST | `/api/checklists/:id/comments` | employee | `{ body }` |
| GET | `/api/checklists/:id/export.pdf` | employee | A4 PDF; `?lang=en\|fi` (default: the user's language) |
| GET | `/api/checklists/:id/export.csv` | employee | CSV, one row per item; `?lang=en\|fi` |
| GET | `/api/checklists/export.csv` | employee | All checklists matching the list query (at most 5000), one row per item; `&lang=en\|fi` |

Query parameters of `GET /api/checklists` and the history export:

| Parameter | Values | Default |
|---|---|---|
| `status` | `active` (open and overdue), `open`, `overdue`, `today` (open and due today), `completed`, `cancelled`, `all` | `active` |
| `q` | Text in the title, description, item titles or notes | – |
| `categoryId`, `templateId` | Id | – |
| `assignee` | `me`, `unassigned`, `any` or a user id | `any` |
| `from`, `to` | Date range: the due date, or the day it was closed for `completed` and `cancelled` | – |
| `page`, `pageSize` | 1–10000, 1–100 | 1, 25 |

The response is `{ items, total, page, pageSize }`. Each item has a `state`: `open`, `overdue`, `completed` or
`cancelled`, and item states are `pending`, `done`, `overdue` or `skipped` (an optional item left open on a
completed checklist).

## Templates and schedules

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/templates` | employee | `?q=&categoryId=&archived=exclude\|include\|only` |
| POST | `/api/templates` | manager | `{ title, description?, categoryId?, items: [{ title, instructions?, required? }] }` (1–200 items) |
| GET | `/api/templates/:id` | employee | Current version with items, version history and schedules |
| GET | `/api/templates/:id/versions/:version` | employee | An earlier version with its items |
| PUT | `/api/templates/:id` | manager | Same body as `POST`. Returns `newVersion: true` when the title, description or items changed. |
| POST | `/api/templates/:id/duplicate` | manager | `{ title }`, creates a new template at version 1 |
| POST | `/api/templates/:id/archive` | manager | Archived templates create no checklists |
| POST | `/api/templates/:id/restore` | manager | |
| POST | `/api/templates/:id/schedules` | manager | Add a schedule, see the body below |
| PUT | `/api/schedules/:id` | manager | Replace a schedule |
| DELETE | `/api/schedules/:id` | manager | Checklists already created are kept |
| POST | `/api/schedules/preview` | manager | Same body; returns `{ dates }`, the next five dates from today |

Schedule body:

| Field | Type | Notes |
|---|---|---|
| `frequency` | `daily`, `weekly`, `monthly`, `yearly` | |
| `interval` | integer | Every *n*th day (≤ 365), week (≤ 52), month (≤ 24) or year (≤ 10); default 1 |
| `weekdays` | array of 1–7 | 1 = Monday. Required for `weekly`. |
| `monthDay` | 1–31 | Required for `monthly` and `yearly`; falls on the last day of shorter months |
| `month` | 1–12 | Required for `yearly` |
| `startDate`, `endDate` | date, date or `null` | `endDate` must not be before `startDate` |
| `dueOffsetDays` | 0–365 | Days from the occurrence to the due date; default 0 |
| `assigneeId` | user id or `null` | `null` = shared |
| `active` | boolean | `false` pauses the schedule |

See [Recurrence rules](../README.md#recurrence-rules) for how dates are calculated.

## Categories

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/categories` | employee | All categories with template counts |
| POST | `/api/categories` | manager | `{ name, color }`; colours: `teal`, `blue`, `indigo`, `purple`, `rose`, `orange`, `amber`, `green`, `slate` |
| PUT | `/api/categories/:id` | manager | Same body |
| DELETE | `/api/categories/:id` | manager | Its templates become uncategorized |

## Users and settings

| Method | Path | Role | Description |
|---|---|---|---|
| GET | `/api/users/directory` | employee | Active users `{ id, name, email }` for assignment pickers |
| GET | `/api/users` | admin | All users |
| POST | `/api/users` | admin | `{ name, email, password, role, locale? }`. `404` with `AUTH_LOCAL_LOGIN=false`. |
| PATCH | `/api/users/:id` | admin | `{ name?, role?, locale?, disabled?, password? }`. There is always at least one active administrator. With `AUTH_LOCAL_LOGIN=false` a `password` gives `400 password_not_allowed`. |
| GET | `/api/settings` | employee | `{ organizationName }` |
| PUT | `/api/settings` | admin | `{ organizationName }`, shown on PDF exports |
