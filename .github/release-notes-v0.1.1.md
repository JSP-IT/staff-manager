JSP-StaffManager 0.1.1 improves the example data of JSP-IT Business Suite. If you do not use the example data, you do not need this version.

## Changed

- The suite's example data has sixteen people in four teams, the same people as in the other apps.
- A real supervisor, when there is one, gets the first example team and has a request to decide.

## Upgrading

Pull the new image and restart the container, or replace the application. No new settings and no database changes. JSP-IT Business Suite uses the image tag `:0.1`, so `docker compose pull && docker compose up -d` there brings this version.

## Downloads

The container image is `ghcr.io/jsp-it/staff-manager:0.1.1` (or `:0.1`), for `linux/amd64` and `linux/arm64`. The packages `staff-manager-v0.1.1.tar.gz` and `.zip` are for Node.js 24 and your own PostgreSQL. Check them against `SHA256SUMS`.

See the [changelog](https://github.com/JSP-IT/staff-manager/blob/main/CHANGELOG.md) for details.
