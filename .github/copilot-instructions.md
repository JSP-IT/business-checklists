# Instructions for Copilot and other AI agents

Business Checklists is a self-hosted web application for recurring business routines: templates, schedules, checklists
and their history. Node.js 24 with Fastify and `node:sqlite` in `server/`, React with Vite in `client/`.

## Build and test

```bash
npm ci
npm run lint
npm run typecheck
npm test           # server and client; one file: npm run test -w server -- test/isolated.test.ts
npm run build
npm run licenses   # licenses of the production dependencies
```

[CONTRIBUTING.md](../CONTRIBUTING.md) has the rest. CI runs the same steps, `npm audit` and a Docker smoke test.

## Rules that stay

- **Works alone.** Business Checklists must work fully without Business Suite, single sign-on or any other application.
  Every integration is optional, off until it is set, and hidden when it is off.
- **Operating modes.** Standalone, Server, Isolated and Suite-integrated are supported. Do not add a local or offline
  mode, a PWA, a sync engine or a command-line tool without a decision of the maintainers in an issue.
- **Data.** The app owns templates, schedules, checklists and categories. No shared database and no two-way
  synchronization: of another app's record, keep only its title and link.
- **Between applications.** Other apps send tasks here, one way, with the person's own token. The same `Idempotency-Key`
  from the same person gives the same checklist, and the id `checklist-<n>` stays the same.
- **Files.** Two files can be imported. The one of `docs/discrepancy-tasks.md` has the same example as `stock-counter`, so
  change both together. The one of `docs/corrective-actions.md` is written by `security-audit-toolkit`. An imported item
  keeps its `source_id`, which is unique in the app.
- **Several organizations.** With `ORGANIZATIONS_PATH` one process has an application of its own for every organization
  (`server/src/organizations.ts`). So nothing of an organization may be kept in a variable of a module or read from
  `process.env` outside `index.ts`: it goes through `Config`, and `startApp` in `server/src/start.ts` closes everything it
  opens. A new setting goes into `hosting` in `start.ts`.
- **Outbound connections.** Every connection to another server goes through `server/src/outbound.ts` (the linter refuses
  `fetch` and the network modules elsewhere in `server/src`), so that `ISOLATED_MODE=true` stops them all. A new setting
  that makes the app connect goes into `OUTBOUND_SETTINGS` in `server/src/config.ts`, its feature is hidden in isolated
  mode, and `server/test/isolated.test.ts` covers it. There is no email or webhook.
- **Nothing else goes out.** No telemetry, analytics, CDNs or web fonts. No secrets, tokens or personal data in the log.
- **Sign-in.** Never weaken it. Roles are checked on the server and input is validated with Zod. The setup page opens only
  for an empty app, or in isolated mode with the code from the log when no administrator has a password (`setupState` in
  `server/src/routes/auth.ts`).
- **History.** A checklist copies the items of its template version. A later change of the template never changes it.
- **Example data.** Rows made by `server/src/services/suite-demo.ts` have `demo = 1`; real rows are never changed by it.
  The names and dates match the other apps' example data.
- **Do not promise.** The README and the texts tell only what the code does; an integration is not mentioned before it
  exists.
- **User interface.** Every text is in both `client/src/i18n/en.ts` and `fi.ts`. Keep it usable with a keyboard and a
  screen reader, and check the light and the dark theme. No inline styles or scripts: the Content-Security-Policy blocks
  them.
- **Dependencies and migrations.** No new dependency when plain code does it. Never edit a released migration.

## In the same change

- Tests, and a line under *Unreleased* in `CHANGELOG.md` for the people who use the app.
- The README's *Operating Modes and Deployment Options* and *Integrations with other JSP-IT applications*, and
  `docs/api.md`, when a mode, a setting or an integration changes.
- The suite's compatibility table and registry (`internal/modules` in
  [jsp-business-suite](https://github.com/JSP-IT/jsp-business-suite)), in a pull request there.

Commit messages are plain English sentences in the imperative, **without** `Co-authored-by` or AI attribution lines.

Common rules of the suite's applications: [new app checklist](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/new-app-checklist.md),
[operating modes](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/operating-modes.md),
[data ownership](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/data-ownership.md),
[integration contract](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/integration.md).
