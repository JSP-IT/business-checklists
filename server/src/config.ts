import { resolve } from 'node:path';

export interface Config {
  host: string;
  port: number;
  databasePath: string;
  /** Directory with the built web client, or null to serve the API only. */
  clientDir: string | null;
  /** Mark session cookies Secure. Turn on whenever the app is served over HTTPS. */
  cookieSecure: boolean;
  /** Session lifetime without activity, in minutes. */
  sessionIdleMinutes: number;
  /** Maximum session lifetime, in hours. */
  sessionMaxHours: number;
  /** Optional first administrator created on start when the database has no users. */
  bootstrapAdmin: { email: string; password: string; name: string } | null;
  trustProxy: boolean;
  logLevel: string;
}

function bool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function int(value: string | undefined, fallback: number, min: number, max: number): number {
  if (value === undefined || value === '') return fallback;
  const n = Number.parseInt(value, 10);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new Error(`Invalid configuration value "${value}": expected an integer between ${min} and ${max}`);
  }
  return n;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production';
  const adminEmail = env.ADMIN_EMAIL?.trim();
  const adminPassword = env.ADMIN_PASSWORD;
  return {
    host: env.HOST ?? (production ? '0.0.0.0' : '127.0.0.1'),
    port: int(env.PORT, 3000, 1, 65535),
    databasePath: resolve(env.DATABASE_PATH ?? './data/business-checklists.db'),
    clientDir: env.CLIENT_DIR === '' ? null : resolve(env.CLIENT_DIR ?? '../client/dist'),
    cookieSecure: bool(env.COOKIE_SECURE, production),
    sessionIdleMinutes: int(env.SESSION_IDLE_MINUTES, 480, 5, 60 * 24 * 30),
    sessionMaxHours: int(env.SESSION_MAX_HOURS, 24 * 7, 1, 24 * 90),
    bootstrapAdmin:
      adminEmail && adminPassword
        ? { email: adminEmail, password: adminPassword, name: env.ADMIN_NAME?.trim() || 'Administrator' }
        : null,
    trustProxy: bool(env.TRUST_PROXY, false),
    logLevel: env.LOG_LEVEL ?? (production ? 'info' : 'debug'),
  };
}
