Business Checklists 0.9.0 fits Business Suite 0.19.0: one language and one sign-out in the whole suite, the same link back in every header, and a more complete **Today** on the dashboard. Without the suite the app works as before, and it can also be isolated from all networks.

## Added

- **Isolated mode** (`ISOLATED_MODE=true`) for an installation without internet or one that is kept apart from every other system: the app makes no connections to other servers, whatever the other settings say. Single sign-on and the suite features are off, people sign in with passwords, and administrators see a badge on every page and a notice under *Settings*. When everyone has used single sign-on, the setup page gives an administrator a password with a code from the server's log.
- The example data that Business Suite adds has the two tasks that Contract Reminder and Document Expiry Tracker say they have sent here, and the suite can link them from those apps.
- Today on the Business Suite dashboard can tell your own checklists from the shared ones and those of others.
- Signing out of Business Suite, or of any of its apps, now signs you out here too. Before, this app stayed signed in, also for the next person at a shared computer. Those who run single sign-on without the suite set the back-channel logout address at their provider. It works for sign-ins made after the update.

## Changed

- In Finnish, this app and the others of Business Suite are called by their Finnish names everywhere, as here *Tarkistuslistat*. Earlier the names were partly in English.
- The link back to Business Suite is always in the header and says **Business Suite**, also on a phone, where it was only in the menu. The other texts of the app call the suite by the same name.

## Fixed

- The app follows the language chosen in Business Suite. It opened in its own older language. The language you choose here now also holds on the dashboard and in the other apps.
- Today on the Business Suite dashboard gets the same overdue checklists and checklists due today that this app counts. Managers and administrators did not see there the checklists assigned to other people. Employees still see only their own and the shared ones, and calendar subscriptions do not change.
- On small screens the ends of the rows on the *Users* and *History* pages, such as the buttons, could be outside the screen, and the page of a template scrolled sideways. Everything now fits, or the table scrolls by itself.
- A grey smudge in the top left corner is gone: it was the shadow of the hidden link that skips to the content.

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. The database is updated by itself at the start. `ISOLATED_MODE` is a new, optional setting; without it nothing changes.

Business Suite 0.19.0 uses this version. Update there the whole suite and run its `upgrade.sh`, which makes signing out reach every app; an older suite stays with version 0.8.

Use `ghcr.io/jsp-it/business-checklists:0.9.0` (or `:0.9`), built for `linux/amd64` and `linux/arm64`. Check the downloads with `sha256sum -c SHA256SUMS --ignore-missing`.
