# Instructions for developers and AI agents

Staff Manager is a company's staff directory with employments, teams, absences and leave balances: a Fastify server in
TypeScript (`server/`), a React client (`client/`) and PostgreSQL. It is one of the Business Suite apps.

## Build and test

```bash
npm ci
npm run lint
npm run typecheck
npm test               # needs a PostgreSQL 18 where the tests can create databases
npm run build
npm run licenses
```

How to start the database for the tests: [CONTRIBUTING.md](../CONTRIBUTING.md).

## Lasting rules

- **Works alone**: every feature works with the app's own accounts, without the suite or any other service.
- **Operating modes**: standalone, server, isolated and suite-integrated. Do not add an offline or browser-only mode, a
  PWA, a command-line tool or a synchronization without a decision by the maintainers.
- **Several organizations.** With `ORGANIZATIONS_PATH` one process has an application of its own for every organization
  (`server/src/organizations.ts`). So nothing of an organization may be kept in a variable of a module or read from
  `process.env` outside `index.ts`: it goes through `Config`, and `startApp` in `server/src/start.ts` closes everything it
  opens. A new setting goes into `hosting` in `start.ts`.
- **One gate for outbound connections**: `outboundFetch` in `server/src/outbound.ts`. ESLint refuses `fetch` and the HTTP
  modules elsewhere on the server. With `ISOLATED_MODE=true` the gate refuses everything and the app still works:
  `server/test/isolated.test.ts` checks this.
- **Data**: the app owns people, teams, employments, absences and balances. No shared database, no two-way
  synchronization, and no other app writes here. If the app ever sends records to another app, it must go one way, with
  stable ids and an idempotency key.
- **Other apps never get** the type of an absence, notes or reasons, and only what the person whose token it is may see.
- **Integrations are optional**, off without their setting, and never advertised before they exist.
- **Permissions** belong in `server/src/policy.ts`. What a person may not see is left out on the server, never only
  hidden in the client.
- **No fields** for identity numbers, health, pay or home addresses, and no type of absence for illness.
- **No** telemetry, external services, CDNs or web fonts. The Content Security Policy blocks inline styles and scripts.
- **Logs** have no names, addresses, searches or request bodies. The audit log has names of fields, never values.
- **Texts** in English and Finnish, always both: `client/src/i18n/en.ts` and `fi.ts`.
- **Accessibility**: labels, keyboard use, never colour alone. Check the light and dark themes and a phone's width.
- **Released migrations** are never changed: add a new file in `server/src/db/migrations`.

## In the same change

- Tests for the changed behaviour, and a line under *Unreleased* in [CHANGELOG.md](../CHANGELOG.md).
- When a mode, a setting or an integration changes: the README sections *Operating Modes and Deployment Options* and
  *Integrations with other JSP-IT applications* with their tables, [docs/api.md](../docs/api.md), and the suite's registry
  (`internal/modules` in [jsp-business-suite](https://github.com/JSP-IT/jsp-business-suite)).
- Commit messages are plain English sentences, with no `Co-authored-by` or AI attribution lines.

## Rules of the whole suite

- [New app checklist](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/new-app-checklist.md)
- [Operating modes](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/operating-modes.md)
- [Data ownership](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/data-ownership.md)
- [Integration contract](https://github.com/JSP-IT/jsp-business-suite/blob/main/docs/integration.md)
