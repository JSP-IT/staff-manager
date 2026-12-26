import { afterAll, beforeAll, expect } from 'vitest';
import { world, type Reply, type World } from './helpers.ts';
import { person, startProvider, type Claims, type FakeProvider, type IssuedTokens } from './oidc-provider.ts';

export const PUBLIC_URL = 'https://people.example.test';
export const SUITE_URL = 'https://suite.example.test';

/** A provider for the tests of a file. */
export function useProvider(): { get: () => FakeProvider } {
  let provider: FakeProvider;
  beforeAll(async () => {
    provider = await startProvider();
  });
  afterAll(() => provider.close());
  return { get: () => provider };
}

export const ssoEnv = (provider: FakeProvider, extra: Record<string, string> = {}) => ({
  OIDC_ISSUER: provider.issuer,
  OIDC_CLIENT_SECRET: 'test-secret',
  PUBLIC_URL,
  ...extra,
});
export const ssoWorld = (provider: FakeProvider, extra?: Record<string, string>) => world({ env: ssoEnv(provider, extra) });

/** Claims of a person with roles in this application. */
export const claims = (name: string, ...roles: string[]): Claims => ({ ...person(`sub-${name}`, `${name}@example.com`, 'staff-manager', ...roles), name: `${name} Test` });

const cookies = (res: { headers: Record<string, unknown> }) => [res.headers['set-cookie'] ?? []].flat().map(String);
export const cookie = (res: { headers: Record<string, unknown> }, name: string) => cookies(res).find((c) => c.startsWith(`${name}=`));

/** The browser's side of a sign-in: to the provider and back with an ID token of the claims. */
export async function signIn(
  w: World,
  provider: FakeProvider,
  who: Claims,
  o: { next?: string; suiteLang?: string; lang?: string; tokens?: IssuedTokens; sign?: (c: Claims) => Promise<string>; state?: string; browser?: string } = {},
) {
  const start = await w.app.inject({ method: 'GET', url: `/auth/oidc/login?next=${encodeURIComponent(o.next ?? '/')}${o.suiteLang === undefined ? '' : `&lang=${o.suiteLang}`}` });
  expect(start.statusCode, start.body).toBe(303);
  const address = new URL(String(start.headers.location));
  const q = address.searchParams;
  const code = `code-${Math.random()}`;
  provider.expectCode(code, await (o.sign ?? provider.sign)({ nonce: q.get('nonce'), ...who }), q.get('code_challenge')!, o.tokens);
  const url = `/auth/oidc/callback?code=${code}&state=${o.state ?? q.get('state')}`;
  const headers = { cookie: o.browser ?? cookie(start, 'sm_oidc')!.split(';')[0]!, ...(o.lang ? { 'accept-language': o.lang } : {}) };
  const callback = await w.app.inject({ method: 'GET', url, headers });
  const session = cookie(callback, 'sm_session')?.split(';')[0] ?? '';
  const api = async (method: string, path: string, body?: object, extra: Record<string, string> = {}): Promise<Reply> => {
    const res = await w.app.inject({ method: method as 'GET', url: path, headers: { 'x-requested-with': 'jsp-staffmanager', cookie: session, ...extra }, ...(body ? { payload: body } : {}) });
    return { status: res.statusCode, headers: res.headers, body: String(res.headers['content-type']).includes('json') ? res.json() : res.body };
  };
  return { start, address, callback, session, api, again: () => w.app.inject({ method: 'GET', url, headers }) };
}

/** Requests of the suite's dashboard: a token, no cookie and no other header. */
export async function suite(w: World, provider: FakeProvider, who: Claims, lang = 'en') {
  const token = await provider.sign(who);
  return async (method: string, path: string, body?: object): Promise<Reply> => {
    const res = await w.app.inject({
      method: method as 'GET',
      url: `/api/suite${path}`,
      headers: { authorization: `Bearer ${token}`, 'accept-language': lang },
      ...(body ? { payload: body } : {}),
    });
    return { status: res.statusCode, headers: res.headers, body: res.json() };
  };
}
