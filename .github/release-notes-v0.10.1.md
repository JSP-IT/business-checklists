Business Checklists 0.10.1 tells why a change is refused in the person's own language.

## Fixed

- When a change is refused, for example because someone else has just completed the checklist, the reason is told in the person's language. Before, it was always in English.

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. No database changes and no new settings.

Business Suite 0.21.0 uses this version, and so does 0.20.0 after `docker compose pull && docker compose up -d`.



See the [changelog](https://github.com/JSP-IT/business-checklists/blob/main/CHANGELOG.md) for details.
