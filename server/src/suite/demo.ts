// Example data that the suite's administrator adds and removes: a team of invented people without accounts, so nobody
// signs in as them. Teams and people are marked, and the rest is found through them. A real supervisor gets the team, so
// that they too have a request to decide.
import { addDays, countWeekdays } from '../dates.ts';
import type { Queryable } from '../db/database.ts';
import type { Lang } from '../auth/sso-messages.ts';

/** Serialises adding, removing and importing. */
const DEMO_LOCK = 4_215_084;
export const lockDemo = (tx: Queryable) => tx.query('SELECT pg_advisory_xact_lock($1)', [DEMO_LOCK]);

const TEXT = {
  fi: { team: 'Esimerkkitiimi', lead: 'Tiimin vetäjä', worker: 'Asiantuntija', trainee: 'Harjoittelija', leave: 'Esimerkki' },
  en: { team: 'Example team', lead: 'Team lead', worker: 'Specialist', trainee: 'Trainee', leave: 'Example' },
};

export interface DemoState {
  present: boolean;
  items: number;
}

export async function demoState(db: Queryable): Promise<DemoState> {
  const { rows } = await db.query<{ items: number }>(
    `WITH people AS (SELECT id FROM employees WHERE demo)
     SELECT (SELECT count(*) FROM teams WHERE demo) + (SELECT count(*) FROM people)
          + (SELECT count(*) FROM employments WHERE employee_id IN (SELECT id FROM people))
          + (SELECT count(*) FROM absences WHERE employee_id IN (SELECT id FROM people))
          + (SELECT count(*) FROM balance_entries WHERE employee_id IN (SELECT id FROM people)) AS items`,
  );
  return { present: rows[0]!.items > 0, items: rows[0]!.items };
}

/** Removes the marked rows. Real people of an example team or supervisor are kept without it. */
export async function removeDemo(tx: Queryable, now: Date): Promise<void> {
  await tx.query(
    `UPDATE employees SET version = version + 1, updated_at = $1,
            team_id = CASE WHEN team_id IN (SELECT id FROM teams WHERE demo) THEN NULL ELSE team_id END,
            supervisor_id = CASE WHEN supervisor_id IN (SELECT id FROM employees WHERE demo) THEN NULL ELSE supervisor_id END
      WHERE NOT demo AND (team_id IN (SELECT id FROM teams WHERE demo) OR supervisor_id IN (SELECT id FROM employees WHERE demo))`,
    [now],
  );
  await tx.query('DELETE FROM employees WHERE demo');
  await tx.query('DELETE FROM teams WHERE demo');
}

/** Adds the set in the place of an earlier one, with days counted from `today`. */
export async function addDemo(tx: Queryable, lang: Lang, today: string, now: Date): Promise<void> {
  await removeDemo(tx, now);
  const t = TEXT[lang];
  const insert = async (sql: string, values: unknown[]) => (await tx.query<{ id: number }>(`${sql} RETURNING id`, values)).rows[0]!.id;

  // A real team can have the same name.
  const { rows: teams } = await tx.query<{ name: string }>('SELECT lower(name) AS name FROM teams');
  let name = t.team;
  for (let n = 2; teams.some((team) => team.name === name.toLowerCase()); n++) name = `${t.team} ${n}`;
  const teamId = await insert('INSERT INTO teams (name, demo, created_at) VALUES ($1, true, $2)', [name, now]);

  const person = async (fullName: string, title: string, supervisorId: number | null, kind: string, start: string, end: string | null, hours: number) => {
    const id = await insert(
      `INSERT INTO employees (name, job_title, work_email, team_id, supervisor_id, demo, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, true, $6, $6)`,
      [fullName, title, `${fullName.split(' ')[0]!.toLowerCase()}@demo.invalid`, teamId, supervisorId, now],
    );
    await tx.query('INSERT INTO employments (employee_id, kind, start_date, end_date, weekly_hours, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)', [
      id,
      kind,
      start,
      end,
      hours,
      now,
    ]);
    return id;
  };
  const { rows: real } = await tx.query<{ id: number }>(
    `SELECT e.id FROM employees e JOIN users u ON u.id = e.user_id
      WHERE u.role = 'supervisor' AND NOT u.disabled AND e.archived_at IS NULL AND NOT e.demo ORDER BY e.id LIMIT 1`,
  );
  const supervisor = real[0]?.id ?? null;
  const lead = await person('Iiris Esimerkki', t.lead, supervisor, 'permanent', addDays(today, -1400), null, 37.5);
  const first = await person('Oskari Esimerkki', t.worker, supervisor ?? lead, 'permanent', addDays(today, -500), null, 37.5);
  const second = await person('Kerttu Esimerkki', t.trainee, supervisor ?? lead, 'trainee', addDays(today, -70), addDays(today, 20), 30);

  // The organisation's own types: another one would show in everyone's choices.
  const { rows: types } = await tx.query<{ id: number; weekdays: number[] }>('SELECT id, balance_weekdays AS weekdays FROM absence_types WHERE active ORDER BY id');
  const type = types.find((x) => x.weekdays.length > 0) ?? types[0];
  if (!type) return;
  const absence = async (employeeId: number, from: number, to: number, approved: boolean) => {
    const [start, end] = [addDays(today, from), addDays(today, to)];
    const id = await insert('INSERT INTO absences (employee_id, type_id, start_date, end_date, status, decided_at, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
      employeeId,
      type.id,
      start,
      end,
      approved ? 'approved' : 'pending',
      approved ? now : null,
      now,
    ]);
    const used = approved ? countWeekdays(start, end, type.weekdays) : 0;
    if (used > 0) await tx.query('INSERT INTO balance_entries (employee_id, type_id, days, absence_id, created_at) VALUES ($1, $2, $3, $4, $5)', [employeeId, type.id, -used, id, now]);
  };
  if (type.weekdays.length > 0) {
    for (const id of [lead, first]) await tx.query('INSERT INTO balance_entries (employee_id, type_id, days, note, created_at) VALUES ($1, $2, 30, $3, $4)', [id, type.id, t.leave, now]);
  }
  await absence(first, -1, 3, true);
  await absence(lead, 10, 16, true);
  await absence(second, 6, 6, false);
}
