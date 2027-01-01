import { beforeAll, describe, expect, it } from 'vitest';
import type { Role } from '../src/policy.ts';
import { rfc3339, startOfDay } from '../src/dates.ts';
import { world, type Client, type Person, type World } from './helpers.ts';
import { claims, PUBLIC_URL, ssoWorld, suite, useProvider } from './sso-helpers.ts';

const provider = useProvider();
type Suite = Awaited<ReturnType<typeof suite>>;

const ROUTES: [method: string, path: string, needed: 'any' | 'supervisor' | 'admin'][] = [
  ['GET', '/summary', 'any'],
  ['GET', '/feed', 'any'],
  ['GET', '/agenda?from=2026-12-28&to=2026-12-28', 'any'],
  ['GET', '/notifications', 'any'],
  ['GET', '/people?q=a', 'any'],
  ['GET', '/absences?from=2026-12-28&to=2027-01-03', 'any'],
  ['GET', '/newcomers?from=2026-12-28&to=2027-06-30', 'supervisor'],
  ['GET', '/demo', 'any'],
  ['POST', '/demo', 'admin'],
  ['DELETE', '/demo', 'admin'],
  ['GET', '/export', 'admin'],
  ['GET', '/import', 'admin'],
  ['POST', '/import', 'admin'],
];

describe('access to the interfaces', () => {
  let w: World;
  const as = {} as Record<Role | 'nobody', Suite>;
  beforeAll(async () => {
    w = await ssoWorld(provider.get());
    for (const role of ['employee', 'supervisor', 'admin'] as const) as[role] = await suite(w, provider.get(), claims(role, role));
    as.nobody = await suite(w, provider.get(), claims('nobody'), 'fi');
  });

  it.each(ROUTES)('%s %s takes only a valid token, never a session', async (method, path) => {
    const p = provider.get();
    const { api } = await w.person(`Admin${method}${path}`.replace(/\W/g, ''), 'admin');
    const missing = await api(method, `/api/suite${path}`);
    expect(missing).toMatchObject({ status: 401, body: { error: 'unauthorized' }, headers: { 'www-authenticate': 'Bearer', 'cache-control': 'no-store' } });
    const who = claims('admin', 'admin');
    const { exp: _exp, ...noEnd } = who;
    const bad = [
      await p.signWithUnknownKey(who),
      await p.sign({ ...who, aud: 'another-app' }),
      await p.sign({ ...who, iss: 'https://evil.example' }),
      await p.sign({ ...who, exp: Math.floor(Date.now() / 1000) - 60 }),
      await p.sign({ ...noEnd, exp: undefined }),
      'not-a-token',
    ];
    for (const token of bad) {
      const res = await w.anonymous(method, `/api/suite${path}`, undefined, { authorization: `Bearer ${token}` });
      expect(res).toMatchObject({ status: 401, body: { error: 'invalid_token' }, headers: { 'www-authenticate': 'Bearer error="invalid_token"' } });
    }
  });

  it.each(ROUTES)('%s %s needs a role: %s', async (method, path, needed) => {
    expect(await as.nobody(method, path)).toMatchObject({ status: 403, body: { error: 'forbidden', message: 'Sinulla ei ole pääsyä tähän sovellukseen.' } });
    expect((await as.employee(method, path)).status).toBe(needed === 'any' ? 200 : 403);
    expect((await as.supervisor(method, path)).status).toBe(needed === 'admin' ? 403 : 200);
    expect((await as.admin(method, path)).status).toBe(method === 'POST' && path === '/import' ? 400 : 200);
  });

  it('is refused when the account is closed', async () => {
    const leaver = await suite(w, provider.get(), claims('leaver', 'admin'));
    expect((await leaver('GET', '/summary')).status).toBe(200);
    await w.db.query("UPDATE users SET disabled = true WHERE email = 'leaver@example.com'");
    expect((await leaver('GET', '/export')).status).toBe(403);
  });

  it('tells when the provider cannot be reached', async () => {
    const lost = await world({ env: { OIDC_ISSUER: 'http://127.0.0.1:9', OIDC_CLIENT_SECRET: 'x', PUBLIC_URL } });
    expect((await lost.anonymous('GET', '/api/suite/summary', undefined, { authorization: 'Bearer abc' })).status).toBe(503);
  });
});

