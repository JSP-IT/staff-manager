import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { audit } from '../audit.ts';
import { getDummyHash, hashPassword, verifyPassword } from '../auth/password.ts';
import { createSession, deleteSession, deleteUserSessions, providerSession } from '../auth/sessions.ts';
import type { Queryable } from '../db/database.ts';
import { conflict, HttpError, notFound } from '../errors.ts';
import { access, currentUser, parseCookies, sessionCookie, signInCookie, type AppContext } from '../http.ts';
import { getSettings, saveSettings } from '../settings.ts';
import { loginBody, passwordBody, profileBody, setupBody } from '../validation.ts';

/** Serialises the first-run setup, so that two visitors cannot both become the first administrator. */
const SETUP_LOCK = 4_215_080;

/** The sign-in page went to the provider by itself less than a minute ago. Stops a loop if the session cookie is lost. */
export const SSO_AUTO_COOKIE = 'sm_sso_auto';
/** The person has just signed out, so the sign-in page says so instead of going to the provider. */
export const SIGNED_OUT_COOKIE = 'sm_signed_out';

/** Whether someone can still sign in as an administrator. Without single sign-on that takes a password. */
async function hasAdmin(db: Queryable, singleSignOn: boolean): Promise<boolean> {
  return (await db.query("SELECT 1 FROM users WHERE role = 'admin' AND NOT disabled AND ($1 OR password_hash IS NOT NULL) LIMIT 1", [singleSignOn])).rows.length > 0;
}

export type SetupState = 'done' | 'first' | 'code';

/**
 * `first`: there are no accounts, and the first visitor becomes the administrator. `code`: there are accounts, but no
 * administrator can sign in, because everyone has used single sign-on and it is now off. There is data then, so the
 * code from the server log is needed too.
 */
export async function setupState(db: Queryable, config: Pick<AppContext['config'], 'localLogin' | 'oidc'>): Promise<SetupState> {
  if (!config.localLogin) return 'done';
  if ((await db.query('SELECT 1 FROM users LIMIT 1')).rows.length === 0) return 'first';
  return config.oidc || (await hasAdmin(db, false)) ? 'done' : 'code';
}

const sameCode = (a: string, b: string) => {
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(a), digest(b));
};

