Staff Manager 0.3.0 fits Business Suite 0.20.0: Project Management can offer the people of the directory as members of a project.

## Added

- Another app of Business Suite can let you choose people from the directory, such as Project Management for the members of a project. It gets their name, team and work email and nothing else, and only of people you see in the directory yourself.

## Security

- The library that matches file names is updated to a version without a known fault, with which a hostile pattern could keep the server busy (minimatch 11.0.31).

## Upgrading

Take a backup first, as before every update. Then pull the new image and restart the container, or replace the application. The database is updated by itself at the start. The new settings are optional; without them nothing changes.

Business Suite 0.20.0 uses this version. Update there the whole suite as its README tells; an older suite stays with version 0.2.

## Downloads

The container image is `ghcr.io/jsp-it/staff-manager:0.3.0` (or `:0.3`), for `linux/amd64` and `linux/arm64`. The packages `staff-manager-v0.3.0.tar.gz` and `.zip` are for Node.js 24 and your own PostgreSQL. Check them against `SHA256SUMS`.

See the [changelog](https://github.com/JSP-IT/staff-manager/blob/main/CHANGELOG.md) for details.