describe('people for other apps', () => {
  let w: World;
  let aino: Person, gone: Person;
  let employee: Suite, admin: Suite;
  beforeAll(async () => {
    w = await ssoWorld(provider.get());
    aino = await w.person('Aino', 'employee');
    gone = await w.person('Gone', 'employee');
    const team = await w.db.query<{ id: number }>("INSERT INTO teams (name, created_at) VALUES ('Facilities', now()) RETURNING id");
    await w.db.query("UPDATE employees SET team_id = $2, work_phone = '+358 40 123 4567', job_title = 'Painter' WHERE id = $1", [aino.id, team.rows[0]!.id]);
    await w.db.query('UPDATE employees SET archived_at = now() WHERE id = $1', [gone.id]);
    employee = await suite(w, provider.get(), claims('reader', 'employee'), 'fi');
    admin = await suite(w, provider.get(), claims('keeper', 'admin'));
  });

  it('gives the name, the team and the work email, and nothing else', async () => {
    const res = await employee('GET', '/people?q=aIn');
    expect(res.status).toBe(200);
    const { rows } = await w.db.query<{ email: string }>('SELECT work_email AS email FROM employees WHERE id = $1', [aino.id]);
    const item = { id: `employee:${aino.id}`, name: 'Aino', email: rows[0]!.email, team: 'Facilities', url: `${PUBLIC_URL}/employees/${aino.id}` };
    expect(res.body).toEqual({ contract: 1, app: 'staff-manager', name: 'Henkilöstö', items: [item] });
    // The administrator gets no more than the others.
    expect((await admin('GET', '/people?q=aino')).body.items).toEqual([item]);
  });

  it('does not find people who have left, and tells administrators who refer to them', async () => {
    expect((await admin('GET', '/people?q=gone')).body.items).toEqual([]);
    const ids = `/people?ids=employee:${gone.id},employee:${aino.id},employee:999999,partner:1`;
    expect((await employee('GET', ids)).body.items.map((p: { name: string }) => p.name)).toEqual(['Aino']);
    const items = (await admin('GET', ids)).body.items as { name: string; active?: boolean }[];
    expect(items.map((p) => [p.name, p.active])).toEqual([['Aino', undefined], ['Gone', false]]);
  });

  it('limits the answer and refuses what it does not understand', async () => {
    expect((await employee('GET', '/people?limit=1')).body.items).toHaveLength(1);
    const many = Array.from({ length: 51 }, (_, i) => `employee:${i + 1}`).join(',');
    for (const query of ['limit=0', 'limit=51', 'limit=x', `q=${'a'.repeat(101)}`, 'ids=', 'ids=a%20b', `ids=${many}`]) {
      expect((await employee('GET', `/people?${query}`)).status, query).toBe(400);
    }
  });
});

