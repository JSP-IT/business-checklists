import { createHash, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../http.ts';
import { HttpError, parse, parseCookies, requireUser, sessionCookie } from '../http.ts';
import type { Config } from '../config.ts';
import { getDummyHash, hasPassword, hashPassword, verifyPassword } from '../auth/password.ts';
import { createSession, deleteSession, deleteUserSessions, SESSION_COOKIE, sessionIdToken } from '../auth/sessions.ts';
import { transaction } from '../db/database.ts';
import { changePasswordBody, loginBody, profileBody, setupBody } from '../validation.ts';
import { getSettings, setSetting } from './admin.ts';

const COOKIE_PREFIX = SESSION_COOKIE.split('_')[0];
/** Set when the sign-in page goes to single sign-on by itself. While it lasts, the page waits for a click (loop guard). */
export const SSO_AUTO_COOKIE = `${COOKIE_PREFIX}_sso_auto`;
/** Set at sign-out with single sign-on only. The sign-in page then says so and does not go to single sign-on by itself. */
export const SIGNED_OUT_COOKIE = `${COOKIE_PREFIX}_signed_out`;

/** A short-lived flag for the sign-in page. SameSite=Lax, as the provider's redirects back to the app are cross-site. */
function flagCookie(name: string, value: string, config: Config, maxAgeSeconds: number): string {
  const attrs = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSeconds}`];
  if (config.cookieSecure) attrs.push('Secure');
  return attrs.join('; ');
}

/** Saves the person's language. */
export function saveLocale(ctx: Pick<AppContext, 'db' | 'now'>, userId: number, locale: 'en' | 'fi'): void {
  ctx.db.prepare('UPDATE users SET locale = ?, updated_at = ? WHERE id = ?').run(locale, ctx.now().toISOString(), userId);
}

export function userCount(ctx: Pick<AppContext, 'db'>): number {
  return (ctx.db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n;
}

/**
 * Active administrators besides `except`. In isolated mode only those with a password count, as nobody else can sign in.
 * Example people never do.
 */
export function adminCount(ctx: Pick<AppContext, 'db' | 'config'>, except = 0): number {
  const withPassword = ctx.config.isolated ? "AND demo = 0 AND password_hash LIKE 'scrypt$%'" : '';
  const row = ctx.db.prepare(`SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0 AND id <> ? ${withPassword}`).get(except);
  return (row as { n: number }).n;
}

export type SetupState = 'done' | 'first' | 'code';

/**
 * `first`: there are no accounts, and the first visitor becomes the administrator. `code`: the app is in isolated mode
 * and no administrator has a password, because everyone has used single sign-on. There is data then, so the setup also
 * asks for the code from the server's log.
 */
export function setupState(ctx: Pick<AppContext, 'db' | 'config'>): SetupState {
  // The first administrator of a single sign-on only installation is the first person with the admin role.
  if (!ctx.config.localLogin) return 'done';
  if (userCount(ctx) === 0) return 'first';
  return ctx.config.isolated && adminCount(ctx) === 0 ? 'code' : 'done';
}

function sameCode(a: string, b: string): boolean {
  const digest = (s: string) => createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(a), digest(b));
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

  const { localLogin, oidc, suiteUrl } = ctx.config;
  /** With single sign-on only (AUTH_LOCAL_LOGIN=false) there is no password sign-in, setup or password management. */
  const requireLocalLogin = () => {
    if (!localLogin) throw new HttpError(404, 'Not found', 'not_found');
  };
  /** With single sign-on only, the sign-in page goes straight to the provider (see ssoAuto in the status). */
  const ssoOnly = oidc !== null && !localLogin;
  const canChangePassword = (userId: number) =>
    localLogin && hasPassword((ctx.db.prepare('SELECT password_hash FROM users WHERE id = ?').get(userId) as { password_hash: string }).password_hash);

  app.get('/api/auth/status', async (req, reply) => {
    const cookies = parseCookies(req.headers.cookie);
    const signedOut = ssoOnly && !req.user && cookies[SIGNED_OUT_COOKIE] === '1';
    // The sign-in page goes to single sign-on by itself, except right after sign-out, and at most once a minute, so
    // that a browser that does not keep the session cookie cannot loop.
    const ssoAuto = ssoOnly && !req.user && !signedOut && !cookies[SSO_AUTO_COOKIE];
    if (ssoAuto) reply.header('Set-Cookie', flagCookie(SSO_AUTO_COOKIE, '1', ctx.config, 60));
    else if (req.user && cookies[SIGNED_OUT_COOKIE]) reply.header('Set-Cookie', flagCookie(SIGNED_OUT_COOKIE, '', ctx.config, 0));
    const setup = req.user ? 'done' : setupState(ctx);
    return {
      setupRequired: setup !== 'done',
      ...(setup === 'code' ? { setupCode: true } : {}),
      user: req.user,
      organizationName: req.user ? getSettings(ctx).organizationName : undefined,
      localLogin,
      sso: oidc ? { providerName: oidc.providerName } : null,
      suiteUrl,
      // Whether the pages show the suite bar (bell and messages): SUITE_URL with single sign-on.
      suiteBar: ctx.suiteBar !== null,
      canChangePassword: req.user ? canChangePassword(req.user.id) : undefined,
      // Administrators see on every page that the app is in isolated mode.
      ...(ctx.config.isolated && req.user?.role === 'admin' ? { isolated: true } : {}),
      // Only with single sign-on only: otherwise the sign-in page is as it was.
      ...(ssoOnly ? { ssoAuto, signedOut } : {}),
    };
  });

  /**
   * First-run setup: creates the first administrator. Only allowed while no users exist, or with the code from the
   * server's log when isolated mode has left no administrator who can sign in (see setupState).
   */
  app.post('/api/auth/setup', async (req, reply) => {
    requireLocalLogin();
    const body = parse(setupBody, req.body);
    const limiterKey = `setup:${req.ip}`;
    if (ctx.loginLimiter.isBlocked(limiterKey)) throw new HttpError(429, 'Too many failed attempts. Try again later.', 'rate_limited');
    const allowed = (): SetupState => {
      const setup = setupState(ctx);
      if (setup === 'done') throw new HttpError(409, 'Setup has already been completed', 'setup_done');
      if (setup === 'code' && !sameCode(body.code, ctx.setupCode)) {
        ctx.loginLimiter.fail(limiterKey);
        throw new HttpError(400, 'The code is not correct', 'wrong_setup_code');
      }
      return setup;
    };
    allowed();
    const hash = await hashPassword(body.password);
    const ts = ctx.now().toISOString();
    const userId = transaction(ctx.db, () => {
      // Checked again: another setup may have finished while the password was hashed.
      const setup = allowed();
      const existing = ctx.db.prepare('SELECT id, demo FROM users WHERE email = ?').get(body.email) as { id: number; demo: number } | undefined;
      if (existing) {
        if (existing.demo) throw new HttpError(409, 'A user with this email already exists', 'email_taken');
        // The person's account from single sign-on gets the password. Its link to the provider stays for later.
        ctx.db.prepare("UPDATE users SET password_hash = ?, role = 'admin', disabled = 0, updated_at = ? WHERE id = ?").run(hash, ts, existing.id);
        deleteUserSessions(ctx.db, existing.id);
        return existing.id;
      }
      const res = ctx.db
        .prepare(
          "INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES (?, ?, ?, 'admin', ?, ?, ?)",
        )
        .run(body.email, body.name, hash, body.locale, ts, ts);
      if (setup === 'first') setSetting(ctx, 'organizationName', body.organizationName);
      return Number(res.lastInsertRowid);
    });
    const token = createSession(ctx.db, userId, policy, ctx.now());
    reply.header('Set-Cookie', sessionCookie(token, ctx.config, maxAge));
    return reply.status(201).send({ ok: true });
  });

  app.post('/api/auth/login', async (req, reply) => {
    requireLocalLogin();
    const body = parse(loginBody, req.body);
    const keys = [`ip:${req.ip}`, `email:${body.email}`];
    if (keys.some((k) => ctx.loginLimiter.isBlocked(k))) {
      throw new HttpError(429, 'Too many failed sign-in attempts. Try again later.', 'rate_limited');
    }
    const user = ctx.db.prepare('SELECT id, password_hash, disabled, demo FROM users WHERE email = ?').get(body.email) as
      | { id: number; password_hash: string; disabled: number; demo: number }
      | undefined;
    // Always run one hash verification so response time does not reveal whether the account exists or has a password
    // (users created by single sign-on have none).
    const usable = user && hasPassword(user.password_hash);
    const ok = (await verifyPassword(body.password, usable ? user.password_hash : await getDummyHash())) && usable;
    // Demo users are never real people and cannot sign in, even if someone gave them a password.
    if (!user || !ok || user.disabled || user.demo) {
      keys.forEach((k) => ctx.loginLimiter.fail(k));
      throw new HttpError(401, 'Invalid email or password', 'invalid_credentials');
    }
    ctx.loginLimiter.reset(`email:${body.email}`);
    const token = createSession(ctx.db, user.id, policy, ctx.now());
    reply.header('Set-Cookie', sessionCookie(token, ctx.config, maxAge));
    return { ok: true };
  });

  /** Ends the session. A single sign-on session also ends at the provider: the client goes to logoutUrl. */
  app.post('/api/auth/logout', async (req, reply) => {
    let idToken = '';
    if (req.sessionToken) {
      idToken = sessionIdToken(ctx.db, req.sessionToken);
      // Deleting the session discards the person's provider tokens with it.
      deleteSession(ctx.db, req.sessionToken);
      ctx.suiteBar?.forget(req.sessionToken);
    }
    const cookies = [sessionCookie('', ctx.config, 0)];
    // The provider returns to the app's start page; the sign-in page there shows a notice instead of signing in again.
    if (ssoOnly) cookies.push(flagCookie(SIGNED_OUT_COOKIE, '1', ctx.config, 600));
    reply.header('Set-Cookie', cookies);
    const logoutUrl = ctx.oidc && idToken ? await ctx.oidc.logoutUrl(idToken) : null;
    return logoutUrl ? { ok: true, logoutUrl } : { ok: true };
  });

  app.get('/api/me', async (req) => requireUser(req));

  app.patch('/api/me', async (req) => {
    const user = requireUser(req);
    const body = parse(profileBody, req.body);
    ctx.db
      .prepare('UPDATE users SET name = COALESCE(?, name), locale = COALESCE(?, locale), updated_at = ? WHERE id = ?')
      .run(body.name ?? null, body.locale ?? null, ctx.now().toISOString(), user.id);
    // The person's own choice holds in the whole suite: the dashboard is told, at most 3 seconds and errors ignored.
    if (body.locale && !body.fromSuite && ctx.suiteBar && req.sessionToken) {
      await ctx.suiteBar.tellLanguage(req.sessionToken, body.locale, req.log);
    }
    return ctx.db.prepare('SELECT id, email, name, role, locale FROM users WHERE id = ?').get(user.id);
  });

  app.post('/api/me/password', async (req) => {
    const user = requireUser(req);
    if (!canChangePassword(user.id)) throw new HttpError(404, 'Not found', 'not_found');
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
