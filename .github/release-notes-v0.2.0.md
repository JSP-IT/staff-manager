Staff Manager 0.2.0 fits Business Suite 0.19.0: one language and one sign-out in the whole suite, the same link back in every header, and a more complete **Today** on the dashboard. Without the suite the app works as before.

## Added

- The dashboard's Today shows an absence request that waits for your decision until someone decides on it, not only on the day it came. Your own requests that wait are there too.
- Today can show only your own matters.
- Signing out of Business Suite, or of any of its apps, now signs you out here too. Before, this application stayed signed in, also for the next person at a shared computer. Those who run single sign-on without the suite set the back-channel logout address at their provider. It works for sign-ins made after the update.

## Changed

- In Finnish, this application and the others of Business Suite are called by their Finnish names everywhere, as here *Henkilöstö*. Earlier the names were partly in English.
- The pages call the application Staff Manager in English, without the product name's JSP in front.
- The link back to Business Suite is always the first thing in the header and says **Business Suite**, also on a phone, where it was only inside the menu. The other texts of the application call the suite by the same name.
- The dashboard's Today shows the same people away as its number and the calendar of the application: your team, and for an administrator everyone. Earlier the number could be larger than the list. Calendar subscriptions stay as they were.
- The README tells which operating modes there are, what happens when something is not available, and what is exchanged with the other apps of the suite.

## Fixed

- The application follows the language chosen in Business Suite. It opened in its own older language. The language you choose here now also holds on the dashboard and in the other apps.
- On the narrowest phones the calendar's arrow to the next month was outside the screen, and the page of a person scrolled sideways.
- On a small laptop the dates of the absence export in the settings were partly on top of each other.
- A grey smudge in the top left corner is gone: it was the shadow of the hidden link that skips to the content.

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. The database is updated by itself at the start. There are no new settings.

Business Suite 0.19.0 uses this version. Update there the whole suite and run its `upgrade.sh`, which makes signing out reach every app; an older suite stays with version 0.1.

## Downloads

The container image is `ghcr.io/jsp-it/staff-manager:0.2.0` (or `:0.2`), for `linux/amd64` and `linux/arm64`. The packages `staff-manager-v0.2.0.tar.gz` and `.zip` are for Node.js 24 and your own PostgreSQL. Check them against `SHA256SUMS`.

See the [changelog](https://github.com/JSP-IT/staff-manager/blob/main/CHANGELOG.md) for details.
