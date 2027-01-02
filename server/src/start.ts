import type { FastifyInstance } from 'fastify';
import { join } from 'node:path';
import { buildApp } from './app.ts';
import { loadConfig, OUTBOUND_SETTINGS, type Config } from './config.ts';
import { openDatabase, type Db } from './db/database.ts';
import { hashPassword } from './auth/password.ts';
import { setupState } from './routes/auth.ts';
import type { Hosting, RunningApp } from './organizations.ts';

/** Opens the database and builds the application of one organization. It does not listen yet. */
export async function startApp(config: Config, logger: object): Promise<RunningApp> {
  const db = openDatabase(config.databasePath);
  let app: FastifyInstance | undefined;
  try {
    await addFirstAdministrator(db, config);
    app = await buildApp({ config, db, logger });
    await app.ready();
    if (config.isolated) app.log.info({ ignored: config.ignoredSettings }, 'isolated mode: no outbound connections');
    if (setupState({ db, config }) === 'code') {
      app.log.warn({ code: app.setupCode }, 'no administrator has a password: the setup page makes one with this code, which changes at every start');
    }
    if (config.oidc) {
      app.log.info(
        { issuer: config.oidc.issuer, clientId: config.oidc.clientId, passwordSignIn: config.localLogin },
        'single sign-on on',
      );
    }
    const timer = makeScheduledChecklists(app);
    const running = app;
    return {
      app: running,
      close: async () => {
        clearInterval(timer);
        await running.close();
        db.close();
      },
    };
  } catch (err) {
    await app?.close();
    db.close();
    throw err;
  }
}

/**
 * Creates the checklists of recurring schedules on start and every ten minutes, so they are waiting for people at the
 * start of the day even if nobody opens the app.
 */
function makeScheduledChecklists(app: FastifyInstance): NodeJS.Timeout {
  const generate = () => {
    try {
      const created = app.ctx.checklists.generateDue();
      if (created > 0) app.log.info({ created }, 'created scheduled checklists');
    } catch (err) {
      app.log.error(err, 'creating scheduled checklists failed');
    }
  };
  generate();
  return setInterval(generate, 10 * 60_000).unref();
}

// With single sign-on only, people come from the provider: the first person with the admin role administers the app.
async function addFirstAdministrator(db: Db, config: Config): Promise<void> {
  if (!config.bootstrapAdmin || !config.localLogin) return;
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (n > 0) return;
  const ts = new Date().toISOString();
  db.prepare(
    "INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES (?, ?, ?, 'admin', 'en', ?, ?)",
  ).run(config.bootstrapAdmin.email.toLowerCase(), config.bootstrapAdmin.name, await hashPassword(config.bootstrapAdmin.password), ts, ts);
}

/** This application when one process serves several organizations (ORGANIZATIONS_PATH). */
export const hosting: Hosting = {
  name: 'Business Checklists',
  healthPath: '/api/health',
  shared: ['NODE_ENV', 'CLIENT_DIR', 'COOKIE_SECURE', 'SESSION_IDLE_MINUTES', 'SESSION_MAX_HOURS', 'TRUST_PROXY', 'LOG_LEVEL', 'ISOLATED_MODE'],
  own: [
    'PUBLIC_URL', 'AUTH_LOCAL_LOGIN', 'ISOLATED_MODE', 'COOKIE_SECURE', 'SESSION_IDLE_MINUTES', 'SESSION_MAX_HOURS',
    'ADMIN_EMAIL', 'ADMIN_PASSWORD', 'ADMIN_NAME', ...OUTBOUND_SETTINGS,
  ],
  database(settings, dataFolder) {
    settings.DATABASE_PATH = join(dataFolder, 'business-checklists.db');
    return settings.DATABASE_PATH;
  },
  start(settings, organization) {
    const config = loadConfig(settings);
    return startApp(config, { level: config.logLevel, base: { organization } });
  },
};