describe('new people for an app that prepares their start', () => {
  const PERIOD = '/newcomers?from=2026-12-01&to=2027-06-30';
  let w: World;
  let boss: Person;
  const as = {} as Record<'worker' | 'boss' | 'other' | 'admin', Suite>;
  const ids = new Map<string, number>();
  const names = async (who: Suite, path = PERIOD) => ((await who('GET', path)).body.items as { name: string }[]).map((p) => p.name);

  beforeAll(async () => {
    w = await ssoWorld(provider.get());
    boss = await w.person('Boss', 'supervisor');
    const team = (await w.db.query<{ id: number }>("INSERT INTO teams (name, created_at) VALUES ('Facilities', now()) RETURNING id")).rows[0]!.id;
    const add = async (name: string, employments: [start: string, end: string | null][], supervisor: number | null = boss.id, archived = false) => {
      const { rows } = await w.db.query<{ id: number }>(
        `INSERT INTO employees (name, employee_number, job_title, work_email, work_phone, team_id, supervisor_id, archived_at, created_at, updated_at)
         VALUES ($1, $2, 'Painter', $3, '+358 40 123 4567', $4, $5, CASE WHEN $6 THEN now() END, now(), now()) RETURNING id`,
        [name, `N-${name}`, `${name.toLowerCase()}@example.com`, team, supervisor, archived],
      );
      ids.set(name, rows[0]!.id);
      for (const [start, end] of employments) {
        await w.db.query("INSERT INTO employments (employee_id, kind, start_date, end_date, weekly_hours, created_at, updated_at) VALUES ($1, 'trainee', $2, $3, 30, now(), now())", [rows[0]!.id, start, end]);
      }
    };
    await add('Later', [['2027-03-01', null]]);
    await add('Sooner', [['2027-01-11', '2027-08-31'], ['2027-09-01', null]]);
    await add('Elsewhere', [['2027-02-01', null]], null);
    await add('Renewed', [['2026-01-01', '2026-12-31'], ['2027-01-01', null]]);
    await add('Withdrew', [['2027-02-01', null]], boss.id, true);
    await add('Left', [['2026-12-01', '2026-12-05']]);
    await add('Outside', [['2027-07-01', null]]);
    await add('Unplanned', []);
    for (const [name, role] of [['worker', 'employee'], ['boss', 'supervisor'], ['other', 'supervisor'], ['admin', 'admin']] as const) {
      as[name] = name === 'boss' ? await suite(w, provider.get(), { ...claims('boss', role), email: boss.email }) : await suite(w, provider.get(), claims(name, role));
    }
  });

  it('are those whose first employment begins in the period, and only what the start needs is told', async () => {
    const res = await as.boss('GET', PERIOD);
    expect(res.status).toBe(200);
    const { rows } = await w.db.query<{ email: string }>('SELECT work_email AS email FROM employees WHERE id = $1', [boss.id]);
    const item = (name: string, start: string) => ({
      id: `employee:${ids.get(name)}`,
      name,
      email: `${name.toLowerCase()}@example.com`,
      title: 'Painter',
      team: 'Facilities',
      start,
      supervisor: { name: 'Boss', email: rows[0]!.email },
      url: `${PUBLIC_URL}/employees/${ids.get(name)}`,
    });
    expect(res.body).toEqual({
      contract: 1, app: 'staff-manager', name: 'Staff Manager', from: '2026-12-01', to: '2027-06-30', more: false,
      items: [item('Sooner', '2027-01-11'), item('Later', '2027-03-01')],
    });
  });

  it('are given to their supervisor and to administrators', async () => {
    expect(await names(as.other)).toEqual([]);
    expect(await names(as.admin)).toEqual(['Sooner', 'Elsewhere', 'Later']);
    expect((await as.admin('GET', PERIOD)).body.items[1].supervisor).toBeNull();
    expect(await as.worker('GET', PERIOD)).toMatchObject({ status: 403, body: { error: 'forbidden' } });
  });

  it('are told to be more than fit, and refused for a wrong period', async () => {
    await w.db.query(
      `WITH added AS (INSERT INTO employees (name, job_title, work_email, work_phone, created_at, updated_at)
         SELECT 'Crowd ' || n, '', '', '', now(), now() FROM generate_series(1, 201) n RETURNING id)
       INSERT INTO employments (employee_id, kind, start_date, created_at, updated_at) SELECT id, 'permanent', '2030-01-01', now(), now() FROM added`,
    );
    const { body } = await as.admin('GET', '/newcomers?from=2030-01-01&to=2030-12-31');
    expect([body.more, body.items.length]).toEqual([true, 200]);
    for (const query of ['', 'from=2027-01-01', 'from=2027-01-02&to=2027-01-01', 'from=2027-01-01&to=2028-01-02', 'from=x&to=y']) {
      expect(await as.admin('GET', `/newcomers?${query}`), query).toMatchObject({ status: 400, body: { error: 'validation' } });
    }
  });
});

