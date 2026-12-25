// Taking data out and deleting it: exports, deleting accounts, and how long data is kept.
import { beforeEach, describe, expect, it } from 'vitest';
import { toCsv } from '../src/csv.ts';
import { yearsBefore } from '../src/dates.ts';
import { applyRetention } from '../src/services/retention.ts';
import { PASSWORD, world, type Person, type World } from './helpers.ts';

let w: World;
let admin: Person;
let boss: Person;
let worker: Person;
let annual: number;

beforeEach(async () => {
  // It is Monday 28 December 2026 in Helsinki.
  w = await world();
  admin = await w.person('Admin', 'admin');
  boss = await w.person('Boss', 'supervisor');
  worker = await w.person('Worker', 'employee', { supervisorId: boss.id });
  annual = (await admin.api('GET', '/api/absence-types')).body.find((t: { nameEn: string }) => t.nameEn === 'Annual leave').id;
  await admin.api('PUT', `/api/absence-types/${annual}`, { nameFi: 'Vuosiloma', nameEn: 'Annual leave', active: true, balanceWeekdays: [1, 2, 3, 4, 5] });
});

const NEVER = { archivedYears: null, absenceYears: null, auditYears: null };
const clean = () => applyRetention({ db: w.db, now: () => w.clock.now, today: () => w.clock.now.toISOString().slice(0, 10) });
const grant = (whom: Person, days: number, note = 'Leave year') => admin.api('POST', `/api/employees/${whom.id}/balances`, { typeId: annual, days, note });
const absence = async (whom: Person, startDate: string, endDate = startDate, note = '') =>
  (await admin.api('POST', `/api/employees/${whom.id}/absences`, { typeId: annual, startDate, endDate, note })).body.id as number;
