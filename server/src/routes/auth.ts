import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../http.ts';
import { HttpError, parse, requireUser, sessionCookie } from '../http.ts';
import { getDummyHash, hashPassword, verifyPassword } from '../auth/password.ts';
import { createSession, deleteSession, deleteUserSessions, SESSION_COOKIE } from '../auth/sessions.ts';
import { transaction } from '../db/database.ts';
import { changePasswordBody, loginBody, profileBody, setupBody } from '../validation.ts';
import { getSettings, setSetting } from './admin.ts';

export function userCount(ctx: AppContext): number {
  return (ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
}

export async function createUser(
  ctx: AppContext,
  u: { name: string; email: string; password: string; role: 'admin' | 'manager' | 'employee'; locale: 'en' | 'fi' },
): Promise<number> {
  const hash = await hashPassword(u.password);
  const ts = ctx.now().toISOString();
  const exists = ctx.db.prepare('SELECT 1 FROM users WHERE email = ?').get(u.email);
  if (exists) throw new HttpError(409, 'A user with this email already exists', 'email_taken');
  const res = ctx.db
    .prepare('INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(u.email, u.name, hash, u.role, u.locale, ts, ts);
  return Number(res.lastInsertRowid);
}

export async function registerAuthRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const policy = { idleMinutes: ctx.config.sessionIdleMinutes, maxHours: ctx.config.sessionMaxHours };
  const maxAge = ctx.config.sessionMaxHours * 3600;

  app.get('/api/auth/status', async (req) => ({
    setupRequired: userCount(ctx) === 0,
    user: req.user,
    organizationName: req.user ? getSettings(ctx).organizationName : undefined,
  }));

  /** First-run setup: creates the first administrator. Only allowed while no users exist. */
  app.post('/api/auth/setup', async (req, reply) => {
    const body = parse(setupBody, req.body);
    const hash = await hashPassword(body.password);
    const ts = ctx.now().toISOString();
    const userId = transaction(ctx.db, () => {
      if (userCount(ctx) > 0) throw new HttpError(409, 'Setup has already been completed', 'setup_done');
      const res = ctx.db
        .prepare(
          "INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES (?, ?, ?, 'admin', ?, ?, ?)",
        )
        .run(body.email, body.name, hash, body.locale, ts, ts);
      setSetting(ctx, 'organizationName', body.organizationName);
      return Number(res.lastInsertRowid);
    });
    const token = createSession(ctx.db, userId, policy, ctx.now());
    reply.header('Set-Cookie', sessionCookie(token, ctx.config, maxAge));
    return reply.status(201).send({ ok: true });
  });

  app.post('/api/auth/login', async (req, reply) => {
    const body = parse(loginBody, req.body);
    const keys = [`ip:${req.ip}`, `email:${body.email}`];
    if (keys.some((k) => ctx.loginLimiter.isBlocked(k))) {
      throw new HttpError(429, 'Too many failed sign-in attempts. Try again later.', 'rate_limited');
    }
    const user = ctx.db.prepare('SELECT id, password_hash, disabled FROM users WHERE email = ?').get(body.email) as
      | { id: number; password_hash: string; disabled: number }
      | undefined;
    // Always run one hash verification so response time does not reveal whether the account exists.
    const ok = await verifyPassword(body.password, user?.password_hash ?? (await getDummyHash()));
    if (!user || !ok || user.disabled) {
      keys.forEach((k) => ctx.loginLimiter.fail(k));
      throw new HttpError(401, 'Invalid email or password', 'invalid_credentials');
    }
    ctx.loginLimiter.reset(`email:${body.email}`);
    const token = createSession(ctx.db, user.id, policy, ctx.now());
    reply.header('Set-Cookie', sessionCookie(token, ctx.config, maxAge));
    return { ok: true };
  });

  app.post('/api/auth/logout', async (req, reply) => {
    if (req.sessionToken) deleteSession(ctx.db, req.sessionToken);
    reply.header('Set-Cookie', sessionCookie('', ctx.config, 0));
    return { ok: true };
  });

  app.get('/api/me', async (req) => requireUser(req));

  app.patch('/api/me', async (req) => {
    const user = requireUser(req);
    const body = parse(profileBody, req.body);
    ctx.db
      .prepare('UPDATE users SET name = COALESCE(?, name), locale = COALESCE(?, locale), updated_at = ? WHERE id = ?')
      .run(body.name ?? null, body.locale ?? null, ctx.now().toISOString(), user.id);
    return ctx.db.prepare('SELECT id, email, name, role, locale FROM users WHERE id = ?').get(user.id);
  });

  app.post('/api/me/password', async (req) => {
    const user = requireUser(req);
    const body = parse(changePasswordBody, req.body);
    const row = ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(user.id) as { password_hash: string };
    if (!(await verifyPassword(body.currentPassword, row.password_hash))) {
      throw new HttpError(400, 'Current password is incorrect', 'wrong_password');
    }
    const hash = await hashPassword(body.newPassword);
    ctx.db.prepare('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hash, ctx.now().toISOString(), user.id);
    // Sign out every other session of this user.
    deleteUserSessions(ctx.db, user.id, req.sessionToken ?? undefined);
    return { ok: true };
  });
}

export { SESSION_COOKIE };
