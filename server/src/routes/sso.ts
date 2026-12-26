import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { linkIdentity } from '../auth/link.ts';
import { OidcUnavailableError, safeLang, safeNext, type EndedSession, type OidcClient } from '../auth/oidc.ts';
import { createSession, deleteProviderSessions } from '../auth/sessions.ts';
import { pickLang, SSO_ERROR_CSS, ssoErrorPage, type Lang, type SsoError } from '../auth/sso-messages.ts';
import { saveLocale } from './auth.ts';
import { parseCookies, sessionCookie, signInCookie, type AppContext } from '../http.ts';

/** Ties a sign-in to the browser that began it. */
export const OIDC_COOKIE = 'sm_oidc';

/**
 * Sign-outs that the provider tells about. They all come from the provider's one address, also when an administrator
 * ends everyone's sessions at once, and a refused one would leave a session open.
 */
const LOGOUTS_PER_MINUTE = 6000;

const sameText = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Signing in through the provider. Without single sign-on these addresses do not exist. */
export function registerSsoRoutes(app: FastifyInstance, ctx: AppContext): void {
  const { config, oidc, pendingLogins } = ctx;

  /**
   * OpenID Connect Back-Channel Logout: the provider tells that a person has signed out somewhere else, such as on the
   * dashboard of JSP-IT Business Suite. The signed token is the authorization, so this reads no cookie and needs no
   * CSRF header.
   */
  app.register(async (scope) => {
    // The body is a form. The parser is for this route only, so that no other route begins to accept forms.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'string' }, (_req, body, done) => done(null, body));
    scope.addHook('onRequest', async (_req, reply) => void reply.header('Cache-Control', 'no-store'));
    scope.post('/auth/oidc/backchannel-logout', { bodyLimit: 64 * 1024, config: { rateLimit: { max: LOGOUTS_PER_MINUTE, timeWindow: 60_000 } } }, async (req, reply) => {
      if (!oidc) return reply.status(404).send({ error: 'not_found', message: 'Not found' });
      const token = new URLSearchParams(typeof req.body === 'string' ? req.body : '').get('logout_token') ?? '';
      let ended: EndedSession;
      try {
        ended = await oidc.verifyLogoutToken(token);
      } catch (err) {
        if (err instanceof OidcUnavailableError) {
          req.log.warn({ err }, 'single sign-on provider not reachable');
          return reply.status(503).send({ error: 'unavailable' });
        }
        // Only the code: the error itself has the content of the token.
        req.log.info({ reason: (err as { code?: string }).code ?? 'not_a_logout_token' }, 'sign-out from the provider refused');
        return reply.status(400).send({ error: 'invalid_request' });
      }
      req.log.info({ sessions: await deleteProviderSessions(ctx.db, ended) }, 'signed out at the provider');
      return reply.status(200).send();
    });
  });

  if (!oidc) {
    app.get('/auth/*', async (_req, reply) => reply.status(404).send({ error: 'not_found', message: 'Not found' }));
    return;
  }
  const cookie = (value: string, maxAge: number) => signInCookie(OIDC_COOKIE, value, config, maxAge, '/auth/oidc');
  const errorPage = (req: FastifyRequest, reply: FastifyReply, status: number, error: SsoError, lang: Lang | null) =>
    reply
      .status(status)
      .header('Set-Cookie', cookie('', 0))
      .header('Cache-Control', 'no-store')
      .type('text/html; charset=utf-8')
      .send(ssoErrorPage(error, lang ?? pickLang(req.headers['accept-language'])));

  app.get('/auth/oidc/error.css', async (_req, reply) => reply.type('text/css; charset=utf-8').send(SSO_ERROR_CSS));

  /** `next` is the page to open after the sign-in, and `lang` (`fi` or `en`, else ignored) the language chosen in JSP-IT Business Suite. */
  app.get('/auth/oidc/login', async (req, reply) => {
    const query = req.query as { next?: unknown; lang?: unknown };
    const lang = safeLang(query.lang);
    const pending = pendingLogins.begin(safeNext(query.next), lang);
    if (!pending) return errorPage(req, reply, 503, 'unavailable', lang);
    let target: string;
    try {
      target = await oidc.authorizationUrl(pending);
    } catch (err) {
      req.log.warn({ err }, 'single sign-on provider not reachable');
      return errorPage(req, reply, 503, 'unavailable', lang);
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
      return errorPage(req, reply, 400, 'failed', pending?.lang ?? null);
    }
    let result: Awaited<ReturnType<OidcClient['finish']>>;
    try {
      result = await oidc.finish(query, pending, ctx.now().getTime());
    } catch (err) {
      req.log.warn({ err }, 'single sign-on failed');
      return err instanceof OidcUnavailableError ? errorPage(req, reply, 503, 'unavailable', pending.lang) : errorPage(req, reply, 400, 'failed', pending.lang);
    }
    const link = await linkIdentity(ctx.db, result.identity, pending.lang ?? pickLang(req.headers['accept-language']), ctx.now());
    if (!link.ok) {
      req.log.info({ reason: link.reason }, 'single sign-on refused');
      return errorPage(req, reply, 403, link.reason, pending.lang);
    }
    // Chosen in the suite: saved like with the application's own switch, so that the first page is already in it.
    if (pending.lang) await saveLocale(ctx, link.user.userId, pending.lang);
    const policy = { idleMinutes: config.sessionIdleMinutes, maxHours: config.sessionMaxHours };
    // The tokens are kept only when they are needed.
    const provider = { idToken: result.idToken, tokens: ctx.suiteBar && result.tokens.accessToken ? result.tokens : null };
    const token = await createSession(ctx.db, link.user.userId, policy, ctx.now(), provider, result.sid);
    return reply
      .header('Set-Cookie', [cookie('', 0), sessionCookie(token, config, config.sessionMaxHours * 3600)])
      .header('Cache-Control', 'no-store')
      .redirect(pending.next, 303);
  });
}
