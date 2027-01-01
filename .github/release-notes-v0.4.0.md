Staff Manager 0.4.0 tells Timesheet the days that people are away, and Employee Onboarding the people who are about to begin.

## Added

- Another app of Business Suite can show which days a person is away, such as Timesheet on the person's week. It gets only the days of approved absences, of the people whom you see in the calendar here. The type, the note and the reason stay here.
- Another app of Business Suite can offer the new people to their supervisor and to administrators, such as Employee Onboarding for an onboarding plan. It gets the name, job title, team, work email, supervisor and first day, and nothing else.

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. No database changes and no new settings.

Business Suite 0.22.0 uses this version. Update there the whole suite as its README tells; an older suite stays with version 0.3.

## Downloads

The container image is `ghcr.io/jsp-it/staff-manager:0.4.0` (or `:0.4`), for `linux/amd64` and `linux/arm64`. The packages `staff-manager-v0.4.0.tar.gz` and `.zip` are for Node.js 24 and your own PostgreSQL. Check them against `SHA256SUMS`.

See the [changelog](https://github.com/JSP-IT/staff-manager/blob/main/CHANGELOG.md) for details.
