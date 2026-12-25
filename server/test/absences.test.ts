import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { world, type Person, type World } from './helpers.ts';

let w: World;
let admin: Person;
let boss: Person;
let worker: Person;
let teammate: Person;
let outsider: Person;
let otherBoss: Person;
let team: number;
let annual: number;

beforeAll(async () => {
  // It is Monday 28 December 2026 in Helsinki.
  w = await world({ config: { sessionIdleMinutes: 100_000, sessionMaxHours: 2000 } });
  admin = await w.person('Admin', 'admin');
  boss = await w.person('Boss', 'supervisor');
  otherBoss = await w.person('OtherBoss', 'supervisor');
  team = (await admin.api('POST', '/api/teams', { name: 'Field' })).body.id;
  worker = await w.person('Worker', 'employee', { supervisorId: boss.id, teamId: team });
  teammate = await w.person('Teammate', 'employee', { supervisorId: otherBoss.id, teamId: team });
  outsider = await w.person('Outsider', 'employee');
  annual = (await worker.api('GET', '/api/absence-types')).body.find((t: { nameEn: string }) => t.nameEn === 'Annual leave').id;
});
beforeEach(async () => {
  await w.db.query('DELETE FROM absences');
});

const ask = (by: Person, whom: Person | number, startDate: string, endDate = startDate, more: object = {}) =>
  by.api('POST', `/api/employees/${typeof whom === 'number' ? whom : whom.id}/absences`, { typeId: annual, startDate, endDate, ...more });
const request = async (by: Person, startDate: string, endDate = startDate, more: object = {}) => {
  const res = await ask(by, by, startDate, endDate, more);
  expect(res.status).toBe(201);
  return res.body.id as number;
};
const decide = (by: Person, id: number, decision = 'approve', reason = '', version = 1) => by.api('POST', `/api/absences/${id}/decision`, { decision, reason, version });
const cancel = (by: Person, id: number, version: number, reason = '') => by.api('POST', `/api/absences/${id}/cancel`, { reason, version });
const list = async (by: Person, whom: Person) => (await by.api('GET', `/api/employees/${whom.id}/absences`)).body.items;

describe('asking for an absence', () => {
  it('waits for the supervisor, who sees the note, and tells who decided', async () => {
    const id = await request(worker, '2027-02-01', '2027-02-05', { note: 'Skiing' });
    const [open] = (await boss.api('GET', '/api/absences/pending')).body;
    expect(open).toMatchObject({ id, employeeName: 'Worker', note: 'Skiing', startDate: '2027-02-01', endDate: '2027-02-05', actions: ['decide'] });
    expect((await decide(boss, id)).status).toBe(204);
    expect(await list(worker, worker)).toEqual([expect.objectContaining({ id, status: 'approved', decidedByName: 'Boss', actions: ['cancel'] })]);
    expect((await boss.api('GET', '/api/absences/pending')).body).toEqual([]);
  });

  it('is for oneself only, unless one is the supervisor or an administrator', async () => {
    for (const p of [teammate, outsider, otherBoss]) expect((await ask(p, worker, '2027-02-01')).status).toBe(403);
    expect((await ask(boss, worker, '2027-02-01')).status).toBe(201);
    expect((await ask(admin, worker, '2027-02-02')).status).toBe(201);
    expect((await list(worker, worker)).map((a: { status: string }) => a.status)).toEqual(['approved', 'approved']);
  });

  it('cannot overlap another open or approved absence, but can take the place of a refused or cancelled one', async () => {
    const first = await request(worker, '2027-02-01', '2027-02-05');
    expect(await ask(worker, worker, '2027-02-05', '2027-02-08')).toMatchObject({ status: 409, body: { error: 'absence_overlap' } });
    expect((await decide(boss, first, 'reject', 'Everyone is away')).status).toBe(204);
    const second = await request(worker, '2027-02-05', '2027-02-08');
    expect((await cancel(worker, second, 1)).status).toBe(204);
    await request(worker, '2027-02-01', '2027-02-08');
    await request(teammate, '2027-02-01', '2027-02-08');
  });

  it('of the same request sent twice at the same time only one is saved', async () => {
    const results = await Promise.all([1, 2, 3].map(() => ask(worker, worker, '2027-02-01')));
    expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
  });

  it('checks the dates and the type', async () => {
    const error = async (startDate: string, endDate: string, more: object = {}) => {
      const { body } = await ask(worker, worker, startDate, endDate, more);
      return body.issues?.[0].message ?? body.error;
    };
    expect(await error('2027-02-02', '2027-02-01')).toBe('before_start');
    expect(await error('2027-02-30', '2027-03-01')).toBe('invalid_date');
    expect(await error('2072-02-01', '2072-02-02')).toBe('too_far');
    expect(await error('2020-02-01', '2020-02-02')).toBe('too_far');
    expect(await error('2027-01-01', '2028-01-02')).toBe('too_long_absence');
    expect(await error('2027-02-01', '2027-02-01', { typeId: 999_999 })).toBe('not_found');
    expect(await error('2027-02-01', '2027-02-01', { note: 'x'.repeat(501) })).toBe('too_long');
    await request(worker, '2027-01-01', '2028-01-01');
  });
});

