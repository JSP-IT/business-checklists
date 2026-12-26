# Contributing

Thank you for helping to improve Business Checklists. Bug reports, translations, documentation and code are all
welcome.

## Reporting issues

- Search the existing issues first.
- For bugs, describe what you did, what you expected and what happened, and include the version, browser and
  operating system.
- Report security problems privately as described in [SECURITY.md](SECURITY.md), not in public issues.

## Development setup

Requirements: Node.js 24 or later and npm.

```bash
npm ci
npm run seed   # optional sample data
npm run dev    # API on :3000, web client on :5173
```

## Before you open a pull request

```bash
npm run lint
npm run typecheck
npm test
npm run build
```

CI runs the same steps, plus a dependency license check, `npm audit` and a Docker smoke test.

## Guidelines

The rules that every change follows, for people and AI agents alike, are in
[.github/copilot-instructions.md](.github/copilot-instructions.md), and [AGENTS.md](AGENTS.md) points to them.

- **Small, focused pull requests** with a clear description of the change and why it is needed.
- **Tests:** add or update tests with every behaviour change. Server changes need an integration test in
  `server/test/api.test.ts` when they touch the HTTP API.
- **Validation and permissions:** every new endpoint validates its input with Zod and checks the role on the
  server.
- **Database changes:** add a new numbered migration in `server/src/db/migrations` (for example
  `002_add_item_photos.sql`). Never edit a migration that has been released.
- **Recurrence and dates:** keep `server/src/services/recurrence.ts` free of I/O and add unit tests for every rule
  change, including month ends, leap years and intervals. Dates are plain `YYYY-MM-DD` strings in local time.
- **History is immutable:** a checklist copies its items from a template version. Never change released template
  versions or completed checklists from a template edit.
- **Translations:** every user-visible text goes into both `client/src/i18n/en.ts` and `fi.ts` (the tests check
  that the keys and placeholders match). Export labels are in `server/src/export/labels.ts`.
- **Accessibility:** use the `Field` component for form controls, keep everything keyboard-operable, and never
  communicate status with colour alone.
- **Styling:** use the existing CSS custom properties and classes in `client/src/styles.css`. Inline `style`
  attributes are blocked by the Content-Security-Policy.
- **Dependencies:** avoid new dependencies where possible. New production dependencies must have an
  MIT-compatible license (`npm run licenses`).
- **Changelog:** add a line under *Unreleased* in [CHANGELOG.md](CHANGELOG.md).

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
