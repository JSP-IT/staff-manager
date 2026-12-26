import { describe, expect, it } from 'vitest';
import type { SuiteDocument } from '../src/suite/transfer.ts';
import type { World } from './helpers.ts';
import { claims, ssoWorld, suite, useProvider } from './sso-helpers.ts';

const provider = useProvider();
const asAdmin = (w: World) => suite(w, provider.get(), claims('admin', 'admin'));

/** An organisation with something in every table, also traces of people and accounts that have been deleted. */
async function organisation() {
  const w = await ssoWorld(provider.get());
  const admin = await w.person('Admin', 'admin');
  const boss = await w.person('Boss', 'supervisor');
  const { body: team } = await admin.api('POST', '/api/teams', { name: 'Team "A"' });
  const worker = await w.person('Worker', 'employee', { supervisorId: boss.id, teamId: team.id });
  const gone = await w.person('Gone', 'employee');
  await worker.api('PATCH', '/api/me', { locale: 'fi' });
  // The last one to be added is the supervisor of the first, so rows refer forwards.
  const director = (await admin.api('POST', '/api/employees', { name: 'Director', employeeNumber: '7', workPhone: '+358 40', teamId: team.id })).body.id;
  await admin.api('PATCH', `/api/employees/${boss.id}`, { version: 1, supervisorId: director });
  await admin.api('POST', `/api/employees/${worker.id}/employments`, { kind: 'fixed_term', startDate: '2026-01-01', endDate: '2027-06-30', weeklyHours: 37.5 });
  await admin.api('PUT', '/api/absence-types/1', { nameFi: 'Loma', nameEn: 'Holiday', active: true, balanceWeekdays: [1, 2, 3, 4, 5] });
  await admin.api('POST', `/api/employees/${worker.id}/balances`, { typeId: 1, days: 12.5, note: 'Leave year' });
  const absence = async (startDate: string) => (await worker.api('POST', `/api/employees/${worker.id}/absences`, { typeId: 1, startDate, endDate: startDate, note: 'Line 1\nLine 2' })).body.id;
  const [approved, refused] = [await absence('2027-01-04'), await absence('2027-01-05')];
  await absence('2027-01-06');
  await boss.api('POST', `/api/absences/${approved}/decision`, { decision: 'approve', version: 1 });
  await boss.api('POST', `/api/absences/${refused}/decision`, { decision: 'reject', reason: 'No', version: 1 });
  await admin.api('POST', `/api/employees/${gone.id}/archive`);
  await admin.api('DELETE', `/api/employees/${gone.id}`);
  const kept = await w.employee('Kept');
  await admin.api('POST', `/api/employees/${kept}/archive`);
  await admin.api('PUT', '/api/settings', { organizationName: 'Example Oy' });
  await admin.api('PUT', '/api/retention', { archivedYears: 2, absenceYears: 10, auditYears: null });
  return { w, admin, worker, gone, asSuite: await asAdmin(w) };
}

const comparable = ({ exportedAt: _at, ...d }: SuiteDocument, log = d.data.audit) => ({ ...d, data: { ...d.data, audit: log } });
const body = (document: unknown, exportId = 'export-1') => ({ contract: 1, exportId, document, urlRewrites: [{ from: 'https://old.example', to: 'https://new.example' }] });

