import { beforeAll, describe, expect, it } from 'vitest';
import { world, type Person, type World } from './helpers.ts';

let w: World;
let admin: Person;
let boss: Person;
let worker: Person;
let otherBoss: Person;
let otherWorker: Person;

beforeAll(async () => {
  // Long sessions, because a test moves the clock to the next day.
  w = await world({ config: { sessionIdleMinutes: 3000 } });
  admin = await w.person('Admin', 'admin');
  boss = await w.person('Boss', 'supervisor');
  worker = await w.person('Worker', 'employee', { supervisorId: boss.id });
  otherBoss = await w.person('OtherBoss', 'supervisor');
  otherWorker = await w.person('OtherWorker', 'employee', { supervisorId: otherBoss.id });
  const add = (body: object) => admin.api('POST', `/api/employees/${worker.id}/employments`, body);
  await add({ kind: 'fixed_term', startDate: '2024-01-01', endDate: '2024-12-31', weeklyHours: 20 });
  await add({ kind: 'permanent', startDate: '2025-01-01', weeklyHours: 37.5 });
});

const version = async (id: number) => (await admin.api('GET', `/api/employees/${id}`)).body.version as number;

describe('what each viewer sees of a person', () => {
  const see = async (p: Person) => (await p.api('GET', `/api/employees/${worker.id}`)).body;

  it('a colleague sees the directory details only', async () => {
    for (const p of [otherWorker, otherBoss]) {
      const body = await see(p);
      expect(body).toEqual({
        id: worker.id,
        name: 'Worker',
        jobTitle: '',
        workEmail: '',
        workPhone: '',
        teamId: null,
        teamName: null,
        supervisorId: boss.id,
        supervisorName: 'Boss',
        relation: 'colleague',
        editable: [],
        version: 1,
        employments: null,
      });
    }
  });

  it('the supervisor sees the employment in force, but not earlier ones', async () => {
    const body = await see(boss);
    expect(body.relation).toBe('supervisor');
    expect(body.employeeNumber).toBe('N-Worker');
    expect(body.employments.map((e: { startDate: string }) => e.startDate)).toEqual(['2025-01-01']);
    expect(body).not.toHaveProperty('userId');
  });

  it('the person sees the whole history and may change only the phone', async () => {
    const body = await see(worker);
    expect(body).toMatchObject({ relation: 'self', editable: ['workPhone'] });
    expect(body.employments).toEqual([
      { id: expect.any(Number), kind: 'permanent', startDate: '2025-01-01', endDate: null, weeklyHours: 37.5 },
      { id: expect.any(Number), kind: 'fixed_term', startDate: '2024-01-01', endDate: '2024-12-31', weeklyHours: 20 },
    ]);
  });

  it('a person marked as supervisor without the role is a colleague', async () => {
    const plain = await w.person('Plain', 'employee');
    const report = await w.employee('Report', { supervisorId: plain.id });
    expect((await plain.api('GET', `/api/employees/${report}`)).body).toMatchObject({ relation: 'colleague', employments: null });
  });

  it('the list has the same limits', async () => {
    const list = (await otherWorker.api('GET', '/api/employees')).body as Record<string, unknown>[];
    const row = list.find((e) => e.id === worker.id)!;
    expect(row).not.toHaveProperty('employeeNumber');
    expect(row).not.toHaveProperty('userId');
    expect(list.find((e) => e.id === otherWorker.id)).toHaveProperty('employeeNumber');
  });

  it('"reports" lists only the viewer\'s own', async () => {
    const names = async (p: Person) => (await p.api('GET', '/api/employees?scope=reports')).body.map((e: { name: string }) => e.name);
    expect(await names(boss)).toEqual(['Worker']);
    expect(await names(otherBoss)).toEqual(['OtherWorker']);
    expect(await names(worker)).toEqual([]);
  });

  it('search takes % and _ literally', async () => {
    await w.employee('Percent 100% Person');
    const q = async (text: string) => (await worker.api('GET', `/api/employees?q=${encodeURIComponent(text)}`)).body.length;
    expect(await q('100%')).toBe(1);
    expect(await q('_')).toBe(0);
    expect(await q('oRkEr')).toBe(2);
  });
});

