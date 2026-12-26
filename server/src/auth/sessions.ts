import { createCipheriv, createDecipheriv, createHash, hkdfSync, randomBytes } from 'node:crypto';
import type { Db } from '../db/database.ts';
import type { EndedSession, ProviderTokens } from './oidc.ts';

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

/** AES-256-GCM key for the provider tokens of a session, derived from the raw session token. */
const tokenKey = (token: string) => Buffer.from(hkdfSync('sha256', token, '', 'business-checklists session provider tokens', 32));

/** Encrypts provider tokens for the session `token`: base64url of IV (12 bytes), tag (16 bytes) and ciphertext. */
function sealTokens(token: string, tokens: ProviderTokens): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', tokenKey(token), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify(tokens), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

function openTokens(token: string, sealed: string): ProviderTokens | null {
  if (!sealed) return null;
  try {
    const raw = Buffer.from(sealed, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', tokenKey(token), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const t = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8')) as ProviderTokens;
    return typeof t.accessToken === 'string' && typeof t.refreshToken === 'string' && typeof t.expiresAt === 'number' ? t : null;
  } catch {
    return null;
  }
}

/**
 * Creates a session and returns the raw token. Only its SHA-256 hash is stored. A single sign-on session keeps the
 * provider's ID token for signing out at the provider, the id of the provider's session (`sid`) and, when given, the person's provider tokens (encrypted) for
 * calls to the JSP-IT Business Suite dashboard.
 */
export function createSession(
  db: Db,
  userId: number,
  policy: SessionPolicy,
  now: Date,
  idToken = '',
  tokens: ProviderTokens | null = null,
  sid = '',
): string {
  const token = randomBytes(32).toString('base64url');
  const created = now.toISOString();
  const expires = new Date(now.getTime() + policy.maxHours * 3_600_000).toISOString();
  db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, last_seen_at, expires_at, id_token, provider_tokens, sid) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  ).run(hashToken(token), userId, created, created, expires, idToken, tokens ? sealTokens(token, tokens) : '', sid);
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

/** The provider tokens of the session `token`, or null (a password session, or one from before they were kept). */
export function sessionProviderTokens(db: Db, token: string): ProviderTokens | null {
  const row = db.prepare('SELECT provider_tokens FROM sessions WHERE token_hash = ?').get(hashToken(token)) as { provider_tokens: string } | undefined;
  return row ? openTokens(token, row.provider_tokens) : null;
}

/** Replaces the provider tokens of the session `token`; null removes them. */
export function setSessionProviderTokens(db: Db, token: string, tokens: ProviderTokens | null): void {
  db.prepare('UPDATE sessions SET provider_tokens = ? WHERE token_hash = ?').run(tokens ? sealTokens(token, tokens) : '', hashToken(token));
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

/** Ends the sessions that came from single sign-on and have ended at the provider. Returns how many there were. */
export function deleteProviderSessions(db: Db, ended: EndedSession): number {
  const result = ended.sid
    ? db.prepare('DELETE FROM sessions WHERE sid = ?').run(ended.sid)
    : db.prepare("DELETE FROM sessions WHERE id_token <> '' AND user_id IN (SELECT id FROM users WHERE oidc_subject = ?)").run(ended.subject);
  return Number(result.changes);
}
