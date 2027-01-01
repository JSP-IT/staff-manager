import { audit } from '../audit.ts';
import { deleteUserSessions } from '../auth/sessions.ts';
import type { Config } from '../config.ts';
import { violatedConstraint, type Queryable } from '../db/database.ts';
import { conflict, forbidden, HttpError, notFound } from '../errors.ts';
import type { AppContext } from '../http.ts';
import {
  canSee,
  EMPLOYEE_FIELDS,
  editableFields,
  hasRole,
  relationTo,
  visibleEmployee,
  visibleEmployments,
  type EmployeeField,
  type EmployeeRecord,
  type EmploymentRecord,
  type Viewer,
  type VisibleEmployee,
} from '../policy.ts';
import type { CreateEmployee, Employment, UpdateEmployee } from '../validation.ts';

const SELECT = `
  SELECT e.id, e.user_id AS "userId", e.name, e.employee_number AS "employeeNumber", e.job_title AS "jobTitle",
         e.work_email AS "workEmail", e.work_phone AS "workPhone", e.team_id AS "teamId", t.name AS "teamName",
         e.supervisor_id AS "supervisorId", s.name AS "supervisorName", e.archived_at AS "archivedAt", e.version
    FROM employees e
    LEFT JOIN teams t ON t.id = e.team_id
    LEFT JOIN employees s ON s.id = e.supervisor_id AND s.archived_at IS NULL`;

const COLUMN: Record<EmployeeField, string> = {
  name: 'name',
  employeeNumber: 'employee_number',
  jobTitle: 'job_title',
  workEmail: 'work_email',
  workPhone: 'work_phone',
  teamId: 'team_id',
  supervisorId: 'supervisor_id',
  userId: 'user_id',
};

/**
 * Serialises changes to who supervises whom, so that two changes at the same time cannot make a circle or leave
 * someone under an archived supervisor. Taken before any row is locked, so that two changes never wait for each other.
 */
const SUPERVISOR_LOCK = 4_215_079;
const lockSupervisors = (tx: Queryable) => tx.query('SELECT pg_advisory_xact_lock($1)', [SUPERVISOR_LOCK]);

export interface EmployeeDetails extends VisibleEmployee {
  /** Null when the viewer may not see employments. */
  employments: EmploymentRecord[] | null;
}

/** A person whose first employment begins, with what is needed to prepare the start and nothing else. */
export interface Newcomer {
  id: number;
  name: string;
  jobTitle: string;
  workEmail: string;
  teamName: string | null;
  startDate: string;
  supervisorId: number | null;
  supervisorName: string | null;
  supervisorEmail: string | null;
}

export class EmployeeService {
  private readonly ctx: AppContext;

  constructor(ctx: AppContext) {
    this.ctx = ctx;
  }

  async list(viewer: Viewer, filter: { q: string; teamId?: number | undefined; scope: 'all' | 'reports' | 'archived' }): Promise<VisibleEmployee[]> {
    if (filter.scope === 'archived' && viewer.role !== 'admin') throw forbidden();
    const where = [filter.scope === 'archived' ? 'e.archived_at IS NOT NULL' : 'e.archived_at IS NULL'];
    const values: unknown[] = [];
    if (filter.q.trim()) {
      values.push(`%${filter.q.trim().replace(/[\\%_]/g, '\\$&')}%`);
      where.push(`(e.name ILIKE $${values.length} OR e.job_title ILIKE $${values.length})`);
    }
    if (filter.teamId) {
      values.push(filter.teamId);
      where.push(`e.team_id = $${values.length}`);
    }
    if (filter.scope === 'reports') {
      values.push(viewer.employeeId ?? 0);
      where.push(`e.supervisor_id = $${values.length}`);
    }
    const { rows } = await this.ctx.db.query<EmployeeRecord>(`${SELECT} WHERE ${where.join(' AND ')} ORDER BY lower(e.name), e.id`, values);
    return rows
      .map((e) => ({ e, relation: relationTo(viewer, e) }))
      .filter(({ e, relation }) => canSee(relation, e))
      .map(({ e, relation }) => visibleEmployee(e, relation));
  }

  /** The people with these ids, also archived ones, that the viewer sees in the directory. */
  async listByIds(viewer: Viewer, ids: number[]): Promise<VisibleEmployee[]> {
    const { rows } = await this.ctx.db.query<EmployeeRecord>(`${SELECT} WHERE e.id = ANY($1::bigint[]) ORDER BY lower(e.name), e.id`, [ids]);
    return rows
      .map((e) => ({ e, relation: relationTo(viewer, e) }))
      .filter(({ e, relation }) => canSee(relation, e))
      .map(({ e, relation }) => visibleEmployee(e, relation));
  }

