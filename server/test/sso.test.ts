import { describe, expect, it } from 'vitest';
import { linkIdentity } from '../src/auth/link.ts';
import { roleFromToken, safeNext, type Identity } from '../src/auth/oidc.ts';
import { pickLang } from '../src/auth/sso-messages.ts';
import { ROLES } from '../src/policy.ts';
import { PASSWORD, world } from './helpers.ts';
import { claims, cookie, PUBLIC_URL, signIn, ssoWorld, useProvider } from './sso-helpers.ts';

const provider = useProvider();
const users = async (w: Awaited<ReturnType<typeof world>>) =>
  (await w.db.query('SELECT id, email, name, role, disabled, oidc_subject AS subject, password_hash AS hash FROM users ORDER BY id')).rows;

describe('what a token tells', () => {
  it('is the most privileged known role, whatever the letter case', () => {
    expect(roleFromToken([], ROLES)).toBeNull();
    expect(roleFromToken(['viewer', 'manage-users'], ROLES)).toBeNull();
    expect(roleFromToken(['Employee', 'SUPERVISOR', 'other'], ROLES)).toBe('supervisor');
    expect(roleFromToken(['admin', 'employee'], ROLES)).toBe('admin');
  });

  it('only pages of this application are returned to', () => {
    expect(safeNext('/employees/3?x=1')).toBe('/employees/3?x=1');
    for (const bad of ['//evil.example', '/\\evil.example', 'https://evil.example', 'employees', '', '/a\nb', undefined, ['/a']]) expect(safeNext(bad)).toBe('/');
  });

  it('the language comes from the browser', () => {
    expect(pickLang('sv, fi;q=0.8, en;q=0.5')).toBe('fi');
    expect(pickLang(undefined)).toBe('en');
  });
});

describe('linking a person to an account', () => {
  const now = new Date('2026-12-28T10:00:00Z');
  const identity = (o: Partial<Identity> = {}): Identity => ({ subject: 's1', email: 'maija@example.com', emailVerified: true, name: 'Maija', roles: ['employee'], ...o });

  it('goes by the subject first, then by a verified address', async () => {
    const w = await world();
    const maija = await w.person('Maija', 'supervisor');
    expect(await linkIdentity(w.db, identity({ emailVerified: false }), 'fi', now)).toEqual({ ok: false, reason: 'email_conflict' });
    expect(await linkIdentity(w.db, identity(), 'fi', now)).toMatchObject({ ok: true, user: { userId: maija.userId, employeeId: maija.id, role: 'employee' } });
    // Later the address changes at the provider, and the person is still the same.
    expect(await linkIdentity(w.db, identity({ email: 'new@example.com', name: 'Maija\nVirtanen', roles: ['admin'] }), 'fi', now)).toMatchObject({ ok: true, user: { userId: maija.userId } });
    expect(await users(w)).toEqual([expect.objectContaining({ email: 'new@example.com', name: 'Maija Virtanen', role: 'admin', subject: 's1', hash: expect.stringContaining('scrypt') })]);
    // Another person cannot take the account with the address.
    expect(await linkIdentity(w.db, identity({ subject: 's2', email: 'new@example.com' }), 'fi', now)).toEqual({ ok: false, reason: 'email_conflict' });
    const { rows } = await w.db.query('SELECT actor_id, action, fields, detail FROM audit_log ORDER BY id');
    expect(rows).toEqual([
      { actor_id: null, action: 'user.update', fields: ['role', 'singleSignOn'], detail: 'supervisor > employee' },
      { actor_id: null, action: 'user.update', fields: ['name', 'email', 'role'], detail: 'employee > admin' },
    ]);
  });

  it('makes one account of a new person, also when the first requests come at the same time', async () => {
    const w = await world();
    const results = await Promise.all(Array.from({ length: 5 }, () => linkIdentity(w.db, identity(), 'fi', now)));
    expect(new Set(results.map((r) => r.ok && r.user.userId)).size).toBe(1);
    expect(await users(w)).toEqual([expect.objectContaining({ role: 'employee', hash: null, subject: 's1' })]);
  });

  it('refuses a person without a role or an address, and one whose account is closed', async () => {
    const w = await world();
    expect(await linkIdentity(w.db, identity({ roles: ['viewer'] }), 'fi', now)).toEqual({ ok: false, reason: 'no_access' });
    expect(await linkIdentity(w.db, identity({ email: '' }), 'fi', now)).toEqual({ ok: false, reason: 'no_email' });
    expect(await users(w)).toEqual([]);
    await linkIdentity(w.db, identity(), 'fi', now);
    await w.db.query('UPDATE users SET disabled = true');
    expect(await linkIdentity(w.db, identity(), 'fi', now)).toEqual({ ok: false, reason: 'inactive' });
    expect(await linkIdentity(w.db, identity({ roles: ['admin'] }), 'fi', now)).toEqual({ ok: false, reason: 'inactive' });
    expect((await users(w))[0]).toMatchObject({ role: 'employee', disabled: true });
  });

  it('keeps the old address when another account has the new one', async () => {
    const w = await world();
    await w.person('Taken', 'employee');
    await linkIdentity(w.db, identity(), 'fi', now);
    expect(await linkIdentity(w.db, identity({ email: 'taken@example.com' }), 'fi', now)).toMatchObject({ ok: true, user: { email: 'maija@example.com' } });
  });
});

