import type { FastifyInstance, FastifyRequest, RouteOptions } from 'fastify';
import type { AttemptLimiter } from './auth/rate-limit.ts';
import { SESSION_COOKIE, type SessionUser } from './auth/sessions.ts';
import type { Config } from './config.ts';
import type { Db } from './db/database.ts';
import { forbidden, HttpError } from './errors.ts';
import { hasRole, type Access } from './policy.ts';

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

/**
 * Checks the access level before a handler runs, and refuses to register an API route that has none, so that a
 * forgotten check stops the server at start instead of opening the data. Returns the list that the tests go through.
 */
export function enforceAccess(app: FastifyInstance): RouteAccess[] {
  const routes: RouteAccess[] = [];
  app.addHook('onRoute', (route: RouteOptions) => {
    if (!route.url.startsWith('/api/')) return;
    const level = route.config?.access;
    if (!level) throw new Error(`Route ${String(route.method)} ${route.url} has no access level`);
    for (const method of [route.method].flat()) routes.push({ method, url: route.url, access: level });
  });
  // Before the body is read: a request without permission learns nothing about what it sent.
  app.addHook('preParsing', async (req) => {
    const level = req.routeOptions.config.access;
    if (level === undefined || level === 'public') return;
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

export function sessionCookie(token: string, config: Config, maxAgeSeconds: number): string {
  const attrs = [`${SESSION_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`];
  if (config.cookieSecure) attrs.push('Secure');
  return attrs.join('; ');
}
