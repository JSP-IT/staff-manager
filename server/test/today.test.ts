// The dashboard's Today must tell the same as the numbers on the dashboard and the pages of the application.
import { beforeAll, describe, expect, it } from 'vitest';
import { addDays } from '../src/dates.ts';
import { type Client, type Person, type World } from './helpers.ts';
import { claims, ssoWorld, suite, useProvider } from './sso-helpers.ts';

const provider = useProvider();
type Suite = Awaited<ReturnType<typeof suite>>;
type Item = { id: string; kind: string; time: string; allDay: boolean; title: string; tone: string; url: string; mine: boolean };

/** Monday, the day of the clock of the tests. */
const TODAY = '2026-12-28';
/** What Today asks for: 84 days back and 7 days ahead. */
const RANGE = `/agenda?from=${addDays(TODAY, -84)}&to=${addDays(TODAY, 7)}&tz=Europe/Helsinki`;

const get = async (s: Suite, path: string): Promise<Item[]> => {
  const { status, body } = await s('GET', path);
  expect(status, JSON.stringify(body)).toBe(200);
  return body.items;
};
const ids = (items: Item[], start: string) => items.filter((i) => i.id.startsWith(start)).map((i) => i.id);
const day = (item: Item) => item.time.slice(0, 10);

describe('Today and the numbers', () => {
  let w: World;
  const people = {} as Record<string, Person>;
  const as = {} as Record<string, Suite>;

  /** Adds an absence that was asked for on a day. */
  const absence = async (who: string, status: 'pending' | 'approved' | 'rejected', start: string, end = start, asked = start) => {
    const { rows } = await w.db.query<{ id: number }>(
      `INSERT INTO absences (employee_id, type_id, start_date, end_date, note, status, decided_at, created_at)
       VALUES ($1, 1, $2, $3, 'Secret trip', $4, CASE WHEN $4 = 'pending' THEN NULL ELSE $5::timestamptz END, $5) RETURNING id`,
      [people[who]!.id, start, end, status, new Date(`${asked}T08:00:00Z`)],
    );
    return rows[0]!.id;
  };

  beforeAll(async () => {
    w = await ssoWorld(provider.get());
    const team = async (name: string) => (await w.db.query<{ id: number }>('INSERT INTO teams (name, created_at) VALUES ($1, now()) RETURNING id', [name])).rows[0]!.id;
    const [north, south] = [await team('North'), await team('South')];
    people.boss = await w.person('Boss', 'supervisor', { teamId: south });
    people.worker = await w.person('Worker', 'employee', { supervisorId: people.boss.id, teamId: north });
    people.mate = await w.person('Mate', 'employee', { teamId: north });
    people.other = await w.person('Other', 'employee');
    people.admin = await w.person('Admin', 'admin');
    // Reports of nobody, although it is a supervisor.
    people.lead = await w.person('Lead', 'supervisor');
    const roles = { boss: 'supervisor', worker: 'employee', mate: 'employee', other: 'employee', admin: 'admin', lead: 'supervisor' };
    for (const [name, role] of Object.entries(roles)) as[name] = await suite(w, provider.get(), claims(name, role));
    // An administrator without a person in the directory.
    as.office = await suite(w, provider.get(), claims('office', 'admin'));

    await absence('worker', 'approved', addDays(TODAY, -3), addDays(TODAY, 1));
    await absence('mate', 'approved', TODAY);
    await absence('other', 'approved', TODAY);
    await absence('admin', 'approved', TODAY, addDays(TODAY, 3));
    await absence('mate', 'approved', '2026-10-05', '2026-10-09');
    await absence('worker', 'pending', '2027-02-01', '2027-02-05', '2026-12-10');
    await absence('other', 'pending', '2027-03-01', '2027-03-01', TODAY);
    await absence('boss', 'pending', '2027-01-04', '2027-01-05', '2026-12-18');
    await absence('lead', 'rejected', '2027-01-04', '2027-01-05', '2026-12-18');
  });

  it.each([
    ['worker', { own: 1, away: 2 }],
    ['mate', { own: 0, away: 2 }],
    ['other', { own: 1, away: 1 }],
    ['boss', { decide: 1, own: 1, away: 1 }],
    ['lead', { decide: 0, own: 0, away: 0 }],
    ['admin', { decide: 3, own: 0, away: 4 }],
    ['office', { decide: 3, away: 4 }],
  ])('of %s are the same', async (name, expected) => {
    const s = as[name]!;
    const numbers = Object.fromEntries((await s('GET', '/summary')).body.items.map((i: { id: string; value: number }) => [i.id, i.value]));
    const { decide, own, away } = expected as { decide?: number; own?: number; away: number };
    expect(numbers).toEqual({
      ...(decide === undefined ? {} : { absences_to_decide: decide }),
      ...(own === undefined ? {} : { own_requests: own }),
      away_today: away,
    });

    const agenda = await get(s, `${RANGE}&scope=all`);
    expect(ids(agenda, 'request:')).toHaveLength(decide ?? 0);
    expect(ids(agenda, 'own_request:')).toHaveLength(own ?? 0);
    const awayToday = agenda.filter((i) => i.id.startsWith('absence:') && day(i) === TODAY);
    expect(awayToday).toHaveLength(away);
    // Only what waits is open. An absence that is over does not come back.
    expect(agenda.filter((i) => i.tone !== 'neutral').map((i) => i.tone)).toEqual(Array((decide ?? 0) + (own ?? 0)).fill('warning'));

    // The day itself has the same items as the agenda of the day.
    const feed = (await get(s, `/feed?date=${TODAY}&tz=Europe/Helsinki`)).filter((i) => i.kind === 'agenda');
    expect(feed).toEqual(agenda.filter((i) => day(i) === TODAY));

    // And the pages of the application.
    const api: Client | undefined = people[name]?.api;
    if (!api) return;
    const calendar = (await api('GET', '/api/calendar?month=2026-12')).body as { days: { startDate: string; endDate: string }[] }[];
    expect(calendar.filter((p) => p.days.some((d) => d.startDate <= TODAY && d.endDate >= TODAY))).toHaveLength(away);
    if (decide !== undefined) {
      const waiting = (await api('GET', '/api/absences/pending')).body as { id: number }[];
      expect(waiting.map((a) => `request:${a.id}`).sort()).toEqual(ids(agenda, 'request:').sort());
    }
  });

  it('tells what is the person\'s own', async () => {
    const mine = async (name: string) => (await get(as[name]!, `${RANGE}&scope=all`)).filter((i) => i.mine).map((i) => i.title);
    const others = async (name: string) => new Set((await get(as[name]!, `${RANGE}&scope=all`)).filter((i) => !i.mine).map((i) => i.title));
    expect(new Set(await mine('worker'))).toEqual(new Set(['Your absence request waits for a decision', 'You are away']));
    expect(await others('worker')).toEqual(new Set(['Mate is away']));
    expect(await mine('boss')).toEqual(['Worker asks for an absence', 'Your absence request waits for a decision']);
    expect(await others('boss')).toEqual(new Set(['Worker is away']));
    expect(await others('office')).toEqual(new Set(['Worker is away', 'Mate is away', 'Other is away', 'Admin is away']));
  });

  it('without a scope a person gets only their own absences and those of their reports, as before', async () => {
    const titles = async (name: string, scope = '') => [...new Set((await get(as[name]!, RANGE + scope)).map((i) => i.title))];
    expect(await titles('worker')).toEqual(['You are away']);
    expect(await titles('mate')).toEqual(['You are away']);
    expect(await titles('boss')).toEqual(['Worker is away']);
    expect(await titles('lead')).toEqual([]);
    expect(await titles('admin')).toEqual(['You are away']);
    expect(await titles('office')).toEqual([]);
    // An unknown scope is the same as none.
    expect(await titles('admin', '&scope=everything')).toEqual(['You are away']);
  });

  it('nobody gets an absence or a request that the application does not show them', async () => {
    const text = async (name: string) => JSON.stringify([await get(as[name]!, `${RANGE}&scope=all`), await get(as[name]!, `/feed?date=${TODAY}`)]);
    expect(await text('worker')).not.toMatch(/Other|Boss|Admin|asks for/);
    expect(await text('mate')).not.toMatch(/Other|Boss|Admin|asks for/);
    expect(await text('boss')).not.toMatch(/Mate|Other|Admin/);
    expect(await text('lead')).not.toMatch(/away|asks for/);
    // Never the type or the note, for anyone.
    for (const name of Object.keys(as)) expect(await text(name)).not.toMatch(/secret|leave|holiday/i);
  });

  it('a colleague\'s absence opens the calendar, and a report\'s the person', async () => {
    const url = async (name: string, title: string) => (await get(as[name]!, `${RANGE}&scope=all`)).find((i) => i.title === title)!.url;
    expect(await url('worker', 'Mate is away')).toMatch(/\/absences$/);
    expect(await url('boss', 'Worker is away')).toMatch(new RegExp(`/employees/${people.worker!.id}$`));
  });
});