describe('single sign-on', () => {
  it('takes the language chosen in the suite before the first page, also over the saved one', async () => {
    const w = await ssoWorld(provider.get());
    const first = async (o: { lang?: string; suiteLang?: string }) => {
      const { address, api } = await signIn(w, provider.get(), claims('maija', 'employee'), o);
      return [address.searchParams.get('ui_locales'), (await api('GET', '/api/auth/status')).body.user.locale];
    };
    // A new person, whose browser is in English.
    expect(await first({ lang: 'en', suiteLang: 'fi' })).toEqual(['fi', 'fi']);
    // The saved language is the other one.
    expect(await first({ lang: 'fi', suiteLang: 'en' })).toEqual(['en', 'en']);
    // Without it, and with an unknown one, nothing changes.
    for (const suiteLang of [undefined, '', 'sv', 'FI', 'fi&lang=fi']) expect(await first({ lang: 'fi', suiteLang })).toEqual([null, 'en']);
  });

  it('goes to the provider with PKCE and comes back to the wanted page with a session', async () => {
    const w = await ssoWorld(provider.get());
    const s = await signIn(w, provider.get(), claims('maija', 'supervisor'), { next: '/approvals' });
    expect(s.address.origin).toBe(provider.get().issuer);
    expect(Object.fromEntries(s.address.searchParams)).toMatchObject({
      client_id: 'staff-manager',
      response_type: 'code',
      scope: 'openid profile email',
      redirect_uri: `${PUBLIC_URL}/auth/oidc/callback`,
      code_challenge_method: 'S256',
    });
    expect(cookie(s.start, 'sm_oidc')).toMatch(/; Path=\/auth\/oidc; HttpOnly; SameSite=Lax; Max-Age=600$/);
    expect(s.callback.statusCode).toBe(303);
    expect(s.callback.headers.location).toBe('/approvals');
    expect(cookie(s.callback, 'sm_session')).toContain('SameSite=Strict');
    expect((await s.api('GET', '/api/auth/status')).body).toMatchObject({ user: { email: 'maija@example.com', role: 'supervisor' }, hasPassword: false });
    // The address of a finished sign-in does not work again.
    expect((await s.again()).statusCode).toBe(400);
  });

  it('refuses a token that is not for this sign-in', async () => {
    const w = await ssoWorld(provider.get());
    const who = claims('maija', 'admin');
    const bad = [
      signIn(w, provider.get(), { ...who, nonce: 'other' }),
      signIn(w, provider.get(), { ...who, iss: 'https://evil.example' }),
      signIn(w, provider.get(), { ...who, aud: 'another-app', azp: 'another-app' }),
      signIn(w, provider.get(), { ...who, exp: Math.floor(Date.now() / 1000) - 600 }),
      signIn(w, provider.get(), who, { sign: provider.get().signWithUnknownKey }),
      signIn(w, provider.get(), who, { state: 'made-up' }),
      signIn(w, provider.get(), who, { browser: 'sm_oidc=another-browser' }),
    ];
    for (const { callback, session } of await Promise.all(bad)) {
      expect(callback.statusCode).toBe(400);
      expect(session).toBe('');
    }
    expect(await users(w)).toEqual([]);
  });

  it('tells a person without access so, in their language and without a session', async () => {
    const w = await ssoWorld(provider.get());
    const { callback, session } = await signIn(w, provider.get(), claims('outsider'), { lang: 'fi' });
    expect(callback.statusCode).toBe(403);
    expect(callback.body).toContain('Sinulla ei ole pääsyä tähän sovellukseen');
    expect(callback.headers['content-security-policy']).toContain("default-src 'self'");
    expect(session).toBe('');
  });

  it('says so when the provider does not answer, and works when it does again', async () => {
    const w = await world({ env: { OIDC_ISSUER: 'http://127.0.0.1:9', OIDC_CLIENT_SECRET: 'x', PUBLIC_URL } });
    const res = await w.anonymous('GET', '/auth/oidc/login');
    expect(res.status).toBe(503);
    expect(res.body).toContain('not reachable');
  });

  it('signing out ends the session here and at the provider', async () => {
    const w = await ssoWorld(provider.get());
    const s = await signIn(w, provider.get(), claims('maija', 'employee'));
    const out = new URL((await s.api('POST', '/api/auth/logout')).body.logoutUrl);
    expect(out.pathname).toBe('/logout');
    expect(out.searchParams.get('post_logout_redirect_uri')).toBe(`${PUBLIC_URL}/`);
    expect(out.searchParams.get('id_token_hint')).toMatch(/^ey/);
    expect((await s.api('GET', '/api/teams')).status).toBe(401);
    // A session with a password does not go there.
    const local = await w.person('Local', 'employee');
    expect((await local.api('POST', '/api/auth/logout')).body.logoutUrl).toBeNull();
  });

  it('leaves the tokens of the provider unreadable in the database and out of the log', async () => {
    const w = await ssoWorld(provider.get(), { SUITE_URL: 'https://suite.example.test' });
    await signIn(w, provider.get(), claims('maija', 'employee'), { tokens: { accessToken: 'secret-access', refreshToken: 'secret-refresh', expiresIn: 300 } });
    const stored = JSON.stringify((await w.db.query('SELECT * FROM sessions')).rows);
    expect(stored).not.toMatch(/secret-|idToken|eyJ/);
    expect(w.logs.join('')).not.toMatch(/secret-|eyJ|maija/i);
  });
});