/** Saves the person's language. */
export async function saveLocale(ctx: Pick<AppContext, 'db' | 'now'>, userId: number, locale: 'fi' | 'en'): Promise<void> {
  await ctx.db.query('UPDATE users SET locale = $2, updated_at = $3 WHERE id = $1', [userId, locale, ctx.now()]);
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  const policy = { idleMinutes: ctx.config.sessionIdleMinutes, maxHours: ctx.config.sessionMaxHours };
  const maxAge = ctx.config.sessionMaxHours * 3600;
  const { localLogin, oidc, suiteUrl, isolated } = ctx.config;
  const ssoOnly = oidc !== null && !localLogin;
  /** With single sign-on only, the provider looks after passwords, and there is nothing here for them. */
  const requireLocalLogin = () => {
    if (!localLogin) throw notFound('Password sign-in');
  };
  const hasPassword = async (userId: number) =>
    localLogin && (await ctx.db.query('SELECT 1 FROM users WHERE id = $1 AND password_hash IS NOT NULL', [userId])).rows.length > 0;

  app.get('/api/auth/status', access('public'), async (req, reply) => {
    const { user } = req;
    const signIn = { localLogin, sso: oidc && { providerName: oidc.providerName }, suiteUrl };
    if (user) {
      return {
        setupRequired: false,
        user,
        organizationName: (await getSettings(ctx.db)).organizationName,
        ...signIn,
        suiteBar: ctx.suiteBar !== null,
        hasPassword: await hasPassword(user.userId),
        isolated: isolated && user.role === 'admin',
      };
    }
    const setup = await setupState(ctx.db, ctx.config);
    const cookies = parseCookies(req.headers.cookie);
    const signedOut = ssoOnly && cookies[SIGNED_OUT_COOKIE] === '1';
    const ssoAuto = ssoOnly && !signedOut && !cookies[SSO_AUTO_COOKIE];
    if (ssoAuto) reply.header('Set-Cookie', signInCookie(SSO_AUTO_COOKIE, '1', ctx.config, 60));
    return { setupRequired: setup !== 'done', setupCode: setup === 'code', user: null, ...signIn, ssoAuto, signedOut };
  });

  /** Creates the first administrator, or a new one when nobody can sign in as one (see `setupState`). */
  app.post('/api/auth/setup', access('public'), async (req, reply) => {
    requireLocalLogin();
    const body = setupBody.parse(req.body);
    const now = ctx.now();
    const key = `setup:${req.ip}`;
    if (ctx.loginLimiter.isBlocked(key, now.getTime())) throw new HttpError(429, 'Too many failed attempts. Try again later.', 'rate_limited');
    const hash = await hashPassword(body.password);
    const token = await ctx.db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1)', [SETUP_LOCK]);
      const setup = await setupState(tx, ctx.config);
      if (setup === 'done') throw conflict('Setup has already been done', 'setup_done');
      if (setup === 'code' && !sameCode(body.code, ctx.setupCode)) {
        ctx.loginLimiter.fail(key, now.getTime());
        throw new HttpError(400, 'The setup code is not correct', 'wrong_setup_code');
      }
      // The person may have an account from single sign-on. It gets the password.
      const { rows } = await tx.query<{ id: number }>(
        `INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at)
         VALUES ($1, $2, $3, 'admin', $4, $5, $5)
         ON CONFLICT (email) DO UPDATE SET password_hash = excluded.password_hash, role = 'admin', disabled = false, updated_at = excluded.updated_at
         RETURNING id`,
        [body.email, body.name, hash, body.locale, now],
      );
      const id = rows[0]!.id;
      if (setup === 'first') await saveSettings(tx, { organizationName: body.organizationName });
      await audit(tx, now, { actorId: id, action: 'user.setup', entity: 'user', entityId: id });
      return createSession(tx, id, policy, now);
    });
    return reply.status(201).header('Set-Cookie', sessionCookie(token, ctx.config, maxAge)).send({ ok: true });
  });

  app.post('/api/auth/login', access('public'), async (req, reply) => {
    requireLocalLogin();
    const body = loginBody.parse(req.body);
    const now = ctx.now();
    const keys = [`ip:${req.ip}`, `email:${body.email}`];
    if (keys.some((k) => ctx.loginLimiter.isBlocked(k, now.getTime()))) {
      throw new HttpError(429, 'Too many failed attempts. Try again later.', 'rate_limited');
    }
    const { rows } = await ctx.db.query<{ id: number; hash: string | null; disabled: boolean }>(
      'SELECT id, password_hash AS hash, disabled FROM users WHERE email = $1',
      [body.email],
    );
    const user = rows[0];
    // One verification in every case, so that the time taken does not tell whether the account exists.
    const ok = await verifyPassword(body.password, user?.hash ?? (await getDummyHash()));
    if (!user || !ok || user.disabled) {
      for (const k of keys) ctx.loginLimiter.fail(k, now.getTime());
      throw new HttpError(401, 'Wrong email or password', 'invalid_credentials');
    }
    ctx.loginLimiter.reset(`email:${body.email}`);
    const token = await createSession(ctx.db, user.id, policy, now);
    reply.header('Set-Cookie', sessionCookie(token, ctx.config, maxAge));
    return { ok: true };
  });

  /** Ends the session. After single sign-on the browser then goes to `logoutUrl`, which ends the provider's session. */
  app.post('/api/auth/logout', access('public'), async (req, reply) => {
    const provider = req.sessionToken && ctx.oidc ? await providerSession(ctx.db, req.sessionToken) : null;
    if (req.sessionToken) {
      await deleteSession(ctx.db, req.sessionToken);
      ctx.suiteBar?.forget(req.sessionToken);
    }
    reply.header('Set-Cookie', [sessionCookie('', ctx.config, 0), ...(ssoOnly ? [signInCookie(SIGNED_OUT_COOKIE, '1', ctx.config, 300)] : [])]);
    return { ok: true, logoutUrl: provider?.idToken ? await ctx.oidc!.logoutUrl(provider.idToken) : null };
  });

  app.patch('/api/me', access('employee'), async (req, reply) => {
    const { locale, fromSuite } = profileBody.parse(req.body);
    await saveLocale(ctx, currentUser(req).userId, locale);
    // The person's own choice holds in the whole suite: the dashboard is told, at most 3 seconds and errors ignored.
    if (!fromSuite) await ctx.suiteBar?.tellLanguage(req.sessionToken!, locale, req.log);
    return reply.status(204).send();
  });

  app.post('/api/me/password', access('employee'), async (req, reply) => {
    const { userId } = currentUser(req);
    requireLocalLogin();
    const body = passwordBody.parse(req.body);
    const now = ctx.now();
    const key = `password:${userId}`;
    if (ctx.loginLimiter.isBlocked(key, now.getTime())) throw new HttpError(429, 'Too many failed attempts. Try again later.', 'rate_limited');
    const { rows } = await ctx.db.query<{ hash: string | null }>('SELECT password_hash AS hash FROM users WHERE id = $1', [userId]);
    if (!(await verifyPassword(body.currentPassword, rows[0]!.hash))) {
      ctx.loginLimiter.fail(key, now.getTime());
      throw new HttpError(400, 'The current password is not correct', 'wrong_password');
    }
    const hash = await hashPassword(body.newPassword);
    await ctx.db.transaction(async (tx) => {
      await tx.query('UPDATE users SET password_hash = $2, updated_at = $3 WHERE id = $1', [userId, hash, now]);
      await deleteUserSessions(tx, userId, req.sessionToken);
      await audit(tx, now, { actorId: userId, action: 'user.update', entity: 'user', entityId: userId, fields: ['password'] });
    });
    return reply.status(204).send();
  });
}
