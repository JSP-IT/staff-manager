import type { FastifyInstance } from 'fastify';
import { audit } from '../audit.ts';
import { getDummyHash, hashPassword, verifyPassword } from '../auth/password.ts';
import { createSession, deleteSession, deleteUserSessions } from '../auth/sessions.ts';
import type { Queryable } from '../db/database.ts';
import { conflict, HttpError } from '../errors.ts';
import { access, currentUser, sessionCookie, type AppContext } from '../http.ts';
import { getSettings, saveSettings } from '../settings.ts';
import { loginBody, passwordBody, profileBody, setupBody } from '../validation.ts';

/** Serialises the first-run setup, so that two visitors cannot both become the first administrator. */
const SETUP_LOCK = 4_215_080;

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): void {
  const policy = { idleMinutes: ctx.config.sessionIdleMinutes, maxHours: ctx.config.sessionMaxHours };
  const maxAge = ctx.config.sessionMaxHours * 3600;
  const hasUsers = async (db: Queryable) => (await db.query('SELECT 1 FROM users LIMIT 1')).rows.length > 0;

  app.get('/api/auth/status', access('public'), async (req) => {
    if (!req.user) return { setupRequired: !(await hasUsers(ctx.db)), user: null };
    return { setupRequired: false, user: req.user, organizationName: (await getSettings(ctx.db)).organizationName };
  });

  /** Creates the first administrator. Only while there are no accounts. */
  app.post('/api/auth/setup', access('public'), async (req, reply) => {
    const body = setupBody.parse(req.body);
    const hash = await hashPassword(body.password);
    const now = ctx.now();
    const token = await ctx.db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock($1)', [SETUP_LOCK]);
      if (await hasUsers(tx)) throw conflict('Setup has already been done', 'setup_done');
      const { rows } = await tx.query<{ id: number }>(
        `INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at)
         VALUES ($1, $2, $3, 'admin', $4, $5, $5) RETURNING id`,
        [body.email, body.name, hash, body.locale, now],
      );
      const id = rows[0]!.id;
      await saveSettings(tx, { organizationName: body.organizationName });
      await audit(tx, now, { actorId: id, action: 'user.setup', entity: 'user', entityId: id });
      return createSession(tx, id, policy, now);
    });
    return reply.status(201).header('Set-Cookie', sessionCookie(token, ctx.config, maxAge)).send({ ok: true });
  });

  app.post('/api/auth/login', access('public'), async (req, reply) => {
    const body = loginBody.parse(req.body);
    const now = ctx.now();
    const keys = [`ip:${req.ip}`, `email:${body.email}`];
    if (keys.some((k) => ctx.loginLimiter.isBlocked(k, now.getTime()))) {
      throw new HttpError(429, 'Too many failed attempts. Try again later.', 'rate_limited');
    }
    const { rows } = await ctx.db.query<{ id: number; hash: string; disabled: boolean }>(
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

  app.post('/api/auth/logout', access('public'), async (req, reply) => {
    if (req.sessionToken) await deleteSession(ctx.db, req.sessionToken);
    reply.header('Set-Cookie', sessionCookie('', ctx.config, 0));
    return { ok: true };
  });

  app.patch('/api/me', access('employee'), async (req, reply) => {
    const { locale } = profileBody.parse(req.body);
    await ctx.db.query('UPDATE users SET locale = $2, updated_at = $3 WHERE id = $1', [currentUser(req).userId, locale, ctx.now()]);
    return reply.status(204).send();
  });

  app.post('/api/me/password', access('employee'), async (req, reply) => {
    const { userId } = currentUser(req);
    const body = passwordBody.parse(req.body);
    const now = ctx.now();
    const key = `password:${userId}`;
    if (ctx.loginLimiter.isBlocked(key, now.getTime())) throw new HttpError(429, 'Too many failed attempts. Try again later.', 'rate_limited');
    const { rows } = await ctx.db.query<{ hash: string }>('SELECT password_hash AS hash FROM users WHERE id = $1', [userId]);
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