  /**
   * The people whose first employment begins in a period, for another app that prepares their start: the viewer's own
   * reports, and everyone for an administrator. Not those who have left again.
   */
  async newcomers(viewer: Viewer, from: string, to: string, limit: number): Promise<Newcomer[]> {
    if (!hasRole(viewer.role, 'supervisor')) throw forbidden();
    const { rows } = await this.ctx.db.query<Newcomer>(
      `SELECT e.id, e.name, e.job_title AS "jobTitle", e.work_email AS "workEmail", t.name AS "teamName", m.start_date AS "startDate",
              e.supervisor_id AS "supervisorId", s.name AS "supervisorName", s.work_email AS "supervisorEmail"
         FROM employees e
         JOIN employments m ON m.employee_id = e.id
         LEFT JOIN teams t ON t.id = e.team_id
         LEFT JOIN employees s ON s.id = e.supervisor_id AND s.archived_at IS NULL
        WHERE e.archived_at IS NULL AND m.start_date BETWEEN $1 AND $2 AND (m.end_date IS NULL OR m.end_date >= $3)
          AND NOT EXISTS (SELECT 1 FROM employments earlier WHERE earlier.employee_id = e.id AND earlier.start_date < m.start_date)
        ORDER BY m.start_date, lower(e.name), e.id`,
      [from, to, this.ctx.today()],
    );
    return rows.filter((e) => ['admin', 'supervisor'].includes(relationTo(viewer, e))).slice(0, limit);
  }

  async get(viewer: Viewer, id: number): Promise<EmployeeDetails> {
    const employee = await this.load(this.ctx.db, viewer, id);
    const relation = relationTo(viewer, employee);
    const { rows } = await this.ctx.db.query<EmploymentRecord>(
      `SELECT id, kind, start_date AS "startDate", end_date AS "endDate", weekly_hours AS "weeklyHours"
         FROM employments WHERE employee_id = $1 ORDER BY start_date DESC`,
      [id],
    );
    return { ...visibleEmployee(employee, relation), employments: visibleEmployments(rows, relation, this.ctx.today()) };
  }

  async create(viewer: Viewer, body: CreateEmployee): Promise<number> {
    const now = this.ctx.now();
    return this.write(async (tx) => {
      if (body.supervisorId) await lockSupervisors(tx);
      await this.checkLinks(tx, null, body);
      const { rows } = await tx.query<{ id: number }>(
        `INSERT INTO employees (name, employee_number, job_title, work_email, work_phone, team_id, supervisor_id, user_id, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $9) RETURNING id`,
        [...EMPLOYEE_FIELDS.map((f) => body[f]), now],
      );
      const id = rows[0]!.id;
      await audit(tx, now, { actorId: viewer.userId, action: 'employee.create', entity: 'employee', entityId: id });
      return id;
    });
  }

  /** Changes the given fields. A field that the viewer may not change refuses the whole request. */
  async update(viewer: Viewer, id: number, body: UpdateEmployee): Promise<void> {
    const now = this.ctx.now();
    await this.write(async (tx) => {
      if (body.supervisorId) await lockSupervisors(tx);
      const employee = await this.load(tx, viewer, id, true);
      const allowed = editableFields(relationTo(viewer, employee));
      const given = EMPLOYEE_FIELDS.filter((f) => body[f] !== undefined);
      if (allowed.length === 0 || given.some((f) => !allowed.includes(f))) throw forbidden();
      if (employee.version !== body.version) {
        throw conflict('Someone else changed this person in the meantime. Reload the page and try again.', 'changed');
      }
      const changed = given.filter((f) => body[f] !== employee[f]);
      if (changed.length === 0) return;
      await this.checkLinks(tx, id, body);
      const sets = changed.map((f, i) => `${COLUMN[f]} = $${i + 3}`);
      await tx.query(`UPDATE employees SET ${sets.join(', ')}, version = version + 1, updated_at = $2 WHERE id = $1`, [
        id,
        now,
        ...changed.map((f) => body[f]),
      ]);
      await audit(tx, now, { actorId: viewer.userId, action: 'employee.update', entity: 'employee', entityId: id, fields: changed });
    });
  }

