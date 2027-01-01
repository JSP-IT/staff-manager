# Suite interfaces

Staff Manager offers the endpoints of the Business Suite integration contract, version 1, under `/api/suite/`.
They exist only when [single sign-on](../README.md#single-sign-on) is on and answer 404 otherwise, also in
[isolated mode](../README.md#isolated-mode).

## Requests

- **Authentication:** `Authorization: Bearer <access token>`, an access token of the single sign-on provider. The
  issuer, the signature, the lifetime and the audience (the app's client id) are checked. The role comes from the
  token, and a person without an account gets one, as at the first sign-in.
- **Language:** `Accept-Language` with `fi` or `en`.
- **Caching:** every answer has `Cache-Control: no-store`.

| Endpoint | Role | Purpose |
| --- | --- | --- |
| `GET /api/suite/summary` | any | Numbers for the dashboard |
| `GET /api/suite/feed` | any | The day, as the person sees it in the app |
| `GET /api/suite/agenda` | any | The person's days in a period |
| `GET /api/suite/notifications` | any | What needs the person's attention |
| `GET /api/suite/people` | any | People of the directory, for an app that refers to them |
| `GET /api/suite/newcomers` | supervisor | People whose first employment begins in a period, for an app that prepares their start |
| `GET /api/suite/absences` | any | The days away of one person, for an app that shows the person's week |
| `GET /api/suite/demo` | any | Whether there is example data |
| `POST /api/suite/demo`, `DELETE /api/suite/demo` | admin | Adds or removes example data |
| `GET /api/suite/export` | admin | Everything the organisation has in the app |
| `GET /api/suite/import`, `POST /api/suite/import` | admin | Whether an import is possible; the import |

**The type of an absence, its note and the reason of a decision are only in the export.** The dashboard and the calendars
that it feeds tell just who is away and when.

## Sign-out from the provider

`POST /auth/oidc/backchannel-logout` is for the single sign-on provider: OpenID Connect Back-Channel Logout 1.0, a form
with `logout_token`. The application ends its sessions of the token's `sid`, or without it all the sessions of its `sub`
that came from single sign-on.

| Status | Body | When |
| --- | --- | --- |
| 200 | empty | The token is valid, also when there was no such session. |
| 400 | `{"error": "invalid_request"}` | The token is missing or not valid. |
| 404 | | Single sign-on is off, also in isolated mode. |
| 503 | `{"error": "unavailable"}` | The keys of the provider cannot be read. |

At most 6,000 requests a minute from one address, because every sign-out comes from the provider's address.

## Errors

An error is `{"error": "...", "message": "..."}`:

| Status | `error` | When |
| --- | --- | --- |
| 400 | `validation` | A parameter is not valid. |
| 401 | `unauthorized`, `invalid_token` | The token is missing or not valid. |
| 403 | `forbidden` | No role in this app, a closed account, or the endpoint needs an administrator. |
| 413 | `too_large` | The import is larger than 64 MB. |
| 429 | `rate_limited` | More than 1,200 requests a minute from one address. |
| 503 | `unavailable` | The keys of the single sign-on provider cannot be read. |

## Summary

```json
{
  "contract": 1,
  "app": "staff-manager",
  "items": [
    { "id": "absences_to_decide", "label": "Absences to approve", "value": 2, "tone": "warning", "url": "https://people.example.com/approvals" },
    { "id": "own_requests", "label": "Own requests waiting", "value": 0, "tone": "neutral", "url": "https://people.example.com/absences" },
    { "id": "away_today", "label": "Away today", "value": 1, "tone": "neutral", "url": "https://people.example.com/absences" }
  ]
}
```

- `absences_to_decide`: only for supervisors and administrators, the requests that they may decide on.
- `own_requests`: only for people whose account is linked to a person in the directory.
- `away_today`: of the people in the calendar of the app, which are the own team and reports, or everyone for an
  administrator.

## Feed and agenda

`GET /api/suite/feed?date=2027-02-10&tz=Europe/Helsinki`. Both parameters are optional: today, and the time zone of the
app. `GET /api/suite/agenda?from=2027-02-01&to=2027-02-28&tz=Europe/Helsinki` needs a period of at most 92 days.

| Item | `kind` | `id` | `mine` |
| --- | --- | --- | --- |
| An approved absence, one item for each day | `agenda` | `absence:12:2027-02-10` | The person's own |
| The last day of an employment without a new one after it, for the supervisor and administrators | `agenda` | `employment_end:5` | Their own or their report's |
| A request that the person may decide on, on the day it came until someone decides, `warning` | `agenda` | `request:13` | Always |
| The person's own request that waits for a decision, on the day it was made, `warning` | `agenda` | `own_request:14` | Always |
| A decision of someone else on the person's own absence | `activity` | `decision:12` | Always |

- **Without `scope`** the agenda has only the absences of the person and of their reports, and the employments. This is for
  a personal calendar.
- **`scope=all`** in the agenda adds the requests, and the absences of everyone whom the person sees in the calendar of the
  app: the own team, or everyone for an administrator. Another value is the same as none. The feed is always like this.
- **The same as the summary:** the requests are those that `absences_to_decide` and `own_requests` count, and the absences
  of today those that `away_today` counts.
- The feed has at most 50 items, and the agenda 500. When there are more, what waits is kept first, then the person's own,
  and then the nearest to today.

## Notifications

`GET /api/suite/notifications?since=2027-01-11T00:00:00Z`. `since` is an RFC 3339 time; without it, the last 30 days.
At most 100 items, the newest first.

| Kind | `id` | `time` |
| --- | --- | --- |
| `absence_decided` | `decision:12` | When it was approved, refused or cancelled |
| `absence_to_decide` (supervisors and administrators) | `request:13` | When it was asked for |
| `employment_ending` (supervisors and administrators) | `employment_end:5` | 30 days before the end, or when the end date was set after that |

A notification disappears when it no longer applies. A new decision on the same absence has the same `id` and a later
`time`.

## People

`GET /api/suite/people?q=aino&limit=20` finds people by name or job title, as the directory does. `ids=employee:7,employee:9`
instead gives at most 50 people that the other app already refers to. `limit` is from 1 to 50.

```json
{ "id": "employee:7", "name": "Aino Example", "email": "aino@example.com", "team": "Facilities", "url": "https://staff.example.com/employees/7" }
```

- **Nothing else** about a person is given, not even to administrators: no phone, supervisor, employment, balance or absence.
- `email` is the work email of the directory. It and `team` are empty when they are not known.
- A person who has left is not found by a search. By `ids` administrators get them with `"active": false`; for the others they do not exist.

## New people

`GET /api/suite/newcomers?from=2026-12-01&to=2027-06-30` tells whose first employment begins in the period, the nearest first, for an app
that prepares their start. Both days are included, and the period is at most 366 days.

```json
{
  "contract": 1, "app": "staff-manager", "name": "Staff Manager", "from": "2026-12-01", "to": "2027-06-30", "more": false,
  "items": [{
    "id": "employee:7", "name": "Aino Example", "email": "aino@example.com", "title": "Painter", "team": "Facilities", "start": "2027-01-11",
    "supervisor": { "name": "Boris Example", "email": "boris@example.com" }, "url": "https://people.example.com/employees/7"
  }]
}
```

- **Supervisors get their own reports and administrators everyone.** The others get 403 `forbidden`: the app does not show them when anyone's
  employment begins.
- **Only what the start needs:** not the type of the employment, its end or hours, the employee number, the phone or a balance.
- A new employment after an earlier one is not a new person. Someone who has left, or whose employment has already ended, is not told.
- `email`, `title` and `team` are empty and `supervisor` is `null` when they are not known. `more` tells that there are more than 200 people.

## Days away of one person

`GET /api/suite/absences?from=2027-02-01&to=2027-02-07` tells the approved absences of the person who asks, and with
`&email=aino@example.com` those of another person. Both days are included, and the period is at most 366 days.

```json
{
  "contract": 1, "app": "staff-manager", "name": "Staff Manager", "from": "2027-02-01", "to": "2027-02-07",
  "person": "employee:7",
  "items": [{ "id": "absence:12", "from": "2027-02-03", "to": "2027-02-07", "url": "https://people.example.com/absences" }]
}
```

- **Only the days:** never the type, the note or the reason, and nothing of requests that wait or were refused. An absence
  that goes on outside the period is cut to it.
- **The same people as in the calendar of the app:** oneself, the own team and reports, and everyone for an administrator.
- `person` is `null` when there is no such person, or when the person who asks does not see the absences. The answer
  does not tell which. An empty `items` with a `person` means that there are no approved absences.
- The person is found by the address of the account, or by the work email when only one person has it. Someone who has
  left is not found. The address is not written to the log.

## Example data

`POST /api/suite/demo?tz=Europe/Helsinki` adds the example company that the suite's apps share: seventeen invented people in
four teams, with employments, balances and absences, in the language of the request. It replaces an earlier set. `DELETE` removes it.
Only marked rows are removed: a real person who was put into an example team stays, without the team. The invented people
have no accounts, and their addresses end with `demo.invalid`.

The first person of a team leads it. The Installations team is under the first real supervisor, who then has a request to
decide: a person with an account of the role supervisor. Without one the invented team lead is the supervisor, and
administrators decide. After adding a supervisor, add the example data again.

## Export and import

`GET /api/suite/export` answers a document of the format `staff-manager-suite-export`, version 1:

| Part | Contents |
| --- | --- |
| `users` | `ref`, `email`, `name`, `active` and `prefs` (`locale`) |
| `data.settings` | `organizationName` and `retention`, the years that data is kept |
| `data.teams`, `data.absenceTypes` | As in the app |
| `data.employees` | With `user` (a `ref`), `teamId` and `supervisorId`, also archived people |
| `data.employments`, `data.absences`, `data.balanceEntries` | With `employeeId`; `decidedBy` and `createdBy` are a `ref` |
| `data.audit` | The audit log, except the exports, imports and example data of this installation |

Passwords, sessions, single sign-on subjects, roles and example data are never in it. **The document contains the personal
data of everyone:** keep it encrypted and delete it when it is no longer needed. Every export and import is in the audit
log.

`POST /api/suite/import` takes `{"contract": 1, "exportId": "...", "document": {...}, "urlRewrites": [...]}` into an app
without teams and people. Example data does not count and is removed. The settings and the types of absence are replaced.
Nothing is written if anything is wrong.

- People are matched by email address. New ones get the role *Employee* and no password; their role comes at the first
  sign-in.
- Records keep their ids. Accounts do not, and the audit log is changed to match. An id that only the audit log still
  has is not given to a new record.
- `urlRewrites` are accepted and not used, because no address of another app is stored.

| Status | `error` | When |
| --- | --- | --- |
| 400 | `unsupported_format` | Another format, or a newer version. |
| 400 | `invalid_document` | `detail` tells what is wrong, in English and without the value. |
| 409 | `not_empty` | `blocking` has the number of records of each kind. |
