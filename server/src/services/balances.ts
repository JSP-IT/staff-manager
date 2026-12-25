import { audit } from '../audit.ts';
import { countWeekdays } from '../dates.ts';
import type { Queryable } from '../db/database.ts';
import { conflict, forbidden, notFound } from '../errors.ts';
import type { AppContext } from '../http.ts';
import { absencesVisibleFrom, changesBalances, relationTo, type Viewer } from '../policy.ts';
import type { BalanceChange } from '../validation.ts';
import type { EmployeeService } from './employees.ts';

export interface BalanceEntry {
  id: number;
  days: number;
  note: string;
  /** The sum of older entries, which have been deleted. */
  carried: boolean;
  createdAt: Date;
  createdByName: string | null;
  /** The absence that used the days or gave them back. */
  startDate: string | null;
  endDate: string | null;
}

export interface Balance {
  typeId: number;
  /** Days left. Approved absences have used theirs, also the ones that have not begun. */
  left: number;
  /** Days that the requests waiting for a decision would use. */
  waiting: number;
  entries: BalanceEntry[];
}

interface AbsenceDays {
  id: number;
  employeeId: number;
  typeId: number;
  startDate: string;
  endDate: string;
}

export class BalanceService {
  private readonly ctx: AppContext;
  private readonly employees: EmployeeService;

  constructor(ctx: AppContext, employees: EmployeeService) {
    this.ctx = ctx;
    this.employees = employees;
  }

  /** The balances of a person, one for each type that has them. Whoever sees the absences sees these too. */
  async listOf(viewer: Viewer, employeeId: number): Promise<{ items: Balance[]; canChange: boolean }> {
    const employee = await this.employees.load(this.ctx.db, viewer, employeeId);
    const from = absencesVisibleFrom(relationTo(viewer, employee), this.ctx.today());
    if (from === null) throw forbidden();
    // One statement, so that the sums and the entries are from the same moment.
    const { rows } = await this.ctx.db.query<{ typeId: number; weekdays: number[]; left: number; entries: BalanceEntry[]; waiting: { startDate: string; endDate: string }[] }>(
      `SELECT t.id AS "typeId", t.balance_weekdays AS weekdays,
              COALESCE((SELECT sum(b.days) FROM balance_entries b WHERE b.employee_id = $1 AND b.type_id = t.id), 0) AS "left",
              COALESCE((SELECT json_agg(json_build_object('id', b.id, 'days', b.days, 'note', b.note, 'carried', b.carried, 'createdAt', b.created_at, 'createdByName', u.name,
                                                          'startDate', a.start_date, 'endDate', a.end_date) ORDER BY b.id DESC)
                          FROM balance_entries b LEFT JOIN users u ON u.id = b.created_by LEFT JOIN absences a ON a.id = b.absence_id
                         WHERE b.employee_id = $1 AND b.type_id = t.id AND b.created_at >= $2::date), '[]') AS entries,
              COALESCE((SELECT json_agg(json_build_object('startDate', a.start_date, 'endDate', a.end_date))
                          FROM absences a WHERE a.employee_id = $1 AND a.type_id = t.id AND a.status = 'pending'), '[]') AS waiting
         FROM absence_types t WHERE t.balance_weekdays <> '{}' ORDER BY t.id`,
      [employeeId, from],
    );
    return {
      items: rows.map(({ weekdays, waiting, ...b }) => ({ ...b, waiting: waiting.reduce((sum, a) => sum + countWeekdays(a.startDate, a.endDate, weekdays), 0) })),
      canChange: changesBalances(viewer, employee) && employee.archivedAt === null,
    };
  }

  /** Adds days, or takes them away when `days` is negative. A mistake is corrected with another entry. */
  async change(viewer: Viewer, employeeId: number, body: BalanceChange): Promise<number> {
    const now = this.ctx.now();
    return this.ctx.db.transaction(async (tx) => {
      const employee = await this.employees.load(tx, viewer, employeeId, true);
      if (!changesBalances(viewer, employee)) throw forbidden();
      if (employee.archivedAt) throw conflict('The person is archived', 'archived');
      const type = await tx.query("SELECT 1 FROM absence_types WHERE id = $1 AND balance_weekdays <> '{}'", [body.typeId]);
      if (type.rows.length === 0) throw notFound('Balance');
      const { rows } = await tx.query<{ id: number }>(
        'INSERT INTO balance_entries (employee_id, type_id, days, note, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
        [employeeId, body.typeId, body.days, body.note, viewer.userId, now],
      );
      const id = rows[0]!.id;
      await audit(tx, now, { actorId: viewer.userId, action: 'balance.change', entity: 'balance', entityId: id });
      return id;
    });
  }
}

/** Takes the days of an absence that has just been approved from the balance, if its type has one. */
export async function useBalance(tx: Queryable, absence: AbsenceDays, userId: number, now: Date): Promise<void> {
  const { rows } = await tx.query<{ weekdays: number[] }>('SELECT balance_weekdays AS weekdays FROM absence_types WHERE id = $1', [absence.typeId]);
  const days = countWeekdays(absence.startDate, absence.endDate, rows[0]!.weekdays);
  if (days === 0) return;
  await tx.query('INSERT INTO balance_entries (employee_id, type_id, days, absence_id, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6)', [
    absence.employeeId,
    absence.typeId,
    -days,
    absence.id,
    userId,
    now,
  ]);
}

/** Gives back what a cancelled absence used, even if the days of its type have been changed since. */
export async function returnBalance(tx: Queryable, absenceId: number, userId: number, now: Date): Promise<void> {
  await tx.query(
    `INSERT INTO balance_entries (employee_id, type_id, days, absence_id, created_by, created_at)
     SELECT employee_id, type_id, -days, absence_id, $2, $3 FROM balance_entries WHERE absence_id = $1 AND days < 0`,
    [absenceId, userId, now],
  );
}
