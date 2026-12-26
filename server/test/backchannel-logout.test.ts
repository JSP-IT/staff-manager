// Signing out anywhere in JSP-IT Business Suite ends the application's own sessions: OpenID Connect Back-Channel Logout
// (integration contract, "Sign-out from Keycloak").
import { describe, expect, it } from 'vitest';
import { world } from './helpers.ts';
import { type Claims } from './oidc-provider.ts';
import { claims as personClaims, signIn, ssoEnv, useProvider } from './sso-helpers.ts';

const CLIENT_ID = 'staff-manager';
const PATH = '/auth/oidc/backchannel-logout';
const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
const PERSON = (name: string) => personClaims(name, 'employee');

const sso = useProvider();

async function start(env: Record<string, string> = {}) {
  const w = await world({ env: ssoEnv(sso.get(), env) });
  return {
    app: w.app,
    logs: w.logs,
    /** Anna's session with a password. */
    passwordSession: async () => {
      const { api } = await w.person('Anna', 'employee');
      return { cookie: '', idToken: '', signedIn: async () => (await api('GET', '/api/absence-types')).status === 200 };
    },
    /** Signs a person in with another browser, in the session `sid` of the provider. */
    signIn: async (name: string, sid?: string) => {
      let idToken = '';
      const sign = async (c: Claims) => (idToken = await sso.get().sign(c));
      const { session, api } = await signIn(w, sso.get(), { ...PERSON(name), ...(sid ? { sid } : {}) }, { sign });
      return { cookie: session, idToken, signedIn: async () => (await api('GET', '/api/absence-types')).status === 200 };
    },
    /** What the provider sends, to the address that the app has inside the suite's network. */
    logout: (token: string) =>
      w.app.inject({
        method: 'POST',
        url: PATH,
        headers: { host: 'staff:3000', 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({ logout_token: token }).toString(),
      }),
  };
}

const logoutToken = (claims: Claims = {}) => ({ aud: CLIENT_ID, sub: 'sub-anna', jti: 'id-1', events: { [LOGOUT_EVENT]: {} }, ...claims });

describe('a sign-out that the provider tells about', () => {
  it('ends the session that came from that session of the provider, and no other', async () => {
    const w = await start();
    const password = await w.passwordSession();
    const [here, elsewhere, other] = [await w.signIn('anna', 'sid-1'), await w.signIn('anna', 'sid-2'), await w.signIn('ben', 'sid-3')];
    const res = await w.logout(await sso.get().sign(logoutToken({ sid: 'sid-1' })));
    expect([res.statusCode, res.body, res.headers['cache-control']]).toEqual([200, '', 'no-store']);
    expect(await Promise.all([here, elsewhere, other, password].map((b) => b.signedIn()))).toEqual([false, true, true, true]);
    // The person can come back at once.
    expect(await (await w.signIn('anna', 'sid-4')).signedIn()).toBe(true);
    expect(w.logs.join('')).toContain('signed out at the provider');
    expect(w.logs.join('')).not.toContain('sid-1');
  });

  it('answers 200 when there is no such session', async () => {
    const w = await start();
    const here = await w.signIn('anna', 'sid-1');
    expect((await w.logout(await sso.get().sign(logoutToken({ sid: 'unknown' })))).statusCode).toBe(200);
    expect((await w.logout(await sso.get().sign(logoutToken({ sub: 'unknown' })))).statusCode).toBe(200);
    expect(await here.signedIn()).toBe(true);
  });

  it("with only the person, ends all of the person's sessions from single sign-on", async () => {
    const w = await start();
    const password = await w.passwordSession();
    // Not every provider gives a session id.
    const [first, second, other] = [await w.signIn('anna', 'sid-1'), await w.signIn('anna'), await w.signIn('ben', 'sid-3')];
    expect((await w.logout(await sso.get().sign(logoutToken()))).statusCode).toBe(200);
    expect(await Promise.all([first, second, other, password].map((b) => b.signedIn()))).toEqual([false, false, true, true]);
  });

  it('is refused when the token is not a valid logout token, and then nothing ends', async () => {
    const w = await start();
    const here = await w.signIn('anna', 'sid-1');
    const now = Math.floor(Date.now() / 1000);
    const good = logoutToken({ sid: 'sid-1' });
    const without = (key: string) => Object.fromEntries(Object.entries(good).filter(([k]) => k !== key));
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const signed = (await sso.get().sign(logoutToken({ sid: 'other' }))).split('.');
    const refused: Record<string, string> = {
      empty: '',
      garbage: 'garbage',
      'a key the provider does not have': await sso.get().signWithUnknownKey(good),
      'changed after signing': [signed[0], part({ iss: sso.get().issuer, iat: now, exp: now + 300, ...good }), signed[2]].join('.'),
      unsigned: `${part({ alg: 'none' })}.${part({ iss: sso.get().issuer, iat: now, exp: now + 300, ...good })}.`,
      'another issuer': await sso.get().sign({ ...good, iss: 'https://other.example.test' }),
      'another client': await sso.get().sign({ ...good, aud: 'other-app' }),
      expired: await sso.get().sign({ ...good, iat: now - 900, exp: now - 600 }),
      'from the future': await sso.get().sign({ ...good, iat: now + 600, exp: now + 900 }),
      'no iat': await sso.get().sign({ ...good, iat: undefined }),
      'no exp': await sso.get().sign({ ...good, exp: undefined }),
      'no events': await sso.get().sign(without('events')),
      'another event': await sso.get().sign({ ...good, events: { 'https://example.test/event': {} } }),
      'events that are not an object': await sso.get().sign({ ...good, events: LOGOUT_EVENT }),
      'a nonce': await sso.get().sign({ ...good, nonce: 'n' }),
      'neither a session nor a person': await sso.get().sign({ ...without('sid'), sub: undefined }),
      'a session id that is not text': await sso.get().sign({ ...good, sid: 1 }),
      "the session's own ID token": here.idToken,
      'an access token': await sso.get().sign({ ...PERSON('anna'), sid: 'sid-1' }),
    };
    for (const [name, token] of Object.entries(refused)) {
      const res = await w.logout(token);
      expect([res.statusCode, res.json(), res.headers['cache-control']], name).toEqual([400, { error: 'invalid_request' }, 'no-store']);
    }
    // A cookie, JSON or no body at all does not help either.
    const send = (headers: Record<string, string>, payload = '') => w.app.inject({ method: 'POST', url: PATH, headers, payload });
    expect((await send({ cookie: here.cookie })).statusCode).toBe(400);
    expect((await send({ 'content-type': 'application/json' }, JSON.stringify({ logout_token: await sso.get().sign(good) }))).statusCode).toBe(400);
    expect((await w.logout('x'.repeat(70_000))).statusCode).toBe(413);
    expect((await w.app.inject({ method: 'GET', url: PATH })).statusCode).toBe(404);
    expect(await here.signedIn()).toBe(true);
  });

  it('answers 503 while the keys cannot be read, and unknown keys do not make it read them again and again', async () => {
    const w = await start();
    const here = await w.signIn('anna', 'sid-1');
    const token = await sso.get().sign(logoutToken({ sid: 'sid-1' }));
    sso.get().keysDown = true;
    try {
      const res = await w.logout(token);
      expect([res.statusCode, res.json(), res.headers['cache-control']]).toEqual([503, { error: 'unavailable' }, 'no-store']);
      expect(await here.signedIn()).toBe(true);
    } finally {
      sso.get().keysDown = false;
    }
    const before = sso.get().keyRequests;
    for (let i = 0; i < 5; i++) expect((await w.logout(await sso.get().signWithUnknownKey(logoutToken({ sid: 'sid-1' })))).statusCode).toBe(400);
    expect(sso.get().keyRequests - before).toBe(1);
    expect((await w.logout(token)).statusCode).toBe(200);
    expect(await here.signedIn()).toBe(false);
  });

  it('does not exist without single sign-on or in isolated mode', async () => {
    for (const [name, value] of [['OIDC_ISSUER', ''], ['ISOLATED_MODE', 'true']] as const) {
      const w = await start({ [name]: value });
      const res = await w.logout(await sso.get().sign(logoutToken({ sid: 'sid-1' })));
      expect([res.statusCode, res.headers['cache-control']]).toEqual([404, 'no-store']);
    }
  });
});