describe('changing a person', () => {
  it('people change their own phone and nothing else', async () => {
    const change = async (p: Person, body: object) =>
      (await p.api('PATCH', `/api/employees/${worker.id}`, { version: await version(worker.id), ...body })).status;
    expect(await change(worker, { workPhone: '050 555 0100' })).toBe(200);
    expect(await change(worker, { jobTitle: 'Director' })).toBe(403);
    expect(await change(worker, { workPhone: '1', supervisorId: null })).toBe(403);
    expect(await change(boss, { workPhone: '1' })).toBe(403);
    expect(await change(otherWorker, { workPhone: '1' })).toBe(403);
    const { body } = await admin.api('GET', `/api/employees/${worker.id}`);
    expect(body).toMatchObject({ workPhone: '050 555 0100', jobTitle: '', supervisorId: boss.id });
  });

  it('refuses a change to a version that someone has changed since', async () => {
    const v = await version(otherWorker.id);
    expect((await admin.api('PATCH', `/api/employees/${otherWorker.id}`, { version: v, jobTitle: 'First' })).status).toBe(200);
    const late = await admin.api('PATCH', `/api/employees/${otherWorker.id}`, { version: v, jobTitle: 'Second' });
    expect(late).toMatchObject({ status: 409, body: { error: 'changed' } });
    expect((await admin.api('GET', `/api/employees/${otherWorker.id}`)).body.jobTitle).toBe('First');
  });

  it('of two changes at the same time only one succeeds', async () => {
    const v = await version(otherWorker.id);
    const results = await Promise.all(['A', 'B', 'C'].map((jobTitle) => admin.api('PATCH', `/api/employees/${otherWorker.id}`, { version: v, jobTitle })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 409, 409]);
  });

  it('keeps employee numbers and accounts to one person', async () => {
    const res = await admin.api('POST', '/api/employees', { name: 'Twin', employeeNumber: 'N-Worker' });
    expect(res).toMatchObject({ status: 409, body: { error: 'number_taken' } });
    const account = await admin.api('POST', '/api/employees', { name: 'Twin', userId: worker.userId });
    expect(account).toMatchObject({ status: 409, body: { error: 'user_taken' } });
  });

  it('refuses unknown links and unknown fields', async () => {
    for (const link of ['teamId', 'supervisorId', 'userId']) {
      expect((await admin.api('POST', '/api/employees', { name: 'X', [link]: 999_999 })).status).toBe(404);
    }
    const res = await admin.api('POST', '/api/employees', { name: 'X', socialSecurityNumber: '1' });
    expect(res.status).toBe(400);
  });

  it('nobody ends up above their own supervisor', async () => {
    const a = await w.employee('ChainA');
    const b = await w.employee('ChainB', { supervisorId: a });
    const c = await w.employee('ChainC', { supervisorId: b });
    for (const below of [a, b, c]) {
      const res = await admin.api('PATCH', `/api/employees/${a}`, { version: 1, supervisorId: below });
      expect(res).toMatchObject({ status: 409, body: { error: 'supervisor_circle' } });
    }
  });

  it('two simultaneous changes cannot make a supervisor circle', async () => {
    const a = await w.employee('PairA');
    const b = await w.employee('PairB');
    const results = await Promise.all([
      admin.api('PATCH', `/api/employees/${a}`, { version: 1, supervisorId: b }),
      admin.api('PATCH', `/api/employees/${b}`, { version: 1, supervisorId: a }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
  });
});

describe('employments', () => {
  const add = (body: object, id = worker.id) => admin.api('POST', `/api/employees/${id}/employments`, body);

  it('cannot overlap for one person, but can for two', async () => {
    const day = { kind: 'on_call', startDate: '2024-12-31', endDate: '2024-12-31' };
    expect(await add(day)).toMatchObject({ status: 409, body: { error: 'employment_overlap' } });
    expect(await add({ kind: 'permanent', startDate: '2030-01-01' })).toMatchObject({ status: 409 });
    expect((await add(day, otherWorker.id)).status).toBe(201);
  });

  it('checks dates, hours and the end of a fixed term', async () => {
    const issue = async (body: object) => (await add(body, otherWorker.id)).body.issues?.[0]?.message;
    expect(await issue({ kind: 'permanent', startDate: '2020-02-30' })).toBe('invalid_date');
    expect(await issue({ kind: 'permanent', startDate: '2020-02-02', endDate: '2020-02-01' })).toBe('before_start');
    expect(await issue({ kind: 'fixed_term', startDate: '2020-02-02' })).toBe('fixed_term_needs_end');
    expect(await issue({ kind: 'permanent', startDate: '2020-02-02', weeklyHours: 0 })).toBe('invalid_hours');
    expect(await issue({ kind: 'permanent', startDate: '2020-02-02', weeklyHours: 81 })).toBe('invalid_hours');
  });

  it('can be corrected and removed', async () => {
    const { id } = (await add({ kind: 'trainee', startDate: '2020-01-01', endDate: '2020-03-31' }, otherWorker.id)).body;
    expect((await admin.api('PUT', `/api/employments/${id}`, { kind: 'trainee', startDate: '2020-01-01', endDate: '2020-04-30' })).status).toBe(204);
    const list = (await otherWorker.api('GET', `/api/employees/${otherWorker.id}`)).body.employments;
    expect(list.at(-1).endDate).toBe('2020-04-30');
    expect((await admin.api('DELETE', `/api/employments/${id}`)).status).toBe(204);
    expect((await admin.api('DELETE', `/api/employments/${id}`)).status).toBe(404);
  });

  it('the supervisor sees the change of the day in the configured time zone', async () => {
    const id = await w.employee('Ending', { supervisorId: boss.id });
    await add({ kind: 'fixed_term', startDate: '2026-01-01', endDate: '2026-12-28' }, id);
    const count = async () => (await boss.api('GET', `/api/employees/${id}`)).body.employments.length;
    const before = w.clock.now;
    w.clock.now = new Date('2026-12-28T21:59:00Z');
    expect(await count()).toBe(1);
    w.clock.now = new Date('2026-12-28T22:01:00Z');
    expect(await count()).toBe(0);
    w.clock.now = before;
  });
});

describe('a person who leaves', () => {
  let leaver: Person;
  let report: number;
  beforeAll(async () => {
    leaver = await w.person('Leaver', 'supervisor');
    report = await w.employee('LeaverReport', { supervisorId: leaver.id });
    await admin.api('POST', `/api/employees/${leaver.id}/employments`, { kind: 'permanent', startDate: '2020-01-01' });
  });

  it('is not deleted before archiving', async () => {
    expect(await admin.api('DELETE', `/api/employees/${leaver.id}`)).toMatchObject({ status: 409, body: { error: 'not_archived' } });
  });

  it('disappears from others, loses the account at once and leaves no one under them', async () => {
    expect((await admin.api('POST', `/api/employees/${leaver.id}/archive`)).status).toBe(204);
    expect((await leaver.api('GET', '/api/employees')).status).toBe(401);
    await expect(w.signIn(leaver.email)).rejects.toThrow('401');
    for (const p of [boss, worker]) {
      expect((await p.api('GET', `/api/employees/${leaver.id}`)).status).toBe(404);
      expect((await p.api('GET', '/api/employees')).body.some((e: { id: number }) => e.id === leaver.id)).toBe(false);
      expect((await p.api('GET', '/api/employees?scope=archived')).status).toBe(403);
    }
    expect((await admin.api('GET', '/api/employees?scope=archived')).body).toHaveLength(1);
    expect((await admin.api('GET', `/api/employees/${report}`)).body).toMatchObject({ supervisorId: null, version: 2 });
    expect((await admin.api('PATCH', `/api/employees/${report}`, { version: 2, supervisorId: leaver.id })).status).toBe(404);
  });

  it('gives the same answer as a person who does not exist', async () => {
    const archived = await worker.api('GET', `/api/employees/${leaver.id}`);
    expect(archived.body).toEqual((await worker.api('GET', '/api/employees/999999')).body);
  });

  it('comes back without the account opening by itself', async () => {
    expect((await admin.api('POST', `/api/employees/${leaver.id}/restore`)).status).toBe(204);
    expect((await worker.api('GET', `/api/employees/${leaver.id}`)).status).toBe(200);
    await expect(w.signIn(leaver.email)).rejects.toThrow('401');
  });

  it('is deleted with employments, and the audit log no longer has the name', async () => {
    await admin.api('POST', `/api/employees/${leaver.id}/archive`);
    expect((await admin.api('DELETE', `/api/employees/${leaver.id}`)).status).toBe(204);
    expect((await w.db.query('SELECT 1 FROM employments WHERE employee_id = $1', [leaver.id])).rows).toEqual([]);
    const { items } = (await admin.api('GET', '/api/audit')).body;
    expect(items[0]).toMatchObject({ action: 'employee.delete', entityId: leaver.id, targetName: null, actorName: 'Admin' });
  });

  it('administrators cannot archive themselves', async () => {
    expect(await admin.api('POST', `/api/employees/${admin.id}/archive`)).toMatchObject({ status: 409, body: { error: 'own_record' } });
  });
});

describe('teams', () => {
  it('have unique names and cannot be deleted while someone is in them', async () => {
    const { id } = (await admin.api('POST', '/api/teams', { name: 'Field' })).body;
    expect(await admin.api('POST', '/api/teams', { name: 'FIELD' })).toMatchObject({ status: 409, body: { error: 'team_name_taken' } });
    const member = await w.employee('Member', { teamId: id });
    expect((await worker.api('GET', '/api/teams')).body).toEqual([{ id, name: 'Field', memberCount: 1 }]);
    expect((await worker.api('GET', `/api/employees?teamId=${id}`)).body).toHaveLength(1);
    expect(await admin.api('DELETE', `/api/teams/${id}`)).toMatchObject({ status: 409, body: { error: 'team_in_use' } });
    await admin.api('PATCH', `/api/employees/${member}`, { version: 1, teamId: null });
    expect((await admin.api('PUT', `/api/teams/${id}`, { name: 'Field work' })).status).toBe(204);
    expect((await admin.api('DELETE', `/api/teams/${id}`)).status).toBe(204);
  });
});
