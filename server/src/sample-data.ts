import { hashPassword } from './auth/password.ts';
import { addDays, todayIn } from './dates.ts';
import type { Db } from './db/database.ts';
import { useBalance } from './services/balances.ts';
import { saveSettings } from './settings.ts';

/** Public, so never for real use. */
export const SAMPLE_PASSWORD = 'sample-password';

type Text = Record<'fi' | 'en', string>;
type Person = [name: string, title: Text, team: Text | null, supervisor: number | null, role: string | null, kind: string, months: number, hours: number | null];

const OFFICE: Text = { fi: 'Hallinto', en: 'Management' };
const INSTALLATION: Text = { fi: 'Asennus', en: 'Installation' };
const SALES: Text = { fi: 'Myynti', en: 'Sales' };
const INSTALLER: Text = { fi: 'Asentaja', en: 'Installer' };

/** Invented people of an invented company. `supervisor` is the row of the list, counted from 0. */
const PEOPLE: Person[] = [
  ['Aino Esimerkki', { fi: 'Toimitusjohtaja', en: 'Managing director' }, OFFICE, null, 'admin', 'permanent', 96, 37.5],
  ['Eero Malli', { fi: 'Työnjohtaja', en: 'Foreperson' }, INSTALLATION, 0, 'supervisor', 'permanent', 70, 40],
  ['Helmi Kokeilu', INSTALLER, INSTALLATION, 1, 'employee', 'permanent', 31, 40],
  ['Onni Näyte', INSTALLER, INSTALLATION, 1, 'employee', 'fixed_term', 5, 40],
  ['Venla Harjoitus', { fi: 'Harjoittelija', en: 'Trainee' }, INSTALLATION, 1, null, 'trainee', 1, 30],
  ['Leo Testinen', { fi: 'Myyntipäällikkö', en: 'Sales manager' }, SALES, 0, 'supervisor', 'permanent', 44, 37.5],
  ['Sofia Demola', { fi: 'Asiakaspalvelija', en: 'Customer service' }, SALES, 5, 'employee', 'permanent', 20, 25],
  ['Väinö Keksitty', { fi: 'Varastotyöntekijä', en: 'Warehouse worker' }, null, 0, null, 'on_call', 9, null],
];

const emailOf = (name: string) =>
  `${name.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').split(' ')[0]}@example.com`;

/** `months` before or after a date, on the first day of the month. */
function monthsFrom(date: string, months: number): string {
  const d = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + months);
  return d.toISOString().slice(0, 10);
}

/** Adds a fictitious company, but only to a database without accounts and people. Tells whether it did. */
export async function addSampleData(db: Db, now: Date, timeZone: string, locale: 'fi' | 'en'): Promise<boolean> {
  const hash = await hashPassword(SAMPLE_PASSWORD);
  const today = todayIn(timeZone, now);
  return db.transaction(async (tx) => {
    await tx.query('LOCK TABLE users, employees, teams IN EXCLUSIVE MODE');
    const { rows } = await tx.query('SELECT 1 FROM users UNION ALL SELECT 1 FROM employees UNION ALL SELECT 1 FROM teams LIMIT 1');
    if (rows.length > 0) return false;

    const insert = async (sql: string, values: unknown[]) => (await tx.query<{ id: number }>(`${sql} RETURNING id`, values)).rows[0]!.id;
    await saveSettings(tx, { organizationName: locale === 'fi' ? 'Esimerkkiasennus Oy' : 'Example Installations Ltd' });
    const teams = new Map<string, number>();
    const ids: number[] = [];
    for (const [i, [name, title, teamName, supervisor, role, kind, months, hours]] of PEOPLE.entries()) {
      const team = teamName?.[locale];
      if (team && !teams.has(team)) teams.set(team, await insert('INSERT INTO teams (name, created_at) VALUES ($1, $2)', [team, now]));
      const userId = role
        ? await insert(
            'INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)',
            [emailOf(name), name, hash, role, locale, now],
          )
        : null;
      const id = await insert(
        `INSERT INTO employees (name, employee_number, job_title, work_email, work_phone, team_id, supervisor_id, user_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
        [
          name,
          String(1001 + i),
          title[locale],
          emailOf(name),
          `050 555 01${String(10 + i)}`,
          team ? teams.get(team) : null,
          supervisor === null ? null : ids[supervisor],
          userId,
          now,
        ],
      );
      ids.push(id);
      const end = kind === 'fixed_term' ? monthsFrom(today, 7) : kind === 'trainee' ? monthsFrom(today, 3) : null;
      await tx.query(
        'INSERT INTO employments (employee_id, kind, start_date, end_date, weekly_hours, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)',
        [id, kind, monthsFrom(today, -months), end, hours, now],
      );
    }

    // Absences around today, so that the calendar and the approvals have something to show.
    const type = async (name: string) => (await tx.query<{ id: number }>('SELECT id FROM absence_types WHERE name_en = $1', [name])).rows[0]!.id;
    const [annual, other] = [await type('Annual leave'), await type('Other leave')];
    await tx.query("UPDATE absence_types SET balance_weekdays = '{1,2,3,4,5,6}' WHERE id = $1", [annual]);
    const adminId = (await tx.query<{ id: number }>('SELECT user_id AS id FROM employees WHERE id = $1', [ids[0]])).rows[0]!.id;
    for (const [person, days] of [[1, 30], [2, 30], [3, 12.5], [5, 30], [6, 30]] as const) {
      await tx.query('INSERT INTO balance_entries (employee_id, type_id, days, note, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6)', [
        ids[person],
        annual,
        days,
        locale === 'fi' ? 'Lomavuosi' : 'Leave year',
        adminId,
        now,
      ]);
    }
    const add = async (person: number, typeId: number, from: number, to: number, note: string, decidedBy: number | null) => {
      const absence = { employeeId: ids[person]!, typeId, startDate: addDays(today, from), endDate: addDays(today, to) };
      const id = await insert(
        `INSERT INTO absences (employee_id, type_id, start_date, end_date, note, status, decided_by, decided_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, (SELECT user_id FROM employees WHERE id = $7), $8, $9)`,
        [
          absence.employeeId,
          typeId,
          absence.startDate,
          absence.endDate,
          note,
          decidedBy === null ? 'pending' : 'approved',
          decidedBy === null ? null : ids[decidedBy],
          decidedBy === null ? null : now,
          now,
        ],
      );
      if (decidedBy === null) return;
      const decider = (await tx.query<{ id: number }>('SELECT user_id AS id FROM employees WHERE id = $1', [ids[decidedBy]])).rows[0]!.id;
      await useBalance(tx, { ...absence, id }, decider, now);
    };
    await add(2, annual, -2, 4, '', 1);
    await add(6, annual, 3, 9, '', 5);
    await add(1, annual, 6, 12, '', 0);
    await add(3, annual, 7, 11, locale === 'fi' ? 'Matka on jo varattu.' : 'The trip is already booked.', null);
    await add(2, other, 20, 20, '', null);
    return true;
  });
}