  /**
   * Hides a person who has left from everyone but administrators, and closes their account. The people they supervised
   * are left without a supervisor, so that the choice of a new one is made by someone. Open requests are cancelled.
   */
  async archive(viewer: Viewer, id: number): Promise<void> {
    const now = this.ctx.now();
    await this.write(async (tx) => {
      await lockSupervisors(tx);
      const employee = await this.load(tx, viewer, id, true);
      if (employee.archivedAt) return;
      if (employee.userId === viewer.userId) throw conflict('You cannot archive yourself', 'own_record');
      await tx.query('UPDATE employees SET archived_at = $2, updated_at = $2, version = version + 1 WHERE id = $1', [id, now]);
      const reports = await tx.query<{ id: number }>(
        'UPDATE employees SET supervisor_id = NULL, updated_at = $2, version = version + 1 WHERE supervisor_id = $1 RETURNING id',
        [id, now],
      );
      const requests = await tx.query<{ id: number }>(
        "UPDATE absences SET status = 'cancelled', decided_by = $2, decided_at = $3, version = version + 1 WHERE employee_id = $1 AND status = 'pending' RETURNING id",
        [id, viewer.userId, now],
      );
      for (const r of requests.rows) await audit(tx, now, { actorId: viewer.userId, action: 'absence.cancel', entity: 'absence', entityId: r.id });
      if (employee.userId !== null) {
        await requireAnotherAdmin(tx, employee.userId, this.ctx.config);
        await tx.query('UPDATE users SET disabled = true, updated_at = $2 WHERE id = $1', [employee.userId, now]);
        await deleteUserSessions(tx, employee.userId);
        await audit(tx, now, { actorId: viewer.userId, action: 'user.update', entity: 'user', entityId: employee.userId, fields: ['disabled'] });
      }
      await audit(tx, now, { actorId: viewer.userId, action: 'employee.archive', entity: 'employee', entityId: id });
      for (const r of reports.rows) {
        await audit(tx, now, { actorId: viewer.userId, action: 'employee.update', entity: 'employee', entityId: r.id, fields: ['supervisorId'] });
      }
    });
  }

  /** Brings an archived person back. Their account stays closed until an administrator opens it. */
  async restore(viewer: Viewer, id: number): Promise<void> {
    const now = this.ctx.now();
    await this.write(async (tx) => {
      const employee = await this.load(tx, viewer, id, true);
      if (!employee.archivedAt) return;
      await tx.query('UPDATE employees SET archived_at = NULL, updated_at = $2, version = version + 1 WHERE id = $1', [id, now]);
      await audit(tx, now, { actorId: viewer.userId, action: 'employee.restore', entity: 'employee', entityId: id });
    });
  }

  /** Deletes an archived person with everything about them for good. The audit log keeps only the id. */
  async remove(viewer: Viewer, id: number): Promise<void> {
    await this.write(async (tx) => {
      const employee = await this.load(tx, viewer, id, true);
      if (!employee.archivedAt) throw conflict('Archive the person first', 'not_archived');
      await removeEmployee(tx, employee, viewer.userId, this.ctx.now());
    });
  }