describe('a request that waits', () => {
  it('stays on the day it came until someone decides on it', async () => {
    const w = await ssoWorld(provider.get());
    const boss = await w.person('Boss', 'supervisor');
    const worker = await w.person('Worker', 'employee', { supervisorId: boss.id });
    const [bossSuite, workerSuite] = [await suite(w, provider.get(), claims('boss', 'supervisor'), 'fi'), await suite(w, provider.get(), claims('worker', 'employee'), 'fi')];
    // Half past midnight in Helsinki, still the day before in UTC.
    w.clock.now = new Date('2026-12-20T22:30:00Z');
    expect((await worker.api('POST', `/api/employees/${worker.id}/absences`, { typeId: 1, startDate: '2027-02-01', endDate: '2027-02-02', note: '' })).status).toBe(201);
    w.clock.now = new Date('2026-12-28T10:00:00Z');

    const waiting = { kind: 'agenda', time: '2026-12-21T00:00:00+02:00', allDay: true, detail: '1.2.2027 – 2.2.2027', tone: 'warning', mine: true };
    expect(await get(bossSuite, `${RANGE}&scope=all`)).toMatchObject([{ ...waiting, id: 'request:1', title: 'Worker hakee poissaoloa' }]);
    expect(await get(workerSuite, `${RANGE}&scope=all`)).toMatchObject([{ ...waiting, id: 'own_request:1', title: 'Poissaolohakemuksesi odottaa päätöstä' }]);
    // Once in the day it came, not also as something that happened.
    expect(await get(bossSuite, '/feed?date=2026-12-21')).toMatchObject([{ ...waiting, id: 'request:1' }]);
    expect(await get(bossSuite, '/feed')).toEqual([]);

    expect((await boss.api('POST', '/api/absences/1/decision', { decision: 'approve', version: 1, reason: '' })).status).toBe(204);
    expect(await get(bossSuite, `${RANGE}&scope=all`)).toEqual([]);
    expect(await get(workerSuite, `${RANGE}&scope=all`)).toEqual([]);
    expect(await get(workerSuite, '/feed')).toMatchObject([{ id: 'decision:1', tone: 'good', mine: true }]);
  });

  it('is not pushed out by a large organisation', async () => {
    const w = await ssoWorld(provider.get());
    await w.person('Admin', 'admin');
    const admin = await suite(w, provider.get(), claims('admin', 'admin'));
    await w.db.query("INSERT INTO employees (name, created_at, updated_at) SELECT 'Person ' || n, now(), now() FROM generate_series(1, 60) n");
    await w.db.query(
      `INSERT INTO absences (employee_id, type_id, start_date, end_date, status, decided_at, created_at)
       SELECT id, 1, '2026-10-01', '2026-12-31', 'approved', '2026-09-01', '2026-09-01' FROM employees WHERE name LIKE 'Person %'`,
    );
    await w.db.query(
      `INSERT INTO absences (employee_id, type_id, start_date, end_date, status, created_at)
       SELECT id, 1, '2027-03-01', '2027-03-01', 'pending', '2026-12-28T06:00:00Z' FROM employees WHERE name = 'Person 7'`,
    );
    const agenda = await get(admin, `${RANGE}&scope=all`);
    expect(agenda).toHaveLength(500);
    expect(ids(agenda, 'request:')).toHaveLength(1);
    expect(agenda.map((i) => i.time)).toEqual(agenda.map((i) => i.time).sort());
    // The nearest days are kept.
    expect(agenda.filter((i) => i.id.startsWith('absence:') && day(i) === TODAY)).toHaveLength(60);
    expect(day(agenda[0]!) > '2026-12-15').toBe(true);
    const feed = await get(admin, '/feed');
    expect(feed).toHaveLength(50);
    expect(ids(feed, 'request:')).toHaveLength(1);
  });
});
