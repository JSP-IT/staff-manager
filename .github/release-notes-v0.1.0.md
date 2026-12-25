First release of JSP-StaffManager, a self-hosted application for a company's people: a directory, employments, teams, and absences with their approval. Each person sees only what they need. In Finnish and English.

## Highlights

- **Directory, teams and employments.** The database refuses two employments at the same time for one person.
- **Absences:** people ask, and their supervisor or an administrator approves or refuses. A month's calendar shows who is away, without telling why.
- **Leave balances** for the types of absence you choose.
- **Privacy:** permissions are checked on the server for every request. A person's data can be exported, old data deleted after the time you set, and the audit log cannot be edited.
- **Self-hosted:** a Docker image and Compose with PostgreSQL. No external services or telemetry, and an **isolated mode** without any outbound connections.
- **Integrations:** optional single sign-on (OpenID Connect) and the interfaces of JSP-IT Business Suite.

## Good to know

- The application does not calculate pay or earned leave, and does not check that employments follow the law or a collective agreement. Public holidays are counted like other days.
- Do not use it for information about health. There is no type for sick leave.
- With Keycloak, the client roles must be added to the ID token. The [README](https://github.com/JSP-IT/staff-manager/blob/v0.1.0/README.md#single-sign-on) tells how.

## Getting started

```bash
git clone --branch v0.1.0 https://github.com/JSP-IT/staff-manager.git
cd staff-manager
cp .env.example .env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" .env
docker compose up -d
```

Open http://localhost:3000 on the same computer and create the administrator's account right away. See the [README](https://github.com/JSP-IT/staff-manager/blob/v0.1.0/README.md) for sample data, configuration, single sign-on and backups.

## Downloads

The container image is `ghcr.io/jsp-it/staff-manager:0.1.0` (or `:0.1`), for `linux/amd64` and `linux/arm64`. The packages `staff-manager-v0.1.0.tar.gz` and `.zip` are for Node.js 24 and your own PostgreSQL. Check them against `SHA256SUMS`.

See the [changelog](https://github.com/JSP-IT/staff-manager/blob/main/CHANGELOG.md) for details.