const balance = async (whom: Person) => (await whom.api('GET', `/api/employees/${whom.id}/balances`)).body.items[0];
const close = (userId: number) => admin.api('PATCH', `/api/users/${userId}`, { disabled: true });
const count = async (table: string, where = 'true') => (await w.db.query<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE ${where}`)).rows[0]!.n;

describe('the file of a person', () => {
  it('has everything that is stored about them, and only them', async () => {
    await admin.api('POST', `/api/employees/${worker.id}/employments`, { kind: 'permanent', startDate: '2024-01-01', weeklyHours: 37.5 });
    await grant(worker, 30);
    await absence(worker, '2027-02-01', '2027-02-05', 'Skiing');
    await grant(boss, 17, 'Notesecret');
    const res = await worker.api('GET', `/api/employees/${worker.id}/export`);
    expect(res.headers['content-disposition']).toBe(`attachment; filename="staffmanager-person-${worker.id}-2026-12-28.json"`);
    expect(res.body).toMatchObject({
      format: 'jsp-staffmanager-person',
      person: { name: 'Worker', supervisor: 'Boss', employeeNumber: 'N-Worker', archivedAt: null },
      account: { email: 'worker@example.com', role: 'employee', closed: false, sessions: [{}] },
      employments: [{ kind: 'permanent', startDate: '2024-01-01', weeklyHours: 37.5 }],
      absences: [{ type: 'Annual leave', startDate: '2027-02-01', note: 'Skiing', status: 'approved', decidedBy: 'Admin' }],
      balanceEntries: [{ days: 30, note: 'Leave year' }, { days: -5, absenceStartDate: '2027-02-01' }],
    });
    expect(res.body.events.map((e: { action: string }) => e.action)).toEqual(['employment.create', 'balance.change', 'absence.add']);
    expect(JSON.stringify(res.body)).not.toMatch(/Notesecret|scrypt|hash/i);
  });

  it('covers every table that refers to a person or an account', async () => {
    // A new table with personal data has to be added to the export, and then here.
    const { rows } = await w.db.query<{ name: string }>(
      `SELECT DISTINCT conrelid::regclass::text AS name FROM pg_constraint WHERE contype = 'f' AND confrelid IN ('employees'::regclass, 'users'::regclass) ORDER BY 1`,
    );
    expect(rows.map((r) => r.name)).toEqual(['absences', 'balance_entries', 'employees', 'employments', 'sessions']);
  });

  it('is for the person and administrators, and leaves a mark in the audit log', async () => {
    expect((await boss.api('GET', `/api/employees/${worker.id}/export`)).status).toBe(403);
    expect((await worker.api('GET', `/api/employees/${boss.id}/export`)).status).toBe(403);
    expect((await admin.api('GET', `/api/employees/${worker.id}/export`)).status).toBe(200);
    expect((await admin.api('GET', '/api/audit')).body.items[0]).toMatchObject({ action: 'employee.export', targetName: 'Worker', actorName: 'Admin' });
    await admin.api('POST', `/api/employees/${worker.id}/archive`);
    expect((await admin.api('GET', `/api/employees/${worker.id}/export`)).body.person.archivedAt).not.toBeNull();
  });

  it('works without an account', async () => {
    const id = await w.employee('Paper');
    expect((await admin.api('GET', `/api/employees/${id}/export`)).body).toMatchObject({ account: null, events: [] });
  });
});

describe('the lists', () => {
  it('of people have the employment in force, but not those who have left', async () => {
    await admin.api('POST', `/api/employees/${worker.id}/employments`, { kind: 'fixed_term', startDate: '2020-01-01', endDate: '2020-12-31', weeklyHours: 10 });
    await admin.api('POST', `/api/employees/${worker.id}/employments`, { kind: 'permanent', startDate: '2024-01-01', weeklyHours: 37.5 });
    await admin.api('POST', `/api/employees/${boss.id}/archive`);
    const res = await admin.api('GET', '/api/exports/people');
    expect(res.headers).toMatchObject({ 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store' });
    const lines = res.body.split('\r\n');
    expect(lines[0]).toMatch(/^\uFEFFEmployee number;Name;/);
    expect(lines.slice(1)).toEqual(['N-Admin;Admin;;;;;;;;', 'N-Worker;Worker;;;;;;2024-01-01;;37.5', '']);
  });

  it('of absences have the approved ones that touch the period, without notes, in the language of the administrator', async () => {
    await absence(worker, '2027-01-28', '2027-02-02', 'Notesecret');
    await absence(worker, '2027-03-01');
    await worker.api('POST', `/api/employees/${worker.id}/absences`, { typeId: annual, startDate: '2027-02-10', endDate: '2027-02-10' });
    await admin.api('POST', `/api/employees/${worker.id}/archive`);
    await admin.api('PATCH', '/api/me', { locale: 'fi' });
    const { body } = await admin.api('GET', '/api/exports/absences?from=2027-02-01&to=2027-02-28');
    expect(body.split('\r\n').slice(1)).toEqual(['N-Worker;Worker;;Vuosiloma;2027-01-28;2027-02-02;4', '']);
    expect((await admin.api('GET', '/api/exports/absences?from=2027-02-28&to=2027-02-01')).status).toBe(400);
    expect((await admin.api('GET', '/api/exports/absences')).status).toBe(400);
  });

  it('do not run formulas in a spreadsheet, and keep separators and quotes', () => {
    expect(toCsv([['=1+1', '+358 50', '-x', '@a', 'a;b', 'say "x"', 'two\nlines', null, -2.5]], 'fi')).toBe(
      `\uFEFF'=1+1;'+358 50;'-x;'@a;"a;b";"say ""x""";"two\nlines";;-2,5\r\n`,
    );
    expect(toCsv([[2.5]], 'en')).toBe('\uFEFF2.5\r\n');
  });
});

describe('deleting an account', () => {
  it('needs it to be closed, and leaves the decisions without a name', async () => {
    const id = await absence(boss, '2027-02-01');
    const other = await w.person('Other', 'admin');
    await w.db.query('UPDATE absences SET decided_by = $1 WHERE id = $2', [other.userId, id]);
    expect(await admin.api('DELETE', `/api/users/${other.userId}`)).toMatchObject({ status: 409, body: { error: 'account_open' } });
    expect((await admin.api('DELETE', `/api/users/${admin.userId}`)).status).toBe(409);
    await close(other.userId);
    expect((await admin.api('DELETE', `/api/users/${other.userId}`)).status).toBe(204);
    expect((await admin.api('GET', `/api/employees/${other.id}`)).body).toMatchObject({ name: 'Other', userId: null });
    expect((await boss.api('GET', `/api/employees/${boss.id}/absences`)).body.items[0]).toMatchObject({ status: 'approved', decidedByName: null });
    expect((await admin.api('GET', '/api/audit')).body.items[0]).toMatchObject({ action: 'user.delete', targetName: null });
    expect((await admin.api('DELETE', `/api/users/${other.userId}`)).status).toBe(404);
  });

  it('happens with the person, unless the account has been opened again', async () => {
    for (const p of [worker, boss]) await admin.api('POST', `/api/employees/${p.id}/archive`);
    await admin.api('PATCH', `/api/users/${boss.userId}`, { disabled: false });
    for (const p of [worker, boss]) expect((await admin.api('DELETE', `/api/employees/${p.id}`)).status).toBe(204);
    expect((await admin.api('GET', '/api/users')).body.map((u: { name: string }) => u.name)).toEqual(['Admin', 'Boss']);
    await w.signIn(boss.email, PASSWORD);
  });
});

describe('how long data is kept', () => {
  const save = async (body: object) => expect((await admin.api('PUT', '/api/retention', { ...NEVER, ...body })).status).toBe(204);
  const preview = async (body: object) => (await admin.api('POST', '/api/retention/preview', { ...NEVER, ...body })).body;

  it('is without a limit until an administrator sets one', async () => {
    expect((await admin.api('GET', '/api/retention')).body).toEqual(NEVER);
    await w.db.query("UPDATE employees SET archived_at = '1990-01-01' WHERE id = $1", [worker.id]);
    await w.db.query("INSERT INTO audit_log (at, action, entity) VALUES ('1990-01-01', 'x', 'user')");
    expect(await clean()).toEqual({ people: 0, absences: 0, auditEntries: 0 });
    expect(await count('employees')).toBe(3);
  });

  it('is saved, checked and written to the audit log', async () => {
    await save({ absenceYears: 5 });
    await save({ absenceYears: 5, auditYears: 2 });
    expect((await admin.api('GET', '/api/retention')).body).toEqual({ ...NEVER, absenceYears: 5, auditYears: 2 });
    expect((await admin.api('GET', '/api/audit')).body.items[0]).toMatchObject({ action: 'settings.update', fields: ['auditYears'] });
    for (const absenceYears of [0, -1, 51, 1.5, '5', undefined]) expect((await admin.api('PUT', '/api/retention', { ...NEVER, absenceYears })).status).toBe(400);
    // The name of the organisation is saved on its own and stays.
    await admin.api('PUT', '/api/settings', { organizationName: 'Example Ltd' });
    await save({});
    expect((await admin.api('GET', '/api/settings')).body).toEqual({ organizationName: 'Example Ltd' });
  });

  it('for archived people runs from the day of archiving, to the day', async () => {
    for (const p of [worker, boss]) await admin.api('POST', `/api/employees/${p.id}/archive`);
    await w.db.query("UPDATE employees SET archived_at = '2024-12-27T12:00:00Z' WHERE id = $1", [worker.id]);
    await w.db.query("UPDATE employees SET archived_at = '2024-12-28T12:00:00Z' WHERE id = $1", [boss.id]);
    await absence(admin, '2027-02-01');
    expect(await preview({ archivedYears: 2 })).toEqual({ people: 1, absences: 0, auditEntries: 0 });
    expect(await count('employees')).toBe(3);
    await save({ archivedYears: 2 });
    expect((await clean()).people).toBe(1);
    expect(await count('employees', `id = ${worker.id}`)).toBe(0);
    expect(await count('users', `id = ${worker.userId}`)).toBe(0);
    expect((await admin.api('GET', '/api/audit')).body.items[0]).toMatchObject({ action: 'employee.delete', automatic: true, actorName: null });
    expect((await clean()).people).toBe(0);
  });

  it('for absences keeps every balance the same', async () => {
    await grant(worker, 30, 'Old');
    const old = await absence(worker, '2026-02-02', '2026-02-06');
    const oldCancelled = await absence(worker, '2026-02-09');
    await admin.api('POST', `/api/absences/${oldCancelled}/cancel`, { version: 1, reason: 'x' });
    await absence(worker, '2027-02-01');
    await w.db.query("UPDATE balance_entries SET created_at = '2023-01-01'");
    await grant(worker, 2.5, 'New');
    await w.db.query("UPDATE absences SET start_date = '2023-02-06', end_date = '2023-02-10' WHERE id = $1", [old]);
    await w.db.query("UPDATE absences SET start_date = '2023-02-13', end_date = '2023-02-13' WHERE id = $1", [oldCancelled]);
    expect((await balance(worker)).left).toBe(26.5);
    expect(await preview({ absenceYears: 3 })).toMatchObject({ absences: 2 });
    await save({ absenceYears: 3 });
    expect(await clean()).toMatchObject({ absences: 2 });
    const after = await balance(worker);
    expect(after.left).toBe(26.5);
    // The absence of next year was approved long ago, but its entry stays as long as the absence does.
    expect(after.entries.map((e: { days: number; carried: boolean }) => [e.days, e.carried])).toEqual([[25, true], [2.5, false], [-1, false]]);

    // The next run changes nothing, and a later one adds to the same sum.
    const id = after.entries[0].id;
    await clean();
    expect((await balance(worker)).entries[0].id).toBe(id);
    w.clock.now = new Date('2030-06-01T10:00:00Z');
    await clean();
    const { rows } = await w.db.query('SELECT days, carried FROM balance_entries');
    expect(rows).toEqual([{ days: 26.5, carried: true }]);
  });

  it('for the audit log never touches the entries of the last eleven months', async () => {
    await w.db.query("INSERT INTO audit_log (at, action, entity) VALUES ('2020-01-01', 'old', 'user'), ('2026-06-01', 'newer', 'user')");
    await save({ auditYears: 1 });
    expect(await clean()).toMatchObject({ auditEntries: 1 });
    expect(await count('audit_log', "action = 'old'")).toBe(0);
    expect(await count('audit_log', "action = 'newer'")).toBe(1);
    expect((await admin.api('GET', '/api/audit')).body.items[0]).toMatchObject({ action: 'retention.delete', fields: ['auditYears'], automatic: true });
    await w.db.query("INSERT INTO audit_log (at, action, entity) VALUES (now() - interval '10 months', 'recent', 'user')");
    for (const sql of ["DELETE FROM audit_log WHERE action = 'recent'", 'DELETE FROM audit_log', "UPDATE audit_log SET action = 'x'", 'TRUNCATE audit_log'])
      await expect(w.db.query(sql), sql).rejects.toThrow('cannot be changed');
  });

  it('counts whole years, also from a leap day', () => {
    expect(yearsBefore('2028-02-29', 1)).toBe('2027-03-01');
    expect(yearsBefore('2028-02-29', 4)).toBe('2024-02-29');
    expect(yearsBefore('2026-12-28', 10)).toBe('2016-12-28');
  });
});