describe('deciding', () => {
  it('is for the own supervisor and administrators', async () => {
    const id = await request(worker, '2027-02-01');
    for (const p of [worker, teammate]) expect((await decide(p, id)).status).toBe(403);
    // To another supervisor the absence does not exist.
    expect((await decide(otherBoss, id)).body).toEqual((await decide(otherBoss, 999_999)).body);
    expect((await otherBoss.api('GET', '/api/absences/pending')).body).toEqual([]);
    expect((await decide(admin, id)).status).toBe(204);
  });

  it('nobody decides on their own, not even an administrator or their own supervisor', async () => {
    const own = await request(admin, '2027-02-01');
    expect((await decide(admin, own)).status).toBe(403);
    expect((await admin.api('GET', '/api/absences/pending')).body).toEqual([]);
    const second = await w.person('Second', 'admin');
    expect((await second.api('GET', '/api/absences/pending')).body).toHaveLength(1);
    expect((await decide(second, own)).status).toBe(204);
    const bossOwn = await request(boss, '2027-02-01');
    expect((await decide(boss, bossOwn)).status).toBe(403);
  });

  it('a refusal needs a reason, and the person sees it', async () => {
    const id = await request(worker, '2027-02-01');
    expect((await decide(boss, id, 'reject', '  ')).status).toBe(400);
    expect((await decide(boss, id, 'reject', 'Stocktaking')).status).toBe(204);
    expect(await list(worker, worker)).toEqual([expect.objectContaining({ status: 'rejected', reason: 'Stocktaking', actions: [] })]);
  });

  it('two decisions at the same time do not override each other', async () => {
    const id = await request(worker, '2027-02-01');
    const results = await Promise.all([decide(boss, id), decide(admin, id, 'reject', 'No')]);
    expect(results.map((r) => r.status).sort()).toEqual([204, 409]);
  });

  it('a withdrawn request can no longer be approved', async () => {
    const id = await request(worker, '2027-02-01');
    await cancel(worker, id, 1);
    expect(await decide(boss, id)).toMatchObject({ status: 409, body: { error: 'absence_changed' } });
    expect((await decide(boss, id, 'approve', '', 2)).status).toBe(403);
  });

  it('moves to a new supervisor at once', async () => {
    const mover = await w.person('Mover', 'employee', { supervisorId: boss.id });
    const id = await request(mover, '2027-02-01');
    await admin.api('PATCH', `/api/employees/${mover.id}`, { version: 1, supervisorId: otherBoss.id });
    expect((await decide(boss, id)).status).toBe(404);
    expect((await boss.api('GET', `/api/employees/${mover.id}/absences`)).status).toBe(403);
    expect((await decide(otherBoss, id)).status).toBe(204);
  });

  it('shows who else of the team is away', async () => {
    await decide(otherBoss, await request(teammate, '2027-02-03', '2027-02-10'));
    await request(worker, '2027-02-01', '2027-02-03');
    expect((await boss.api('GET', '/api/absences/pending')).body[0].othersAway).toEqual(['Teammate']);
  });
});

describe('cancelling', () => {
  it('the person cancels an approved absence until it begins, and then only the supervisor, with a reason', async () => {
    const [soon, today] = [await request(worker, '2026-12-29'), await request(worker, '2026-12-28')];
    for (const id of [soon, today]) await decide(boss, id);
    expect((await cancel(worker, soon, 2)).status).toBe(204);
    expect((await cancel(worker, today, 2)).status).toBe(403);
    expect(await cancel(boss, today, 2)).toMatchObject({ status: 400, body: { error: 'reason_required' } });
    expect((await cancel(boss, today, 2, 'Came to work')).status).toBe(204);
  });

  it('others cannot, and learn nothing', async () => {
    const id = await request(worker, '2027-02-01');
    for (const p of [teammate, outsider, otherBoss]) expect((await cancel(p, id, 1)).body).toEqual((await cancel(p, 999_999, 1)).body);
  });

  it('happens to open requests when the person is archived', async () => {
    const leaver = await w.person('Leaver', 'employee', { supervisorId: boss.id });
    const id = await request(leaver, '2027-02-01');
    await admin.api('POST', `/api/employees/${leaver.id}/archive`);
    expect((await w.db.query('SELECT status FROM absences WHERE id = $1', [id])).rows).toEqual([{ status: 'cancelled' }]);
    expect((await admin.api('GET', '/api/absences/pending')).body).toEqual([]);
    expect(await ask(admin, leaver.id, '2027-02-01')).toMatchObject({ status: 409, body: { error: 'archived' } });
  });
});

