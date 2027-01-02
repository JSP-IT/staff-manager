# Changelog

All notable changes to this project are documented in this file. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- **Several organizations on one server.** With the new setting `ORGANIZATIONS_PATH`, a folder with a settings file for each
  organization, one server process serves many of them. Each has its own address, database, sign-in and settings.
  Organizations are added, changed and removed while the others go on. The address of one that is stopping answers 503, and
  404 only when nothing uses its data any more: then it can be backed up, restored or deleted. Without the setting nothing
  changes.

## [0.4.0] - 2027-01-01

### Added

- Another app of Business Suite can show which days a person is away, such as Timesheet on the person's week. It gets only the
  days of approved absences, of the people whom you see in the calendar here. The type, the note and the reason stay here.
- Another app of Business Suite can offer the new people to their supervisor and to administrators, such as Employee Onboarding
  for an onboarding plan. It gets the name, job title, team, work email, supervisor and first day, and nothing else.

## [0.3.0] - 2027-01-01

### Added

- Another app of Business Suite can let you choose people from the directory, such as
  Project Management for the members of a project. It gets their name, team and work email and nothing else, and only of
  people you see in the directory yourself.

### Security

- The library that matches file names is updated to a version without a known fault, with which a hostile pattern could
  keep the server busy (minimatch 11.0.31).

## [0.2.0] - 2026-12-26

### Added

- The dashboard's Today shows an absence request that waits for your decision until someone decides on it, not only on the
  day it came. Your own requests that wait are there too.
- Today can show only your own matters.
- Signing out of Business Suite, or of any of its apps, now signs you out here too. Before, this application stayed
  signed in, also for the next person at a shared computer. Those who run single sign-on without the suite set the
  back-channel logout address at their provider. It works for sign-ins made after the update.

### Changed

- In Finnish, this application and the others of Business Suite are called by their Finnish names everywhere, as here
  *Henkilöstö*. Earlier the names were partly in English.
- The pages call the application Staff Manager in English, without the product name's JSP in front.
- The link back to Business Suite is always the first thing in the header and says **Business Suite**, also on a
  phone, where it was only inside the menu. The other texts of the application call the suite by the same name.
- The dashboard's Today shows the same people away as its number and the calendar of the application: your team, and for
  an administrator everyone. Earlier the number could be larger than the list. Calendar subscriptions stay as they were.
- The README tells which operating modes there are, what happens when something is not available, and what is exchanged
  with the other apps of the suite.

### Fixed

- The application follows the language chosen in Business Suite. It opened in its own older language. The language
  you choose here now also holds on the dashboard and in the other apps.
- On the narrowest phones the calendar's arrow to the next month was outside the screen, and the page of a person
  scrolled sideways.
- On a small laptop the dates of the absence export in the settings were partly on top of each other.
- A grey smudge in the top left corner is gone: it was the shadow of the hidden link that skips to the content.

## [0.1.1] - 2026-12-26

### Changed

- The example data that JSP-IT Business Suite adds is now that of the example company the suite's apps share: its
  sixteen people in four teams, among them the newcomers in Employee Onboarding. The example trainee has enough
  leave for the request that waits for a decision.
- The example team of the suite is under a real supervisor, when there is one, so that they can try deciding a request.

## [0.1.0] - 2026-12-25

First release.

### Added

- Employee directory with teams and supervisors, and employments with dates, type and weekly hours.
- Roles for employees, supervisors and administrators, checked on the server for every request.
- Absence requests with approval, refusal and cancelling, configurable types, and a calendar of who is away.
- Leave balances as a sum of entries, for the types of absence and days of the week that administrators choose.
- Self-service: own details, own employments and changing the own work phone.
- Archiving, restoring and deleting a person, and deleting a closed account.
- Everything stored about a person as a JSON file, and people and approved absences as CSV files.
- Settings for how many years archived people, absences and the audit log are kept. Without them nothing is deleted.
- Accounts with passwords, and an audit log that cannot be edited.
- Single sign-on with OpenID Connect, next to passwords or in place of them.
- Interfaces for JSP-IT Business Suite: numbers, the day, agenda, notifications, example data, export and import, and the
  bell and messages of the dashboard.
- Isolated mode without any outbound connections.
- Finnish and English, light and dark theme, a Docker image, Compose with PostgreSQL, and sample data.

[Unreleased]: https://github.com/JSP-IT/staff-manager/compare/v0.4.0...HEAD
[0.4.0]: https://github.com/JSP-IT/staff-manager/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/JSP-IT/staff-manager/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/JSP-IT/staff-manager/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/JSP-IT/staff-manager/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/JSP-IT/staff-manager/releases/tag/v0.1.0
