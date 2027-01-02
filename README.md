# Staff Manager

[![CI](https://github.com/JSP-IT/staff-manager/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JSP-IT/staff-manager/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/JSP-IT/staff-manager)](https://github.com/JSP-IT/staff-manager/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node.js 24](https://img.shields.io/badge/Node.js-24-5fa04e)
![TypeScript](https://img.shields.io/badge/TypeScript-6-3178c6)
![React 19](https://img.shields.io/badge/React-19-149eca)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-18-4169e1)

> **Part of [Business Suite](https://github.com/JSP-IT/jsp-business-suite)** from its version 0.16.0: JSP-IT business apps as one self-hosted suite, with single sign-on, a shared dashboard and one Docker Compose setup. Staff Manager also works on its own, as described below.

A self-hosted application for a company's people: a directory, employments, teams, and absences with their approval.
Each person sees only what they need. In Finnish and English, with PostgreSQL. The pages call it *Staff Manager*, and in
Finnish the app is called *Henkilöstö*. No paid services, external APIs or telemetry.

By JSP-IT Solutions.

![The people of a fictitious company with their teams and supervisors](docs/screenshots/people.png)

## Features

- **Directory:** name, job title, team, supervisor, work phone and work email, with search.
- **Employments:** permanent, fixed-term, on call or trainee, with dates and weekly hours. The database refuses two
  employments at the same time for one person.
- **Teams and supervisors.** Nobody can end up above their own supervisor.
- **Absences:** people ask, and their supervisor or an administrator approves or refuses with a reason. The request shows
  who else of the team is away. The database refuses two absences on the same days.
- **Leave balances** for the types of absence you choose. An approved absence uses the days, and cancelling gives them back.
- **Calendar** of a month: who of the team is away, without telling why.
- **Self-service:** people see everything stored about their own employment, and update their own work phone.
- **Leaving:** archiving hides a person and closes their account at once. An archived person can be deleted for good.
- **Export** of everything stored about a person, and of people and approved absences as CSV.
- **Retention:** old data is deleted by itself after the time you set. Nothing is deleted before that.
- **Audit log** of who changed what and when. It cannot be edited, and it does not repeat the values.
- **Single sign-on** with OpenID Connect, and interfaces for Business Suite. Both are optional.
- **Isolated mode** without any outbound connections.
- Works on phones, and follows the device's light or dark theme.

| | |
| --- | --- |
| ![A person with their details, absences and employments](docs/screenshots/person.png) | ![Absence requests with buttons to approve or refuse](docs/screenshots/approvals.png) |
| **A person**, as an administrator sees them | **Approvals** |
| ![Own absences and the calendar of the team](docs/screenshots/absences.png) | ![Settings with the types of absence](docs/screenshots/settings.png) |
| **Absences** and who is away | **Settings** |
| ![A supervisor's home page in the dark theme](docs/screenshots/home-dark.png) | <img src="docs/screenshots/phone-absences.png" alt="Absences on a phone" width="300"> |
| **Dark theme** | **Phone** |

<details>
<summary>Kuvat suomeksi (in Finnish)</summary>

| | |
| --- | --- |
| ![Henkilöhakemisto](docs/screenshots/fi/people.png) | ![Henkilön tiedot, poissaolot ja työsuhteet](docs/screenshots/fi/person.png) |
| **Henkilöt** | **Henkilö**, kuten ylläpitäjä hänet näkee |
| ![Poissaolohakemukset, jotka odottavat päätöstä](docs/screenshots/fi/approvals.png) | ![Omat poissaolot ja tiimin kalenteri](docs/screenshots/fi/absences.png) |
| **Hyväksynnät** | **Poissaolot** ja ketkä ovat poissa |
| ![Asetukset ja poissaolojen lajit](docs/screenshots/fi/settings.png) | ![Esihenkilön etusivu tummalla teemalla](docs/screenshots/fi/home-dark.png) |
| **Asetukset** | **Tumma teema** |

<img src="docs/screenshots/fi/phone-home.png" alt="Etusivu puhelimella" width="300"> <img src="docs/screenshots/fi/phone-absences.png" alt="Poissaolot puhelimella" width="300">

</details>

Staff Manager stores the information that you enter. It does not calculate pay or check that employments follow the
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

To try the application with an invented company, set `SAMPLE_DATA=en` (or `fi` for Finnish) in `.env` before the first start. Sign in as
`aino@example.com` (administrator), `eero@example.com` (supervisor) or `sofia@example.com` (employee) with the password
`sample-password`. The password is public, so never use the sample data for real work.

### Ready-made image

Each [release](https://github.com/JSP-IT/staff-manager/releases) has an image for `linux/amd64` and `linux/arm64`:
`ghcr.io/jsp-it/staff-manager:<version>`, for example `0.4.0`, or `0.4` for the latest 0.4 release. To use it instead of
building one:

```bash
docker pull ghcr.io/jsp-it/staff-manager:0.2
docker tag ghcr.io/jsp-it/staff-manager:0.2 staff-manager
docker compose up -d --no-build
```

### Without Docker

The release also has a package for Node.js 24 or newer and your own PostgreSQL 18. Check the download against
`SHA256SUMS`, unpack it and run in its folder:

```bash
npm ci --omit=dev --workspace=server
DATABASE_URL=postgres://user:password@localhost:5432/staffmanager COOKIE_SECURE=false CLIENT_DIR="$PWD/client/dist" node server/dist/index.js
```

## Operating Modes and Deployment Options

Staff Manager works on its own, without Business Suite or any other service: one server with a PostgreSQL
database and its own accounts, and a browser for everyone. That is the default.

| Mode | Support | In this app |
| --- | --- | --- |
| Standalone | Supported | The default: accounts and passwords of its own, and the database in the same Compose setup. |
| Server | Supported | Always a server: Docker Compose, the ready-made image, or Node.js with your own PostgreSQL. |
| Local | Not applicable | People and their supervisors share the same records, so they are on a server and never only in one browser. |
| Offline | Not supported | The pages need a connection to the application's server. The internet is not needed. |
| Isolated | Supported | `ISOLATED_MODE=true` stops every outbound connection. See [Isolated mode](#isolated-mode). |
| Headless | Not supported | Everything is done in the browser, and a command-line tool would save no step. |
| Suite-integrated | Supported | Single sign-on, the dashboard's figures and notifications, and absences in the calendar. Business Suite 0.16.0 or later. |
| Several organizations | Supported | One server for organizations that do not share anything, each with its own address, database and sign-in. Off by default. See [Several organizations on one server](#several-organizations-on-one-server). |

| | |
| --- | --- |
| Needs a server | Yes, one of your own. A computer in the office network is enough. |
| Internet | Not needed in use, when the single sign-on provider is inside the organisation or not used |
| Local network | From the browsers to the server, and from the server to its database |
| Sign-in | Own accounts with passwords; [single sign-on](#single-sign-on) next to them or instead of them |
| Where the data is | In your PostgreSQL |
| Data this app owns | People and the directory, teams and supervisors, employments, absences and their decisions, and leave balances |
| Synchronization | None. Other apps ask for the absences when they show them. |
| Backup and restore | See [Backup and restore](#backup-and-restore) |

### Isolated mode

`ISOLATED_MODE=true` stops every outbound connection of the application, whatever the other settings say. People sign in
with passwords, the suite features are off, and administrators see a badge and a notice. The settings that are ignored
are listed by name in the log at start. The connection to the database is not affected.

If no administrator has a password, because everyone has used single sign-on, the first-run setup page opens again and
makes one. As there is data already, it asks for a code, which the server writes to its log at every start:

```bash
docker compose logs app | grep code
```

### Several organizations on one server

An accounting office or a group of companies can serve several organizations from one server process. They share the
program and the port, and nothing else: each has its own address, database, accounts, sign-in, settings and background
work. Without the setting `ORGANIZATIONS_PATH` nothing of this is in use, and an installation is for one organization as
always.

`ORGANIZATIONS_PATH` is a folder with a file for each organization. The name of the file, without `.json`, is the name of
the organization: letters `a`–`z`, numbers and hyphens. The file has the same settings as an installation for one
organization, for example `/organizations/acme.json`:

```json
{
  "PUBLIC_URL": "https://people.acme.example",
  "DATABASE_URL": "postgres://acme:secret@db/staffmanager_acme",
  "OIDC_ISSUER": "https://auth.acme.example/realms/acme",
  "OIDC_CLIENT_SECRET_FILE": "/run/secrets/acme-oidc"
}
```

```bash
docker build -t staff-manager:local .
docker run -d --name staff-manager -p 127.0.0.1:3000:3000 -v ./organizations:/organizations:ro \
  -e ORGANIZATIONS_PATH=/organizations -e TRUST_PROXY=true staff-manager:local
```

| Setting | Where | Meaning |
| --- | --- | --- |
| `ORGANIZATIONS_PATH` | Environment | The folder with the files. |
| `PUBLIC_URL` | File, required | The address of the organization. Its host chooses the organization, so every organization needs a host of its own. |
| `HOSTS` | File | More hosts that lead to the organization, separated by commas, such as a name that other apps use inside the network. |
| `DATABASE_URL` or `DATABASE_URL_FILE` | File, required | A database of its own. |
| The settings of single sign-on, the suite and the other apps, `AUTH_LOCAL_LOGIN`, `SAMPLE_DATA` | File only | The server does not start when one of them is in its environment, because it would concern everybody. |
| `COOKIE_SECURE`, `SESSION_IDLE_MINUTES`, `SESSION_MAX_HOURS`, `TIME_ZONE` | Either | In the environment they concern every organization that does not have its own. |
| `ISOLATED_MODE` | Either | In the environment it concerns every organization, and then no file can have it. |

- The folder is read every five seconds. A new file starts an organization, a changed one starts it again, and a removed
  one stops it. The others go on. The data of a removed organization stays until you delete its database.
- **The reverse proxy must pass on the host** that the person's browser asked for, and let in only the hosts that are in
  use. `X-Forwarded-Host` does not choose the organization.
- A file with an unknown setting, or with an address or a database that another organization already has, is not used: the
  log tells why, and the address answers 404. If such a mistake is made in the file of an organization that runs, it stops
  until the file is corrected.
- An organization that cannot start, for example because its database is away, answers 503 and is tried again every 30
  seconds.
- An organization that is being stopped or started again answers 503 too. When its file has been taken away, 404 tells
  that it has stopped and nothing uses its database any more.
- `/api/health` at any other address tells about the process, and at the organization's address about that organization.
- Every organization makes its first administrator at its own address, so do that right away, or set `AUTH_LOCAL_LOGIN` to `false`.
- The organizations share the memory and the processor, are updated together, and all stop if the process stops. The
  files can have secrets: let only the server read them. When an organization must not depend on the others in this way,
  give it an installation of its own.

### When something is not available

- **The application's server or database**: the pages do not work until it answers.
- **The internet**: no effect on the application itself.
- **The single sign-on provider**: signing in through it is not possible. People who are signed in go on, and passwords
  work if they are on.
- **The suite's dashboard**: the bell and the administrators' messages are not shown. Everything else works.
- **In isolated mode**: no single sign-on and no suite features. The dashboard shows Staff Manager as not reachable,
  and Business Calendar and Meeting Minutes show nothing from it, so absences are seen only here.

### Examples

- **A small company on one computer**: the commands of [Quick start](#quick-start). It listens only on that computer
  until you put a reverse proxy with HTTPS in front of it.
- **In the suite**: `OIDC_ISSUER`, `PUBLIC_URL` and `SUITE_URL`; the suite's Compose file sets them for you.
- **In a closed network**: load the images from files, set `ISOLATED_MODE=true` in `.env` and start with
  `docker compose up -d --no-build`.

How the modes work in the whole suite:
[operating modes](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/operating-modes.md).

## Integrations with other JSP-IT applications

Every integration is optional and off until single sign-on and the setting are given. Staff Manager uses no other app;
others read from it.

| Application | Integration | Data exchanged | Requirements |
| --- | --- | --- | --- |
| Business Suite | Dashboard, from this app | Absences to approve, who is away, decisions on the person's own absences, employments that are about to end | Suite 0.16.0 or later, single sign-on |
| Business Suite | Example data, export and import, both ways | The organisation's records as one file, for administrators | The same |
| Business Suite | Bell and messages, to this app | What the dashboard shows in every app | `SUITE_URL` |
| Business Calendar | Agenda, from this app | Approved absences and ending employments that the person may see | This app's address in `SUITE_AGENDA_URLS` of Business Calendar |
| [Project Management](https://github.com/JSP-IT/project-management) | People for a project, from this app | Name, team and work email of people in the directory. Nothing about employments or absences. | Single sign-on |
| [Timesheet](https://github.com/JSP-IT/timesheet) | Absences on a person's week, from this app | The days of approved absences of people in the calendar here. Not the type, the note or the reason. | Single sign-on, this app's address in `SUITE_ABSENCES_URL` of Timesheet |
| Meeting Minutes | Agenda, from this app | The same, as topics for a meeting | This app's address in `SUITE_AGENDA_URLS` of Meeting Minutes |

**Example of the dashboard**: a supervisor opens the suite in the morning, sees that a request waits, and decides on it
here.

**Example of Today**: a request that came last week stays under *Overdue or waiting* on the supervisor's dashboard until
someone decides on it. 

**Example of the calendar**: a supervisor plans next week in Business Calendar and sees who of the team is away, without
the reason.

- **What is never sent**: the type of an absence, the notes and the reasons.
- **Sign-in and roles**: every call has the person's own access token, so another app shows only what that person sees
  here too. See [Who sees what](#who-sees-what).
- **Who owns the data**: Staff Manager owns the people and the absences. Changes are made only here.
- **When this app is away**: Business Calendar, Meeting Minutes and Timesheet name it in a note and show the rest.
- **Not connected**: Employee Onboarding and the other apps do not read or change the people here. A new
  employee is added to each app that needs them.

### Business Suite

With [single sign-on](#single-sign-on), the application can be a part of
[Business Suite](https://github.com/JSP-IT/jsp-business-suite). An administrator of the suite can also add example
data and move everything to another installation. [docs/api.md](docs/api.md) describes the interfaces.

| Variable | Meaning |
| --- | --- |
| `SUITE_URL` | The dashboard's address. Adds a link to it, the bell and the administrators' messages, and the language chosen in the suite. |
| `SUITE_INTERNAL_URL` | The dashboard's address for calls from the server, when it is another one. |

The application is in the language chosen on the dashboard or in any app of the suite, from the first page on, and it is
saved as the person's language. A language chosen here goes to the dashboard, and so to the other apps. When the dashboard
does not answer in 3 seconds, the language still changes here.

How the apps of the suite work together:
[app connections](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/app-connections.md).

## Who sees what

| | Colleague | The person | Their supervisor | Administrator |
| --- | --- | --- | --- | --- |
| Name, job title, team, supervisor, work contact details | sees | sees, changes the phone | sees | changes |
| Employee number | – | sees | sees | changes |
| Employments | – | all of them | the one in force, or the next | changes |
| Absences: type, days, note and decision | – | sees, asks, cancels | this and last year, decides | sees, decides |
| Leave balances | – | sees | sees, with the entries of this and last year | changes, but not their own |
| Approved days away, without the type | own team | sees | sees | sees |
| A file with everything about the person | – | downloads | – | downloads |
| Account and role | – | own role | – | changes |
| Archived people | – | – | – | restores and deletes |
| Audit log | – | – | – | reads |

A supervisor is the person's own one in the directory, and their account needs the role *Supervisor*. The server checks
permissions from the current account for every request, so a change of a role or a supervisor works at once. A person
that someone may not see looks the same as one that does not exist.

## Absences

| Status | Who can do what |
| --- | --- |
| **Waiting** | The supervisor or an administrator approves or refuses. The person can cancel. |
| **Approved** | The person can cancel until the first day. After that, the supervisor or an administrator can, with a reason. |
| **Refused, cancelled** | Nothing more. The person can make a new request for the same days. |

- **Nobody decides on their own absence**, not even an administrator. Someone who is the only administrator and has no
  supervisor needs another administrator for it.
- An absence that a supervisor or an administrator adds for another person, for example for someone without an account,
  is approved at once.
- An absence is in whole days. Administrators choose the types in the settings.
- **There is no type for illness, and the application is not meant for health information.** Do not add one, and do not
  write about health in the notes.

## Leave balances

A type of absence has a balance when an administrator chooses in the settings which days of the week use it, for example
Monday to Friday or Monday to Saturday. Then an administrator adds each person's days on the person's page, with an
explanation such as *Leave year 2027*.

- **A balance is the sum of its entries.** Nobody edits the number itself: a mistake is corrected with another entry, so
  the person sees where every day comes from.
- An absence uses its days when it is approved, not when it begins. Cancelling gives the same days back.
- A request can go over the balance. The one who decides sees how many days would be left.
- **Public holidays are counted like other days.** Give such a day back with an entry.
- Absences that were approved before the type got a balance do not use it. Take them into account in the first entry.
- **The application does not calculate how much leave someone has earned by law or by a collective agreement**, and unused
  days do not expire by themselves. Whoever adds the days decides how many there are.

## Configuration

`compose.yaml` reads these from `.env`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `POSTGRES_PASSWORD` | – | Password of the database. Required, letters and digits only. |
| `PORT` | `3000` | Port on this computer. |
| `COOKIE_SECURE` | `false` | `true` when the application is served over HTTPS. |
| `TRUST_PROXY` | `false` | `true` behind exactly one reverse proxy that sets `X-Forwarded-For`. |
| `TIME_ZONE` | `Europe/Helsinki` | Decides what day it is, for employments in force. |
| `SAMPLE_DATA` | `false` | `en` or `fi` adds the invented company to an empty database. |

Without Compose, the server also reads `DATABASE_URL` (`postgres://user:password@host:5432/name`) or `DATABASE_URL_FILE`
with the path of a file that has it, `HOST`, `CLIENT_DIR`, `SESSION_IDLE_MINUTES` (480), `SESSION_MAX_HOURS` (168) and
`LOG_LEVEL` (`info`). Then `COOKIE_SECURE` is `true` by default in production.

Serve the application over HTTPS through a reverse proxy when it is used over a network.

## Single sign-on

People can sign in through an OpenID Connect provider, such as Keycloak, with the authorization code flow and PKCE.
Passwords keep working next to it unless they are turned off.

| Variable | Meaning |
| --- | --- |
| `OIDC_ISSUER` | The issuer, such as `https://auth.example.com/realms/example`. Turns single sign-on on. |
| `OIDC_CLIENT_ID` | The client id, by default `staff-manager`. |
| `OIDC_CLIENT_SECRET` | The client secret. Without Compose, `OIDC_CLIENT_SECRET_FILE` can name a file that has it. |
| `OIDC_PROVIDER_NAME` | The name on the sign-in button. |
| `PUBLIC_URL` | The application's own address, such as `https://people.example.com`. Required. |
| `AUTH_LOCAL_LOGIN` | `false` turns off passwords and the first-run setup, and the sign-in page goes straight to the provider. |

At the provider, make a confidential client with the redirect address `<PUBLIC_URL>/auth/oidc/callback` and the
sign-out address `<PUBLIC_URL>/`. Give it the client roles `employee`, `supervisor` and `admin`. The ID token must have
them in `resource_access.staff-manager.roles`. The back-channel logout address is
`<address of the application>/auth/oidc/backchannel-logout`, with the session id (`sid`) in the token. The provider calls
it, so it must be an address that the provider reaches.

Keycloak puts the client roles only in the access token by default, and then nobody gets in. Add a mapper to the
client's dedicated scope: type *User Client Role*, token claim name `resource_access.${client_id}.roles`, multivalued,
and *Add to ID token* on.

- A person without any of the roles does not get in. With several, the most privileged one counts.
- The role is updated at every sign-in, and the audit log records a change.
- An existing account is linked by its email address, only if the provider has verified the address. Others get a new
  account, which an administrator links to the person in the directory.
- Signing out ends the session at the provider too. When someone signs out elsewhere, such as on the suite's dashboard, or
  an administrator ends their session at the provider, the provider tells the application, and the session here ends at
  once. Sessions with a password, and those in other browsers, stay.
- A closed account stays closed. Archiving a person therefore also stops their single sign-on here.

## Privacy

Employee records are personal data, and the organisation that uses the application is responsible for them.

- **Left out on purpose:** identity numbers, home addresses, bank details, pay and health. Do not write such things in
  other fields either.
- **No outbound connections**, except to the provider of single sign-on and to the dashboard of Business Suite, if
  you set them. The data stays in your PostgreSQL. [Isolated mode](#isolated-mode) makes sure of it.
- **Logs** have no names, addresses, searches or passwords. The audit log keeps numbers and field names, not values.
- **Everything about a person as a file:** people download their own from their page, and administrators anyone's. It is
  JSON, with the details, account, employments, absences, balances and the events of the audit log.
- **Deleting** a person removes their record, employments, absences, balances and closed account. An account can also be
  deleted alone. The audit log keeps only numbers of what was deleted.
- Tell your people what you store and why, and agree on how long.

### Keeping data

In the settings, an administrator sets how many years data is kept. **The fields are empty at first, and then nothing is
deleted.** Which times the law asks for or allows depends on the data and the country, so the organisation decides them.

| Setting | Deletes |
| --- | --- |
| Archived people | Everything about a person, and their closed account, counted from archiving |
| Absences and balance entries | Absences counted from their last day, and changes of a balance. One entry carries the sum of the deleted ones, so the balances stay the same. |
| Audit log | Events, counted from when they happened |

Before saving, the application tells how much the new times would delete. The deleting is done at start and then once a
day, and it cannot be undone. **Old backups still have the data**, so delete them on the same schedule. After restoring a
backup, the next start deletes again what is too old.

### CSV files

Administrators download the people and the approved absences of a period in the settings, for example for the payroll. The
files have semicolons and open in a spreadsheet. In Finnish they have decimal commas. A text that a spreadsheet would run
as a formula, such as a phone number that begins with `+`, has an apostrophe in front. The files have no notes, and
downloading one is written to the audit log.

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

With [several organizations](#several-organizations-on-one-server), each has a database of its own. To restore only one, take its
file out of the folder of the organizations, wait until its address answers 404, restore its database and return the file.
The folder of the files needs a backup too.

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md), and [SECURITY.md](SECURITY.md) for how the data is protected and how to report a
problem.

## Licence

[MIT](LICENSE). The licences of the packages in use are listed in
[docs/dependency-licenses.md](docs/dependency-licenses.md).