describe('what others see', () => {
  it('colleagues do not get the absences of a person, not even in the same team', async () => {
    await request(worker, '2027-02-01');
    for (const p of [teammate, outsider, otherBoss]) expect((await p.api('GET', `/api/employees/${worker.id}/absences`)).status).toBe(403);
  });

  it('a supervisor sees this and last year, the person and administrators everything', async () => {
    await w.db.query(
      `INSERT INTO absences (employee_id, type_id, start_date, end_date, status, decided_at, created_at) VALUES
        ($1, $2, '2024-12-20', '2024-12-31', 'approved', now(), now()), ($1, $2, '2025-01-01', '2025-01-02', 'approved', now(), now())`,
      [worker.id, annual],
    );
    expect(await list(boss, worker)).toHaveLength(1);
    expect(await list(worker, worker)).toHaveLength(2);
    expect(await list(admin, worker)).toHaveLength(2);
  });

  it('the calendar has the approved days of the own team without type or note', async () => {
    await decide(boss, await request(worker, '2027-01-28', '2027-02-02', { note: 'Private matter' }));
    await request(worker, '2027-02-20');
    const calendar = async (p: Person, query = 'month=2027-02') => (await p.api('GET', `/api/calendar?${query}`)).body as { name: string; days: unknown[] }[];
    const seen = await calendar(teammate);
    expect(seen).toEqual([
      { employeeId: teammate.id, name: 'Teammate', days: [] },
      { employeeId: worker.id, name: 'Worker', days: [{ startDate: '2027-02-01', endDate: '2027-02-02' }] },
    ]);
    expect((await calendar(outsider)).map((p) => p.name)).toEqual(['Outsider']);
    const bossSees = (await calendar(boss)).map((p) => p.name);
    expect(bossSees).toEqual(expect.arrayContaining(['Boss', 'Worker']));
    expect(bossSees).not.toContain('Teammate');
    expect((await calendar(admin, `month=2027-02&teamId=${team}`)).map((p) => p.name)).toEqual(['Teammate', 'Worker']);
    expect((await outsider.api('GET', `/api/calendar?month=2027-02&teamId=${team}`)).body).toEqual([]);
    expect((await outsider.api('GET', '/api/calendar?month=2027-13')).status).toBe(400);
  });

  it('neither log has the type, the note or the reason', async () => {
    const id = await request(worker, '2027-02-01', '2027-02-01', { note: 'Notesecret' });
    await decide(boss, id, 'reject', 'Reasonsecret');
    const { rows } = await w.db.query("SELECT action, fields, detail FROM audit_log WHERE entity = 'absence' AND entity_id = $1 ORDER BY id", [id]);
    expect(rows).toEqual([
      { action: 'absence.request', fields: [], detail: '' },
      { action: 'absence.reject', fields: [], detail: '' },
    ]);
    expect(w.logs.join('')).not.toMatch(/notesecret|reasonsecret/i);
    expect((await admin.api('GET', '/api/audit')).body.items[0]).toMatchObject({ targetName: 'Worker', employeeId: worker.id });
  });
});

describe('types', () => {
  it('in use are taken out of use instead of deleting', async () => {
    const { id } = (await admin.api('POST', '/api/absence-types', { nameFi: 'Opintovapaa', nameEn: 'Study leave', active: true, balanceWeekdays: [] })).body;
    await request(worker, '2027-02-01', '2027-02-01', { typeId: id });
    expect(await admin.api('DELETE', `/api/absence-types/${id}`)).toMatchObject({ status: 409, body: { error: 'type_in_use' } });
    expect((await admin.api('PUT', `/api/absence-types/${id}`, { nameFi: 'Opintovapaa', nameEn: 'Study leave', active: false, balanceWeekdays: [] })).status).toBe(204);
    expect((await ask(worker, worker, '2027-03-01', '2027-03-01', { typeId: id })).status).toBe(404);
    expect(await admin.api('POST', '/api/absence-types', { nameFi: 'opintovapaa', nameEn: 'X', active: true, balanceWeekdays: [] })).toMatchObject({ status: 409, body: { error: 'type_name_taken' } });
    await w.db.query('DELETE FROM absences');
    expect((await admin.api('DELETE', `/api/absence-types/${id}`)).status).toBe(204);
  });
});
