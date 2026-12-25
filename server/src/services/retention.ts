import { audit } from '../audit.ts';
import { yearsBefore } from '../dates.ts';
import type { Db, Queryable } from '../db/database.ts';
import type { AppContext } from '../http.ts';
import { removeEmployee } from './employees.ts';

/** How many years each kind of data is kept. Null: until someone deletes it. */
export interface Retention {
  /** People, from the day they were archived, with everything about them. */
  archivedYears: number | null;
  /** Absences from their last day, and changes of a balance from the day they were made. */
  absenceYears: number | null;
  auditYears: number | null;
}
export const RETENTION_FIELDS = ['archivedYears', 'absenceYears', 'auditYears'] as const;

export interface RetentionCounts {
  people: number;
  absences: number;
  auditEntries: number;
}

/** Any fixed number: two processes do not delete at the same time. */
const RETENTION_LOCK = 4_215_082;

export async function getRetention(db: Queryable): Promise<Retention> {
  const { rows } = await db.query<{ key: string; value: string }>("SELECT key, value FROM settings WHERE key LIKE 'retention.%'");
  const years = (key: string) => Number(rows.find((r) => r.key === `retention.${key}`)?.value) || null;
  return { archivedYears: years('archivedYears'), absenceYears: years('absenceYears'), auditYears: years('auditYears') };
}

export async function saveRetention(tx: Queryable, retention: Retention): Promise<void> {
  await tx.query("DELETE FROM settings WHERE key LIKE 'retention.%'");
  for (const field of RETENTION_FIELDS) {
    if (retention[field] !== null) await tx.query('INSERT INTO settings (key, value) VALUES ($1, $2)', [`retention.${field}`, String(retention[field])]);
  }
}

const ARCHIVED = 'FROM employees WHERE archived_at < $1::date';
const ABSENCES = 'FROM absences WHERE end_date < $1::date';
const AUDIT = 'FROM audit_log WHERE at < $1::date';

/** What the next run would delete with these settings. */
export async function previewRetention(db: Queryable, retention: Retention, today: string): Promise<RetentionCounts> {
  const count = async (years: number | null, from: string) =>
    years === null ? 0 : (await db.query<{ count: number }>(`SELECT count(*) AS count ${from}`, [yearsBefore(today, years)])).rows[0]!.count;
  return {
    people: await count(retention.archivedYears, ARCHIVED),
    absences: await count(retention.absenceYears, ABSENCES),
    auditEntries: await count(retention.auditYears, AUDIT),
  };
}

/** Deletes what is older than the settings allow, all or nothing. */
export async function applyRetention({ db, now, today }: Pick<AppContext, 'now' | 'today'> & { db: Db }): Promise<RetentionCounts> {
  return db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [RETENTION_LOCK]);
    const retention = await getRetention(tx);
    const deleted: RetentionCounts = { people: 0, absences: 0, auditEntries: 0 };

    if (retention.archivedYears !== null) {
      const { rows } = await tx.query<{ id: number; userId: number | null }>(`SELECT id, user_id AS "userId" ${ARCHIVED} ORDER BY id FOR UPDATE`, [
        yearsBefore(today(), retention.archivedYears),
      ]);
      for (const employee of rows) await removeEmployee(tx, employee, null, now());
      deleted.people = rows.length;
    }

    if (retention.absenceYears !== null) {
      const before = yearsBefore(today(), retention.absenceYears);
      // Locked first, so that a cancelling at the same moment is either in the sums below or refused.
      const { rows } = await tx.query<{ id: number }>(`SELECT id ${ABSENCES} ORDER BY id FOR UPDATE`, [before]);
      const ids = rows.map((r) => r.id);
      await tx.query(
        `WITH old AS (
           SELECT id, employee_id, type_id FROM balance_entries
            WHERE NOT carried AND (absence_id = ANY ($1::bigint[]) OR (absence_id IS NULL AND created_at < $2::date))
         ), gone AS (
           DELETE FROM balance_entries b
            WHERE b.id IN (SELECT id FROM old)
               OR (b.carried AND EXISTS (SELECT 1 FROM old WHERE old.employee_id = b.employee_id AND old.type_id = b.type_id))
           RETURNING employee_id, type_id, days
         )
         INSERT INTO balance_entries (employee_id, type_id, days, carried, created_at)
         SELECT employee_id, type_id, sum(days), true, $3 FROM gone GROUP BY employee_id, type_id HAVING sum(days) <> 0`,
        [ids, before, now()],
      );
      await tx.query('DELETE FROM absences WHERE id = ANY ($1::bigint[])', [ids]);
      deleted.absences = ids.length;
    }

    if (retention.auditYears !== null) {
      deleted.auditEntries = (await tx.query(`DELETE ${AUDIT}`, [yearsBefore(today(), retention.auditYears)])).rowCount ?? 0;
    }

    // People have entries of their own in the audit log.
    const fields = [...(deleted.absences ? ['absenceYears'] : []), ...(deleted.auditEntries ? ['auditYears'] : [])];
    if (fields.length > 0) await audit(tx, now(), { actorId: null, action: 'retention.delete', entity: 'settings', fields });
    return deleted;
  });
}
