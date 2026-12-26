// Isolated mode (ISOLATED_MODE=true): no connection to another server, whatever the other settings say. The server that
// all the settings name is a real one, which must not hear anything.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.ts';
import { openDatabase } from '../src/db/database.ts';
import { outboundFetch } from '../src/outbound.ts';
import { ADMIN, Client, makeApp, setupAdmin, userClient, type TestApp } from './helpers.ts';

let server: Server;
let address: string;
let connections = 0;
beforeAll(async () => {
  server = createServer((_req, res) => void res.end('{}'));
  server.on('connection', () => connections++);
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise((done) => server.close(done)));
beforeEach(() => {
  connections = 0;
});

const env = () => ({
  CLIENT_DIR: '',
  ISOLATED_MODE: 'true',
  PUBLIC_URL: 'https://app.example.test',
  OIDC_ISSUER: address,
  OIDC_CLIENT_SECRET: 'top-secret',
  AUTH_LOCAL_LOGIN: 'false',
  SUITE_URL: address,
  SUITE_INTERNAL_URL: address,
});
const IGNORED = ['OIDC_ISSUER', 'OIDC_CLIENT_SECRET', 'SUITE_URL', 'SUITE_INTERNAL_URL', 'AUTH_LOCAL_LOGIN'];
const isolatedApp = () => makeApp(undefined, loadConfig(env()));

/** An account that single sign-on made: it has no password. */
function ssoUser(t: TestApp, email: string, role: string): number {
  const ts = '2026-06-01T08:00:00.000Z';
  const res = t.db
    .prepare("INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at, oidc_subject) VALUES (?, ?, '!sso', ?, 'en', ?, ?, ?)")
    .run(email, email, role, ts, ts, `sub-${email}`);
  return Number(res.lastInsertRowid);
}

describe('isolated mode', () => {
  it('turns off every setting that would connect out, and names them', () => {
    expect(loadConfig(env())).toMatchObject({ isolated: true, oidc: null, suiteUrl: null, suiteInternalUrl: null, localLogin: true, ignoredSettings: IGNORED });
    // Also ones that are not valid or not readable: nothing of them is used.
    expect(loadConfig({ ISOLATED_MODE: 'true', OIDC_ISSUER: 'nonsense', OIDC_CLIENT_SECRET_FILE: '/not/there' }).ignoredSettings).toEqual(['OIDC_ISSUER', 'OIDC_CLIENT_SECRET_FILE']);
  });

  it('a value that is not true or false stops the start, and false or nothing changes nothing', () => {
    for (const ISOLATED_MODE of ['yes', '1', 'ture', 'TRUE ']) expect(() => loadConfig({ ISOLATED_MODE })).toThrow('ISOLATED_MODE must be true or false');
    const sso = { PUBLIC_URL: 'https://app.example.test', OIDC_ISSUER: 'https://auth.example.test', OIDC_CLIENT_SECRET: 's', SUITE_URL: 'https://suite.example.test' };
    for (const off of [{}, { ISOLATED_MODE: '' }, { ISOLATED_MODE: 'false' }]) {
      expect(loadConfig({ ...sso, ...off })).toMatchObject({ isolated: false, ignoredSettings: [], oidc: { issuer: sso.OIDC_ISSUER }, suiteInternalUrl: sso.SUITE_URL });
    }
  });

  it('the only way out refuses without opening a connection', async () => {
    await expect(outboundFetch(true)(address)).rejects.toThrow('Isolated mode');
    await expect(outboundFetch(true, fetch)(address)).rejects.toThrow('Isolated mode');
    expect(connections).toBe(0);
    expect((await outboundFetch(false)(address)).status).toBe(200);
    expect(connections).toBe(1);
  });

  it('people sign in with passwords, and nothing connects out or lets the suite in', async () => {
    const t = await isolatedApp();
    const admin = await setupAdmin(t.app);
    const status = (await admin.get('/api/auth/status')).json();
    expect(status).toMatchObject({ setupRequired: false, isolated: true, localLogin: true, sso: null, suiteUrl: null, suiteBar: false });
    const other = await userClient(t.app, admin, 'employee', 'other@example.com');
    expect((await other.get('/api/auth/status')).json()).not.toHaveProperty('isolated');
    const anon = new Client(t.app);
    const signIn = (await anon.get('/api/auth/status')).json();
    expect(signIn).toMatchObject({ setupRequired: false, localLogin: true, sso: null });
    expect(signIn).not.toHaveProperty('isolated');
    expect(signIn).not.toHaveProperty('ssoAuto');

    expect((await anon.get('/auth/oidc/login')).statusCode).toBe(404);
    expect((await anon.get('/auth/oidc/callback?code=x&state=y')).statusCode).toBe(404);
    const suite = (method: 'GET' | 'POST' | 'DELETE', url: string) => t.app.inject({ method, url, headers: { authorization: 'Bearer x.y.z' } });
    for (const path of ['summary', 'feed', 'agenda', 'notifications', 'demo', 'export', 'import', 'tasks', 'tasks/targets']) expect((await suite('GET', `/api/suite/${path}`)).statusCode, path).toBe(404);
    expect((await suite('POST', '/api/suite/demo')).statusCode).toBe(404);
    expect((await admin.get('/api/suite-bar')).statusCode).toBe(204);
    expect((await admin.post('/api/suite-bar/messages/1/dismiss')).statusCode).toBe(204);
    expect((await admin.patch('/api/me', { locale: 'fi' })).json().locale).toBe('fi');
    expect((await admin.post('/api/auth/logout')).json()).toEqual({ ok: true });
    expect(connections).toBe(0);
  });

  it('a checklist that came from another app stays with its link', async () => {
    const t = await isolatedApp();
    const admin = await setupAdmin(t.app);
    const me = (await admin.get('/api/me')).json() as { id: number; name: string; role: 'admin' };
    const id = t.app.ctx.checklists.createTask(
      { title: 'Renew the lease', detail: '', dueDate: '2026-06-12', assigneeId: me.id, source: { app: 'contract-reminder', title: 'Office lease', url: `${address}/contracts/1` }, key: null },
      me,
    );
    expect((await admin.get(`/api/checklists/${id}`)).json()).toMatchObject({ title: 'Renew the lease', source: { app: 'contract-reminder', url: `${address}/contracts/1` } });
    expect((await admin.get('/api/dashboard')).statusCode).toBe(200);
    expect(connections).toBe(0);
  });

  it('when everyone has used single sign-on, the setup gives an administrator a password with the code of the log', async () => {
    const t = await isolatedApp();
    const boss = ssoUser(t, 'boss@example.com', 'admin');
    ssoUser(t, 'worker@example.com', 'employee');
    t.db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('organizationName', 'Example Oy')").run();
    const anon = new Client(t.app);
    expect((await anon.get('/api/auth/status')).json()).toMatchObject({ setupRequired: true, setupCode: true });
    const setup = (code?: string, email = 'boss@example.com') => new Client(t.app).post('/api/auth/setup', { ...ADMIN, email, ...(code === undefined ? {} : { code }) });
    for (const code of [undefined, '', 'guess']) {
      const res = await setup(code);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('wrong_setup_code');
    }
    expect((await setup(t.app.setupCode)).statusCode).toBe(201);
    // The same account, still linked to the provider for the time after isolated mode.
    expect(t.db.prepare('SELECT id, role, oidc_subject AS subject FROM users WHERE email = ?').get('boss@example.com')).toEqual({ id: boss, role: 'admin', subject: 'sub-boss@example.com' });
    const signedIn = new Client(t.app);
    expect((await signedIn.post('/api/auth/login', { email: 'boss@example.com', password: ADMIN.password })).statusCode).toBe(200);
    expect((await signedIn.get('/api/auth/status')).json()).toMatchObject({ organizationName: 'Example Oy', isolated: true, user: { role: 'admin' } });
    expect((await setup(t.app.setupCode, 'late@example.com')).json().error).toBe('setup_done');
    expect((await anon.get('/api/auth/status')).json()).toMatchObject({ setupRequired: false });
  });

  it('the code cannot be guessed by trying, and the last administrator with a password stays', async () => {
    const t = await isolatedApp();
    const admin = await setupAdmin(t.app);
    const id = (await admin.get('/api/me')).json().id as number;
    const other = ssoUser(t, 'sso@example.com', 'admin');
    // The other administrator has no password, so nobody could sign in as an administrator.
    expect((await admin.patch(`/api/users/${id}`, { role: 'employee' })).json().error).toBe('last_admin');
    expect((await admin.patch(`/api/users/${other}`, { role: 'employee' })).statusCode).toBe(200);
    t.db.exec("UPDATE users SET password_hash = '!sso'");
    const guess = () => new Client(t.app).post('/api/auth/setup', { ...ADMIN, email: 'x@example.com', code: 'guess' });
    for (let i = 0; i < 10; i++) expect((await guess()).statusCode).toBe(400);
    expect((await guess()).statusCode).toBe(429);
  });

  it('without isolated mode the setup never opens again', async () => {
    const t = await makeApp();
    ssoUser(t, 'boss@example.com', 'admin');
    expect((await new Client(t.app).get('/api/auth/status')).json()).toMatchObject({ setupRequired: false });
    expect((await new Client(t.app).post('/api/auth/setup', { ...ADMIN, code: t.app.setupCode })).json().error).toBe('setup_done');
  });

  it('the server starts, logs the names of the ignored settings and the setup code, and connects nowhere', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'isolated-'));
    const databasePath = join(dir, 'app.db');
    const db = openDatabase(databasePath);
    ssoUser({ db } as TestApp, 'boss@example.com', 'admin');
    db.close();
    // A free port: the setting does not take 0.
    const probe = createServer();
    await new Promise<void>((done) => probe.listen(0, '127.0.0.1', done));
    const PORT = String((probe.address() as AddressInfo).port);
    await new Promise((done) => probe.close(done));
    const child = spawn(process.execPath, ['src/index.ts'], { env: { PATH: process.env.PATH, ...env(), PORT, DATABASE_PATH: databasePath, LOG_LEVEL: 'info' } });
    try {
      const log = await new Promise<string>((resolve, reject) => {
        let out = '';
        const read = (chunk: Buffer) => {
          out += chunk.toString();
          if (out.includes('Server listening')) resolve(out);
        };
        child.stdout.on('data', read);
        child.stderr.on('data', read);
        child.on('exit', () => reject(new Error(out)));
      });
      const lines = log.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l) as { msg: string; ignored?: string[]; code?: string });
      expect(lines.filter((l) => l.ignored).map((l) => l.ignored)).toEqual([IGNORED]);
      expect(lines.find((l) => l.code)?.code).toMatch(/^[\w-]{16}$/);
      expect(log).not.toContain('top-secret');
      expect(log).not.toContain(address);
      expect(connections).toBe(0);
    } finally {
      if (child.exitCode === null) {
        const gone = new Promise((done) => child.once('exit', done));
        child.kill('SIGTERM');
        await gone;
      }
      rmSync(dir, { recursive: true });
    }
  });
});
