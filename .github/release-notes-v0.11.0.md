Business Checklists 0.11.0 makes tasks of the corrective actions of a security review.

## Added

- *Checklists → Import tasks* also reads a file of corrective actions from [Security Audit Toolkit](https://github.com/JSP-IT/security-audit-toolkit) 0.3.0 or later. You see the proposed tasks first, leave out or correct what you want, and choose a checklist. Each task tells the severity, the risk and the due date, and has a link to the risk.
- An action that has been imported is not proposed twice. Nothing is sent back: when a task is done, mark the action done in Security Audit Toolkit too.

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. The database is updated by itself at the start. No new settings.

See the [changelog](https://github.com/JSP-IT/business-checklists/blob/v0.11.0/CHANGELOG.md) for details.
