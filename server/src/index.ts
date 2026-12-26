import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { openDatabase } from './db/database.ts';
import { hashPassword } from './auth/password.ts';
import { setupState } from './routes/auth.ts';

const config = loadConfig();
const db = openDatabase(config.databasePath);

// With single sign-on only, people come from the provider: the first person with the admin role administers the app.
if (config.bootstrapAdmin && config.localLogin) {
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (n === 0) {
    const ts = new Date().toISOString();
    db.prepare(
      "INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES (?, ?, ?, 'admin', 'en', ?, ?)",
    ).run(config.bootstrapAdmin.email.toLowerCase(), config.bootstrapAdmin.name, await hashPassword(config.bootstrapAdmin.password), ts, ts);
  }
}

const app = await buildApp({ config, db, logger: { level: config.logLevel } });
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

// Create the checklists of recurring schedules on start and every ten minutes, so they are waiting for people at the
// start of the day even if nobody opens the app.
const generate = () => {
  try {
    const created = app.ctx.checklists.generateDue();
    if (created > 0) app.log.info({ created }, 'created scheduled checklists');
  } catch (err) {
    app.log.error(err, 'creating scheduled checklists failed');
  }
};
generate();
const timer = setInterval(generate, 10 * 60_000);
timer.unref();

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  clearInterval(timer);
  await app.close();
  db.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ host: config.host, port: config.port });