  async addEmployment(viewer: Viewer, employeeId: number, body: Employment): Promise<number> {
    const now = this.ctx.now();
    return this.write(async (tx) => {
      await this.load(tx, viewer, employeeId, true);
      const { rows } = await tx.query<{ id: number }>(
        `INSERT INTO employments (employee_id, kind, start_date, end_date, weekly_hours, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
        [employeeId, body.kind, body.startDate, body.endDate, body.weeklyHours, now],
      );
      await audit(tx, now, { actorId: viewer.userId, action: 'employment.create', entity: 'employment', entityId: rows[0]!.id });
      return rows[0]!.id;
    });
  }

  async updateEmployment(viewer: Viewer, id: number, body: Employment): Promise<void> {
    const now = this.ctx.now();
    await this.write(async (tx) => {
      const { rows } = await tx.query<EmploymentRecord>(
        `SELECT id, kind, start_date AS "startDate", end_date AS "endDate", weekly_hours AS "weeklyHours"
           FROM employments WHERE id = $1 FOR UPDATE`,
        [id],
      );
      const old = rows[0];
      if (!old) throw notFound('Employment');
      const fields = (['kind', 'startDate', 'endDate', 'weeklyHours'] as const).filter((f) => old[f] !== body[f]);
      if (fields.length === 0) return;
      await tx.query('UPDATE employments SET kind = $2, start_date = $3, end_date = $4, weekly_hours = $5, updated_at = $6 WHERE id = $1', [
        id,
        body.kind,
        body.startDate,
        body.endDate,
        body.weeklyHours,
        now,
      ]);
      await audit(tx, now, { actorId: viewer.userId, action: 'employment.update', entity: 'employment', entityId: id, fields });
    });
  }

  /** For an employment that was entered by mistake. One that ends gets an end date instead. */
  async removeEmployment(viewer: Viewer, id: number): Promise<void> {
    await this.write(async (tx) => {
      const { rowCount } = await tx.query('DELETE FROM employments WHERE id = $1', [id]);
      if (!rowCount) throw notFound('Employment');
      await audit(tx, this.ctx.now(), { actorId: viewer.userId, action: 'employment.delete', entity: 'employment', entityId: id });
    });
  }

  /** The employee, if the viewer may see them. One they may not see looks the same as one that does not exist. */
  async load(db: Queryable, viewer: Viewer, id: number, lock = false): Promise<EmployeeRecord> {
    const { rows } = await db.query<EmployeeRecord>(`${SELECT} WHERE e.id = $1${lock ? ' FOR UPDATE OF e' : ''}`, [id]);
    const employee = rows[0];
    if (!employee || !canSee(relationTo(viewer, employee), employee)) throw notFound('Employee');
    return employee;
  }

  /** The team, the supervisor and the account must exist, and nobody may end up as their own supervisor in a chain. */
  private async checkLinks(tx: Queryable, id: number | null, body: Partial<CreateEmployee>): Promise<void> {
    if (body.teamId && !(await exists(tx, 'SELECT 1 FROM teams WHERE id = $1', body.teamId))) throw notFound('Team');
    if (body.userId && !(await exists(tx, 'SELECT 1 FROM users WHERE id = $1', body.userId))) throw notFound('User');
    if (!body.supervisorId) return;
    if (!(await exists(tx, 'SELECT 1 FROM employees WHERE id = $1 AND archived_at IS NULL', body.supervisorId))) throw notFound('Supervisor');
    if (id === null) return;
    const { rows } = await tx.query(
      `WITH RECURSIVE above (id) AS (
         SELECT $1::bigint UNION SELECT e.supervisor_id FROM employees e JOIN above a ON e.id = a.id WHERE e.supervisor_id IS NOT NULL
       ) SELECT 1 FROM above WHERE id = $2`,
      [body.supervisorId, id],
    );
    if (rows.length > 0) throw conflict('A person cannot be above their own supervisor', 'supervisor_circle');
  }

  private async write<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> {
    try {
      return await this.ctx.db.transaction(fn);
    } catch (err) {
      switch (violatedConstraint(err)) {
        case 'employees_number_unique':
          throw conflict('Another person has this employee number', 'number_taken');
        case 'employees_user_unique':
          throw conflict('This account belongs to another person', 'user_taken');
        case 'employments_no_overlap':
          throw conflict('The person has another employment at the same time', 'employment_overlap');
        default:
          throw err;
      }
    }
  }
}

/** Deletes a person, and their account unless someone has opened it again. `actorId` is null for the application itself. */
export async function removeEmployee(tx: Queryable, employee: Pick<EmployeeRecord, 'id' | 'userId'>, actorId: number | null, now: Date): Promise<void> {
  await tx.query('DELETE FROM employees WHERE id = $1', [employee.id]);
  if (employee.userId !== null) await removeClosedAccount(tx, employee.userId, actorId, now);
  await audit(tx, now, { actorId, action: 'employee.delete', entity: 'employee', entityId: employee.id });
}

/** Deletes an account that is closed, and tells whether it was. The name goes away from what the person decided. */
export async function removeClosedAccount(tx: Queryable, userId: number, actorId: number | null, now: Date): Promise<boolean> {
  const { rowCount } = await tx.query('DELETE FROM users WHERE id = $1 AND disabled', [userId]);
  if (rowCount) await audit(tx, now, { actorId, action: 'user.delete', entity: 'user', entityId: userId });
  return Boolean(rowCount);
}

async function exists(tx: Queryable, sql: string, id: number): Promise<boolean> {
  return (await tx.query(sql, [id])).rows.length > 0;
}

const ADMIN_LOCK = 4_215_081;

/**
 * Refuses a change that would leave the application without an administrator who can sign in. Call it before the
 * account is locked or changed: it makes such changes wait for each other.
 */
export async function requireAnotherAdmin(tx: Queryable, userId: number, config: Pick<Config, 'oidc'>): Promise<void> {
  await tx.query('SELECT pg_advisory_xact_lock($1)', [ADMIN_LOCK]);
  // Without single sign-on, an administrator who has always used it cannot sign in.
  const { rows } = await tx.query<{ others: number; self: number }>(
    `SELECT count(*) FILTER (WHERE id <> $1) AS others, count(*) FILTER (WHERE id = $1) AS self
       FROM users WHERE role = 'admin' AND NOT disabled AND ($2 OR password_hash IS NOT NULL)`,
    [userId, config.oidc !== null],
  );
  if (rows[0]!.self > 0 && rows[0]!.others === 0) {
    throw new HttpError(409, 'At least one active administrator is required', 'last_admin');
  }
}
