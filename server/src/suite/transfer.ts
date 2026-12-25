// Moving everything of the organisation to another installation: one document with the people, their records, the
// settings and the audit log. Passwords, sessions, single sign-on subjects, roles and example data are never in it.
import { z } from 'zod';
import { audit } from '../audit.ts';
import { isEmail } from '../auth/link.ts';
import type { SessionUser } from '../auth/sessions.ts';
import { APP_ID } from '../config.ts';
import { violatedConstraint, type Queryable } from '../db/database.ts';
import type { AppContext } from '../http.ts';
import { getRetention, saveRetention } from '../services/retention.ts';
import { getSettings, saveSettings } from '../settings.ts';
import { retentionBody } from '../validation.ts';
import { VERSION } from '../version.ts';
import { demoState, lockDemo, removeDemo } from './demo.ts';

export const FORMAT = `${APP_ID}-suite-export`;
export const FORMAT_VERSION = 1;
/** The contract asks for 60 MB at least. */
export const IMPORT_BODY_LIMIT = 64 * 1024 * 1024;

const LAST_IMPORT = 'suite.lastImport';
/** What the administrators of this installation have done with the export itself stays here. */
const OWN_ACTIONS = 'suite.%';

const id = z.int().positive().max(1e15);
const ref = z.string().min(1).max(40);
const text = (max: number, min = 0) => z.string().min(min).max(max).refine((s) => !s.includes('\u0000'), 'NUL');
const date = z.iso.date();
const time = z.iso.datetime().transform((s) => new Date(s).toISOString());
const row = z.strictObject;

const documentSchema = row({
  contract: z.literal(1),
  app: z.literal(APP_ID),
  format: z.literal(FORMAT),
  formatVersion: z.literal(1),
  appVersion: z.string().max(40),
  exportedAt: time,
  users: z.array(row({ ref, email: z.string().max(254).toLowerCase().refine(isEmail), name: text(120, 1), active: z.boolean(), prefs: row({ locale: z.enum(['fi', 'en']) }) })),
  data: row({
    settings: row({ organizationName: text(120), retention: retentionBody }),
    teams: z.array(row({ id, name: text(80, 1), createdAt: time })),
    absenceTypes: z.array(row({ id, nameFi: text(60, 1), nameEn: text(60, 1), active: z.boolean(), balanceWeekdays: z.array(z.int().min(1).max(7)), createdAt: time })),
    employees: z.array(
      row({
        id,
        user: ref.nullable(),
        name: text(120, 1),
        employeeNumber: text(30, 1).nullable(),
        jobTitle: text(120),
        workEmail: text(254),
        workPhone: text(40),
        teamId: id.nullable(),
        supervisorId: id.nullable(),
        archivedAt: time.nullable(),
        version: z.int().positive().max(2 ** 31 - 2),
        createdAt: time,
        updatedAt: time,
      }),
    ),
    employments: z.array(
      row({
        id,
        employeeId: id,
        kind: z.enum(['permanent', 'fixed_term', 'on_call', 'trainee']),
        startDate: date,
        endDate: date.nullable(),
        weeklyHours: z.number().positive().max(80).nullable(),
        createdAt: time,
        updatedAt: time,
      }),
    ),
    absences: z.array(
      row({
        id,
        employeeId: id,
        typeId: id,
        startDate: date,
        endDate: date,
        note: text(500),
        reason: text(500),
        status: z.enum(['pending', 'approved', 'rejected', 'cancelled']),
        decidedBy: ref.nullable(),
        decidedAt: time.nullable(),
        version: z.int().positive().max(2 ** 31 - 2),
        createdAt: time,
      }),
    ),
    balanceEntries: z.array(
      row({
        id,
        employeeId: id,
        typeId: id,
        days: z.number().min(-99_999).max(99_999).multipleOf(0.1),
        absenceId: id.nullable(),
        note: text(200),
        carried: z.boolean(),
        createdBy: ref.nullable(),
        createdAt: time,
      }),
    ),
    // `actor` is null for the application itself. A `ref` that is not in `users` is an account that has been deleted.
    audit: z.array(
      row({
        at: time,
        actor: ref.nullable(),
        action: text(60, 1),
        entity: text(40, 1),
        entityId: id.nullable(),
        user: ref.nullable(),
        fields: z.array(text(60, 1)).max(50),
        detail: text(200),
      }),
    ),
  }),
  counts: z.record(z.string().max(40), z.int().nonnegative()),
});
export type SuiteDocument = z.output<typeof documentSchema>;
type Data = SuiteDocument['data'];

