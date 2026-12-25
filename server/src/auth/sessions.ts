import { createHash, randomBytes } from 'node:crypto';
import type { Queryable } from '../db/database.ts';
import type { Viewer } from '../policy.ts';

export const SESSION_COOKIE = 'sm_session';

export interface SessionUser extends Viewer {
  email: string;
  name: string;
  locale: 'fi' | 'en';
}

export interface SessionPolicy {
  idleMinutes: number;
  maxHours: number;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** Creates a session and returns the raw token. Only its SHA-256 hash is stored. */
export async function createSession(db: Queryable, userId: number, policy: SessionPolicy, now: Date): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(now.getTime() + policy.maxHours * 3_600_000);
  await db.query('INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at) VALUES ($1, $2, $3, $3, $4)', [
    hashToken(token),
    userId,
    now,
    expires,
  ]);
  // Expired sessions go away in passing.
  await db.query('DELETE FROM sessions WHERE expires_at < $1', [now]);
  return token;
}

/**
 * The person of a session token, or null. The role, the account's state and the employee link are read on every
 * request, so a change takes effect at once.
 */
export async function resolveSession(db: Queryable, token: string, policy: SessionPolicy, now: Date): Promise<SessionUser | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const hash = hashToken(token);
  const { rows } = await db.query<SessionUser & { disabled: boolean; lastSeenAt: Date; expiresAt: Date }>(
    `SELECT u.id AS "userId", u.email, u.name, u.role, u.locale, u.disabled, e.id AS "employeeId",
            s.last_seen_at AS "lastSeenAt", s.expires_at AS "expiresAt"
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       LEFT JOIN employees e ON e.user_id = u.id AND e.archived_at IS NULL
      WHERE s.token_hash = $1`,
    [hash],
  );
  const row = rows[0];
  if (!row) return null;
  const { disabled, lastSeenAt, expiresAt, ...user } = row;
  const idleFor = now.getTime() - lastSeenAt.getTime();
  if (disabled || now >= expiresAt || idleFor >= policy.idleMinutes * 60_000) {
    await db.query('DELETE FROM sessions WHERE token_hash = $1', [hash]);
    return null;
  }
  // At most one write a minute.
  if (idleFor > 60_000) await db.query('UPDATE sessions SET last_seen_at = $1 WHERE token_hash = $2', [now, hash]);
  return user;
}

export async function deleteSession(db: Queryable, token: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}

/** Ends a person's sessions, except the one of `exceptToken`. */
export async function deleteUserSessions(db: Queryable, userId: number, exceptToken?: string | null): Promise<void> {
  await db.query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [userId, exceptToken ? hashToken(exceptToken) : '']);
}
