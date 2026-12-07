// Links people who sign in with single sign-on to local users (integration contract, "Linking people to local
// users").
import type { Db } from '../db/database.ts';
import { transaction } from '../db/database.ts';
import { NO_PASSWORD } from './password.ts';
import type { SessionUser } from './sessions.ts';
import type { Identity } from './oidc.ts';

type Role = SessionUser['role'];
type Locale = SessionUser['locale'];

/** The app's roles, from least to most privileged. */
export const ROLES_BY_PRIVILEGE: readonly Role[] = ['employee', 'manager', 'admin'];

/** Why a person cannot sign in; each has a translated message. */
export type LinkRefusal = 'no_access' | 'no_email' | 'email_conflict' | 'inactive';

export type LinkResult = { ok: true; userId: number } | { ok: false; reason: LinkRefusal };

const cleanName = (s: string) => s.replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, 120);

/**
 * Finds or creates the local user of a single sign-on identity and brings their name, email and role up to date:
 *
 * 1. the user linked to the token's subject;
 * 2. otherwise the user with the token's email address, if the provider has verified it and it is not a demo user
 *    (the user gets linked);
 * 3. otherwise a new user without a usable password.
 *
 * The provider decides the role, so the last-administrator rule of the user admin does not apply. A deactivated user
 * stays deactivated and is refused.
 */
export function linkIdentity(db: Db, identity: Identity, role: Role | null, locale: Locale, now: Date): LinkResult {
  if (!role) return { ok: false, reason: 'no_access' };
  const email = identity.email.trim().toLowerCase();
  if (!identity.subject || !email || email.length > 254 || !email.includes('@')) return { ok: false, reason: 'no_email' };
  const name = cleanName(identity.name) || email;
  const ts = now.toISOString();

  return transaction(db, (): LinkResult => {
    const linked = db.prepare('SELECT id, email, disabled FROM users WHERE oidc_subject = ?').get(identity.subject) as
      | { id: number; email: string; disabled: number }
      | undefined;
    if (linked) {
      // Take a changed email address only if no other user has it.
      const taken = db.prepare('SELECT 1 FROM users WHERE email = ? AND id <> ?').get(email, linked.id);
      db.prepare('UPDATE users SET email = ?, name = ?, role = ?, updated_at = ? WHERE id = ?').run(
        taken ? linked.email : email,
        name,
        role,
        ts,
        linked.id,
      );
      return linked.disabled ? { ok: false, reason: 'inactive' } : { ok: true, userId: linked.id };
    }

    const byEmail = db.prepare('SELECT id, oidc_subject, disabled, demo FROM users WHERE email = ?').get(email) as
      | { id: number; oidc_subject: string | null; disabled: number; demo: number }
      | undefined;
    if (byEmail) {
      // Already linked to another single sign-on account, the provider has not verified the address, or a demo user
      // (who is never a real person).
      if (byEmail.oidc_subject || !identity.emailVerified || byEmail.demo) return { ok: false, reason: 'email_conflict' };
      db.prepare('UPDATE users SET oidc_subject = ?, name = ?, role = ?, updated_at = ? WHERE id = ?').run(
        identity.subject,
        name,
        role,
        ts,
        byEmail.id,
      );
      return byEmail.disabled ? { ok: false, reason: 'inactive' } : { ok: true, userId: byEmail.id };
    }

    const res = db
      .prepare(
        'INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at, oidc_subject) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(email, name, NO_PASSWORD, role, locale, ts, ts, identity.subject);
    return { ok: true, userId: Number(res.lastInsertRowid) };
  });
}
