import type { FastifyInstance, FastifyReply, FastifyRequest, RouteOptions } from 'fastify';
import type { OidcClient, PendingLogins } from './auth/oidc.ts';
import type { AttemptLimiter } from './auth/rate-limit.ts';
import { SESSION_COOKIE, type SessionUser } from './auth/sessions.ts';
import type { Config } from './config.ts';
import type { Db } from './db/database.ts';
import { forbidden, HttpError } from './errors.ts';
import { hasRole, type Access } from './policy.ts';
import type { SuiteBar } from './suite/bar.ts';

declare module 'fastify' {
  interface FastifyRequest {
    user: SessionUser | null;
    sessionToken: string | null;
  }
  interface FastifyContextConfig {
    access?: Access;
  }
}

export interface AppContext {
  config: Config;
  db: Db;
  now: () => Date;
  /** Today's date in the configured time zone, YYYY-MM-DD. */
  today: () => string;
  loginLimiter: AttemptLimiter;
  /** Single sign-on, or null when it is off. */
  oidc: OidcClient | null;
  pendingLogins: PendingLogins;
  /** The bell and the messages of the suite's dashboard, or null when there is no dashboard. */
  suiteBar: SuiteBar | null;
  /** Needed for making a new administrator when there are accounts already. The server log has it. */
  setupCode: string;
}

/** Header that every request that changes something must carry. Other sites cannot send it without CORS. */
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = 'jsp-staffmanager';

/** The access level of a route: `app.get(path, access('admin'), handler)`. */
export function access(level: Access): { config: { access: Access } } {
  return { config: { access: level } };
}

export interface RouteAccess {
  method: string;
  url: string;
  access: Access;
}

/** Whether the route is for JSP-IT Business Suite. Such a route never looks at the session cookie. */
export function isForSuite(req: FastifyRequest): boolean {
  const level = req.routeOptions.config.access;
  return level === 'suite' || level === 'suiteAdmin';
}

/**
 * Checks the access level before a handler runs, and refuses to register an API route that has none, so that a
 * forgotten check stops the server at start instead of opening the data. Returns the list that the tests go through.
 */
export function enforceAccess(app: FastifyInstance, suitePerson: (req: FastifyRequest, reply: FastifyReply) => Promise<SessionUser>): RouteAccess[] {
  const routes: RouteAccess[] = [];
  app.addHook('onRoute', (route: RouteOptions) => {
    if (!route.url.startsWith('/api/')) return;
    const level = route.config?.access;
    if (!level) throw new Error(`Route ${String(route.method)} ${route.url} has no access level`);
    for (const method of [route.method].flat()) routes.push({ method, url: route.url, access: level });
  });
  // Before the body is read: a request without permission learns nothing about what it sent.
  app.addHook('preParsing', async (req, reply) => {
    const level = req.routeOptions.config.access;
    if (level === undefined || level === 'public') return;
    if (level === 'suite' || level === 'suiteAdmin') {
      req.user = await suitePerson(req, reply);
      if (level === 'suiteAdmin' && !hasRole(req.user.role, 'admin')) throw forbidden();
      return;
    }
    if (!hasRole(currentUser(req).role, level)) throw forbidden();
  });
  return routes;
}

/** The person who has signed in, on a route that is not public. */
export function currentUser(req: FastifyRequest): SessionUser {
  if (!req.user) throw new HttpError(401, 'Sign in first', 'unauthenticated');
  return req.user;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of header?.split(';') ?? []) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k && !(k in out)) out[k] = part.slice(i + 1).trim();
  }
  return out;
}

/**
 * A short-lived cookie for signing in. SameSite=Lax, because the provider sends the person back from another site, and
 * the browser would not send a stricter cookie then.
 */
export function signInCookie(name: string, value: string, config: Config, maxAgeSeconds: number, path = '/'): string {
  const attrs = [`${name}=${value}`, `Path=${path}`, 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (config.cookieSecure) attrs.push('Secure');
  return attrs.join('; ');
}

export function sessionCookie(token: string, config: Config, maxAgeSeconds: number): string {
  const attrs = [`${SESSION_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`];
  if (config.cookieSecure) attrs.push('Secure');
  return attrs.join('; ');
}
