// Calls from this app's server to the JSP-IT Business Suite dashboard, with the signed-in person's own access token.
// The dashboard accepts the token because the provider puts every client the person has a role in into its audience.
// No service accounts and no shared secrets.
import * as client from 'openid-client';
import { OidcUnavailableError, type OidcClient } from '../auth/oidc.ts';
import { providerSession, saveProviderSession } from '../auth/sessions.ts';
import type { Lang } from '../auth/sso-messages.ts';
import type { Db } from '../db/database.ts';

/** Refresh the access token when it expires within this many milliseconds. */
export const REFRESH_MARGIN_MS = 30_000;
/** Answers larger than this are not read. */
const MAX_ANSWER_BYTES = 1_000_000;

interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/** True for an absolute http(s) URL; other values from the dashboard are never linked or followed. */
export function isHttpUrl(value: unknown, max = 500): value is string {
  if (typeof value !== 'string' || value.length > max) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export class SuiteCalls {
  private readonly db: Db;
  private readonly oidc: OidcClient;
  private readonly now: () => Date;
  private readonly fetch: typeof fetch;
  /** Look-ups in progress per session, so that parallel calls never use one refresh token twice. */
  private readonly refreshing = new Map<string, Promise<string | null>>();

  constructor(deps: { db: Db; oidc: OidcClient; now: () => Date; fetch: typeof fetch }) {
    this.db = deps.db;
    this.oidc = deps.oidc;
    this.now = deps.now;
    this.fetch = deps.fetch;
  }

  /**
   * The person's access token for the session `sessionToken`, refreshed first when it expires within 30 seconds.
   * Null means there is none to use: the session began with a password, or the refresh failed.
   */
  accessToken(sessionToken: string, log?: Logger): Promise<string | null> {
    const running = this.refreshing.get(sessionToken);
    if (running) return running;
    const token = this.currentToken(sessionToken, log).finally(() => this.refreshing.delete(sessionToken));
    this.refreshing.set(sessionToken, token);
    return token;
  }

  private async currentToken(sessionToken: string, log?: Logger): Promise<string | null> {
    const provider = await providerSession(this.db, sessionToken);
    if (!provider?.tokens) return null;
    const { accessToken, refreshToken, expiresAt } = provider.tokens;
    if (expiresAt - this.now().getTime() > REFRESH_MARGIN_MS) return accessToken;
    const forget = () => saveProviderSession(this.db, sessionToken, { ...provider, tokens: null });
    if (!refreshToken) {
      await forget();
      return null;
    }
    try {
      const tokens = await this.oidc.refresh(refreshToken, this.now().getTime());
      await saveProviderSession(this.db, sessionToken, { ...provider, tokens });
      return tokens.accessToken;
    } catch (err) {
      // The provider refused the refresh token (expired, revoked or used): forget the tokens. Other failures (the
      // provider not reachable) keep them for the next try. Only the error's kind is logged, never a token.
      const refused = err instanceof client.ResponseBodyError;
      if (refused) await forget();
      log?.info({ reason: refused ? err.error : err instanceof OidcUnavailableError ? 'provider_unreachable' : 'refresh_failed' }, 'single sign-on token refresh failed');
      return null;
    }
  }

  /**
   * The dashboard's answer to a call with the person's access token, undefined for a success without content, or null
   * for anything but a success. Never throws, and follows no redirects.
   */
  async call(url: string, opts: { method: 'GET' | 'POST' | 'PUT'; accessToken: string; lang: Lang; timeoutMs: number; body?: unknown }, log?: Logger): Promise<unknown> {
    try {
      const res = await this.fetch(url, {
        method: opts.method,
        headers: {
          Accept: 'application/json',
          'Accept-Language': opts.lang,
          Authorization: `Bearer ${opts.accessToken}`,
          ...(opts.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(opts.timeoutMs),
      });
      const tooLarge = Number(res.headers.get('content-length') ?? '0') > MAX_ANSWER_BYTES;
      if (!res.ok || res.status === 204 || tooLarge) {
        // Read to the end, so that the connection can be used again.
        await res.body?.cancel();
        if (!res.ok) log?.info({ url, status: res.status }, 'JSP-IT Business Suite dashboard refused a call');
        return res.status === 204 ? undefined : null;
      }
      return await res.json();
    } catch (err) {
      log?.warn({ url, reason: err instanceof Error ? err.name : 'error' }, 'JSP-IT Business Suite dashboard gave no usable answer');
      return null;
    }
  }
}