export const importBody = z.object({
  contract: z.literal(1),
  exportId: z.string().regex(/^[\w.:-]{1,100}$/),
  document: z.unknown(),
  // Accepted and not used: no address of another application of the suite is stored here.
  urlRewrites: z.array(z.strictObject({ from: z.string().max(2000), to: z.string().max(2000) })).max(200).default([]),
});

const counts = (d: Data) => ({
  teams: d.teams.length,
  absenceTypes: d.absenceTypes.length,
  employees: d.employees.length,
  employments: d.employments.length,
  absences: d.absences.length,
  balanceEntries: d.balanceEntries.length,
});

export function exportDocument(ctx: AppContext, viewer: SessionUser): Promise<SuiteDocument> {
  return ctx.db.transaction(async (tx) => {
    // Every query below sees the same moment.
    await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const all = async <R extends object>(sql: string, values: unknown[] = []) => (await tx.query<R>(sql, values)).rows;

    // In the order of the addresses, so that the same people get the same refs in every installation.
    const accounts = await all<{ id: number; email: string; name: string; disabled: boolean; locale: 'fi' | 'en' }>(
      'SELECT id, email, name, disabled, locale FROM users ORDER BY email COLLATE "C"',
    );
    const refs = new Map(accounts.map((u, i) => [u.id, `u${i + 1}`]));
    let deleted = 0;
    /** The ref of an account. The audit log can have one that no longer exists. */
    const refOf = (userId: number | null) => {
      if (userId === null) return null;
      if (!refs.has(userId)) refs.set(userId, `deleted${++deleted}`);
      return refs.get(userId)!;
    };

    type Row<K extends keyof Data> = Data[K] extends (infer R)[] ? R : never;
    const employees = await all<Omit<Row<'employees'>, 'user'> & { user: number | null }>(
      `SELECT e.id, e.user_id AS "user", e.name, e.employee_number AS "employeeNumber", e.job_title AS "jobTitle", e.work_email AS "workEmail",
              e.work_phone AS "workPhone", t.id AS "teamId", s.id AS "supervisorId", e.archived_at AS "archivedAt", e.version,
              e.created_at AS "createdAt", e.updated_at AS "updatedAt"
         FROM employees e
         LEFT JOIN teams t ON t.id = e.team_id AND NOT t.demo
         LEFT JOIN employees s ON s.id = e.supervisor_id AND NOT s.demo
        WHERE NOT e.demo ORDER BY e.id`,
    );
    const absences = await all<Omit<Row<'absences'>, 'decidedBy'> & { decidedBy: number | null }>(
      `SELECT a.id, a.employee_id AS "employeeId", a.type_id AS "typeId", a.start_date AS "startDate", a.end_date AS "endDate", a.note, a.reason, a.status,
              a.decided_by AS "decidedBy", a.decided_at AS "decidedAt", a.version, a.created_at AS "createdAt"
         FROM absences a JOIN employees e ON e.id = a.employee_id AND NOT e.demo ORDER BY a.id`,
    );
    const balanceEntries = await all<Omit<Row<'balanceEntries'>, 'createdBy'> & { createdBy: number | null }>(
      `SELECT b.id, b.employee_id AS "employeeId", b.type_id AS "typeId", b.days, b.absence_id AS "absenceId", b.note, b.carried,
              b.created_by AS "createdBy", b.created_at AS "createdAt"
         FROM balance_entries b JOIN employees e ON e.id = b.employee_id AND NOT e.demo ORDER BY b.id`,
    );
    const log = await all<Omit<Row<'audit'>, 'actor' | 'user'> & { actor: number | null }>(
      `SELECT at, actor_id AS actor, action, entity, entity_id AS "entityId", fields, detail FROM audit_log WHERE action NOT LIKE $1 ORDER BY id`,
      [OWN_ACTIONS],
    );
    const data = {
      settings: { ...(await getSettings(tx)), retention: await getRetention(tx) },
      teams: await all<Row<'teams'>>('SELECT id, name, created_at AS "createdAt" FROM teams WHERE NOT demo ORDER BY id'),
      absenceTypes: await all<Row<'absenceTypes'>>(
        'SELECT id, name_fi AS "nameFi", name_en AS "nameEn", active, balance_weekdays AS "balanceWeekdays", created_at AS "createdAt" FROM absence_types ORDER BY id',
      ),
      employees: employees.map((e) => ({ ...e, user: refOf(e.user) })),
      employments: await all<Row<'employments'>>(
        `SELECT m.id, m.employee_id AS "employeeId", m.kind, m.start_date AS "startDate", m.end_date AS "endDate", m.weekly_hours AS "weeklyHours",
                m.created_at AS "createdAt", m.updated_at AS "updatedAt"
           FROM employments m JOIN employees e ON e.id = m.employee_id AND NOT e.demo ORDER BY m.id`,
      ),
      absences: absences.map((a) => ({ ...a, decidedBy: refOf(a.decidedBy) })),
      balanceEntries: balanceEntries.map((b) => ({ ...b, createdBy: refOf(b.createdBy) })),
      audit: log.map((l) => {
        const about = l.entity === 'user';
        return { ...l, actor: refOf(l.actor), entityId: about ? null : l.entityId, user: about ? refOf(l.entityId) : null };
      }),
    };
    await audit(tx, ctx.now(), { actorId: viewer.userId, action: 'suite.export', entity: 'export' });
    // The driver gives times as Date, and the document has them as text.
    return JSON.parse(
      JSON.stringify({
        contract: 1,
        app: APP_ID,
        format: FORMAT,
        formatVersion: FORMAT_VERSION,
        appVersion: VERSION,
        exportedAt: ctx.now(),
        users: accounts.map((u) => ({ ref: refs.get(u.id), email: u.email, name: u.name, active: !u.disabled, prefs: { locale: u.locale } })),
        data,
        counts: counts(data),
      }),
    ) as SuiteDocument;
  });
}

