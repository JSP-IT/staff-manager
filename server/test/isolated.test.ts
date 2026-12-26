import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { outboundFetch } from '../src/outbound.ts';
import { PASSWORD, world } from './helpers.ts';

/** Every other server that the settings name. It must not hear anything. */
let server: Server;
let address: string;
let connections = 0;
beforeAll(async () => {
  server = createServer((_req, res) => void res.end('{}'));
  server.on('connection', () => connections++);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((done) => server.close(done)));

const env = () => ({
  ISOLATED_MODE: 'true',
  OIDC_ISSUER: address,
  OIDC_CLIENT_SECRET: 'top-secret',
  PUBLIC_URL: 'https://people.example.test',
  AUTH_LOCAL_LOGIN: 'false',
  SUITE_URL: address,
  SUITE_INTERNAL_URL: address,
});

describe('isolated mode', () => {
  it('turns off every setting that would connect out, and names them', () => {
    const config = loadConfig({ DATABASE_URL: 'postgres://x', ...env() });
    expect(config).toMatchObject({ isolated: true, oidc: null, suiteUrl: null, suiteInternalUrl: null, localLogin: true });
    expect(config.ignoredSettings).toEqual(['OIDC_ISSUER', 'OIDC_CLIENT_SECRET', 'SUITE_URL', 'SUITE_INTERNAL_URL', 'AUTH_LOCAL_LOGIN']);
  });

  it('people sign in with passwords, and nothing connects out or lets the suite in', async () => {
    const w = await world({ env: env() });
    const admin = await w.person('Admin', 'admin');
    const session = await w.signIn(admin.email);
    expect((await session('GET', '/api/auth/status')).body).toMatchObject({ isolated: true, sso: null, suiteUrl: null, suiteBar: false });
    const employee = await w.person('Employee', 'employee');
    expect((await employee.api('GET', '/api/auth/status')).body.isolated).toBe(false);
    expect((await w.anonymous('GET', '/api/auth/status')).body).toMatchObject({ localLogin: true, sso: null, ssoAuto: false });
    expect((await w.anonymous('GET', '/auth/oidc/login')).status).toBe(404);
    expect((await w.anonymous('GET', '/api/suite/summary', undefined, { authorization: 'Bearer x' })).status).toBe(404);
    expect((await session('GET', '/api/suite-bar')).status).toBe(204);
    expect((await session('POST', '/api/suite-bar/messages/1/dismiss')).status).toBe(204);
    expect((await session('PATCH', '/api/me', { locale: 'fi' })).status).toBe(204);
    expect((await session('POST', '/api/auth/logout')).body.logoutUrl).toBeNull();
    expect(connections).toBe(0);
  });

  it('the only way out refuses without opening a connection', async () => {
    await expect(outboundFetch(true)(address)).rejects.toThrow('Isolated mode');
    expect(connections).toBe(0);
    expect((await outboundFetch(false)(address)).status).toBe(200);
    expect(connections).toBe(1);
  });

  it('when everyone has used single sign-on, the setup makes an administrator with the code of the log', async () => {
    const w = await world({ env: env() });
    await w.db.query(
      "INSERT INTO users (email, name, role, oidc_subject, created_at, updated_at) VALUES ('boss@example.com', 'Boss', 'admin', 's1', now(), now()), ('worker@example.com', 'Worker', 'employee', 's2', now(), now())",
    );
    await w.db.query("INSERT INTO settings (key, value) VALUES ('organizationName', 'Example Oy')");
    expect((await w.anonymous('GET', '/api/auth/status')).body).toMatchObject({ setupRequired: true, setupCode: true });
    const setup = (code?: string, email = 'boss@example.com') => w.anonymous('POST', '/api/auth/setup', { name: 'Boss', email, password: PASSWORD, locale: 'fi', ...(code === undefined ? {} : { code }) });
    for (const code of [undefined, '', 'guess']) expect((await setup(code)).body.error).toBe('wrong_setup_code');
    const done = await setup(w.app.setupCode);
    expect(done.status).toBe(201);
    const boss = await w.signIn('boss@example.com');
    expect((await boss('GET', '/api/auth/status')).body).toMatchObject({ user: { role: 'admin' }, organizationName: 'Example Oy' });
    expect((await setup(w.app.setupCode, 'late@example.com')).body.error).toBe('setup_done');
    expect((await w.anonymous('GET', '/api/auth/status')).body.setupRequired).toBe(false);
  });

  it('the code cannot be guessed by trying, and an administrator who cannot sign in does not count as one', async () => {
    const w = await world({ env: env() });
    const admin = await w.person('Admin', 'admin');
    await w.db.query("INSERT INTO users (email, name, role, oidc_subject, created_at, updated_at) VALUES ('sso@example.com', 'Sso', 'admin', 's1', now(), now())");
    expect((await admin.api('PATCH', `/api/users/${admin.userId}`, { role: 'employee' })).body.error).toBe('last_admin');
    await w.db.query('UPDATE users SET password_hash = NULL');
    const guess = () => w.anonymous('POST', '/api/auth/setup', { name: 'X', email: 'x@example.com', password: PASSWORD, locale: 'fi', code: 'guess' });
    for (let i = 0; i < 10; i++) expect((await guess()).status).toBe(400);
    expect((await guess()).status).toBe(429);
  });

  it('a value that is not true or false stops the start', () => {
    for (const ISOLATED_MODE of ['yes', '1', 'ture']) expect(() => loadConfig({ DATABASE_URL: 'postgres://x', ISOLATED_MODE })).toThrow('ISOLATED_MODE must be true or false');
  });
});

describe('the settings of single sign-on', () => {
  const load = (extra: Record<string, string>) => () => loadConfig({ DATABASE_URL: 'postgres://x', ...extra });
  it('refuse mistakes without repeating the secret', () => {
    expect(load({ OIDC_ISSUER: 'https://a.example', OIDC_CLIENT_SECRET: 's' })).toThrow('PUBLIC_URL is required');
    expect(load({ OIDC_ISSUER: 'https://a.example', PUBLIC_URL: 'https://b.example' })).toThrow('OIDC_CLIENT_SECRET (or OIDC_CLIENT_SECRET_FILE) is required');
    expect(load({ AUTH_LOCAL_LOGIN: 'false' })).toThrow('needs single sign-on');
    expect(load({ SUITE_URL: 'javascript:alert(1)' })).toThrow('SUITE_URL must be');
    expect(load({ PUBLIC_URL: 'https://user:hunter2@b.example' })).not.toThrow('hunter2');
    expect(load({ PUBLIC_URL: 'https://b.example/people/' })()).toMatchObject({ publicUrl: 'https://b.example/people', isolated: false, ignoredSettings: [] });
  });
});
