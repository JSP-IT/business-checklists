# Security policy

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them privately through GitHub's
[private vulnerability reporting](https://github.com/JSP-IT/business-checklists/security/advisories/new) for this
repository. Include the affected version, a description and, if possible, steps to reproduce.

We aim to acknowledge reports within 5 business days and will agree on a fix and disclosure timeline with you.

## Supported versions

| Version | Supported |
| --- | --- |
| 0.8.x | Yes |
| < 0.8 | No |

## Scope

Of particular interest: authentication or authorization bypass (including role escalation, employees reaching
checklists assigned to someone else and access without signing in), session fixation or theft, cross-site request
forgery, cross-site scripting, formula injection through CSV exports, SQL injection, information disclosure in
error messages or logs, and denial of service through a single request (for example a schedule that creates an
unbounded number of checklists).

## How the application protects your data

- **Authentication:** every API endpoint except health, sign-in and first-run setup requires a session.
  Passwords are hashed with scrypt and a per-password salt. Failed sign-ins are rate-limited per IP and per
  account. The Business Suite endpoints (summary, notifications, feed, agenda, demo data, tasks, export and
  import) accept only a bearer access token of the configured provider, and only administrators may add or remove demo
  data, export the data or import it. The notifications endpoint tells only about the person's own checklists. The
  export holds no passwords, sessions, provider tokens or single sign-on subjects, and users created by an
  import have no password; an import is checked completely before anything is written, and only into an app without
  records of its own. Demo users cannot sign in, and tasks from other apps are never assigned to them. A task is
  assigned with the sender's own role, as in the app: an employee's task always goes to the employee. The task status
  endpoint tells only about checklists the person may open in the app.
- **Imported files:** the app imports only the [task file](docs/discrepancy-tasks.md) of Stock Counter and the
  [corrective action file](docs/corrective-actions.md) of Security Audit Toolkit. The server checks the size,
  number of tasks, every field and the person's right to the destination both in the preview and in the import, and
  creates all of the chosen tasks or none. Texts of the file are shown as plain text, and only `http` and `https`
  addresses become links, which open in a new tab.
- **Single sign-on (optional):** the authorization code flow with PKCE, `state` and `nonce`. The pending state is
  kept on the server and bound to the browser with a short-lived (10 minutes) `HttpOnly`, `SameSite=Lax` cookie;
  each state works once. ID tokens and access tokens are checked for their signature against the provider's key
  set, issuer, audience and expiry. Users created by single sign-on have no usable password.
- **Calls to the suite dashboard (optional, `SUITE_URL` with single sign-on):** for the suite bar the server calls the
  Business Suite dashboard with the signed-in person's own access token. The access token, refresh token and
  expiry are kept with the session, encrypted with AES-256-GCM under a key derived from the session cookie's random
  token (the database holds only that token's hash), never sent to the browser or logged, and deleted with the
  session. Refreshes run once per session at a time. The dashboard's answer is checked for its shape and shown as
  plain text; only `http`/`https` links are shown, the notification panel's link only under `SUITE_URL`, and
  redirects are not followed. The bar's routes need the session, and the dismissal also the CSRF header.
- **Isolated mode (`ISOLATED_MODE=true`):** every connection to another server goes through one function
  (`server/src/outbound.ts`), which then refuses before anything is opened; the linter keeps other code from connecting.
  Single sign-on and the suite endpoints are off. When no administrator has a password, the setup page opens again for one,
  only with a code from the server's log that changes at every start; wrong codes are rate-limited per IP.
- **Rate limits:** starting single sign-on and its callback, each suite endpoint and the suite bar's routes are
  rate-limited per client address (429 with `Retry-After`).
- **Sessions:** 256-bit random tokens in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` when
  `COOKIE_SECURE=true`, the default in production). The database stores only a SHA-256 hash of the token.
  Sessions expire after inactivity (`SESSION_IDLE_MINUTES`) and a maximum age (`SESSION_MAX_HOURS`), and are
  revoked when a user is disabled, their role changes or their password is reset. Single sign-on sessions also end when
  the provider sends a logout token (`POST /auth/oidc/backchannel-logout`), checked like an ID token. The request takes no
  cookie and needs no CSRF header, because the provider's signature is the authorization.
- **Authorization:** roles (employee, manager, administrator) are checked on the server for every request.
  Employees can read and change only checklists assigned to them or shared; others return `404`, also in list
  results and exports. There is always at least one active administrator.
- **CSRF:** state-changing requests must carry `X-Requested-With: business-checklists`. Browsers cannot add this header
  to cross-site requests without a CORS preflight, which the server does not allow. The Business Suite endpoints
  under `/api/suite/` ignore the session cookie and need a bearer token instead, which a cross-site request cannot
  carry either.
- **Input validation:** all request bodies, query strings and route parameters are validated with Zod (types,
  lengths, real calendar dates, ids, no control characters). Schedule intervals are bounded and generation
  catches up at most 7 days. SQL uses bound parameters only. Tasks from other suite apps are validated the same
  way; their source address must be an absolute `http` or `https` address, and the web client links only such
  addresses (in a new tab, with `noopener noreferrer`).
- **Output:** React escapes all text. CSV exports prefix values that a spreadsheet would run as a formula (starting
  with `=`, `+`, `-`, `@`, tab or carriage return) with an apostrophe. A strict Content-Security-Policy forbids
  inline scripts and styles, framing and third-party resources.
- **Storage:** the SQLite file is created with `0600` permissions. Nothing is sent to external services; the only
  outgoing calls are to the configured single sign-on provider and suite dashboard.

## Deployment recommendations

- Serve the application only over HTTPS (for example behind Caddy, nginx or Traefik) and set
  `COOKIE_SECURE=true`. Set `TRUST_PROXY=true` only when a trusted proxy sets `X-Forwarded-For`.
- Do not expose the container port directly to the internet; the example `docker-compose.yml` binds to
  `127.0.0.1`.
- Complete the first-run setup immediately after deployment, or set `ADMIN_EMAIL` and `ADMIN_PASSWORD` so that
  no one else can claim the administrator account. Remove the variables after the first start.
- Never use the sample data accounts (`*@example.com`) in production.
- Keep the database and its backups on encrypted storage and restrict who can read them. SQLite does not encrypt
  the file itself.
- Keep Node.js and the container base image up to date.

## Known limitations

- The login rate limiter is in memory and per process; it resets on restart and is not shared between instances.
  The application is designed to run as a single instance.
- The app has no multi-factor authentication of its own; use single sign-on with a provider that has it.
- Managers and administrators can see every checklist; there are no teams or locations to separate them.
- Pending single sign-on sign-ins are kept in memory; a restart during sign-in makes the person start again.
- Templates are visible to every signed-in user.
