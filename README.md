# JSP-StaffManager

A self-hosted application for a company's people: a directory, employments and teams, where each person sees only what
they need. In Finnish and English, with PostgreSQL. No paid services, external APIs or telemetry.

By JSP-IT Solutions.

> **Status:** under development, and not released yet. Absence requests with approval, leave balances, export and
> retention, single sign-on and JSP-IT Business Suite come next.

![The people of a fictitious company with their teams and supervisors](docs/screenshots/people.png)

## Features

- **Directory:** name, job title, team, supervisor, work phone and work email, with search.
- **Employments:** permanent, fixed-term, on call or trainee, with dates and weekly hours. The database refuses two
  employments at the same time for one person.
- **Teams and supervisors.** Nobody can end up above their own supervisor.
- **Self-service:** people see everything stored about their own employment, and update their own work phone.
- **Leaving:** archiving hides a person and closes their account at once. An archived person can be deleted for good.
- **Audit log** of who changed what and when. It cannot be edited, and it does not repeat the values.
- Works on phones, and follows the device's light or dark theme.

| | |
| --- | --- |
| ![A person with their details and employments](docs/screenshots/person.png) | ![A supervisor's own details and reports in the dark theme](docs/screenshots/home-dark.png) |
| **A person**, as an administrator sees them | **Home** of a supervisor, dark theme |

JSP-StaffManager stores the information that you enter. It does not calculate pay or check that employments follow the
law or a collective agreement. For the task lists of a new employee's first days, see
[Employee Onboarding](https://github.com/JSP-IT/employee-onboarding).

## Quick start

With Docker:

```bash
git clone https://github.com/JSP-IT/staff-manager.git
cd staff-manager
cp .env.example .env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/" .env
docker compose up -d
```

Open http://localhost:3000 on the same computer. The first visit asks you to create the administrator's account, so do
that right away. Then:

1. **Teams:** add the teams.
2. **People:** add the people with their teams and supervisors, and their employments.
3. **Accounts:** add an account for each person who signs in, and choose it in the details of the person.

To try the application with an invented company, set `SAMPLE_DATA=true` in `.env` before the first start. Sign in as
`aino@example.com` (administrator), `eero@example.com` (supervisor) or `sofia@example.com` (employee) with the password
`sample-password`. The password is public, so never use the sample data for real work.

## Who sees what

| | Colleague | The person | Their supervisor | Administrator |
| --- | --- | --- | --- | --- |
| Name, job title, team, supervisor, work contact details | sees | sees, changes the phone | sees | changes |
| Employee number | – | sees | sees | changes |
| Employments | – | all of them | the one in force, or the next | changes |
| Account and role | – | own role | – | changes |
| Archived people | – | – | – | restores and deletes |
| Audit log | – | – | – | reads |

A supervisor is the person's own one in the directory, and their account needs the role *Supervisor*. The server checks
permissions from the current account for every request, so a change of a role or a supervisor works at once. A person
that someone may not see looks the same as one that does not exist.

## Configuration

`compose.yaml` reads these from `.env`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | – | Password of the database. Required, letters and digits only. |
| `PORT` | `3000` | Port on this computer. |
| `COOKIE_SECURE` | `false` | `true` when the application is served over HTTPS. |
| `TRUST_PROXY` | `false` | `true` behind exactly one reverse proxy that sets `X-Forwarded-For`. |
| `TIME_ZONE` | `Europe/Helsinki` | Decides what day it is, for employments in force. |
| `SAMPLE_DATA` | `false` | Adds the invented company to an empty database. |

Without Compose, the server also reads `DATABASE_URL` (`postgres://user:password@host:5432/name`) or `DATABASE_URL_FILE`
with the path of a file that has it, `HOST`, `CLIENT_DIR`, `SESSION_IDLE_MINUTES` (480), `SESSION_MAX_HOURS` (168) and
`LOG_LEVEL` (`info`). Then `COOKIE_SECURE` is `true` by default in production.

Serve the application over HTTPS through a reverse proxy when it is used over a network.

## Privacy

Employee records are personal data, and the organisation that uses the application is responsible for them.

- **Left out on purpose:** identity numbers, home addresses, bank details, pay and health. Do not write such things in
  other fields either.
- **No outbound connections.** The data stays in your PostgreSQL.
- **Logs** have no names, addresses, searches or passwords. The audit log keeps numbers and field names, not values.
- **Deleting** a person removes their record and employments. The account stays closed, with its name and email address,
  until deleting accounts arrives with the retention settings. Old backups keep the data until you delete them.
- Tell your people what you store and why, and agree on how long. Nothing is deleted automatically yet.

## Backup and restore

A backup has everyone's personal data, so encrypt it and limit who can read it.

```bash
docker compose exec -T db pg_dump -U staffmanager -Fc staffmanager > staffmanager.dump
```

To restore, stop the application, replace the content of the database, and start again:

```bash
docker compose stop app
docker compose exec -T db pg_restore -U staffmanager -d staffmanager --clean --if-exists < staffmanager.dump
docker compose start app
```

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for how the data is protected and how to report a
problem.

## Licence

[MIT](LICENSE). The licences of the packages in use are listed in
[docs/dependency-licenses.md](docs/dependency-licenses.md).
