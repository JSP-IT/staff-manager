import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { countWeekdays } from '../src/dates.ts';
import { world, type Person, type World } from './helpers.ts';

let w: World;
let admin: Person;
let boss: Person;
let worker: Person;
let colleague: Person;
let annual: number;
let other: number;

const MON_TO_SAT = [1, 2, 3, 4, 5, 6];

beforeAll(async () => {
  // It is Monday 28 December 2026 in Helsinki.
  w = await world({ config: { sessionIdleMinutes: 100_000, sessionMaxHours: 2000 } });
  admin = await w.person('Admin', 'admin');
  boss = await w.person('Boss', 'supervisor');
  worker = await w.person('Worker', 'employee', { supervisorId: boss.id });
  colleague = await w.person('Colleague', 'supervisor');
  const types = (await worker.api('GET', '/api/absence-types')).body as { id: number; nameEn: string }[];
  const idOf = (name: string) => types.find((t) => t.nameEn === name)!.id;
  [annual, other] = [idOf('Annual leave'), idOf('Other leave')];
});
beforeEach(async () => {
  await w.db.query('DELETE FROM balance_entries');
  await w.db.query('DELETE FROM absences');
  await setWeekdays(MON_TO_SAT);
});

const setWeekdays = async (balanceWeekdays: number[]) => {
  const body = { nameFi: 'Vuosiloma', nameEn: 'Annual leave', active: true, balanceWeekdays };
  expect((await admin.api('PUT', `/api/absence-types/${annual}`, body)).status).toBe(204);
};
const change = (by: Person, whom: Person, days: number, more: object = {}) =>
  by.api('POST', `/api/employees/${whom.id}/balances`, { typeId: annual, days, note: 'Year 2027', ...more });
const balances = async (by: Person, whom: Person = worker) => (await by.api('GET', `/api/employees/${whom.id}/balances`)).body;
const balance = async (by: Person = worker) => (await balances(by)).items[0];
const ask = async (by: Person, startDate: string, endDate: string, typeId = annual) =>
  (await by.api('POST', `/api/employees/${worker.id}/absences`, { typeId, startDate, endDate })).body.id as number;
const decide = (by: Person, id: number, decision = 'approve') => by.api('POST', `/api/absences/${id}/decision`, { decision, reason: 'x', version: 1 });
const cancel = (by: Person, id: number, version: number) => by.api('POST', `/api/absences/${id}/cancel`, { reason: 'x', version });

describe('counting the days', () => {
  it('takes only the chosen days of the week', () => {
    // Monday 1 February to Sunday 14 February 2027.
    expect(countWeekdays('2027-02-01', '2027-02-14', MON_TO_SAT)).toBe(12);
    expect(countWeekdays('2027-02-01', '2027-02-14', [1, 2, 3, 4, 5])).toBe(10);
    expect(countWeekdays('2027-02-07', '2027-02-07', [7])).toBe(1);
    expect(countWeekdays('2027-02-06', '2027-02-07', [1, 2, 3, 4, 5])).toBe(0);
    expect(countWeekdays('2027-02-01', '2027-02-14', [])).toBe(0);
  });

  it('is right over the change to summer time and a leap day', () => {
    expect(countWeekdays('2027-03-22', '2027-04-04', MON_TO_SAT)).toBe(12);
    expect(countWeekdays('2028-02-28', '2028-03-01', MON_TO_SAT)).toBe(3);
  });
});

describe('a balance', () => {
  it('is the sum of its entries: added days, approved absences and corrections', async () => {
    await change(admin, worker, 30);
    await change(admin, worker, -2.5, { note: 'Used before' });
    const id = await ask(worker, '2027-02-01', '2027-02-07');
    expect(await balance()).toMatchObject({ typeId: annual, left: 27.5, waiting: 6 });
    expect((await decide(boss, id)).status).toBe(204);
    const { left, waiting, entries } = await balance();
    expect([left, waiting]).toEqual([21.5, 0]);
    expect(entries).toEqual([
      expect.objectContaining({ days: -6, startDate: '2027-02-01', endDate: '2027-02-07', createdByName: 'Boss' }),
      expect.objectContaining({ days: -2.5, note: 'Used before', startDate: null, createdByName: 'Admin' }),
      expect.objectContaining({ days: 30, note: 'Year 2027' }),
    ]);
  });

  it('does not change when a request waits, is refused or withdrawn', async () => {
    await change(admin, worker, 30);
    await decide(boss, await ask(worker, '2027-02-01', '2027-02-02'), 'reject');
    await cancel(worker, await ask(worker, '2027-02-01', '2027-02-02'), 1);
    await ask(worker, '2027-02-01', '2027-02-02');
    expect(await balance()).toMatchObject({ left: 30, entries: [{ days: 30 }] });
  });

  it('gets back exactly what a cancelled absence used, even if the weekdays were changed', async () => {
    const id = await ask(worker, '2027-02-01', '2027-02-07');
    await decide(boss, id);
    await setWeekdays([1, 2, 3, 4, 5]);
    expect((await cancel(worker, id, 2)).status).toBe(204);
    expect((await balance()).entries.map((e: { days: number }) => e.days)).toEqual([6, -6]);
    expect((await balance()).left).toBe(0);
  });

  it('is used at once by an absence that the supervisor adds', async () => {
    await ask(boss, '2027-02-01', '2027-02-02');
    expect((await balance()).left).toBe(-2);
  });

  it('is used once when two approve at the same time', async () => {
    const id = await ask(worker, '2027-02-01', '2027-02-02');
    await Promise.all([decide(boss, id), decide(admin, id)]);
    expect((await balance()).left).toBe(-2);
  });

  it('does not exist for a type without weekdays', async () => {
    expect((await change(admin, worker, 5, { typeId: other })).status).toBe(404);
    await decide(boss, await ask(worker, '2027-02-01', '2027-02-02', other));
    expect((await balances(worker)).items.map((b: { typeId: number }) => b.typeId)).toEqual([annual]);
    expect((await w.db.query('SELECT 1 FROM balance_entries')).rows).toEqual([]);
  });

  it('is not used by an absence without any of the weekdays', async () => {
    await setWeekdays([1, 2, 3, 4, 5]);
    await decide(boss, await ask(worker, '2027-02-06', '2027-02-07'));
    expect(await balance()).toMatchObject({ left: 0, entries: [] });
  });

  it('is shown to the one who decides, with what would be left', async () => {
    await change(admin, worker, 5);
    await ask(worker, '2027-02-01', '2027-02-06');
    await ask(worker, '2027-03-01', '2027-03-01', other);
    const pending = (await boss.api('GET', '/api/absences/pending')).body as { balance: unknown }[];
    expect(pending.map((a) => a.balance)).toEqual([{ uses: 6, left: -1 }, null]);
  });
});

