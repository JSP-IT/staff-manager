import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { claims, signIn, ssoWorld, SUITE_URL, useProvider } from './sso-helpers.ts';

const provider = useProvider();
const TOKENS = { accessToken: 'token-1', refreshToken: 'refresh-1', expiresIn: 300 };
const BAR = {
  contract: 1,
  unread: 3,
  unreadText: '3 unread',
  complete: true,
  panelUrl: `${SUITE_URL}/notifications`,
  messages: [{ id: 7, severity: 'warning', text: 'Service break', link: 'https://status.example.com/' }],
};

/** The dashboard, which records what it is asked. */
let server: Server;
let internal: string;
const asked: { path: string; token: string | undefined; lang: string | undefined }[] = [];
/** The languages it is told, and its answer to them. */
const told: string[] = [];
let languageStatus: number;
let answer: { status: number; body: unknown };
beforeAll(async () => {
  server = createServer((req, res) => {
    asked.push({ path: `${req.method} ${req.url}`, token: req.headers.authorization, lang: req.headers['accept-language'] });
    if (req.method === 'POST') return void res.writeHead(204).end();
    if (req.method === 'PUT') {
      let body = '';
      req.on('data', (chunk) => (body += chunk));
      return void req.on('end', () => {
        told.push(body);
        res.writeHead(languageStatus).end();
      });
    }
    res.writeHead(answer.status, { 'Content-Type': 'application/json', Location: 'https://evil.example/' }).end(JSON.stringify(answer.body));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  internal = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((done) => server.close(done)));
beforeEach(() => {
  asked.length = 0;
  told.length = 0;
  languageStatus = 204;
  answer = { status: 200, body: BAR };
});

const start = async (tokens = TOKENS, extra = {}) => {
  const w = await ssoWorld(provider.get(), { SUITE_URL, SUITE_INTERNAL_URL: internal, ...extra });
  return { w, ...(await signIn(w, provider.get(), claims('maija', 'employee'), { tokens })) };
};

describe('the bell and the messages', () => {
  it('come from the dashboard with the person\'s own token, once a minute at most', async () => {
    const { w, api } = await start();
    expect((await api('GET', '/api/auth/status')).body).toMatchObject({ suiteUrl: SUITE_URL, suiteBar: true });
    const [a, b] = await Promise.all([api('GET', '/api/suite-bar'), api('GET', '/api/suite-bar')]);
    expect(a.body).toEqual({ unread: 3, unreadText: '3 unread', complete: true, panelUrl: BAR.panelUrl, messages: BAR.messages });
    expect(b.body).toEqual(a.body);
    expect(asked).toEqual([{ path: 'GET /api/suite-bar', token: 'Bearer token-1', lang: 'en' }]);
    w.clock.now = new Date(w.clock.now.getTime() + 61_000);
    await api('GET', '/api/suite-bar');
    expect(asked).toHaveLength(2);
  });

  it('a dismissed message is told to the dashboard', async () => {
    const { api } = await start();
    expect((await api('POST', '/api/suite-bar/messages/7/dismiss')).status).toBe(204);
    expect(asked.map((a) => a.path)).toEqual(['POST /api/suite-bar/messages/7/dismiss']);
  });

  it('the token is renewed in time, once for several requests', async () => {
    const { w, api } = await start();
    w.clock.now = new Date(w.clock.now.getTime() + 280_000);
    provider.get().expectRefresh('refresh-1', { accessToken: 'token-2', refreshToken: 'refresh-2', expiresIn: 300 });
    provider.get().refreshDelayMs = 50;
    await Promise.all([api('GET', '/api/suite-bar'), api('POST', '/api/suite-bar/messages/7/dismiss')]);
    provider.get().refreshDelayMs = 0;
    expect(asked.map((a) => a.token)).toEqual(['Bearer token-2', 'Bearer token-2']);
    // The provider refuses the next one: no bell, and the page works.
    w.clock.now = new Date(w.clock.now.getTime() + 300_000);
    expect((await api('GET', '/api/suite-bar')).status).toBe(204);
    expect((await api('GET', '/api/teams')).status).toBe(200);
    expect(asked).toHaveLength(2);
  });

  it('are not shown when the dashboard answers something else', async () => {
    for (const [status, body] of [[500, {}], [401, {}], [302, {}], [200, { contract: 2, unread: 1 }], [200, { ...BAR, unread: -1 }], [200, 'text']] as const) {
      answer = { status, body };
      const { api } = await start();
      expect((await api('GET', '/api/suite-bar')).status).toBe(204);
    }
    answer = { status: 200, body: { ...BAR, panelUrl: 'https://evil.example/', messages: [{ id: 1, severity: 'x', text: 'Hi', link: 'javascript:alert(1)' }, { id: 'x' }, null] } };
    const { api } = await start();
    expect((await api('GET', '/api/suite-bar')).body).toMatchObject({ panelUrl: BAR.panelUrl, messages: [{ id: 1, severity: 'info', text: 'Hi', link: null }] });
  });

  it('do not exist for a password session or without the address of the dashboard', async () => {
    const { w } = await start();
    const local = await w.person('Local', 'employee');
    expect((await local.api('GET', '/api/suite-bar')).status).toBe(204);
    const { api } = await start(TOKENS, { SUITE_URL: '', SUITE_INTERNAL_URL: '' });
    expect((await api('GET', '/api/auth/status')).body).toMatchObject({ suiteUrl: null, suiteBar: false });
    expect((await api('GET', '/api/suite-bar')).status).toBe(204);
    expect(asked).toEqual([]);
  });
});

describe('the language of the suite', () => {
  const answerIn = (language?: unknown) => (answer = { status: 200, body: { ...BAR, language } });
  const later = (w: { clock: { now: Date } }) => (w.clock.now = new Date(w.clock.now.getTime() + 61_000));

  it('goes to the page as fi or en, and the page saves it without telling it back', async () => {
    answerIn('fi');
    const { w, api } = await start();
    expect((await api('GET', '/api/suite-bar')).body.language).toBe('fi');
    expect((await api('PATCH', '/api/me', { locale: 'fi', fromSuite: true })).status).toBe(204);
    expect((await api('GET', '/api/auth/status')).body.user.locale).toBe('fi');
    expect(told).toEqual([]);
    for (const other of [undefined, null, '', 'sv', 'FI', 1, ['fi']]) {
      answerIn(other);
      later(w);
      expect((await api('GET', '/api/suite-bar')).body).not.toHaveProperty('language');
    }
  });

  it('is told to the dashboard when the person uses the switch here, and the kept answer is forgotten', async () => {
    answerIn('en');
    const { api } = await start();
    await api('GET', '/api/suite-bar');
    expect((await api('PATCH', '/api/me', { locale: 'fi' })).status).toBe(204);
    expect(told).toEqual(['{"language":"fi"}']);
    expect(asked.at(-1)).toEqual({ path: 'PUT /api/suite-bar/language', token: 'Bearer token-1', lang: 'fi' });
    answerIn('fi');
    expect((await api('GET', '/api/suite-bar')).body.language).toBe('fi');
    // Back again: the first answer in English is not used.
    await api('PATCH', '/api/me', { locale: 'en' });
    answerIn('en');
    expect((await api('GET', '/api/suite-bar')).body.language).toBe('en');
    expect(asked.filter((a) => a.path === 'GET /api/suite-bar')).toHaveLength(3);
  });

  it('changes here also when the dashboard refuses, and its older language does not turn it back', async () => {
    languageStatus = 503;
    answerIn('en');
    const { w, api } = await start();
    expect((await api('PATCH', '/api/me', { locale: 'fi' })).status).toBe(204);
    expect((await api('GET', '/api/auth/status')).body.user.locale).toBe('fi');
    expect((await api('GET', '/api/suite-bar')).body).not.toHaveProperty('language');
    // Once the dashboard agrees, it is followed again.
    for (const language of ['fi', 'en']) {
      answerIn(language);
      later(w);
      expect((await api('GET', '/api/suite-bar')).body.language).toBe(language);
    }
  });

  it('is not sent for a password session or without the address of the dashboard', async () => {
    const { w } = await start();
    const local = await w.person('Local', 'employee');
    expect((await local.api('PATCH', '/api/me', { locale: 'fi' })).status).toBe(204);
    const { api } = await start(TOKENS, { SUITE_URL: '', SUITE_INTERNAL_URL: '' });
    expect((await api('PATCH', '/api/me', { locale: 'fi' })).status).toBe(204);
    expect((await api('GET', '/api/auth/status')).body.user.locale).toBe('fi');
    expect(asked).toEqual([]);
  });
});