describe('moving to another installation', () => {
  it('brings everything over, and new records work after it', async () => {
    const { w, worker, gone, asSuite } = await organisation();
    // Example data stays behind, also as the team of a real person.
    expect((await asSuite('POST', '/demo')).status).toBe(200);
    await w.db.query('UPDATE employees SET team_id = (SELECT min(id) FROM teams WHERE demo) WHERE id = $1', [worker.id]);
    const first = await asSuite('GET', '/export');
    const document: SuiteDocument = first.body;
    expect(first.status).toBe(200);
    expect(document).toMatchObject({ contract: 1, app: 'staff-manager', format: 'staff-manager-suite-export', formatVersion: 1, counts: { teams: 1, employees: 5, employments: 1, absences: 3, balanceEntries: 2 } });
    expect(document.data.employees.find((e) => e.id === worker.id)).toMatchObject({ teamId: null, user: 'u3' });
    expect(JSON.stringify(document)).not.toMatch(/scrypt|sub-admin|demo\.invalid|suite\.demo/);

    const target = await ssoWorld(provider.get());
    await target.db.query("SELECT nextval(pg_get_serial_sequence('users', 'id')) FROM generate_series(1, 100)");
    const there = await asAdmin(target);
    expect((await there('POST', '/demo')).status).toBe(200);
    expect((await there('GET', '/import')).body).toEqual({
      contract: 1,
      app: 'staff-manager',
      empty: true,
      blocking: {},
      demo: true,
      accepts: [{ format: 'staff-manager-suite-export', formatVersions: [1] }],
      importedFrom: null,
    });
    // The address is the same person, whatever its letter case.
    const upper = { ...document, users: document.users.map((u) => ({ ...u, email: u.email.toUpperCase() })) };
    expect(await there('POST', '/import', body(upper))).toMatchObject({ status: 200, body: { imported: document.counts, users: { matched: 1, created: 2 } } });

    const second: SuiteDocument = (await there('GET', '/export')).body;
    // This installation has its own first event: the administrator's account.
    const [own, ...log] = second.data.audit;
    expect(own).toMatchObject({ action: 'user.create', user: 'u1' });
    expect(comparable(second, log)).toEqual(comparable(document));
    expect((await there('GET', '/import')).body).toMatchObject({ empty: false, blocking: { teams: 1, employees: 5 }, demo: false, importedFrom: 'export-1' });

    // People sign in to their old records, and get their roles from the provider.
    const { rows } = await target.db.query("SELECT role, password_hash, locale FROM users WHERE email = 'worker@example.com'");
    expect(rows).toEqual([{ role: 'employee', password_hash: null, locale: 'fi' }]);
    const workerThere = await suite(target, provider.get(), claims('worker', 'employee'));
    expect((await workerThere('GET', '/summary')).body.items[0]).toMatchObject({ id: 'own_requests', value: 1 });
    // A new person does not get the number of the deleted one, whom the log still has.
    const admin = await target.person('Second', 'admin');
    expect(admin.id).toBeGreaterThan(gone.id);
    const { body: page } = await admin.api('GET', '/api/audit');
    expect(page.items.filter((i: { entity: string; targetName: string | null }) => i.entity === 'user' && i.targetName === null).length).toBeGreaterThan(0);
    expect(page.items.find((i: { action: string }) => i.action === 'employee.delete')).toMatchObject({ actorName: 'admin Test', targetName: null, entityId: gone.id });
    expect((await admin.api('POST', '/api/teams', { name: 'New' })).status).toBe(201);
  });

  it('only goes into an empty application', async () => {
    const { asSuite } = await organisation();
    const { body: document } = await asSuite('GET', '/export');
    expect(await asSuite('POST', '/import', body(document))).toMatchObject({ status: 409, body: { error: 'not_empty', blocking: { teams: 1, employees: 5 } } });
  });

  it('changes nothing when anything in the document is wrong', async () => {
    const { asSuite } = await organisation();
    const good: SuiteDocument = (await asSuite('GET', '/export')).body;
    const w = await ssoWorld(provider.get());
    const there = await asAdmin(w);
    expect((await there('POST', '/demo')).status).toBe(200);
    const state = async () => {
      const tables = ['users', 'teams', 'employees', 'employments', 'absences', 'absence_types', 'balance_entries', 'audit_log', 'settings'];
      return Promise.all(tables.map(async (t) => (await w.db.query(`SELECT * FROM ${t} ORDER BY 1`)).rows));
    };
    const before = await state();
    const broken = (change: (d: SuiteDocument) => unknown) => {
      const copy = structuredClone(good);
      change(copy);
      return copy;
    };
    const d = (n: number, s: SuiteDocument) => s.data.employees[n]!;
    const wrong: [unknown, string][] = [
      [broken((x) => Object.assign(x, { formatVersion: 2 })), 'unsupported_format'],
      [broken((x) => Object.assign(x, { format: 'timesheet-suite-export' })), 'unsupported_format'],
      [broken((x) => Object.assign(x, { extra: 1 })), 'invalid_document'],
      [broken((x) => (d(0, x).name = '')), 'invalid_document'],
      [broken((x) => (d(0, x).name = 'a\u0000')), 'invalid_document'],
      [broken((x) => (d(0, x).user = 'nobody')), 'invalid_document'],
      [broken((x) => (d(0, x).teamId = 999)), 'invalid_document'],
      [broken((x) => (d(0, x).id = d(1, x).id)), 'invalid_document'],
      [broken((x) => x.data.employees.push({ ...d(0, x), id: 900, user: null, employeeNumber: d(0, x).employeeNumber })), 'invalid_document'],
      [broken((x) => (d(4, x).supervisorId = 999)), 'invalid_document'],
      [broken((x) => (x.data.employees.find((e) => e.name === 'Director')!.supervisorId = x.data.employees.find((e) => e.name === 'Boss')!.id)), 'invalid_document'],
      [broken((x) => x.data.employments.push({ ...x.data.employments[0]!, id: 900 })), 'invalid_document'],
      [broken((x) => x.data.absences.forEach((a) => Object.assign(a, { startDate: '2027-01-04', endDate: '2027-01-04' }))), 'invalid_document'],
      [broken((x) => (x.data.balanceEntries[1]!.employeeId = d(0, x).id)), 'invalid_document'],
      [broken((x) => (x.users[1]!.email = x.users[0]!.email)), 'invalid_document'],
      [null, 'invalid_document'],
    ];
    for (const [i, [document, error]] of wrong.entries()) {
      const res = await there('POST', '/import', body(document));
      expect([i, res.status, res.body.error]).toEqual([i, 400, error]);
      // The answer does not repeat personal data.
      expect(JSON.stringify(res.body)).not.toMatch(/example\.com|Boss|Worker/);
    }
    expect(await state()).toEqual(before);
    expect((await there('POST', '/import', body(good))).status).toBe(200);
  });

  it('takes a document of 60 megabytes, but the other routes do not take large bodies', async () => {
    const w = await ssoWorld(provider.get());
    const there = await asAdmin(w);
    const filler = 'x'.repeat(60 * 1024 * 1024);
    expect((await there('POST', '/import', { ...body({ format: 'other', formatVersion: 1 }), filler })).body.error).toBe('unsupported_format');
    const token = await provider.get().sign(claims('someone', 'employee'));
    const refused = await w.anonymous('POST', '/api/suite/import', { filler: 'x'.repeat(100_000) }, { authorization: `Bearer ${token}` });
    expect(refused.status).toBe(403);
    expect((await w.anonymous('POST', '/api/auth/login', { filler: 'x'.repeat(100_000) })).body.error).toBe('too_large');
  });
});
