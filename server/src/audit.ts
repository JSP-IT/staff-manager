import type { Queryable } from './db/database.ts';

export interface AuditEntry {
  /** The account that did it, or null for the application itself. */
  actorId: number | null;
  action: string;
  entity: 'user' | 'employee' | 'employment' | 'team' | 'settings' | 'absence' | 'absence_type' | 'balance' | 'export';
  entityId?: number | null;
  /** Names of the changed fields. Values are never logged. */
  fields?: string[];
  /** Only a role, such as "employee > supervisor". */
  detail?: string;
}

/** Writes to the audit log in the same transaction as the change, so that neither exists without the other. */
export async function audit(tx: Queryable, at: Date, entry: AuditEntry): Promise<void> {
  await tx.query('INSERT INTO audit_log (at, actor_id, action, entity, entity_id, fields, detail) VALUES ($1, $2, $3, $4, $5, $6, $7)', [
    at,
    entry.actorId,
    entry.action,
    entry.entity,
    entry.entityId ?? null,
    entry.fields ?? [],
    entry.detail ?? '',
  ]);
}
