Business Checklists 0.10.0 makes tasks from the differences of a stock count, and knows the three new apps of Business Suite 0.20.0.

## Added

- **Tasks from a stock count**: *Checklists → Import tasks* reads the file of discrepancies that Stock Counter saves. You see the proposed tasks first, choose and edit them, and pick a new checklist or an open one. A discrepancy that has been imported is shown as such and is never made twice, whoever imports the file. It needs no connection between the apps.

## Changed

- A task from Customer Management, Project Management or Invoicing tells the app by its name in the language of the page, also in the PDF.

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. The database is updated by itself at the start. The new settings are optional; without them nothing changes.

Business Suite 0.20.0 uses this version. Update there the whole suite as its README tells; an older suite stays with version 0.9.

Use `ghcr.io/jsp-it/business-checklists:0.10.0` (or `:0.10`), built for `linux/amd64` and `linux/arm64`. Check the downloads with `sha256sum -c SHA256SUMS --ignore-missing`.
