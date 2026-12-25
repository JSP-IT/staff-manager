import { hashPassword } from './auth/password.ts';
import { todayIn } from './dates.ts';
import type { Db } from './db/database.ts';
import { saveSettings } from './settings.ts';

/** Public, so never for real use. */
export const SAMPLE_PASSWORD = 'sample-password';

type Person = [name: string, title: string, team: string | null, supervisor: number | null, role: string | null, kind: string, months: number, hours: number | null];

/** Invented people of an invented company. `supervisor` is the row of the list, counted from 0. */
const PEOPLE: Person[] = [
  ['Aino Esimerkki', 'Toimitusjohtaja', 'Hallinto', null, 'admin', 'permanent', 96, 37.5],
  ['Eero Malli', 'Työnjohtaja', 'Asennus', 0, 'supervisor', 'permanent', 70, 40],
  ['Helmi Kokeilu', 'Asentaja', 'Asennus', 1, 'employee', 'permanent', 31, 40],
  ['Onni Näyte', 'Asentaja', 'Asennus', 1, 'employee', 'fixed_term', 5, 40],
  ['Venla Harjoitus', 'Harjoittelija', 'Asennus', 1, null, 'trainee', 1, 30],
  ['Leo Testinen', 'Myyntipäällikkö', 'Myynti', 0, 'supervisor', 'permanent', 44, 37.5],
  ['Sofia Demola', 'Asiakaspalvelija', 'Myynti', 5, 'employee', 'permanent', 20, 25],
  ['Väinö Keksitty', 'Varastotyöntekijä', null, 0, null, 'on_call', 9, null],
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
export async function addSampleData(db: Db, now: Date, timeZone: string): Promise<boolean> {
  const hash = await hashPassword(SAMPLE_PASSWORD);
  const today = todayIn(timeZone, now);
  return db.transaction(async (tx) => {
    await tx.query('LOCK TABLE users, employees, teams IN EXCLUSIVE MODE');
    const { rows } = await tx.query('SELECT 1 FROM users UNION ALL SELECT 1 FROM employees UNION ALL SELECT 1 FROM teams LIMIT 1');
    if (rows.length > 0) return false;

    const insert = async (sql: string, values: unknown[]) => (await tx.query<{ id: number }>(`${sql} RETURNING id`, values)).rows[0]!.id;
    await saveSettings(tx, { organizationName: 'Esimerkkiasennus Oy' });
    const teams = new Map<string, number>();
    const ids: number[] = [];
    for (const [i, [name, title, team, supervisor, role, kind, months, hours]] of PEOPLE.entries()) {
      if (team && !teams.has(team)) teams.set(team, await insert('INSERT INTO teams (name, created_at) VALUES ($1, $2)', [team, now]));
      const userId = role
        ? await insert(
            "INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES ($1, $2, $3, $4, 'fi', $5, $5)",
            [emailOf(name), name, hash, role, now],
          )
        : null;
      const id = await insert(
        `INSERT INTO employees (name, employee_number, job_title, work_email, work_phone, team_id, supervisor_id, user_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9)`,
        [
          name,
          String(1001 + i),
          title,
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
    return true;
  });
}
