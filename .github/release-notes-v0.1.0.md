First release of Business Checklists: a self-hosted application for recurring business routines, such as opening and closing procedures, cleaning, monthly reporting, safety checks and annual inspections. It runs on your own server with a single SQLite file and needs no external services.

## Highlights

- **Templates with versions:** write a routine once, with required and optional items and instructions. Every change creates a new version, and completed checklists always show the version that was actually used.
- **Recurring schedules:** daily, weekly on chosen weekdays, monthly and yearly, every *n* periods, with a due date offset and a responsible person. Month ends and leap years are handled, and a preview shows the next dates.
- **Automatic checklists:** the server creates each scheduled checklist exactly once, also after a restart or a short downtime.
- **Assignments and shared work:** assign a checklist to a person or leave it shared so that anyone on shift can pick it up. Each ticked item records who did it and when.
- **Overdue tracking and history:** the Today view shows what is due, overdue and recently completed. The history can be searched and filtered by category, template, person and date.
- **PDF and CSV exports:** a checklist as an A4 PDF or CSV, and the filtered history as CSV for Excel, in Finnish or English.
- **Finnish and English, light and dark:** each user picks their language and theme. Large touch targets make it easy to use on a phone.
- **Accessible:** keyboard-operable, labelled forms, native checkboxes and progress bars, visible focus, and statuses shown with text and icons, not colour alone.

## Security

- Sign-in with scrypt-hashed passwords, rate limiting and server-side sessions in `HttpOnly`, `SameSite=Strict` cookies.
- Three roles (employee, manager, administrator) enforced by the server; employees only see checklists assigned to them or shared.
- CSRF protection, strict Content-Security-Policy, validation of every input and formula-safe CSV exports.
- No telemetry and no external AI or paid services; your data stays on your server.

## Getting started

- Docker: `docker compose up -d --build`, then open http://localhost:3000 and create the first administrator.
- From this release: download `business-checklists-v0.1.0.tar.gz`, verify it with `SHA256SUMS`, run `npm ci --omit=dev --workspace=server` and start `node dist/index.js` in the `server` directory (Node.js 24 or later).
- Sample data for a quick tour: `npm run seed` (or `npm run seed -- --lang fi` for Finnish; see the README for the demo accounts and do not use them in production).

## Assets

- `business-checklists-v0.1.0.tar.gz` and `business-checklists-v0.1.0.zip`: built server and web client.
- `SHA256SUMS`: checksums of the archives.

See the README for recurrence rules, configuration, roles, architecture and backups, and SECURITY.md for deployment recommendations.
