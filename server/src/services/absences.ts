import { audit } from '../audit.ts';
import { addDays, countWeekdays, monthDays } from '../dates.ts';
import { violatedConstraint, type Queryable } from '../db/database.ts';
import { conflict, forbidden, HttpError, notFound } from '../errors.ts';
import type { AppContext } from '../http.ts';
import { absenceActions, absencesVisibleFrom, decidesAbsences, relationTo, seesDaysAway, type AbsenceRecord, type AbsenceStatus, type Relation, type Viewer } from '../policy.ts';
import type { NewAbsence } from '../validation.ts';
import { returnBalance, useBalance } from './balances.ts';
import type { EmployeeService } from './employees.ts';

const SELECT = `
  SELECT a.id, a.employee_id AS "employeeId", a.type_id AS "typeId", a.start_date AS "startDate", a.end_date AS "endDate",
         a.note, a.reason, a.status, u.name AS "decidedByName", a.decided_at AS "decidedAt", a.created_at AS "createdAt", a.version
    FROM absences a LEFT JOIN users u ON u.id = a.decided_by`;

export interface VisibleAbsence extends AbsenceRecord {
  /** What the viewer may do. */
  actions: ('decide' | 'cancel')[];
}

export interface PendingAbsence extends VisibleAbsence {
  employeeName: string;
  supervisorName: string | null;
  /** Approved absences of others in the same team on the same days. */
  othersAway: string[];
  /** Days that approving would use, and what would be left. Null when the type has no balance. */
  balance: { uses: number; left: number } | null;
}

/** An approved absence as the calendar tells it: who and when. */
export interface DaysAway {
  id: number;
  startDate: string;
  endDate: string;
  employeeId: number;
  name: string;
  supervisorId: number | null;
}

/** The days away of one person, and what the person is to the viewer. */
export interface PersonAway {
  employeeId: number;
  relation: Relation;
  days: { id: number; startDate: string; endDate: string }[];
}

export class AbsenceService {
  private readonly ctx: AppContext;
  private readonly employees: EmployeeService;

  constructor(ctx: AppContext, employees: EmployeeService) {
    this.ctx = ctx;
    this.employees = employees;
  }

  async listOf(viewer: Viewer, employeeId: number): Promise<{ items: VisibleAbsence[]; canAdd: boolean }> {
    const employee = await this.employees.load(this.ctx.db, viewer, employeeId);
    const today = this.ctx.today();
    const from = absencesVisibleFrom(relationTo(viewer, employee), today);
    if (from === null) throw forbidden();
    const { rows } = await this.ctx.db.query<AbsenceRecord>(`${SELECT} WHERE a.employee_id = $1 AND a.end_date >= $2 ORDER BY a.start_date DESC, a.id DESC`, [
      employeeId,
      from,
    ]);
    return {
      items: rows.map((a) => ({ ...a, actions: absenceActions(viewer, employee, a, today) })),
      canAdd: employee.archivedAt === null,
    };
  }

  /** The requests that wait for the viewer's decision, the oldest first. */
  async pending(viewer: Viewer): Promise<PendingAbsence[]> {
    const { rows } = await this.ctx.db.query<AbsenceRecord & { employeeName: string; supervisorId: number | null; supervisorName: string | null; othersAway: string[]; weekdays: number[]; days: number }>(
      `SELECT q.*, e.name AS "employeeName", e.supervisor_id AS "supervisorId", s.name AS "supervisorName",
              ARRAY(SELECT DISTINCT o.name FROM employees o JOIN absences b ON b.employee_id = o.id
                     WHERE o.team_id = e.team_id AND o.id <> e.id AND o.archived_at IS NULL AND b.status = 'approved'
                       AND b.start_date <= q."endDate" AND b.end_date >= q."startDate" ORDER BY o.name) AS "othersAway",
              t.balance_weekdays AS weekdays,
              COALESCE((SELECT sum(b.days) FROM balance_entries b WHERE b.employee_id = e.id AND b.type_id = t.id), 0) AS days
         FROM (${SELECT} WHERE a.status = 'pending') q
         JOIN employees e ON e.id = q."employeeId" AND e.archived_at IS NULL
         JOIN absence_types t ON t.id = q."typeId"
         LEFT JOIN employees s ON s.id = e.supervisor_id
        ORDER BY q."createdAt", q.id`,
    );
    return rows
      .filter((a) => decidesAbsences(viewer, { id: a.employeeId, supervisorId: a.supervisorId }))
      .map(({ supervisorId, weekdays, days, ...a }) => {
        const uses = countWeekdays(a.startDate, a.endDate, weekdays);
        return {
          ...a,
          actions: absenceActions(viewer, { id: a.employeeId, supervisorId }, a, this.ctx.today()),
          balance: weekdays.length > 0 ? { uses, left: days - uses } : null,
        };
      });
  }

