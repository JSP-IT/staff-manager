// Finds or creates the account of a person who comes with single sign-on (integration contract, "Linking people to
// local users").
import { audit } from '../audit.ts';
import type { Db } from '../db/database.ts';
import { ROLES, type Role } from '../policy.ts';
import { roleFromToken, type Identity } from './oidc.ts';
import type { SessionUser } from './sessions.ts';

/** Why a person does not get in. Each has a translated message. */
export type LinkRefusal = 'no_access' | 'no_email' | 'email_conflict' | 'inactive';
export type LinkResult = { ok: true; user: SessionUser } | { ok: false; reason: LinkRefusal };

/** Serialises linking: the dashboard sends a new person's first requests at the same time. */
const LINK_LOCK = 4_215_083;

const SELECT = `
  SELECT u.id AS "userId", u.email, u.name, u.role, u.locale, u.disabled, u.oidc_subject AS subject, e.id AS "employeeId"
    FROM users u LEFT JOIN employees e ON e.user_id = u.id AND e.archived_at IS NULL`;
type Account = SessionUser & { disabled: boolean; subject: string | null };

/** Loose on purpose: a provider inside a company can have addresses such as admin@localhost. */
export const isEmail = (s: string) => /^[^@\s]+@[^@\s]+$/.test(s);
const cleanName = (name: string) => name.normalize('NFC').replace(/\p{Cc}+/gu, ' ').trim().slice(0, 120).trim();
const signedIn = ({ userId, email, name, role, locale, employeeId }: Account): LinkResult => ({ ok: true, user: { userId, email, name, role, locale, employeeId } });

/**
 * 1. The account of the token's subject.
 * 2. Otherwise the account with the same email address, if the provider has verified the address.
 * 3. Otherwise a new account without a password.
 *
 * Name, email and role come from the provider every time, so the rule of the last administrator does not apply here. A
 * closed account stays closed and as it was.
 */
export async function linkIdentity(db: Db, identity: Identity, locale: 'fi' | 'en', now: Date): Promise<LinkResult> {
  const role = roleFromToken<Role>(identity.roles, ROLES);
  if (!role) return { ok: false, reason: 'no_access' };
  const { subject, emailVerified } = identity;
  const email = identity.email.normalize('NFC');
  if (!subject || !isEmail(email) || email.length > 254) return { ok: false, reason: 'no_email' };
  const name = cleanName(identity.name) || email.slice(0, 120);

  // The usual case, without waiting for anyone or writing anything.
  const known = (await db.query<Account>(`${SELECT} WHERE u.oidc_subject = $1`, [subject])).rows[0];
  if (known?.disabled) return { ok: false, reason: 'inactive' };
  if (known && known.email === email && known.name === name && known.role === role) return signedIn(known);

  return db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [LINK_LOCK]);
    const { rows } = await tx.query<Account>(`${SELECT} WHERE u.oidc_subject = $1 OR u.email = $2 FOR UPDATE OF u`, [subject, email]);
    const account = rows.find((r) => r.subject === subject) ?? rows[0];

    if (!account) {
      const created = await tx.query<{ id: number }>(
        `INSERT INTO users (email, name, role, locale, oidc_subject, created_at, updated_at) VALUES ($1, $2, $3, $4, $5, $6, $6) RETURNING id`,
        [email, name, role, locale, subject, now],
      );
      const id = created.rows[0]!.id;
      await audit(tx, now, { actorId: null, action: 'user.create', entity: 'user', entityId: id, detail: role });
      return signedIn({ userId: id, email, name, role, locale, employeeId: null, disabled: false, subject });
    }

    // The address belongs to someone else's sign-in, or nobody has checked that it is this person's.
    if (account.subject !== subject && (account.subject || !emailVerified)) return { ok: false, reason: 'email_conflict' };
    if (account.disabled) return { ok: false, reason: 'inactive' };
    // A changed address that another account already has is left out.
    const changed = { ...account, name, role, subject, email: rows.length > 1 ? account.email : email };
    const fields = (['name', 'email', 'role', 'subject'] as const).filter((f) => account[f] !== changed[f]);
    if (fields.length > 0) {
      await tx.query('UPDATE users SET name = $2, email = $3, role = $4, oidc_subject = $5, updated_at = $6 WHERE id = $1', [
        account.userId,
        changed.name,
        changed.email,
        role,
        subject,
        now,
      ]);
      await audit(tx, now, {
        actorId: null,
        action: 'user.update',
        entity: 'user',
        entityId: account.userId,
        fields: fields.map((f) => (f === 'subject' ? 'singleSignOn' : f)),
        detail: account.role === role ? '' : `${account.role} > ${role}`,
      });
    }
    return signedIn(changed);
  });
}