describe('changing a balance', () => {
  it('is for administrators, but not for their own', async () => {
    for (const p of [boss, worker, colleague]) expect((await change(p, worker, 5)).status).toBe(403);
    expect((await change(admin, admin, 5)).status).toBe(403);
    expect(await balances(admin, admin)).toMatchObject({ canChange: false });
    expect(await balances(admin)).toMatchObject({ canChange: true });
    expect(await balances(boss)).toMatchObject({ canChange: false });
    const second = await w.person('Second', 'admin');
    expect((await change(second, admin, 5)).status).toBe(201);
  });

  it('needs a sensible number of days and a note', async () => {
    for (const days of [0, 0.25, 367, -367, '5', null]) expect((await change(admin, worker, days as number)).status, String(days)).toBe(400);
    expect((await change(admin, worker, 5, { note: ' ' })).status).toBe(400);
    for (const balanceWeekdays of [[0], [8], [1.5], undefined])
      expect((await admin.api('POST', '/api/absence-types', { nameFi: 'A', nameEn: 'A', active: true, balanceWeekdays })).status).toBe(400);
  });

  it('is not possible for an archived person', async () => {
    const leaver = await w.person('Leaver', 'employee');
    await admin.api('POST', `/api/employees/${leaver.id}/archive`);
    expect(await change(admin, leaver, 5)).toMatchObject({ status: 409, body: { error: 'archived' } });
    expect(await balances(admin, leaver)).toMatchObject({ canChange: false });
  });

  it('is in the audit log without the days or the note', async () => {
    const { id } = (await change(admin, worker, 17, { note: 'Notesecret' })).body;
    const { rows } = await w.db.query("SELECT action, fields, detail FROM audit_log WHERE entity = 'balance' AND entity_id = $1", [id]);
    expect(rows).toEqual([{ action: 'balance.change', fields: [], detail: '' }]);
    expect(w.logs.join('')).not.toMatch(/notesecret/i);
    expect((await admin.api('GET', '/api/audit')).body.items[0]).toMatchObject({ targetName: 'Worker', employeeId: worker.id });
  });
});

describe('who sees a balance', () => {
  it('the person, their supervisor and administrators, but nobody else', async () => {
    await change(admin, worker, 30);
    for (const p of [worker, boss, admin]) expect((await balance(p)).left).toBe(30);
    expect((await colleague.api('GET', `/api/employees/${worker.id}/balances`)).status).toBe(403);
  });

  it('a supervisor gets the whole sum, but only the entries of this and last year', async () => {
    await change(admin, worker, 30);
    await change(admin, worker, 1);
    await w.db.query("UPDATE balance_entries SET created_at = '2024-06-01' WHERE days = 30");
    expect(await balance(boss)).toMatchObject({ left: 31, entries: [{ days: 1 }] });
    expect((await balance(worker)).entries).toHaveLength(2);
  });
});

describe('what is stored', () => {
  it('a type with a balance is not deleted', async () => {
    const { id } = (await admin.api('POST', '/api/absence-types', { nameFi: 'Saldovapaa', nameEn: 'Flexitime', active: true, balanceWeekdays: [5, 1, 5] })).body;
    expect((await admin.api('GET', '/api/absence-types')).body.at(-1)).toMatchObject({ balanceWeekdays: [1, 5] });
    await change(admin, worker, 5, { typeId: id });
    expect(await admin.api('DELETE', `/api/absence-types/${id}`)).toMatchObject({ status: 409, body: { error: 'type_in_use' } });
  });

  it('is deleted with the person', async () => {
    const leaver = await w.person('Gone', 'employee');
    await change(admin, leaver, 5);
    const absence = (await admin.api('POST', `/api/employees/${leaver.id}/absences`, { typeId: annual, startDate: '2027-02-01', endDate: '2027-02-01' })).body.id;
    expect(absence).toBeGreaterThan(0);
    await admin.api('POST', `/api/employees/${leaver.id}/archive`);
    expect((await admin.api('DELETE', `/api/employees/${leaver.id}`)).status).toBe(204);
    expect((await w.db.query('SELECT 1 FROM balance_entries')).rows).toEqual([]);
  });
});
