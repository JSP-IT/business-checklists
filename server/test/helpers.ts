import type { FastifyInstance, InjectOptions } from 'fastify';
import { buildApp } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { openDatabase, type Db } from '../src/db/database.ts';
import { CSRF_HEADER, CSRF_VALUE } from '../src/http.ts';

export interface TestApp {
  app: FastifyInstance;
  db: Db;
  config: Config;
  clock: { now: Date };
}

export async function makeApp(now = new Date('2026-06-10T09:00:00'), overrides: Partial<Config> = {}): Promise<TestApp> {
  const config: Config = {
    ...loadConfig({ NODE_ENV: 'test' }),
    databasePath: ':memory:',
    clientDir: null,
    cookieSecure: false,
    // Tests move the clock by days and months; keep sessions alive across those jumps.
    sessionIdleMinutes: 60 * 24 * 365,
    sessionMaxHours: 24 * 365,
    ...overrides,
  };
  const db = openDatabase(':memory:');
  const clock = { now };
  const app = await buildApp({ config, db, now: () => clock.now });
  return { app, db, config, clock };
}

/** A tiny HTTP client that keeps the session cookie and sends the CSRF header, like the web client. */
export class Client {
  cookie = '';
  userId = 0;
  private readonly app: FastifyInstance;

  constructor(app: FastifyInstance) {
    this.app = app;
  }

  async request(method: InjectOptions['method'], url: string, body?: unknown, extraHeaders: Record<string, string> = {}) {
    const headers: Record<string, string> = { [CSRF_HEADER]: CSRF_VALUE, ...extraHeaders };
    if (this.cookie) headers.cookie = this.cookie;
    const res = await this.app.inject({ method, url, headers, ...(body !== undefined ? { payload: body as object } : {}) });
    const set = res.headers['set-cookie'];
    if (set) {
      const value = (Array.isArray(set) ? set[0]! : set).split(';')[0]!;
      this.cookie = value.endsWith('=') ? '' : value;
    }
    return res;
  }

  get(url: string) {
    return this.request('GET', url);
  }
  post(url: string, body?: unknown) {
    return this.request('POST', url, body ?? {});
  }
  put(url: string, body: unknown) {
    return this.request('PUT', url, body);
  }
  patch(url: string, body: unknown) {
    return this.request('PATCH', url, body);
  }
  delete(url: string) {
    return this.request('DELETE', url);
  }
}

export const ADMIN = { name: 'Admin User', email: 'admin@example.com', password: 'correct horse battery', organizationName: 'Test Oy' };

/** Completes first-run setup and returns a signed-in admin client. */
export async function setupAdmin(app: FastifyInstance): Promise<Client> {
  const c = new Client(app);
  const res = await c.post('/api/auth/setup', ADMIN);
  if (res.statusCode !== 201) throw new Error(`setup failed: ${res.body}`);
  return c;
}

/** Creates a user as admin and returns a client signed in as that user. */
export async function userClient(app: FastifyInstance, admin: Client, role: 'admin' | 'manager' | 'employee', email: string): Promise<Client> {
  const password = 'another secret phrase';
  const res = await admin.post('/api/users', { name: `${role} user`, email, password, role });
  if (res.statusCode !== 201) throw new Error(`create user failed: ${res.body}`);
  const c = new Client(app);
  c.userId = (JSON.parse(res.body) as { id: number }).id;
  const login = await c.post('/api/auth/login', { email, password });
  if (login.statusCode !== 200) throw new Error(`login failed: ${login.body}`);
  return c;
}
