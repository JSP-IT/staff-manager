# Security policy

Please do not open a public issue for a security problem. Report it through GitHub's
[private vulnerability reporting](https://github.com/JSP-IT/staff-manager/security/advisories/new) with the version, a
description and, if possible, steps to reproduce. Do not include real employee information.

## How the application protects employee data

- **Authentication:** everything except sign-in, first-run setup and the health check needs an account. Passwords are
  hashed with scrypt and have at least 10 characters. Ten failed sign-ins from an address or for an account stop further
  attempts for 15 minutes. An answer does not tell whether an account exists.
- **Single sign-on:** the authorization code flow with PKCE, state and nonce, bound to the browser that began it. The
  signature, issuer, audience and lifetime of every token are checked. An account is linked by an email address only when
  the provider has verified it. The person's tokens are encrypted in the database with a key that only their session
  cookie gives, and the browser never gets them.
- **Interfaces of the suite:** they take only an access token meant for this application, never a session cookie, and
  the same permissions apply as on the pages.
- **Outbound connections** go through one function, and the linter refuses others. Isolated mode closes it.
- **Sessions:** a random token in an `HttpOnly`, `SameSite=Strict` cookie. The database has only its hash. A changed
  password or a closed account ends the sessions. So does a signed logout token of the single sign-on provider
  (`POST /auth/oidc/backchannel-logout`), for the sessions that came from it. It takes no cookie: the signature is the
  authorization.
- **Authorization:** all permissions are in `server/src/policy.ts`, and the server checks them for every request from the
  current account. It does not start if a route has no access level. The tests go through every route with every role.
- **Isolation:** a person that someone may not see gives the same answer as one that does not exist, and fields that the
  viewer may not see are left out of the answer.
- **Integrity:** the database itself refuses overlapping employments and changes to the audit log. Only the retention
  setting deletes from the log, and the database keeps the last eleven months even then. A change and its
  audit entry are saved together or not at all. Nobody decides on their own absence
  or changes their own leave balance. Version numbers detect simultaneous edits.
- **Browser:** a Content Security Policy without inline scripts or styles, no framing, no caching of data, and a request
  header that other sites cannot send.
- **Logs:** no query strings, request bodies or stored values. Database errors are logged without their details, which
  would repeat the row.
- **Container:** a user without root rights, a read-only file system and no capabilities. The database has no port on the
  host and no way out to the network.
- **Repository:** gitleaks scans the full history on every change, next to GitHub's secret scanning, CodeQL and
  Dependabot.

An administrator of the database itself can read and change everything, the audit log included. Limit who that is.

## Operating it

- Create the administrator's account right after the first start: until then, anyone who reaches the page can. Later the
  page opens only when no administrator can sign in, and then it needs a code from the server log.
- The document of the suite's export has everyone's personal data. Keep it encrypted, and delete it after use.
- Serve it over HTTPS with `COOKIE_SECURE=true`. Set `TRUST_PROXY=true` only behind a proxy.
- Keep `.env`, the data volume and the backups private, and encrypt the backups.
- Never use the sample data for real work: its password is public.