/** Own records that stand in the way of an import. The types of absence and the settings are replaced. */
async function blocking(db: Queryable): Promise<Record<string, number>> {
  const { rows } = await db.query<{ teams: number; employees: number }>(
    'SELECT (SELECT count(*) FROM teams WHERE NOT demo) AS teams, (SELECT count(*) FROM employees WHERE NOT demo) AS employees',
  );
  return Object.fromEntries(Object.entries(rows[0]!).filter(([, n]) => n > 0));
}

export async function importStatus(db: Queryable): Promise<object> {
  const own = await blocking(db);
  const { rows } = await db.query<{ value: string }>('SELECT value FROM settings WHERE key = $1', [LAST_IMPORT]);
  return {
    contract: 1,
    app: APP_ID,
    empty: Object.keys(own).length === 0,
    blocking: own,
    demo: (await demoState(db)).present,
    accepts: [{ format: FORMAT, formatVersions: [FORMAT_VERSION] }],
    importedFrom: rows[0]?.value ?? null,
  };
}

/** An import that cannot be done. Nothing has changed. */
export class ImportRefused extends Error {
  readonly status: number;
  readonly body: object;

  constructor(status: number, body: { error: string; message: string; detail?: string; blocking?: object }) {
    super(body.error);
    this.status = status;
    this.body = body;
  }
}
const invalid = (detail: string) => new ImportRefused(400, { error: 'invalid_document', message: 'The document is not valid', detail });

