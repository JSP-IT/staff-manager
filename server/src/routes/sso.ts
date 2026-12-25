import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { linkIdentity } from '../auth/link.ts';
import { OidcUnavailableError, safeNext, type OidcClient } from '../auth/oidc.ts';
import { createSession } from '../auth/sessions.ts';
import { pickLang, SSO_ERROR_CSS, ssoErrorPage, type SsoError } from '../auth/sso-messages.ts';
import { parseCookies, sessionCookie, signInCookie, type AppContext } from '../http.ts';

/** Ties a sign-in to the browser that began it. */
export const OIDC_COOKIE = 'sm_oidc';

const sameText = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Signing in through the provider. Without single sign-on these addresses do not exist. */
export function registerSsoRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { config, oidc, pendingLogins } = ctx;
  if (!oidc) {
    app.get('/auth/*', async (_req, reply) => reply.status(404).send({ error: 'not_found', message: 'Not found' }));
    return;
  }
  const cookie = (value: string, maxAge: number) => signInCookie(OIDC_COOKIE, value, config, maxAge, '/auth/oidc');
  const errorPage = (req: FastifyRequest, reply: FastifyReply, status: number, error: SsoError) =>
    reply
      .status(status)
      .header('Set-Cookie', cookie('', 0))
      .header('Cache-Control', 'no-store')
      .type('text/html; charset=utf-8')
      .send(ssoErrorPage(error, pickLang(req.headers['accept-language'])));

  app.get('/auth/oidc/error.css', async (_req, reply) => reply.type('text/css; charset=utf-8').send(SSO_ERROR_CSS));

  app.get('/auth/oidc/login', async (req, reply) => {
    const pending = pendingLogins.begin(safeNext((req.query as { next?: unknown }).next));
    if (!pending) return errorPage(req, reply, 503, 'unavailable');
    let target: string;
    try {
      target = await oidc.authorizationUrl(pending);
    } catch (err) {
      req.log.warn({ err }, 'single sign-on provider not reachable');
      return errorPage(req, reply, 503, 'unavailable');
    }
    return reply.header('Set-Cookie', cookie(pending.state, 600)).header('Cache-Control', 'no-store').redirect(target, 303);
  });

  app.get('/auth/oidc/callback', async (req, reply) => {
    const query = req.url.split('?').slice(1).join('?');
    const params = new URLSearchParams(query);
    const state = params.get('state') ?? '';
    // The state must be the one that this browser began with, and each works once.
    const known = state !== '' && sameText(state, parseCookies(req.headers.cookie)[OIDC_COOKIE] ?? '');
    const pending = known ? pendingLogins.finish(state) : null;
    if (!pending || params.has('error')) {
      req.log.info({ reason: pending ? 'refused_by_provider' : 'unknown_state' }, 'single sign-on failed');
      return errorPage(req, reply, 400, 'failed');
    }
    let result: Awaited<ReturnType<OidcClient['finish']>>;
    try {
      result = await oidc.finish(query, pending, ctx.now().getTime());
    } catch (err) {
      req.log.warn({ err }, 'single sign-on failed');
      return err instanceof OidcUnavailableError ? errorPage(req, reply, 503, 'unavailable') : errorPage(req, reply, 400, 'failed');
    }
    const link = await linkIdentity(ctx.db, result.identity, pickLang(req.headers['accept-language']), ctx.now());
    if (!link.ok) {
      req.log.info({ reason: link.reason }, 'single sign-on refused');
      return errorPage(req, reply, 403, link.reason);
    }
    const policy = { idleMinutes: config.sessionIdleMinutes, maxHours: config.sessionMaxHours };
    const token = await createSession(ctx.db, link.user.userId, policy, ctx.now(), {
      idToken: result.idToken,
      // Kept only when they are needed.
      tokens: ctx.suiteBar && result.tokens.accessToken ? result.tokens : null,
    });
    return reply
      .header('Set-Cookie', [cookie('', 0), sessionCookie(token, config, config.sessionMaxHours * 3600)])
      .header('Cache-Control', 'no-store')
      .redirect(pending.next, 303);
  });
}
