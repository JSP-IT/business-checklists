# Dependency license review

Business Checklists is released under the [MIT License](../LICENSE). Before choosing MIT, the licenses of all
dependencies that are distributed with the application were reviewed: the server's runtime dependencies and the
libraries bundled into the web client.

| License | Packages | Compatible with MIT distribution |
|---|---|---|
| MIT | 81 (e.g. fastify, @fastify/rate-limit, zod, pdfkit, fontkit, openid-client, oauth4webapi, jose, react, react-dom, react-router) | Yes |
| ISC | 6 (e.g. lucide-react, fastq, semver) | Yes (permissive, MIT-equivalent) |
| BSD-3-Clause | 5 (three copies of fast-uri, light-my-request, secure-json-parse) | Yes (keep the copyright notice) |
| BlueOak-1.0.0 | 6 (glob, minimatch, lru-cache and related) | Yes (permissive) |

There are no copyleft (GPL, LGPL, AGPL, MPL) or unknown licenses among the distributed dependencies.
Development-only tools (TypeScript, Vite, Vitest, ESLint, Testing Library, Playwright) are not distributed.

The check is automated: `npm run licenses` (run in CI) lists every production package and fails if a license is
not on the allow list in [scripts/check-licenses.mjs](../scripts/check-licenses.mjs): MIT, MIT-0, ISC,
BSD-2-Clause, BSD-3-Clause, Apache-2.0, 0BSD, BlueOak-1.0.0, CC0-1.0, Unlicense.

The PDF export uses the 14 standard PDF fonts (Helvetica), which are referenced by name and not embedded, so no
font license applies.

Last reviewed for v0.7.0 (added @fastify/rate-limit and toad-cache, both MIT, for the rate limits of single sign-on
and the suite endpoints). Reviewed before for v0.2.0 (added openid-client, oauth4webapi and jose, all MIT, for single
sign-on).
