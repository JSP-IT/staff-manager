import { audit } from '../audit.ts';
import { toCsv } from '../csv.ts';
import { forbidden } from '../errors.ts';
import type { AppContext } from '../http.ts';
import { exportsPerson, relationTo, type Viewer } from '../policy.ts';
import { getSettings } from '../settings.ts';
import type { EmployeeService } from './employees.ts';

const HEADERS = {
  fi: {
    people: ['Henkilönumero', 'Nimi', 'Tehtävänimike', 'Tiimi', 'Esihenkilö', 'Työsähköposti', 'Työpuhelin', 'Työsuhde alkaen', 'Työsuhde päättyy', 'Viikkotunnit'],
    absences: ['Henkilönumero', 'Nimi', 'Tiimi', 'Laji', 'Ensimmäinen päivä', 'Viimeinen päivä', 'Saldosta käytetty'],
  },
  en: {
    people: ['Employee number', 'Name', 'Job title', 'Team', 'Supervisor', 'Work email', 'Work phone', 'Employed from', 'Employed until', 'Weekly hours'],
    absences: ['Employee number', 'Name', 'Team', 'Type', 'First day', 'Last day', 'Used of the balance'],
  },
};

export class ExportService {
  private readonly ctx: AppContext;
  private readonly employees: EmployeeService;

  constructor(ctx: AppContext, employees: EmployeeService) {
    this.ctx = ctx;
    this.employees = employees;
  }

  /** Everything that is stored about a person, for the person and for administrators. */
  async person(viewer: Viewer, id: number): Promise<object> {
    const now = this.ctx.now();
    return this.ctx.db.transaction(async (tx) => {
      const employee = await this.employees.load(tx, viewer, id);
      if (!exportsPerson(relationTo(viewer, employee))) throw forbidden();
      const all = async (sql: string, values: unknown[] = [id]) => (await tx.query(sql, values)).rows;
      const [times] = await all('SELECT created_at AS "createdAt", updated_at AS "updatedAt" FROM employees WHERE id = $1');
      const [account] = await all('SELECT email, name, role, locale AS language, disabled AS closed, oidc_subject AS "singleSignOnId", created_at AS "createdAt", updated_at AS "updatedAt" FROM users WHERE id = $1', [
        employee.userId,
      ]);
      const content = {
        format: 'jsp-staffmanager-person',
        formatVersion: 1,
        exportedAt: now,
        organization: (await getSettings(tx)).organizationName,
        person: {
          id,
          name: employee.name,
          employeeNumber: employee.employeeNumber,
          jobTitle: employee.jobTitle,
          workEmail: employee.workEmail,
          workPhone: employee.workPhone,
          team: employee.teamName,
          supervisor: employee.supervisorName,
          archivedAt: employee.archivedAt,
          ...times,
        },
        account: account
          ? {
              ...account,
              sessions: await all(
                'SELECT created_at AS "createdAt", last_seen_at AS "lastSeenAt", expires_at AS "expiresAt" FROM sessions WHERE user_id = $1 ORDER BY created_at',
                [employee.userId],
              ),
            }
          : null,
        employments: await all(
          `SELECT kind, start_date AS "startDate", end_date AS "endDate", weekly_hours AS "weeklyHours", created_at AS "createdAt", updated_at AS "updatedAt"
             FROM employments WHERE employee_id = $1 ORDER BY start_date`,
        ),
        absences: await all(
          `SELECT t.name_en AS type, a.start_date AS "startDate", a.end_date AS "endDate", a.status, a.note, a.reason, u.name AS "decidedBy",
                  a.decided_at AS "decidedAt", a.created_at AS "createdAt"
             FROM absences a JOIN absence_types t ON t.id = a.type_id LEFT JOIN users u ON u.id = a.decided_by
            WHERE a.employee_id = $1 ORDER BY a.start_date, a.id`,
        ),
        balanceEntries: await all(
          `SELECT t.name_en AS type, b.days, b.note, b.carried AS "sumOfOlder", a.start_date AS "absenceStartDate", a.end_date AS "absenceEndDate",
                  u.name AS "createdBy", b.created_at AS "createdAt"
             FROM balance_entries b JOIN absence_types t ON t.id = b.type_id LEFT JOIN absences a ON a.id = b.absence_id LEFT JOIN users u ON u.id = b.created_by
            WHERE b.employee_id = $1 ORDER BY b.id`,
        ),
        // What was done to the person's records, and what the person did. Whose other records those were is not told.
        events: await all(
          `SELECT l.at, l.action, l.fields, l.detail, COALESCE(l.actor_id = $2, false) AS "byThePerson"
             FROM audit_log l
            WHERE l.actor_id = $2 OR (l.entity = 'employee' AND l.entity_id = $1) OR (l.entity = 'user' AND l.entity_id = $2)
               OR (l.entity = 'employment' AND l.entity_id IN (SELECT id FROM employments WHERE employee_id = $1))
               OR (l.entity = 'absence' AND l.entity_id IN (SELECT id FROM absences WHERE employee_id = $1))
               OR (l.entity = 'balance' AND l.entity_id IN (SELECT id FROM balance_entries WHERE employee_id = $1))
            ORDER BY l.id`,
          [id, employee.userId],
        ),
      };
      await audit(tx, now, { actorId: viewer.userId, action: 'employee.export', entity: 'employee', entityId: id });
      return content;
    });
  }