  /** The viewer's own requests that wait for someone's decision. */
  async ownPending(viewer: Viewer): Promise<{ id: number; startDate: string; endDate: string; createdAt: Date }[]> {
    const { rows } = await this.ctx.db.query<{ id: number; startDate: string; endDate: string; createdAt: Date }>(
      `SELECT id, start_date AS "startDate", end_date AS "endDate", created_at AS "createdAt"
         FROM absences WHERE employee_id = $1 AND status = 'pending' ORDER BY created_at, id`,
      [viewer.employeeId],
    );
    return rows;
  }

  /**
   * A request for oneself waits for a decision. One that the supervisor or an administrator adds for another person,
   * who perhaps has no account, is approved at once.
   */
  async create(viewer: Viewer, employeeId: number, body: NewAbsence): Promise<number> {
    const now = this.ctx.now();
    const today = this.ctx.today();
    // A year back and two years ahead: anything else is a typing error.
    if (body.startDate < addDays(today, -366) || body.endDate > addDays(today, 731)) throw new HttpError(400, 'The dates are too far away', 'too_far');
    if (body.endDate > addDays(body.startDate, 365)) throw new HttpError(400, 'An absence lasts a year at most', 'too_long_absence');
    return this.write(async (tx) => {
      const employee = await this.employees.load(tx, viewer, employeeId, true);
      const decides = decidesAbsences(viewer, employee);
      if (!decides && employee.id !== viewer.employeeId) throw forbidden();
      if (employee.archivedAt) throw conflict('The person is archived', 'archived');
      const type = await tx.query('SELECT 1 FROM absence_types WHERE id = $1 AND active', [body.typeId]);
      if (type.rows.length === 0) throw notFound('Absence type');
      const { rows } = await tx.query<{ id: number }>(
        `INSERT INTO absences (employee_id, type_id, start_date, end_date, note, status, decided_by, decided_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [employeeId, body.typeId, body.startDate, body.endDate, body.note, decides ? 'approved' : 'pending', decides ? viewer.userId : null, decides ? now : null, now],
      );
      const id = rows[0]!.id;
      if (decides) await useBalance(tx, { ...body, id, employeeId }, viewer.userId, now);
      await audit(tx, now, { actorId: viewer.userId, action: decides ? 'absence.add' : 'absence.request', entity: 'absence', entityId: id });
      return id;
    });
  }

  async decide(viewer: Viewer, id: number, body: { decision: 'approve' | 'reject'; reason: string; version: number }): Promise<void> {
    const approve = body.decision === 'approve';
    await this.change(viewer, id, body.version, 'decide', approve ? 'approved' : 'rejected', approve ? 'absence.approve' : 'absence.reject', body.reason);
  }

  /** The person withdraws their own absence, or the supervisor cancels an approved one and tells why. */
  async cancel(viewer: Viewer, id: number, body: { reason: string; version: number }): Promise<void> {
    await this.change(viewer, id, body.version, 'cancel', 'cancelled', 'absence.cancel', body.reason);
  }

  private async change(viewer: Viewer, id: number, version: number, needed: 'decide' | 'cancel', status: AbsenceStatus, action: string, reason: string): Promise<void> {
    const now = this.ctx.now();
    await this.write(async (tx) => {
      const { rows } = await tx.query<AbsenceRecord>(`${SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [id]);
      const absence = rows[0];
      if (!absence) throw notFound('Absence');
      // An absence of someone whose absences the viewer does not see looks the same as one that does not exist.
      const employee = await this.employees.load(tx, viewer, absence.employeeId).catch((err: unknown) => {
        if (err instanceof HttpError) return null;
        throw err;
      });
      const from = employee && absencesVisibleFrom(relationTo(viewer, employee), this.ctx.today());
      if (!employee || !from || absence.endDate < from) throw notFound('Absence');
      if (absence.version !== version) throw conflict('Someone else changed this absence in the meantime. Reload the page and try again.', 'absence_changed');
      if (!absenceActions(viewer, employee, absence, this.ctx.today()).includes(needed)) throw forbidden();
      const own = employee.id === viewer.employeeId;
      if (needed === 'cancel' && !own && reason === '') throw new HttpError(400, 'Tell the person why', 'reason_required');
      await tx.query('UPDATE absences SET status = $2, reason = $3, decided_by = $4, decided_at = $5, version = version + 1 WHERE id = $1', [id, status, reason, viewer.userId, now]);
      if (status === 'approved') await useBalance(tx, absence, viewer.userId, now);
      if (status === 'cancelled') await returnBalance(tx, id, viewer.userId, now);
      await audit(tx, now, { actorId: viewer.userId, action, entity: 'absence', entityId: id });
    });
  }

  /**
   * Who is away in a month: administrators see everyone, others themselves, their own team and their reports. Only the
   * days, never the type or the note.
   */
  async calendar(viewer: Viewer, month: string, teamId?: number): Promise<{ employeeId: number; name: string; days: { startDate: string; endDate: string }[] }[]> {
    const { first, last } = monthDays(month);
    const { rows } = await this.ctx.db.query<{ employeeId: number; name: string; supervisorId: number | null; sameTeam: boolean; startDate: string | null; endDate: string | null }>(
      `SELECT e.id AS "employeeId", e.name, e.supervisor_id AS "supervisorId",
              COALESCE(e.team_id = (SELECT team_id FROM employees WHERE id = $4), false) AS "sameTeam",
              CASE WHEN a.start_date < $1 THEN $1::date ELSE a.start_date END AS "startDate",
              CASE WHEN a.end_date > $2 THEN $2::date ELSE a.end_date END AS "endDate"
         FROM employees e
         LEFT JOIN absences a ON a.employee_id = e.id AND a.status = 'approved' AND a.start_date <= $2 AND a.end_date >= $1
        WHERE e.archived_at IS NULL AND ($3::bigint IS NULL OR e.team_id = $3)
        ORDER BY lower(e.name), e.id, a.start_date`,
      [first, last, teamId ?? null, viewer.employeeId],
    );
    const people = new Map<number, { employeeId: number; name: string; days: { startDate: string; endDate: string }[] }>();
    for (const row of rows) {
      if (!seesDaysAway(viewer, { id: row.employeeId, supervisorId: row.supervisorId }, row.sameTeam)) continue;
      const person = people.get(row.employeeId) ?? { employeeId: row.employeeId, name: row.name, days: [] };
      people.set(row.employeeId, person);
      if (row.startDate && row.endDate) person.days.push({ startDate: row.startDate, endDate: row.endDate });
    }
    return [...people.values()];
  }

  /** The absences in the calendar that touch a period, for the same people as in it, with their whole length. */
  async away(viewer: Viewer, from: string, to: string): Promise<DaysAway[]> {
    const { rows } = await this.ctx.db.query<DaysAway & { sameTeam: boolean }>(
      `SELECT a.id, a.start_date AS "startDate", a.end_date AS "endDate", e.id AS "employeeId", e.name, e.supervisor_id AS "supervisorId",
              COALESCE(e.team_id = (SELECT team_id FROM employees WHERE id = $3), false) AS "sameTeam"
         FROM absences a JOIN employees e ON e.id = a.employee_id AND e.archived_at IS NULL
        WHERE a.status = 'approved' AND a.start_date <= $2 AND a.end_date >= $1
        ORDER BY a.id`,
      [from, to, viewer.employeeId],
    );
    return rows.filter((a) => seesDaysAway(viewer, { id: a.employeeId, supervisorId: a.supervisorId }, a.sameTeam));
  }

  /**
   * The approved days away of one person in a period, for another app: of the viewer, or of the person with the email
   * address. Null when there is no such person or the calendar does not show the person to the viewer, without telling
   * which. The days are cut to the period.
   */
  async awayOf(viewer: Viewer, email: string | undefined, from: string, to: string): Promise<PersonAway | null> {
    const { rows } = await this.ctx.db.query<{ id: number; supervisorId: number | null; sameTeam: boolean; account: boolean }>(
      `SELECT e.id, e.supervisor_id AS "supervisorId", COALESCE(u.email = $1, false) AS account,
              COALESCE(e.team_id = (SELECT team_id FROM employees WHERE id = $2), false) AS "sameTeam"
         FROM employees e LEFT JOIN users u ON u.id = e.user_id
        WHERE e.archived_at IS NULL AND CASE WHEN $1::text IS NULL THEN e.id = $2 ELSE u.email = $1 OR lower(e.work_email) = $1 END`,
      [email ?? null, viewer.employeeId],
    );
    // The address of an account belongs to one person. The work email is typed by hand, so two people can have the same.
    const person = rows.find((p) => p.account) ?? (rows.length === 1 ? rows[0] : undefined);
    if (!person || !seesDaysAway(viewer, person, person.sameTeam)) return null;
    const days = await this.ctx.db.query<{ id: number; startDate: string; endDate: string }>(
      `SELECT id, CASE WHEN start_date < $2 THEN $2::date ELSE start_date END AS "startDate", CASE WHEN end_date > $3 THEN $3::date ELSE end_date END AS "endDate"
         FROM absences WHERE employee_id = $1 AND status = 'approved' AND start_date <= $3 AND end_date >= $2
        ORDER BY start_date, id`,
      [person.id, from, to],
    );
    return { employeeId: person.id, relation: relationTo(viewer, person), days: days.rows };
  }

  private async write<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    try {
      return await this.ctx.db.transaction(fn);
    } catch (err) {
      if (violatedConstraint(err) === 'absences_no_overlap') throw conflict('The person has another absence on the same days', 'absence_overlap');
      throw err;
    }
  }
}
