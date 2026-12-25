# Dependency licences

All packages that are shipped have a permissive licence that suits an MIT application. `npm run licenses` checks this in
CI and fails on any other licence.

The packages that the application uses directly:

| Package | Purpose | Licence |
| --- | --- | --- |
| fastify, @fastify/static, @fastify/rate-limit | HTTP server | MIT |
| pg | PostgreSQL driver | MIT |
| zod | Checking of input | MIT |
| openid-client, jose | Single sign-on and checking of tokens | MIT |
| react, react-dom, react-router | User interface | MIT |
| lucide-react | Icons | ISC |

The packages that they need in turn have the licences MIT, ISC, BSD-3-Clause or BlueOak-1.0.0. List them all
with `npm run licenses -- --list`.

The container image also has Node.js (MIT and others) on Alpine Linux. PostgreSQL (PostgreSQL License) runs in a
container of its own.