describe('the days away of one person for another app', () => {
  let w: World;
  let boss: Person, worker: Person, mate: Person, other: Person;
  const as = {} as Record<'boss' | 'worker' | 'mate' | 'other' | 'admin' | 'stranger', Suite>;
  const WEEK = 'from=2026-12-28&to=2027-01-03';
  const ask = (who: Suite, email?: string, period = WEEK) => who('GET', `/absences?${period}${email === undefined ? '' : `&email=${encodeURIComponent(email)}`}`);
  beforeAll(async () => {
    w = await ssoWorld(provider.get());
    boss = await w.person('Boss', 'supervisor');
    worker = await w.person('Worker', 'employee', { supervisorId: boss.id });
    mate = await w.person('Mate', 'employee');
    other = await w.person('Other', 'employee');
    const team = await w.db.query<{ id: number }>("INSERT INTO teams (name, created_at) VALUES ('Facilities', now()) RETURNING id");
    await w.db.query('UPDATE employees SET team_id = $1 WHERE id = ANY($2)', [team.rows[0]!.id, [worker.id, mate.id]]);
    for (const name of ['worker', 'mate', 'other'] as const) as[name] = await suite(w, provider.get(), claims(name, 'employee'));
    as.boss = await suite(w, provider.get(), claims('boss', 'supervisor'), 'fi');
    as.admin = await suite(w, provider.get(), claims('keeper', 'admin'));
    as.stranger = await suite(w, provider.get(), claims('stranger', 'employee'));
    const add = (startDate: string, endDate: string, status: string) =>
      w.db.query(
        "INSERT INTO absences (employee_id, type_id, start_date, end_date, note, reason, status, created_at, decided_at) VALUES ($1, 1, $2, $3, 'Secret trip', 'Secret reason', $4, now(), CASE WHEN $4 <> 'pending' THEN now() END)",
        [worker.id, startDate, endDate, status],
      );
    await add('2026-12-24', '2026-12-29', 'approved');
    await add('2026-12-31', '2026-12-31', 'pending');
    await add('2027-01-01', '2027-01-01', 'cancelled');
    await add('2027-01-02', '2027-01-02', 'rejected');
    await add('2027-01-03', '2027-01-20', 'approved');
    await add('2027-02-01', '2027-02-01', 'approved');
  });

  it('are the approved ones, cut to the period, without the type, the note or the reason', async () => {
    const res = await ask(as.worker);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      contract: 1,
      app: 'staff-manager',
      name: 'Staff Manager',
      from: '2026-12-28',
      to: '2027-01-03',
      person: `employee:${worker.id}`,
      items: [
        { id: 'absence:1', from: '2026-12-28', to: '2026-12-29', url: `${PUBLIC_URL}/absences` },
        { id: 'absence:5', from: '2027-01-03', to: '2027-01-03', url: `${PUBLIC_URL}/absences` },
      ],
    });
  });

  it('are given to those who see them in the calendar, and the others are not told whether the person exists', async () => {
    const urls = async (who: Suite) => ((await ask(who, 'Worker@Example.com')).body.items as { url: string }[]).map((i) => i.url.slice(PUBLIC_URL.length));
    expect(await urls(as.boss)).toEqual(Array(2).fill(`/employees/${worker.id}`));
    expect(await urls(as.admin)).toEqual(Array(2).fill(`/employees/${worker.id}`));
    expect(await urls(as.mate)).toEqual(Array(2).fill('/absences'));
    const hidden = await ask(as.other, worker.email);
    expect(hidden).toMatchObject({ status: 200, body: { person: null, items: [] } });
    expect(await ask(as.other, 'nobody@example.com')).toMatchObject({ status: 200, body: hidden.body });
    // No absences is another answer than no person.
    expect((await ask(as.boss, boss.email)).body).toMatchObject({ person: `employee:${boss.id}`, items: [] });
    // An account without a person in the directory.
    expect((await ask(as.stranger)).body).toMatchObject({ person: null, items: [] });
  });

  it('are found by the work email when the person has no account, and by nothing uncertain', async () => {
    const { rows } = await w.db.query<{ id: number }>(
      "INSERT INTO employees (name, work_email, created_at, updated_at) VALUES ('Twin 1', 'Twin@example.com', now(), now()), ('Twin 2', 'twin2@example.com', now(), now()) RETURNING id",
    );
    expect((await ask(as.admin, 'twin@example.com')).body.person).toBe(`employee:${rows[0]!.id}`);
    await w.db.query("UPDATE employees SET work_email = 'twin@example.com' WHERE id = $1", [rows[1]!.id]);
    expect((await ask(as.admin, 'twin@example.com')).body.person).toBeNull();
    // The address of an account wins over one that was typed for someone else.
    await w.db.query('UPDATE employees SET work_email = $2 WHERE id = $1', [rows[1]!.id, mate.email]);
    expect((await ask(as.admin, mate.email)).body.person).toBe(`employee:${mate.id}`);
    await w.db.query('UPDATE employees SET archived_at = now() WHERE id = $1', [other.id]);
    expect((await ask(as.admin, other.email)).body.person).toBeNull();
  });

  it('are refused for a wrong period or address', async () => {
    for (const query of ['', 'from=2026-12-28', 'from=2026-12-28&to=2026-12-27', 'from=2026-01-01&to=2027-01-02', 'from=2026-02-30&to=2026-03-01', `${WEEK}&email=`, `${WEEK}&email=${'a'.repeat(255)}`]) {
      expect(await as.worker('GET', `/absences?${query}`), query).toMatchObject({ status: 400, body: { error: 'validation' } });
    }
    expect((await ask(as.worker, undefined, 'from=2026-01-01&to=2027-01-01')).status).toBe(200);
  });
});