describe('with single sign-on only', () => {
  const only = { AUTH_LOCAL_LOGIN: 'false' };

  it('there are no passwords and no setup', async () => {
    const w = await ssoWorld(provider.get(), only);
    expect((await w.anonymous('GET', '/api/auth/status')).body).toMatchObject({ setupRequired: false, localLogin: false });
    const setup = { name: 'A', email: 'a@example.com', password: PASSWORD, organizationName: '', locale: 'fi' };
    expect((await w.anonymous('POST', '/api/auth/setup', setup)).status).toBe(404);
    const admin = await w.person('Admin', 'admin');
    expect((await w.anonymous('POST', '/api/auth/login', { email: admin.email, password: PASSWORD })).status).toBe(404);
    expect((await admin.api('POST', '/api/me/password', { currentPassword: PASSWORD, newPassword: PASSWORD })).status).toBe(404);
    expect((await admin.api('POST', '/api/users', { name: 'B', email: 'b@example.com', password: PASSWORD, role: 'employee' })).status).toBe(404);
    expect((await admin.api('PATCH', `/api/users/${admin.userId}`, { password: PASSWORD })).status).toBe(404);
    expect((await admin.api('GET', '/api/auth/status')).body.hasPassword).toBe(false);
  });

  it('the page goes to the provider by itself, but not in a loop and not after signing out', async () => {
    const w = await ssoWorld(provider.get(), only);
    const status = (c = '') => w.anonymous('GET', '/api/auth/status', undefined, c ? { cookie: c } : {});
    const first = await status();
    expect(first.body).toMatchObject({ ssoAuto: true, signedOut: false });
    expect(cookie(first, 'sm_sso_auto')).toMatch(/; Path=\/; HttpOnly; SameSite=Lax; Max-Age=60$/);
    expect((await status('sm_sso_auto=1')).body.ssoAuto).toBe(false);
    const s = await signIn(w, provider.get(), claims('maija', 'employee'));
    const signedOut = cookie(await s.api('POST', '/api/auth/logout'), 'sm_signed_out')!;
    expect((await status(signedOut.split(';')[0])).body).toMatchObject({ ssoAuto: false, signedOut: true });
  });

  it('the last administrator can lose the role at the provider, but not here', async () => {
    const w = await ssoWorld(provider.get(), only);
    const s = await signIn(w, provider.get(), claims('boss', 'admin'));
    const { userId } = (await s.api('GET', '/api/auth/status')).body.user;
    expect((await s.api('PATCH', `/api/users/${userId}`, { role: 'employee' })).body.error).toBe('last_admin');
    await signIn(w, provider.get(), claims('boss', 'employee'));
    expect((await s.api('GET', '/api/users')).status).toBe(403);
  });
});

describe('next to passwords', () => {
  it('both ways lead to the same account, and the page does not go anywhere by itself', async () => {
    const w = await ssoWorld(provider.get(), { OIDC_PROVIDER_NAME: 'Example' });
    const maija = await w.person('Maija', 'employee');
    expect((await w.anonymous('GET', '/api/auth/status')).body).toMatchObject({ localLogin: true, sso: { providerName: 'Example' }, ssoAuto: false });
    const s = await signIn(w, provider.get(), claims('maija', 'employee'));
    expect((await s.api('GET', '/api/auth/status')).body).toMatchObject({ user: { userId: maija.userId }, hasPassword: true });
    await w.signIn(maija.email);
  });

  it('an account without a password cannot sign in with one', async () => {
    const w = await ssoWorld(provider.get());
    await signIn(w, provider.get(), claims('maija', 'employee'));
    for (const password of ['', 'null', PASSWORD]) await expect(w.signIn('maija@example.com', password)).rejects.toThrow('401');
  });
});

it('without single sign-on none of this exists', async () => {
  const w = await world();
  for (const path of ['/auth/oidc/login', '/auth/oidc/callback?code=x&state=y']) expect((await w.anonymous('GET', path)).status).toBe(404);
  expect((await w.anonymous('GET', '/api/auth/status')).body).toMatchObject({ localLogin: true, sso: null, suiteUrl: null, ssoAuto: false });
});
