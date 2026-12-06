import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../db/database.ts';

export const SESSION_COOKIE = 'bc_session';

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'manager' | 'employee';
  locale: 'en' | 'fi';
}

export interface SessionPolicy {
  idleMinutes: number;
  maxHours: number;
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Creates a session and returns the raw token. Only its SHA-256 hash is stored. A single sign-on session keeps the
 * provider's ID token for signing out at the provider.
 */
export function createSession(db: Db, userId: number, policy: SessionPolicy, now: Date, idToken = ''): string {
  const token = randomBytes(32).toString('base64url');
  const created = now.toISOString();
  const expires = new Date(now.getTime() + policy.maxHours * 3_600_000).toISOString();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at, id_token) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(hashToken(token), userId, created, created, expires, idToken);
  // Opportunistic cleanup of expired sessions.
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(created);
  return token;
}

/** Resolves a session token to its active user, or null. Refreshes the idle timer. */
export function resolveSession(db: Db, token: string, policy: SessionPolicy, now: Date): SessionUser | null {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const hash = hashToken(token);
  const row = db
    .prepare(
      `SELECT s.last_seen_at, s.expires_at, u.id, u.email, u.name, u.role, u.locale, u.disabled
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = ?`,
    )
    .get(hash) as
    | (SessionUser & { last_seen_at: string; expires_at: string; disabled: number })
    | undefined;
  if (!row) return null;
  const idleLimit = new Date(row.last_seen_at).getTime() + policy.idleMinutes * 60_000;
  if (row.disabled || now.toISOString() >= row.expires_at || now.getTime() >= idleLimit) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
    return null;
  }
  // Write at most once a minute to keep reads cheap.
  if (now.getTime() - new Date(row.last_seen_at).getTime() > 60_000) {
    db.prepare('UPDATE sessions SET last_seen_at = ? WHERE token_hash = ?').run(now.toISOString(), hash);
  }
  return { id: row.id, email: row.email, name: row.name, role: row.role, locale: row.locale };
}

/** The ID token of a single sign-on session, or '' for a password session. */
export function sessionIdToken(db: Db, token: string): string {
  const row = db.prepare('SELECT id_token FROM sessions WHERE token_hash = ?').get(hashToken(token)) as { id_token: string } | undefined;
  return row?.id_token ?? '';
}

export function deleteSession(db: Db, token: string): void {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(token));
}

export function deleteUserSessions(db: Db, userId: number, exceptToken?: string): void {
  if (exceptToken) {
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash <> ?').run(userId, hashToken(exceptToken));
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}