/** The document, when it is one that the pages of the application could have made. The database checks the rest. */
function checkDocument(raw: unknown): SuiteDocument {
  const head = z.looseObject({ format: z.string(), formatVersion: z.int() }).safeParse(raw);
  if (!head.success) throw invalid('format and formatVersion are required');
  if (head.data.format !== FORMAT || head.data.formatVersion > FORMAT_VERSION) {
    throw new ImportRefused(400, { error: 'unsupported_format', message: 'The format or its version is not supported' });
  }
  const parsed = documentSchema.safeParse(raw);
  if (!parsed.success) {
    // Without the value, which can be personal data.
    const issue = parsed.error.issues[0]!;
    throw invalid(`${issue.path.join('.')}: ${issue.code}`);
  }
  const { users, data } = parsed.data;

  const known = new Set(users.map((u) => u.ref));
  if (known.size !== users.length) throw invalid('users: the same ref twice');
  if (new Set(users.map((u) => u.email)).size !== users.length) throw invalid('users: the same email twice');
  for (const [name, refs] of [
    ['employees.user', data.employees.map((e) => e.user)],
    ['absences.decidedBy', data.absences.map((a) => a.decidedBy)],
    ['balanceEntries.createdBy', data.balanceEntries.map((b) => b.createdBy)],
  ] as const) {
    if (refs.some((r) => r !== null && !known.has(r))) throw invalid(`${name}: unknown ref`);
  }

  const supervisor = new Map(data.employees.map((e) => [e.id, e.supervisorId]));
  const checked = new Set<number>();
  for (const start of supervisor.keys()) {
    const path = new Set<number>();
    for (let at: number | null | undefined = start; at && !checked.has(at); at = supervisor.get(at)) {
      if (path.has(at)) throw invalid('employees.supervisorId: a circle');
      path.add(at);
    }
    for (const seen of path) checked.add(seen);
  }

  const absences = new Map(data.absences.map((a) => [a.id, a]));
  for (const b of data.balanceEntries) {
    const absence = b.absenceId === null ? null : absences.get(b.absenceId);
    if (absence === undefined || (absence && absence.employeeId !== b.employeeId)) throw invalid('balanceEntries.absenceId: not an absence of the person');
  }
  return parsed.data;
}