  /** The directory with the employment in force, or the next one. Without archived people. */
  async people(viewer: Viewer, locale: 'fi' | 'en'): Promise<string> {
    return this.ctx.db.transaction(async (tx) => {
      const { rows } = await tx.query<Record<string, string | number | null>>(
        `SELECT e.employee_number, e.name, e.job_title, t.name AS team, s.name AS supervisor, e.work_email, e.work_phone, m.start_date, m.end_date, m.weekly_hours
           FROM employees e
           LEFT JOIN teams t ON t.id = e.team_id
           LEFT JOIN employees s ON s.id = e.supervisor_id
           LEFT JOIN LATERAL (SELECT start_date, end_date, weekly_hours FROM employments
                               WHERE employee_id = e.id AND (end_date IS NULL OR end_date >= $1) ORDER BY start_date LIMIT 1) m ON true
          WHERE e.archived_at IS NULL ORDER BY lower(e.name), e.id`,
        [this.ctx.today()],
      );
      await audit(tx, this.ctx.now(), { actorId: viewer.userId, action: 'export.people', entity: 'export' });
      return toCsv([HEADERS[locale].people, ...rows.map((r) => Object.values(r))], locale);
    });
  }

  /** The approved absences that touch a period, with archived people, for example for the payroll. Without notes. */
  async absences(viewer: Viewer, locale: 'fi' | 'en', period: { from: string; to: string }): Promise<string> {
    return this.ctx.db.transaction(async (tx) => {
      const { rows } = await tx.query<Record<string, string | number | null>>(
        `SELECT e.employee_number, e.name, t.name AS team, y.${locale === 'fi' ? 'name_fi' : 'name_en'} AS type, a.start_date, a.end_date,
                (SELECT -b.days FROM balance_entries b WHERE b.absence_id = a.id AND b.days < 0) AS used
           FROM absences a
           JOIN employees e ON e.id = a.employee_id
           JOIN absence_types y ON y.id = a.type_id
           LEFT JOIN teams t ON t.id = e.team_id
          WHERE a.status = 'approved' AND a.start_date <= $2 AND a.end_date >= $1
          ORDER BY lower(e.name), e.id, a.start_date`,
        [period.from, period.to],
      );
      await audit(tx, this.ctx.now(), { actorId: viewer.userId, action: 'export.absences', entity: 'export' });
      return toCsv([HEADERS[locale].absences, ...rows.map((r) => Object.values(r))], locale);
    });
  }
}
