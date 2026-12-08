import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../http.ts';
import { HttpError, parse, requireRole, requireUser } from '../http.ts';
import { hashPassword } from '../auth/password.ts';
import { deleteUserSessions } from '../auth/sessions.ts';
import { transaction } from '../db/database.ts';
import { createUserBody, idParams, settingsBody, updateUserBody } from '../validation.ts';
import { createUser } from './auth.ts';

export interface Settings {
  organizationName: string;
}

export function getSettings(ctx: Pick<AppContext, 'db'>): Settings {
  const rows = ctx.db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const map = new Map(rows.map((r) => [r.key, r.value]));
  return { organizationName: map.get('organizationName') ?? '' };
}

/** Saves a setting. A value saved here is real, even if the demo data filled it in. */
export function setSetting(ctx: Pick<AppContext, 'db'>, key: keyof Settings, value: string): void {
  ctx.db
    .prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, demo = 0')
    .run(key, value);
}

const USER_COLUMNS = 'id, email, name, role, locale, disabled, created_at AS createdAt';

export async function registerAdminRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.get('/api/settings', async (req) => {
    requireUser(req);
    return getSettings(ctx);
  });

  app.put('/api/settings', async (req) => {
    requireRole(req, 'admin');
    const body = parse(settingsBody, req.body);
    setSetting(ctx, 'organizationName', body.organizationName);
    return getSettings(ctx);
  });

  /** Names of active users, for choosing participants and responsible persons. Any signed-in user. */
  app.get('/api/users/directory', async (req) => {
    requireUser(req);
    return ctx.db.prepare('SELECT id, name, email FROM users WHERE disabled = 0 ORDER BY name COLLATE NOCASE').all();
  });

  app.get('/api/users', async (req) => {
    requireRole(req, 'admin');
    return (ctx.db.prepare(`SELECT ${USER_COLUMNS} FROM users ORDER BY name COLLATE NOCASE`).all() as { disabled: number }[]).map(
      (u) => ({ ...u, disabled: u.disabled === 1 }),
    );
  });

  app.post('/api/users', async (req, reply) => {
    requireRole(req, 'admin');
    // With single sign-on only, people are added in the single sign-on service.
    if (!ctx.config.localLogin) throw new HttpError(404, 'Not found', 'not_found');
    const body = parse(createUserBody, req.body);
    const id = await createUser(ctx, body);
    return reply.status(201).send({ id });
  });

  app.patch('/api/users/:id', async (req) => {
    const admin = requireRole(req, 'admin');
    const { id } = parse(idParams, req.params);
    const body = parse(updateUserBody, req.body);
    if (body.password && !ctx.config.localLogin) {
      throw new HttpError(400, 'Passwords are managed in the single sign-on service', 'password_not_allowed');
    }
    const hash = body.password ? await hashPassword(body.password) : null;
    transaction(ctx.db, () => {
      const target = ctx.db.prepare('SELECT role, disabled FROM users WHERE id = ?').get(id) as
        | { role: string; disabled: number }
        | undefined;
      if (!target) throw new HttpError(404, 'User not found', 'not_found');
      const demoting = (body.role && body.role !== 'admin') || body.disabled === true;
      if (target.role === 'admin' && !target.disabled && demoting) {
        const admins = (
          ctx.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND disabled = 0").get() as { n: number }
        ).n;
        if (admins <= 1) throw new HttpError(409, 'At least one active administrator is required', 'last_admin');
      }
      if (id === admin.id && body.disabled) throw new HttpError(409, 'You cannot disable your own account', 'self_disable');
      ctx.db
        .prepare(
          `UPDATE users SET name = COALESCE(?, name), role = COALESCE(?, role), locale = COALESCE(?, locale),
             disabled = COALESCE(?, disabled), password_hash = COALESCE(?, password_hash), updated_at = ? WHERE id = ?`,
        )
        .run(
          body.name ?? null,
          body.role ?? null,
          body.locale ?? null,
          body.disabled === undefined ? null : body.disabled ? 1 : 0,
          hash,
          ctx.now().toISOString(),
          id,
        );
      // A role change, disabling or a password reset ends the user's existing sessions.
      if (body.role || body.disabled || hash) deleteUserSessions(ctx.db, id);
    });
    const u = ctx.db.prepare(`SELECT ${USER_COLUMNS} FROM users WHERE id = ?`).get(id) as { disabled: number };
    return { ...u, disabled: u.disabled === 1 };
  });
}