export async function importDocument(ctx: AppContext, viewer: SessionUser, body: z.output<typeof importBody>): Promise<object> {
  const { users, data } = checkDocument(body.document);
  const now = ctx.now();
  try {
    return await ctx.db.transaction(async (tx) => {
      await lockDemo(tx);
      await tx.query('LOCK TABLE teams, employees, absence_types, users IN SHARE ROW EXCLUSIVE MODE');
      const own = await blocking(tx);
      if (Object.keys(own).length > 0) throw new ImportRefused(409, { error: 'not_empty', message: 'The application has data already', blocking: own });
      await removeDemo(tx, now);

      const userIds = new Map<string, number>();
      const result = { matched: 0, created: 0 };
      for (const u of users) {
        const existing = (await tx.query<{ id: number }>('SELECT id FROM users WHERE email = $1', [u.email])).rows[0];
        result[existing ? 'matched' : 'created']++;
        const created = async () =>
          (
            await tx.query<{ id: number }>(
              "INSERT INTO users (email, name, role, locale, disabled, created_at, updated_at) VALUES ($1, $2, 'employee', $3, $4, $5, $5) RETURNING id",
              [u.email, u.name, u.prefs.locale, !u.active, now],
            )
          ).rows[0]!.id;
        userIds.set(u.ref, existing?.id ?? (await created()));
      }
      // A deleted account gets a number of its own, so that the log does not give its events to anyone else.
      for (const deleted of new Set(data.audit.flatMap((l) => [l.actor, l.user]))) {
        if (deleted === null || userIds.has(deleted)) continue;
        userIds.set(deleted, (await tx.query<{ id: number }>("SELECT nextval(pg_get_serial_sequence('users', 'id')) AS id")).rows[0]!.id);
      }
      const userId = (r: string | null) => (r === null ? null : userIds.get(r)!);

      /** One statement for a table, so that rows can refer to rows after them. */
      const insert = (table: string, columns: Record<string, string>, rows: object[]) => {
        const names = Object.keys(columns).join(', ');
        const types = Object.entries(columns).map(([name, type]) => `${name} ${type}`).join(', ');
        return tx.query(`INSERT INTO ${table} (${names}) OVERRIDING SYSTEM VALUE SELECT ${names} FROM jsonb_to_recordset($1::jsonb) AS r (${types})`, [JSON.stringify(rows)]);
      };
      const times = { created_at: 'timestamptz', updated_at: 'timestamptz' };

      await tx.query('DELETE FROM absence_types');
      await insert('absence_types', { id: 'bigint', name_fi: 'text', name_en: 'text', active: 'boolean', balance_weekdays: 'smallint[]', created_at: 'timestamptz' },
        data.absenceTypes.map((t) => ({ id: t.id, name_fi: t.nameFi, name_en: t.nameEn, active: t.active, balance_weekdays: t.balanceWeekdays, created_at: t.createdAt })));
      await insert('teams', { id: 'bigint', name: 'text', created_at: 'timestamptz' }, data.teams.map((t) => ({ id: t.id, name: t.name, created_at: t.createdAt })));
      await insert(
        'employees',
        { id: 'bigint', user_id: 'bigint', name: 'text', employee_number: 'text', job_title: 'text', work_email: 'text', work_phone: 'text', team_id: 'bigint', supervisor_id: 'bigint', archived_at: 'timestamptz', version: 'integer', ...times },
        data.employees.map((e) => ({
          id: e.id,
          user_id: userId(e.user),
          name: e.name,
          employee_number: e.employeeNumber,
          job_title: e.jobTitle,
          work_email: e.workEmail,
          work_phone: e.workPhone,
          team_id: e.teamId,
          supervisor_id: e.supervisorId,
          archived_at: e.archivedAt,
          version: e.version,
          created_at: e.createdAt,
          updated_at: e.updatedAt,
        })),
      );
      await insert(
        'employments',
        { id: 'bigint', employee_id: 'bigint', kind: 'text', start_date: 'date', end_date: 'date', weekly_hours: 'numeric', ...times },
        data.employments.map((m) => ({ id: m.id, employee_id: m.employeeId, kind: m.kind, start_date: m.startDate, end_date: m.endDate, weekly_hours: m.weeklyHours, created_at: m.createdAt, updated_at: m.updatedAt })),
      );
      await insert(
        'absences',
        { id: 'bigint', employee_id: 'bigint', type_id: 'bigint', start_date: 'date', end_date: 'date', note: 'text', reason: 'text', status: 'text', decided_by: 'bigint', decided_at: 'timestamptz', version: 'integer', created_at: 'timestamptz' },
        data.absences.map((a) => ({
          id: a.id,
          employee_id: a.employeeId,
          type_id: a.typeId,
          start_date: a.startDate,
          end_date: a.endDate,
          note: a.note,
          reason: a.reason,
          status: a.status,
          decided_by: userId(a.decidedBy),
          decided_at: a.decidedAt,
          version: a.version,
          created_at: a.createdAt,
        })),
      );
      await insert(
        'balance_entries',
        { id: 'bigint', employee_id: 'bigint', type_id: 'bigint', days: 'numeric', absence_id: 'bigint', note: 'text', carried: 'boolean', created_by: 'bigint', created_at: 'timestamptz' },
        data.balanceEntries.map((b) => ({
          id: b.id,
          employee_id: b.employeeId,
          type_id: b.typeId,
          days: b.days,
          absence_id: b.absenceId,
          note: b.note,
          carried: b.carried,
          created_by: userId(b.createdBy),
          created_at: b.createdAt,
        })),
      );
      // The log has numbers of its own here, in the same order.
      await tx.query(
        `INSERT INTO audit_log (at, actor_id, action, entity, entity_id, fields, detail)
         SELECT at, actor_id, action, entity, entity_id, fields, detail
           FROM jsonb_to_recordset($1::jsonb) AS r (n integer, at timestamptz, actor_id bigint, action text, entity text, entity_id bigint, fields text[], detail text) ORDER BY n`,
        [JSON.stringify(data.audit.map((l, n) => ({ n, at: l.at, actor_id: userId(l.actor), action: l.action, entity: l.entity, entity_id: l.user ? userId(l.user) : l.entityId, fields: l.fields, detail: l.detail })))],
      );

      // New records continue after the numbers in use, also after those that only the log still has.
      for (const [table, entity] of [
        ['teams', 'team'],
        ['absence_types', 'absence_type'],
        ['employees', 'employee'],
        ['employments', 'employment'],
        ['absences', 'absence'],
        ['balance_entries', 'balance'],
      ] as const) {
        await tx.query(
          `SELECT setval(pg_get_serial_sequence('${table}', 'id'),
                         GREATEST(nextval(pg_get_serial_sequence('${table}', 'id')), (SELECT max(id) FROM ${table}), (SELECT max(entity_id) FROM audit_log WHERE entity = $1)))`,
          [entity],
        );
      }

      await saveSettings(tx, { organizationName: data.settings.organizationName });
      await saveRetention(tx, data.settings.retention);
      await tx.query('INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value', [LAST_IMPORT, body.exportId]);
      await audit(tx, now, { actorId: viewer.userId, action: 'suite.import', entity: 'export' });
      return { contract: 1, app: APP_ID, imported: counts(data), users: result };
    });
  } catch (err) {
    const constraint = violatedConstraint(err);
    if (constraint !== null) throw invalid(`refused by ${constraint}`);
    throw err;
  }
}
