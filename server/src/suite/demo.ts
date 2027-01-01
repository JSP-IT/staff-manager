// Example data that the suite's administrator adds and removes: the invented people of the suite's example company, without
// accounts, so nobody signs in as them. Teams and people are marked, and the rest is found through them. A real supervisor
// gets the first team, so that they too have a request to decide.
import { addDays, countWeekdays } from '../dates.ts';
import type { Queryable } from '../db/database.ts';
import type { Lang } from '../auth/sso-messages.ts';

/** Serialises adding, removing and importing. */
const DEMO_LOCK = 4_215_084;
export const lockDemo = (tx: Queryable) => tx.query('SELECT pg_advisory_xact_lock($1)', [DEMO_LOCK]);

type Text = Record<Lang, string>;
type TeamKey = 'installations' | 'office' | 'sales' | 'warehouse';

/** The example company of the suite: the other apps' example data has the same people. The real supervisor gets the first team. */
const TEAMS: Record<TeamKey, Text> = {
  installations: { fi: 'Asennus', en: 'Installations' },
  office: { fi: 'Toimisto', en: 'Office' },
  sales: { fi: 'Myynti ja asiakaspalvelu', en: 'Sales and customer service' },
  warehouse: { fi: 'Varasto ja kahvila', en: 'Warehouse and café' },
};

interface Person {
  name: string;
  title: Text;
  team: TeamKey;
  /** First day at work: days from today, or working days for those whose onboarding is in Employee Onboarding. */
  start: { days: number } | { workdays: number };
  /** Vacation days given to them, when the organisation keeps balances. */
  balance?: number;
  /** A trainee's last day, in days from today. */
  traineeUntil?: number;
}

/** The first person of a team leads it. */
const PEOPLE: Person[] = [
  { name: 'Mikko Rantanen', title: { fi: 'Tiimin vetäjä', en: 'Team lead' }, team: 'installations', start: { days: -1400 }, balance: 30 },
  { name: 'Oskari Heikkinen', title: { fi: 'Asentaja', en: 'Installer' }, team: 'installations', start: { days: -500 }, balance: 30 },
  { name: 'Kerttu Laakso', title: { fi: 'Harjoittelija', en: 'Trainee' }, team: 'installations', start: { days: -70 }, balance: 5, traineeUntil: 20 },
  { name: 'Maija Virtanen', title: { fi: 'Talouspäällikkö', en: 'Finance manager' }, team: 'office', start: { days: -2600 }, balance: 30 },
  { name: 'Laura Hämäläinen', title: { fi: 'HR-asiantuntija', en: 'HR specialist' }, team: 'office', start: { days: -1500 }, balance: 30 },
  { name: 'Timo Korhonen', title: { fi: 'Toimistopäällikkö', en: 'Office manager' }, team: 'office', start: { days: -1900 }, balance: 30 },
  { name: 'Juha Nieminen', title: { fi: 'Myyntipäällikkö', en: 'Sales manager' }, team: 'sales', start: { days: -2300 }, balance: 30 },
  { name: 'Anna Mäkinen', title: { fi: 'Asiakaspalvelupäällikkö', en: 'Customer service manager' }, team: 'sales', start: { days: -1100 }, balance: 30 },
  { name: 'Noora Salminen', title: { fi: 'Asiakaspalveluasiantuntija', en: 'Customer service specialist' }, team: 'sales', start: { workdays: -95 }, balance: 10 },
  { name: 'Veera Lahtinen', title: { fi: 'Asiakaspalveluasiantuntija', en: 'Customer service specialist' }, team: 'sales', start: { workdays: -3 } },
  { name: 'Emilia Lehtonen', title: { fi: 'Myyntikoordinaattori', en: 'Sales coordinator' }, team: 'sales', start: { workdays: 4 } },
  { name: 'Sanna Koivisto', title: { fi: 'Vuoroesihenkilö', en: 'Shift supervisor' }, team: 'warehouse', start: { days: -900 }, balance: 30 },
  { name: 'Jari Salonen', title: { fi: 'Kuljettaja', en: 'Driver' }, team: 'warehouse', start: { days: -700 }, balance: 30 },
  { name: 'Pekka Heinonen', title: { fi: 'Varastotyöntekijä', en: 'Warehouse operative' }, team: 'warehouse', start: { workdays: -130 }, balance: 12 },
  { name: 'Sofia Salo', title: { fi: 'Varastotyöntekijä', en: 'Warehouse operative' }, team: 'warehouse', start: { days: -400 }, balance: 30 },
  { name: 'Antti Laine', title: { fi: 'Varastotyöntekijä', en: 'Warehouse operative' }, team: 'warehouse', start: { workdays: 0 } },
  // Without an onboarding plan, so that Employee Onboarding has someone to offer.
  { name: 'Helmi Ojala', title: { fi: 'Asentaja', en: 'Installer' }, team: 'installations', start: { workdays: 12 } },
];

