import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import type { HttpError } from '../src/errors.ts';
import { requireAnotherAdmin } from '../src/services/employees.ts';
import { PASSWORD, world } from './helpers.ts';

const setup = { name: 'First', email: 'First@Example.com', password: PASSWORD, organizationName: 'Example Ltd', locale: 'fi' };

describe('first start', () => {
  it('makes one administrator, even when several people try at the same time', async () => {
    const w = await world();
    expect((await w.anonymous('GET', '/api/auth/status')).body).toMatchObject({ setupRequired: true, user: null });
    const results = await Promise.all([1, 2, 3].map((n) => w.anonymous('POST', '/api/auth/setup', { ...setup, email: `a${n}@example.com` })));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect((await w.db.query('SELECT role FROM users')).rows).toEqual([{ role: 'admin' }]);
    expect((await w.anonymous('GET', '/api/auth/status')).body).toMatchObject({ setupRequired: false, user: null });
  });

  it('signs the administrator in with a protected cookie', async () => {
    const w = await world({ config: { cookieSecure: true } });
    const res = await w.anonymous('POST', '/api/auth/setup', setup);
    const cookie = String(res.headers['set-cookie']);
    for (const attr of ['HttpOnly', 'SameSite=Strict', 'Secure', 'Path=/']) expect(cookie).toContain(attr);
    const { body } = await (await w.signIn('first@example.com'))('GET', '/api/auth/status');
    expect(body).toMatchObject({ organizationName: 'Example Ltd', user: { email: 'first@example.com', role: 'admin', employeeId: null } });
    const stored = await w.db.query<{ token_hash: string }>('SELECT token_hash FROM sessions');
    expect(stored.rows.some((r) => cookie.includes(r.token_hash))).toBe(false);
  });
});

describe('signing in', () => {
  it('gives the same answer to a wrong password, an unknown address and a closed account', async () => {
    const w = await world();
    const p = await w.person('Person', 'employee');
    const answer = async (email: string, password: string) => (await w.anonymous('POST', '/api/auth/login', { email, password })).body;
    const wrong = await answer(p.email, 'wrong password');
    expect(wrong).toEqual({ error: 'invalid_credentials', message: 'Wrong email or password' });
    expect(await answer('nobody@example.com', PASSWORD)).toEqual(wrong);
    await w.db.query('UPDATE users SET disabled = true WHERE id = $1', [p.userId]);
    expect(await answer(p.email, PASSWORD)).toEqual(wrong);
    expect((await p.api('GET', '/api/employees')).status).toBe(401);
  });

  it('stops guessing after ten attempts and allows it again after a quarter of an hour', async () => {
    const w = await world();
    const p = await w.person('Person', 'employee');
    const attempt = async (password: string) => (await w.anonymous('POST', '/api/auth/login', { email: p.email, password })).status;
    for (let i = 0; i < 10; i++) expect(await attempt('wrong')).toBe(401);
    expect(await attempt(PASSWORD)).toBe(429);
    w.clock.now = new Date(w.clock.now.getTime() + 16 * 60_000);
    expect(await attempt(PASSWORD)).toBe(200);
  });

  it('ends after the idle time, at the latest after the maximum time, and at sign-out', async () => {
    const w = await world({ config: { sessionIdleMinutes: 60, sessionMaxHours: 3 } });
    const p = await w.person('Person', 'employee');
    const status = async (api = p.api) => (await api('GET', '/api/employees')).status;
    const pass = (minutes: number) => (w.clock.now = new Date(w.clock.now.getTime() + minutes * 60_000));
    for (const minutes of [59, 59, 59]) {
      pass(minutes);
      expect(await status()).toBe(200);
    }
    pass(5);
    expect(await status()).toBe(401);
    const second = await w.signIn(p.email);
    pass(61);
    expect(await status(second)).toBe(401);
    const third = await w.signIn(p.email);
    await third('POST', '/api/auth/logout');
    expect(await status(third)).toBe(401);
  });

  it('changing the password needs the old one and ends the other sessions', async () => {
    const w = await world();
    const p = await w.person('Person', 'employee');
    const other = await w.signIn(p.email);
    const change = (currentPassword: string, newPassword: string) => p.api('POST', '/api/me/password', { currentPassword, newPassword });
    expect((await change('wrong', 'another long one')).body.error).toBe('wrong_password');
    expect((await change(PASSWORD, 'short')).status).toBe(400);
    expect((await change(PASSWORD, 'another long one')).status).toBe(204);
    expect((await other('GET', '/api/employees')).status).toBe(401);
    expect((await p.api('GET', '/api/employees')).status).toBe(200);
    await expect(w.signIn(p.email)).rejects.toThrow('401');
    await w.signIn(p.email, 'another long one');
  });
});

describe('managing accounts', () => {
  it('a new role applies to an open session at once', async () => {
    const w = await world();
    const admin = await w.person('Admin', 'admin');
    const second = await w.person('Second', 'admin');
    expect((await second.api('GET', '/api/users')).status).toBe(200);
    expect((await admin.api('PATCH', `/api/users/${second.userId}`, { role: 'employee' })).status).toBe(204);
    expect((await second.api('GET', '/api/users')).status).toBe(403);
    const { items } = (await admin.api('GET', '/api/audit')).body;
    expect(items[0]).toMatchObject({ action: 'user.update', fields: ['role'], detail: 'admin > employee', targetName: 'Second' });
  });

  it('there is always an administrator, also when two give up the role at the same time', async () => {
    const w = await world();
    const a = await w.person('A', 'admin');
    const b = await w.person('B', 'admin');
    const giveUp = (id: number, meanwhile?: () => Promise<unknown>) =>
      w.db.transaction(async (tx) => {
        await requireAnotherAdmin(tx, id, { oidc: null });
        await meanwhile?.();
        await tx.query("UPDATE users SET role = 'employee' WHERE id = $1", [id]);
      });
    let second: Promise<unknown> = Promise.resolve();
    // The second one begins while the first has checked but not saved yet.
    await giveUp(b.userId, async () => {
      second = giveUp(a.userId).catch((err: HttpError) => err.code);
      await sleep(200);
    });
    expect(await second).toBe('last_admin');
    expect((await a.api('PATCH', `/api/users/${a.userId}`, { role: 'employee' })).body.error).toBe('last_admin');
    expect((await a.api('PATCH', `/api/users/${a.userId}`, { disabled: true })).body.error).toBe('own_account');
  });

  it('a password set by an administrator ends the sessions of the person', async () => {
    const w = await world();
    const admin = await w.person('Admin', 'admin');
    const p = await w.person('Person', 'employee');
    await admin.api('PATCH', `/api/users/${p.userId}`, { password: 'given by the admin' });
    expect((await p.api('GET', '/api/employees')).status).toBe(401);
    await w.signIn(p.email, 'given by the admin');
  });

  it('an address has one account, whatever the letter case, and no answer has a password hash', async () => {
    const w = await world();
    const admin = await w.person('Admin', 'admin');
    const body = { name: 'New', email: 'NEW@example.com', password: PASSWORD, role: 'employee' };
    expect((await admin.api('POST', '/api/users', body)).status).toBe(201);
    expect(await admin.api('POST', '/api/users', { ...body, email: 'new@Example.com' })).toMatchObject({ status: 409, body: { error: 'email_taken' } });
    const users = await admin.api('GET', '/api/users');
    expect(users.body).toHaveLength(2);
    expect(JSON.stringify(users.body)).not.toMatch(/hash|scrypt/i);
  });
});
