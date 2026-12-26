import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import type { Queryable } from '../db/database.ts';
import type { Viewer } from '../policy.ts';
import type { EndedSession, ProviderTokens } from './oidc.ts';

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

/** What a session that began with single sign-on keeps from the provider. Never sent to the browser, never logged. */
export interface ProviderSession {
  /** For signing out at the provider too. */
  idToken: string;
  /** For asking the suite's dashboard, or null when the application does not. */
  tokens: ProviderTokens | null;
}

// The key comes from the session token, of which the database has only a hash. So a copy of the database is not enough
// to use the person's tokens.
const providerKey = (token: string) => Buffer.from(hkdfSync('sha256', token, '', 'jsp-staffmanager provider tokens', 32));

function seal(token: string, provider: ProviderSession): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', providerKey(token), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(provider), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

function open(token: string, sealed: string): ProviderSession | null {
  try {
    const raw = Buffer.from(sealed, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', providerKey(token), raw.subarray(0, 12), { authTagLength: 16 });
    decipher.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')) as ProviderSession;
  } catch {
    return null;
  }
}

/**
 * Creates a session and returns the raw token. Only its SHA-256 hash is stored. `sid` is the id of the provider's
 * session, not encrypted, because the provider names it when the person signs out there.
 */
export async function createSession(
  db: Queryable,
  userId: number,
  policy: SessionPolicy,
  now: Date,
  provider?: ProviderSession,
  sid = '',
): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(now.getTime() + policy.maxHours * 3_600_000);
  await db.query('INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at, provider, sid) VALUES ($1, $2, $3, $3, $4, $5, $6)', [
    hashToken(token),
    userId,
    now,
    expires,
    provider ? seal(token, provider) : null,
    sid || null,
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

export async function providerSession(db: Queryable, token: string): Promise<ProviderSession | null> {
  const { rows } = await db.query<{ provider: string | null }>('SELECT provider FROM sessions WHERE token_hash = $1', [hashToken(token)]);
  return rows[0]?.provider ? open(token, rows[0].provider) : null;
}

export async function saveProviderSession(db: Queryable, token: string, provider: ProviderSession): Promise<void> {
  await db.query('UPDATE sessions SET provider = $2 WHERE token_hash = $1', [hashToken(token), seal(token, provider)]);
}

export async function deleteSession(db: Queryable, token: string): Promise<void> {
  await db.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}

/** Ends a person's sessions, except the one of `exceptToken`. */
export async function deleteUserSessions(db: Queryable, userId: number, exceptToken?: string | null): Promise<void> {
  await db.query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [userId, exceptToken ? hashToken(exceptToken) : '']);
}

/** Ends the sessions that came from single sign-on and have ended at the provider. Returns how many there were. */
export async function deleteProviderSessions(db: Queryable, ended: EndedSession): Promise<number> {
  const { rowCount } = ended.sid
    ? await db.query('DELETE FROM sessions WHERE sid = $1', [ended.sid])
    : await db.query('DELETE FROM sessions WHERE provider IS NOT NULL AND user_id IN (SELECT id FROM users WHERE oidc_subject = $1)', [ended.subject]);
  return rowCount ?? 0;
}