const BALANCE_NOTE: Text = { fi: 'Esimerkki', en: 'Example' };

/** "laura.hamalainen@demo.invalid": nobody's address, the same as the person's in the other apps. */
const address = (name: string) => `${name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replaceAll(' ', '.')}@demo.invalid`;

/** The nth working day (Monday to Friday) from `today`; 0 is today. */
function workday(today: string, n: number): string {
  let day = today;
  for (let left = Math.abs(n); left > 0; ) {
    day = addDays(day, Math.sign(n));
    if (countWeekdays(day, day, [1, 2, 3, 4, 5]) > 0) left--;
  }
  return day;
}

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
  const insert = async (sql: string, values: unknown[]) => (await tx.query<{ id: number }>(`${sql} RETURNING id`, values)).rows[0]!.id;

  // A real team can have the same name.
  const { rows: teams } = await tx.query<{ name: string }>('SELECT lower(name) AS name FROM teams');
  const teamIds = new Map<TeamKey, number>();
  for (const [key, text] of Object.entries(TEAMS) as [TeamKey, Text][]) {
    let name = text[lang];
    for (let n = 2; teams.some((team) => team.name === name.toLowerCase()); n++) name = `${text[lang]} ${n}`;
    teamIds.set(key, await insert('INSERT INTO teams (name, demo, created_at) VALUES ($1, true, $2)', [name, now]));
  }

  const { rows: real } = await tx.query<{ id: number }>(
    `SELECT e.id FROM employees e JOIN users u ON u.id = e.user_id
      WHERE u.role = 'supervisor' AND NOT u.disabled AND e.archived_at IS NULL AND NOT e.demo ORDER BY e.id LIMIT 1`,
  );
  const leads = new Map<TeamKey, number>();
  const ids: number[] = [];
  for (const p of PEOPLE) {
    const supervisor = (p.team === 'installations' ? real[0]?.id : undefined) ?? leads.get(p.team) ?? null;
    const id = await insert(
      `INSERT INTO employees (name, job_title, work_email, team_id, supervisor_id, demo, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, true, $6, $6)`,
      [p.name, p.title[lang], address(p.name), teamIds.get(p.team), supervisor, now],
    );
    if (!leads.has(p.team)) leads.set(p.team, id);
    ids.push(id);
    const trainee = p.traineeUntil !== undefined;
    const start = 'days' in p.start ? addDays(today, p.start.days) : workday(today, p.start.workdays);
    await tx.query('INSERT INTO employments (employee_id, kind, start_date, end_date, weekly_hours, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6)', [
      id,
      trainee ? 'trainee' : 'permanent',
      start,
      trainee ? addDays(today, p.traineeUntil!) : null,
      trainee ? 30 : 37.5,
      now,
    ]);
  }
  const [lead, first, second] = ids as [number, number, number];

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
    for (const [i, p] of PEOPLE.entries()) {
      if (p.balance) await tx.query('INSERT INTO balance_entries (employee_id, type_id, days, note, created_at) VALUES ($1, $2, $3, $4, $5)', [ids[i], type.id, p.balance, BALANCE_NOTE[lang], now]);
    }
  }
  // From today, so that the days before it have hours in Timesheet.
  await absence(first, 0, 4, true);
  await absence(lead, 10, 16, true);
  await absence(second, 6, 6, false);
}
