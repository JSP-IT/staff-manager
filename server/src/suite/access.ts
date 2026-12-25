import type { FastifyReply, FastifyRequest } from 'fastify';
import { linkIdentity } from '../auth/link.ts';
import { OidcUnavailableError, type Identity } from '../auth/oidc.ts';
import type { SessionUser } from '../auth/sessions.ts';
import { pickLang } from '../auth/sso-messages.ts';
import { HttpError } from '../errors.ts';
import type { AppContext } from '../http.ts';

const MESSAGES = {
  fi: {
    unauthorized: 'Pyynnöstä puuttuu käyttöoikeustunnus.',
    invalid_token: 'Käyttöoikeustunnus ei kelpaa.',
    unavailable: 'Kirjautumispalveluun ei saada yhteyttä.',
    forbidden: 'Sinulla ei ole pääsyä tähän sovellukseen.',
  },
  en: {
    unauthorized: 'A bearer token is required.',
    invalid_token: 'The access token is not valid.',
    unavailable: 'The sign-in service cannot be reached.',
    forbidden: 'You do not have access to this app.',
  },
};

/**
 * The person behind a request of the suite, from the provider's access token: linked as at sign-in, with the role from
 * the token and the language of the request.
 */
export async function suitePerson(ctx: AppContext, req: FastifyRequest, reply: FastifyReply): Promise<SessionUser> {
  if (!ctx.oidc) throw new HttpError(404, 'Not found', 'not_found');
  const locale = pickLang(req.headers['accept-language']);
  const refuse = (status: number, code: keyof typeof MESSAGES.en) => new HttpError(status, MESSAGES[locale][code], code);

  const token = /^Bearer +([A-Za-z0-9._~+/-]+=*) *$/i.exec(req.headers.authorization ?? '')?.[1];
  if (!token) {
    reply.header('WWW-Authenticate', 'Bearer');
    throw refuse(401, 'unauthorized');
  }
  let identity: Identity;
  try {
    identity = await ctx.oidc.verifyAccessToken(token);
  } catch (err) {
    if (err instanceof OidcUnavailableError) {
      req.log.warn({ err }, 'single sign-on provider not reachable');
      throw refuse(503, 'unavailable');
    }
    reply.header('WWW-Authenticate', 'Bearer error="invalid_token"');
    throw refuse(401, 'invalid_token');
  }
  const link = await linkIdentity(ctx.db, identity, locale, ctx.now());
  if (!link.ok) throw refuse(403, 'forbidden');
  return { ...link.user, locale };
}