describe('what the dashboard shows', () => {
  let w: World;
  let boss: Person, worker: Person, other: Person;
  let bossSuite: Suite, workerSuite: Suite, adminSuite: Suite;
  /** Annual leave, with a note that must not get out. */
  const ask = async (api: Client, id: number, startDate: string, endDate = startDate) => {
    const res = await api('POST', `/api/employees/${id}/absences`, { typeId: 1, startDate, endDate, note: 'Secret trip' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.id as number;
  };
  const decide = (api: Client, id: number, decision: string) => api('POST', `/api/absences/${id}/decision`, { decision, version: 1, reason: 'Secret reason' });

  beforeAll(async () => {
    // Monday 28 December 2026, 12 o'clock in Helsinki.
    w = await ssoWorld(provider.get());
    boss = await w.person('Boss', 'supervisor');
    worker = await w.person('Worker', 'employee', { supervisorId: boss.id });
    other = await w.person('Other', 'employee');
    [bossSuite, workerSuite, adminSuite] = await Promise.all([
      suite(w, provider.get(), claims('boss', 'supervisor')),
      suite(w, provider.get(), claims('worker', 'employee'), 'fi'),
      suite(w, provider.get(), claims('boss2', 'admin')),
    ]);
    const approved = await ask(worker.api, worker.id, '2026-12-28', '2026-12-30');
    w.clock.now = new Date('2026-12-28T10:05:00Z');
    expect((await decide(boss.api, approved, 'approve')).status).toBe(204);
    await ask(worker.api, worker.id, '2027-02-01');
    await ask(other.api, other.id, '2027-02-02');
    await w.db.query(
      `INSERT INTO employments (employee_id, kind, start_date, end_date, created_at, updated_at) VALUES
       ($1, 'fixed_term', '2026-01-01', '2027-01-15', '2026-01-01', '2026-01-01'), ($2, 'fixed_term', '2026-01-01', '2027-01-10', '2026-01-01', '2026-01-01'),
       ($2, 'permanent', '2027-01-11', NULL, '2026-01-01', '2026-01-01')`,
      [worker.id, other.id],
    );
    w.clock.now = new Date('2026-12-28T10:10:00Z');
  });

  it('the numbers are those of the person\'s own pages', async () => {
    expect((await bossSuite('GET', '/summary')).body).toEqual({
      contract: 1,
      app: 'staff-manager',
      items: [
        { id: 'absences_to_decide', label: 'Absences to approve', value: 1, tone: 'warning', url: `${PUBLIC_URL}/approvals` },
        { id: 'own_requests', label: 'Own requests waiting', value: 0, tone: 'neutral', url: `${PUBLIC_URL}/absences` },
        { id: 'away_today', label: 'Away today', value: 1, tone: 'neutral', url: `${PUBLIC_URL}/absences` },
      ],
    });
    const numbers = async (s: Suite) => (await s('GET', '/summary')).body.items.map((i: { label: string; value: number }) => [i.label, i.value]);
    expect(await numbers(workerSuite)).toEqual([['Omat hakemukset odottavat', 1], ['Poissa tänään', 1]]);
    expect(await numbers(adminSuite)).toEqual([['Absences to approve', 2], ['Away today', 1]]);
  });

  it('the day has absences, decisions and requests that concern the person', async () => {
    expect((await workerSuite('GET', '/feed')).body).toEqual({
      contract: 1,
      app: 'staff-manager',
      date: '2026-12-28',
      items: [
        { id: 'absence:1:2026-12-28', kind: 'agenda', time: '2026-12-28T00:00:00+02:00', allDay: true, title: 'Olet poissa', detail: '28.12.2026 – 30.12.2026', tone: 'neutral', url: `${PUBLIC_URL}/absences`, mine: true },
        { id: 'own_request:2', kind: 'agenda', time: '2026-12-28T00:00:00+02:00', allDay: true, title: 'Poissaolohakemuksesi odottaa päätöstä', detail: '1.2.2027', tone: 'warning', url: `${PUBLIC_URL}/absences`, mine: true },
        { id: 'decision:1', kind: 'activity', time: '2026-12-28T12:05:00+02:00', allDay: false, title: 'Poissaolosi hyväksyttiin', detail: '28.12.2026 – 30.12.2026', tone: 'good', url: `${PUBLIC_URL}/absences`, mine: true },
      ],
    });
    const items = (await bossSuite('GET', '/feed?date=2026-12-28&tz=America/New_York')).body.items;
    expect(items.map((i: { title: string; time: string }) => [i.title, i.time])).toEqual([
      ['Worker is away', '2026-12-28T00:00:00-05:00'],
      ['Worker asks for an absence', '2026-12-28T00:00:00-05:00'],
    ]);
    expect((await workerSuite('GET', '/feed?date=2026-12-27')).body.items).toEqual([]);
    // Nothing from the future, although the day goes on.
    expect((await workerSuite('GET', '/feed?date=2026-12-29')).body.items.map((i: { id: string }) => i.id)).toEqual(['absence:1:2026-12-29']);
  });

  it('the agenda has the same items for every day, and employments that end without a new one', async () => {
    const { body } = await bossSuite('GET', '/agenda?from=2026-12-27&to=2027-01-20');
    expect(body).toMatchObject({ from: '2026-12-27', to: '2027-01-20' });
    expect(body.items.map((i: { id: string; title: string }) => [i.id, i.title])).toEqual([
      ['absence:1:2026-12-28', 'Worker is away'],
      ['absence:1:2026-12-29', 'Worker is away'],
      ['absence:1:2026-12-30', 'Worker is away'],
      ['employment_end:1', 'Employment ends: Worker'],
    ]);
    expect((await workerSuite('GET', '/agenda?from=2027-01-01&to=2027-01-31')).body.items).toEqual([]);
  });

  it('notifications are the person\'s own, newest first', async () => {
    const { body } = await bossSuite('GET', '/notifications');
    expect(body.kinds.map((k: { id: string }) => k.id)).toEqual(['absence_to_decide', 'absence_decided', 'employment_ending']);
    expect(body.items).toEqual([
      { id: 'request:2', kind: 'absence_to_decide', severity: 'warning', title: 'Worker asks for an absence', detail: '1 Feb 2027', time: '2026-12-28T12:05:00+02:00', url: `${PUBLIC_URL}/approvals` },
      { id: 'employment_end:1', kind: 'employment_ending', severity: 'warning', title: 'Employment ends: Worker', detail: '15 Jan 2027', time: '2026-12-16T00:00:00+02:00', url: `${PUBLIC_URL}/employees/${worker.id}` },
    ]);
    const own = (await workerSuite('GET', '/notifications')).body;
    expect(own.kinds).toEqual([{ id: 'absence_decided', label: 'Päätökset poissaoloistasi' }]);
    expect(own.items).toMatchObject([{ id: 'decision:1', severity: 'info', title: 'Poissaolosi hyväksyttiin' }]);
    expect((await workerSuite('GET', '/notifications?since=2026-12-28T10:06:00Z')).body.items).toEqual([]);
    expect((await bossSuite('GET', '/notifications?since=2026-12-28T12:01:00%2B02:00')).body.items).toHaveLength(1);
  });

  it('a new decision on the same absence is the same notification with a later time', async () => {
    w.clock.now = new Date('2026-12-28T10:20:00Z');
    expect((await boss.api('POST', '/api/absences/1/cancel', { reason: 'Secret reason', version: 2 })).status).toBe(204);
    expect((await workerSuite('GET', '/notifications')).body.items).toMatchObject([{ id: 'decision:1', severity: 'warning', title: 'Poissaolosi peruttiin', time: '2026-12-28T12:20:00+02:00' }]);
    // A request that has been decided no longer waits.
    expect((await decide(boss.api, 2, 'reject')).status).toBe(204);
    expect((await bossSuite('GET', '/notifications')).body.items.map((i: { id: string }) => i.id)).toEqual(['employment_end:1']);
  });

  it('nothing tells the type of an absence, its note or the reason', async () => {
    for (const s of [bossSuite, workerSuite, adminSuite]) {
      for (const path of ['/summary', '/feed', '/agenda?from=2026-12-01&to=2027-02-28', '/agenda?from=2026-12-01&to=2027-02-28&scope=all', '/notifications']) {
        expect(JSON.stringify((await s('GET', path)).body)).not.toMatch(/secret|leave|loma/i);
      }
    }
  });

  it('a wrong date, time zone, range or time is refused', async () => {
    for (const path of [
      '/feed?date=2026-02-30',
      '/feed?tz=Mars/Base',
      '/feed?tz=%2B02:00',
      '/agenda',
      '/agenda?from=2026-12-28',
      '/agenda?from=2026-12-28&to=2026-12-27',
      '/agenda?from=2026-01-01&to=2026-12-31',
      '/notifications?since=yesterday',
    ]) {
      expect(await workerSuite('GET', path), path).toMatchObject({ status: 400, body: { error: 'validation' } });
    }
  });
});

it('a day begins at the right moment in every time zone', () => {
  const start = (date: string, zone: string) => rfc3339(startOfDay(date, zone), zone);
  expect(start('2026-07-01', 'Europe/Helsinki')).toBe('2026-07-01T00:00:00+03:00');
  expect(start('2026-10-25', 'Europe/Helsinki')).toBe('2026-10-25T00:00:00+03:00');
  expect(start('2026-03-29', 'Europe/Helsinki')).toBe('2026-03-29T00:00:00+02:00');
  expect(start('2026-03-30', 'Europe/Helsinki')).toBe('2026-03-30T00:00:00+03:00');
  expect(start('2026-01-01', 'Asia/Kolkata')).toBe('2026-01-01T00:00:00+05:30');
  expect(start('2026-01-01', 'Pacific/Kiritimati')).toBe('2026-01-01T00:00:00+14:00');
  // The clocks skipped midnight that day.
  expect(start('2018-11-04', 'America/Sao_Paulo')).toBe('2018-11-04T01:00:00-02:00');
});

describe('example data', () => {
  it('can be added, replaced and removed without touching anything real', async () => {
    const w = await ssoWorld(provider.get());
    const admin = await w.person('Admin', 'admin');
    await admin.api('POST', '/api/teams', { name: 'Installations' });
    await w.db.query("UPDATE absence_types SET balance_weekdays = '{1,2,3,4,5}' WHERE id = 1");
    const [en, fi] = [await suite(w, provider.get(), claims('admin', 'admin')), await suite(w, provider.get(), claims('admin', 'admin'), 'fi')];
    const real = async () => (await w.db.query('SELECT name, team_id, supervisor_id FROM employees WHERE NOT demo ORDER BY id')).rows;
    const teams = async () => (await w.db.query<{ name: string }>('SELECT name FROM teams ORDER BY id')).rows.map((t) => t.name);
    const before = await real();

    expect((await en('GET', '/demo')).body).toEqual({ contract: 1, app: 'staff-manager', demo: { present: false, items: 0 } });
    const added = await en('POST', '/demo?tz=Europe/Helsinki');
    expect(added.body.demo).toMatchObject({ present: true, items: 56 });
    expect(await teams()).toEqual(['Installations', 'Installations 2', 'Office', 'Sales and customer service', 'Warehouse and café']);
    expect((await fi('POST', '/demo')).body).toEqual(added.body);
    expect(await teams()).toEqual(['Installations', 'Asennus', 'Toimisto', 'Myynti ja asiakaspalvelu', 'Varasto ja kahvila']);
    // The dashboard has something to show at once, and nobody can sign in as the invented people.
    expect((await en('GET', '/summary')).body.items).toMatchObject([{ id: 'absences_to_decide', value: 1 }, { value: 0 }, { id: 'away_today', value: 1 }]);
    const { rows } = await w.db.query<{ user_id: number | null; work_email: string }>('SELECT user_id, work_email FROM employees WHERE demo');
    expect(rows.every((e) => e.user_id === null && e.work_email.endsWith('@demo.invalid'))).toBe(true);

    // A real person who was put into the example team or under an invented supervisor stays, without them.
    await w.db.query('UPDATE employees SET team_id = (SELECT min(id) FROM teams WHERE demo), supervisor_id = (SELECT min(id) FROM employees WHERE demo) WHERE NOT demo');
    expect((await en('DELETE', '/demo')).body.demo).toEqual({ present: false, items: 0 });
    expect(await real()).toEqual(before);
    expect(await teams()).toEqual(['Installations']);
    expect((await w.db.query("SELECT action FROM audit_log WHERE action LIKE 'suite.%' ORDER BY id")).rows.map((r) => r.action)).toEqual(['suite.demo_add', 'suite.demo_add', 'suite.demo_remove']);
  });

  it('puts the team under a real supervisor, who has a request to decide', async () => {
    const w = await ssoWorld(provider.get());
    const [closed, boss, other] = [await w.person('Closed', 'supervisor'), await w.person('Boss', 'supervisor'), await w.person('Other', 'supervisor')];
    await w.db.query("UPDATE users SET disabled = true WHERE name = 'Closed'");
    const admin = await suite(w, provider.get(), claims('admin', 'admin'));
    await admin('POST', '/demo');
    const { rows } = await w.db.query<{ supervisor_id: number }>(`SELECT supervisor_id FROM employees WHERE demo AND team_id = (SELECT id FROM teams WHERE name = 'Installations')`);
    expect(rows.map((e) => e.supervisor_id)).toEqual(Array(4).fill(boss.id));
    expect(closed.id).toBeLessThan(boss.id);

    const [request] = (await boss.api('GET', '/api/absences/pending')).body;
    expect(request).toMatchObject({ employeeName: 'Kerttu Laakso', actions: ['decide'] });
    expect((await other.api('GET', '/api/absences/pending')).body).toEqual([]);
    await admin('DELETE', '/demo');
    expect((await boss.api('GET', '/api/absences/pending')).body).toEqual([]);
    expect((await w.db.query('SELECT 1 FROM employees')).rows).toHaveLength(3);
  });

  it('works when the organisation has no types of absence in use', async () => {
    const w = await ssoWorld(provider.get());
    await w.db.query('UPDATE absence_types SET active = false');
    const admin = await suite(w, provider.get(), claims('admin', 'admin'));
    expect((await admin('POST', '/demo')).body.demo).toEqual({ present: true, items: 38 });
  });
});
