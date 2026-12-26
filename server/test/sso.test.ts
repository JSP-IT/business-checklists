import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ADMIN, Client, makeApp, setupAdmin, userClient, type TestApp } from './helpers.ts';
import { person, startProvider, type Claims, type FakeProvider } from './oidc-provider.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { openDatabase } from '../src/db/database.ts';
import { linkIdentity } from '../src/auth/link.ts';
import { roleFromToken, safeNext, type Identity } from '../src/auth/oidc.ts';
import { hasPassword, NO_PASSWORD, verifyPassword } from '../src/auth/password.ts';
import { pickLang } from '../src/auth/sso-messages.ts';
import { SIGNED_OUT_COOKIE, SSO_AUTO_COOKIE } from '../src/routes/auth.ts';
import { OIDC_COOKIE } from '../src/routes/sso.ts';
import { SIGN_IN_LIMIT, SUITE_LIMIT } from '../src/route-limits.ts';

const CLIENT_ID = 'business-checklists';
const PUBLIC_URL = 'https://checklists.example.test';
const TODAY = '2026-06-10';
const ROLES = ['employee', 'manager', 'admin'] as const;

let provider: FakeProvider;
beforeAll(async () => {
  provider = await startProvider();
});
afterAll(async () => {
  await provider.close();
});

function ssoConfig(localLogin = true, extra: Record<string, string> = {}): Partial<Config> {
  const c = loadConfig({
    NODE_ENV: 'test',
    OIDC_ISSUER: provider.issuer,
    OIDC_CLIENT_SECRET: 'test-secret',
    OIDC_PROVIDER_NAME: 'Business Suite',
    PUBLIC_URL,
    SUITE_URL: 'https://suite.example.test',
    AUTH_LOCAL_LOGIN: String(localLogin),
    ...extra,
  });
  return { oidc: c.oidc, publicUrl: c.publicUrl, localLogin: c.localLogin, suiteUrl: c.suiteUrl };
}

const cookieOf = (setCookie: string | string[] | undefined, name: string) =>
  ([] as string[]).concat(setCookie ?? []).find((c) => c.startsWith(`${name}=`));

/** The browser's side of the authorization code flow, with an ID token made from `claims`. */
async function signIn(t: TestApp, claims: Claims | ((nonce: string) => Promise<string>), opts: { lang?: string; next?: string; suiteLang?: string } = {}) {
  const start = await t.app.inject({ method: 'GET', url: `/auth/oidc/login?next=${encodeURIComponent(opts.next ?? '/checklists?status=overdue')}${opts.suiteLang === undefined ? '' : `&lang=${opts.suiteLang}`}` });
  expect(start.statusCode, start.body).toBe(303);
  const auth = new URL(String(start.headers.location));
  const stateCookie = cookieOf(start.headers['set-cookie'], OIDC_COOKIE)!;
  const q = auth.searchParams;
  const idToken = typeof claims === 'function' ? await claims(q.get('nonce')!) : await provider.sign({ ...claims, nonce: q.get('nonce') });
  const code = `code-${Math.random()}`;
  provider.expectCode(code, idToken, q.get('code_challenge')!);
  const callback = await t.app.inject({
    method: 'GET',
    url: `/auth/oidc/callback?code=${code}&state=${encodeURIComponent(q.get('state')!)}`,
    headers: { cookie: stateCookie.split(';')[0]!, ...(opts.lang ? { 'accept-language': opts.lang } : {}) },
  });
  const session = cookieOf(callback.headers['set-cookie'], 'bc_session');
  const client = new Client(t.app);
  if (session) client.cookie = session.split(';')[0]!;
  return { start, auth, stateCookie, callback, session, client, state: q.get('state')! };
}

const userRow = (t: TestApp, email: string) =>
  t.db.prepare('SELECT id, name, email, role, oidc_subject, password_hash, disabled FROM users WHERE email = ?').get(email) as
    | { id: number; name: string; email: string; role: string; oidc_subject: string | null; password_hash: string; disabled: number }
    | undefined;

describe('role mapping', () => {
  it('takes the most privileged known role, case-insensitively', () => {
    expect(roleFromToken([], ROLES)).toBeNull();
    expect(roleFromToken(['unknown', 'manage-users', 'viewer'], ROLES)).toBeNull();
    expect(roleFromToken(['employee'], ROLES)).toBe('employee');
    expect(roleFromToken(['employee', 'manager'], ROLES)).toBe('manager');
    expect(roleFromToken(['Admin', 'employee'], ROLES)).toBe('admin');
    expect(roleFromToken([' MANAGER '], ROLES)).toBe('manager');
  });

  it('accepts only local paths to return to', () => {
    expect(safeNext('/checklists?status=overdue')).toBe('/checklists?status=overdue');
    for (const bad of ['//evil.example', 'https://evil.example/', '/\\evil.example', 'checklists', '', undefined, ['/a']]) {
      expect(safeNext(bad)).toBe('/');
    }
  });

  it('picks the language from Accept-Language', () => {
    expect(pickLang(undefined)).toBe('en');
    expect(pickLang('fi')).toBe('fi');
    expect(pickLang('sv-FI, fi;q=0.8, en;q=0.9')).toBe('en');
    expect(pickLang('fi-FI,fi;q=0.9,en-US;q=0.8')).toBe('fi');
    expect(pickLang('de')).toBe('en');
  });

  it('never verifies the password of a user created by single sign-on', async () => {
    expect(hasPassword(NO_PASSWORD)).toBe(false);
    expect(await verifyPassword('', NO_PASSWORD)).toBe(false);
    expect(await verifyPassword(NO_PASSWORD, NO_PASSWORD)).toBe(false);
  });
});

describe('linking people to users', () => {
  const now = new Date('2026-06-10T09:00:00Z');
  const identity = (subject: string, email: string, emailVerified = true, name = 'Anna'): Identity => ({ subject, email, emailVerified, name, roles: [] });

  it('links by subject, by verified email or creates a user', () => {
    const db = openDatabase(':memory:');
    const insert = db.prepare("INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES (?, ?, 'scrypt$x', ?, 'en', ?, ?)");
    const anna = Number(insert.run('anna@example.com', 'Anna', 'admin', now.toISOString(), now.toISOString()).lastInsertRowid);
    insert.run('taken@example.com', 'Taken', 'employee', now.toISOString(), now.toISOString());
    const row = (id: number) => db.prepare('SELECT * FROM users WHERE id = ?').get(id) as Record<string, unknown>;

    // Unverified email of an existing user: refused, nothing changes.
    expect(linkIdentity(db, identity('s1', 'Anna@Example.com', false), 'manager', 'en', now)).toEqual({ ok: false, reason: 'email_conflict' });
    expect(row(anna).oidc_subject).toBeNull();
    // Verified: linked case-insensitively, name and role from the token, password kept. The last admin may be demoted.
    expect(linkIdentity(db, identity('s1', 'Anna@Example.com', true, 'Anna A'), 'manager', 'en', now)).toEqual({ ok: true, userId: anna });
    expect(row(anna)).toMatchObject({ oidc_subject: 's1', role: 'manager', name: 'Anna A', password_hash: 'scrypt$x' });
    // Another subject with the same email: refused.
    expect(linkIdentity(db, identity('s2', 'anna@example.com'), 'admin', 'en', now)).toEqual({ ok: false, reason: 'email_conflict' });
    // By subject: a changed email is taken over unless another user has it.
    expect(linkIdentity(db, identity('s1', 'anna.new@example.com', false), 'admin', 'en', now)).toEqual({ ok: true, userId: anna });
    expect(row(anna)).toMatchObject({ email: 'anna.new@example.com', role: 'admin' });
    linkIdentity(db, identity('s1', 'taken@example.com'), 'admin', 'en', now);
    expect(row(anna).email).toBe('anna.new@example.com');
    // A new person: created without a usable password, with the email as the name when there is none.
    const created = linkIdentity(db, identity('s3', 'new@example.com', false, ''), 'employee', 'fi', now);
    expect(created.ok).toBe(true);
    const n = row((created as { userId: number }).userId);
    expect(n).toMatchObject({ email: 'new@example.com', name: 'new@example.com', role: 'employee', locale: 'fi', oidc_subject: 's3', disabled: 0 });
    expect(hasPassword(String(n.password_hash))).toBe(false);
    // Refusals.
    expect(linkIdentity(db, identity('s4', 'x@example.com'), null, 'en', now)).toEqual({ ok: false, reason: 'no_access' });
    expect(linkIdentity(db, identity('s4', ''), 'employee', 'en', now)).toEqual({ ok: false, reason: 'no_email' });
    expect(linkIdentity(db, identity('', 'x@example.com'), 'employee', 'en', now)).toEqual({ ok: false, reason: 'no_email' });
    db.prepare('UPDATE users SET disabled = 1 WHERE id = ?').run(anna);
    expect(linkIdentity(db, identity('s1', 'anna.new@example.com'), 'admin', 'en', now)).toEqual({ ok: false, reason: 'inactive' });
  });
});

describe('single sign-on', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
  });

  it('runs the code flow with PKCE, state and nonce and starts a session', async () => {
    const { start, auth, stateCookie, callback, session, client } = await signIn(t, person('sub-new', 'New.Person@example.com', CLIENT_ID, 'manager', 'unknown'));
    // The authorization request.
    expect(auth.origin + auth.pathname).toBe(`${provider.issuer}/auth`);
    expect(Object.fromEntries(auth.searchParams)).toMatchObject({
      client_id: CLIENT_ID,
      response_type: 'code',
      redirect_uri: `${PUBLIC_URL}/auth/oidc/callback`,
      scope: 'openid profile email',
      code_challenge_method: 'S256',
    });
    expect(auth.searchParams.get('state')).toBeTruthy();
    expect(auth.searchParams.get('nonce')).toBeTruthy();
    // The pending state is in a short-lived SameSite=Lax cookie: the callback is a cross-site navigation.
    expect(stateCookie).toMatch(/HttpOnly/);
    expect(stateCookie).toMatch(/SameSite=Lax/);
    expect(stateCookie).toMatch(/Max-Age=600/);
    expect(start.headers['cache-control']).toBe('no-store');
    // The token request used the PKCE verifier and the redirect URI from PUBLIC_URL.
    const tokenRequest = provider.tokenRequests.at(-1)!;
    expect(tokenRequest.get('redirect_uri')).toBe(`${PUBLIC_URL}/auth/oidc/callback`);
    expect(tokenRequest.get('code_verifier')).toBeTruthy();
    // The callback sets the SameSite=Strict session cookie, clears the state cookie and returns to `next`.
    expect(callback.statusCode, callback.body).toBe(303);
    expect(callback.headers.location).toBe('/checklists?status=overdue');
    expect(session).toMatch(/SameSite=Strict/);
    expect(session).toMatch(/HttpOnly/);
    expect(cookieOf(callback.headers['set-cookie'], OIDC_COOKIE)).toMatch(/Max-Age=0/);
    // The web client's next request is same-site and carries the session cookie.
    const status = (await client.get('/api/auth/status')).json();
    expect(status).toMatchObject({ user: { email: 'new.person@example.com', name: 'Test sub-new', role: 'manager' }, localLogin: true, canChangePassword: false });
    expect(status.sso).toEqual({ providerName: 'Business Suite' });
    expect(status.suiteUrl).toBe('https://suite.example.test');
    expect(userRow(t, 'new.person@example.com')).toMatchObject({ oidc_subject: 'sub-new', role: 'manager' });
    // A user created by single sign-on cannot sign in with a password.
    const pw = await new Client(t.app).post('/api/auth/login', { email: 'new.person@example.com', password: NO_PASSWORD });
    expect(pw.statusCode).toBe(401);
    // Nor change a password they do not have.
    expect((await client.post('/api/me/password', { currentPassword: '', newPassword: 'a new long password' })).statusCode).toBe(404);
  });

  it('takes the language chosen in the suite before the first page, also over the saved one', async () => {
    const claims = person('sub-lang', 'lang@example.com', CLIENT_ID, 'employee');
    const first = async (opts: { lang?: string; suiteLang?: string }) => {
      const { auth, client } = await signIn(t, claims, opts);
      return { ui: auth.searchParams.get('ui_locales'), locale: (await client.get('/api/auth/status')).json().user.locale as string };
    };
    // A new person, whose browser is in English.
    expect(await first({ lang: 'en', suiteLang: 'fi' })).toEqual({ ui: 'fi', locale: 'fi' });
    // The saved language is the other one.
    expect(await first({ lang: 'fi', suiteLang: 'en' })).toEqual({ ui: 'en', locale: 'en' });
    // Without it, and with an unknown one, nothing changes.
    for (const suiteLang of [undefined, '', 'sv', 'FI', 'fi&lang=fi']) expect(await first({ lang: 'fi', suiteLang })).toEqual({ ui: null, locale: 'en' });
  });

  it('links an existing user by verified email and updates name and role at every sign-in', async () => {
    const admin = await setupAdmin(t.app);
    await userClient(t.app, admin, 'employee', 'employee@example.com');
    const first = await signIn(t, person('sub-e', 'employee@example.com', CLIENT_ID, 'MANAGER', 'employee'));
    expect(first.callback.statusCode).toBe(303);
    expect(userRow(t, 'employee@example.com')).toMatchObject({ oidc_subject: 'sub-e', role: 'manager' });
    const claims = person('sub-e', 'employee@example.com', CLIENT_ID, 'employee');
    claims.name = 'Renamed Person';
    await signIn(t, claims);
    expect(userRow(t, 'employee@example.com')).toMatchObject({ name: 'Renamed Person', role: 'employee' });
    // The provider may demote the last administrator; the admin's own last-admin guard does not apply.
    await signIn(t, person('sub-admin', ADMIN.email, CLIENT_ID, 'employee'));
    expect(userRow(t, ADMIN.email)!.role).toBe('employee');
  });

  it('refuses people without a role, unverified emails of existing users and deactivated users', async () => {
    const admin = await setupAdmin(t.app);
    const employee = await userClient(t.app, admin, 'employee', 'employee@example.com');

    const noRole = await signIn(t, person('sub-1', 'someone@example.com', CLIENT_ID));
    expect(noRole.callback.statusCode).toBe(403);
    expect(noRole.callback.headers['content-type']).toMatch(/text\/html/);
    expect(noRole.callback.body).toContain('You do not have access to this app. Ask your administrator.');
    expect(noRole.session).toBeUndefined();
    expect(userRow(t, 'someone@example.com')).toBeUndefined();

    const fi = await signIn(t, person('sub-1', 'someone@example.com', CLIENT_ID), { lang: 'fi-FI,fi;q=0.9' });
    expect(fi.callback.body).toContain('Sinulla ei ole pääsyä tähän sovellukseen. Kysy ylläpitäjältä.');
    expect(fi.callback.body).toContain('<html lang="fi">');
    expect(fi.callback.body).toContain('– Tarkistuslistat</title>');

    const otherClient = person('sub-2', 'someone@example.com', CLIENT_ID);
    otherClient.resource_access = { 'meeting-minutes': { roles: ['admin'] } };
    expect((await signIn(t, otherClient)).callback.statusCode).toBe(403);

    const unverified = person('sub-3', 'employee@example.com', CLIENT_ID, 'employee');
    unverified.email_verified = false;
    const conflict = await signIn(t, unverified);
    expect(conflict.callback.statusCode).toBe(403);
    expect(conflict.callback.body).toContain('could not be linked');
    expect(userRow(t, 'employee@example.com')!.oidc_subject).toBeNull();

    expect((await admin.patch(`/api/users/${employee.userId}`, { disabled: true })).statusCode).toBe(200);
    const disabled = await signIn(t, person('sub-4', 'employee@example.com', CLIENT_ID, 'employee'));
    expect(disabled.callback.statusCode).toBe(403);
    expect(disabled.callback.body).toContain('inactive');
    expect(disabled.session).toBeUndefined();
  });

  it('refuses a wrong, missing or reused state and invalid ID tokens', async () => {
    const claims = person('sub-x', 'x@example.com', CLIENT_ID, 'employee');
    // Wrong state, and a state without this browser's cookie.
    const start = await t.app.inject({ method: 'GET', url: '/auth/oidc/login' });
    const state = new URL(String(start.headers.location)).searchParams.get('state')!;
    const cookie = cookieOf(start.headers['set-cookie'], OIDC_COOKIE)!.split(';')[0]!;
    expect((await t.app.inject({ method: 'GET', url: '/auth/oidc/callback?code=c&state=wrong', headers: { cookie } })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'GET', url: `/auth/oidc/callback?code=c&state=${state}` })).statusCode).toBe(400);
    // A state works once.
    const ok = await signIn(t, claims);
    expect(ok.callback.statusCode).toBe(303);
    const again = await t.app.inject({ method: 'GET', url: `/auth/oidc/callback?code=c&state=${ok.state}`, headers: { cookie: ok.stateCookie.split(';')[0]! } });
    expect(again.statusCode).toBe(400);
    // An error from the provider.
    const denied = await t.app.inject({ method: 'GET', url: '/auth/oidc/login' });
    const deniedState = new URL(String(denied.headers.location)).searchParams.get('state')!;
    const deniedCookie = cookieOf(denied.headers['set-cookie'], OIDC_COOKIE)!.split(';')[0]!;
    const res = await t.app.inject({ method: 'GET', url: `/auth/oidc/callback?error=access_denied&state=${deniedState}`, headers: { cookie: deniedCookie } });
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('Single sign-on did not succeed');

    const bad: Record<string, (nonce: string) => Promise<string>> = {
      'wrong nonce': () => provider.sign({ ...claims, nonce: 'not-the-nonce' }),
      'wrong issuer': (nonce) => provider.sign({ ...claims, nonce, iss: 'https://elsewhere.example.test' }),
      'wrong audience': (nonce) => provider.sign({ ...claims, nonce, aud: 'another-app', azp: 'another-app' }),
      expired: (nonce) => provider.sign({ ...claims, nonce, exp: Math.floor(Date.now() / 1000) - 600, iat: Math.floor(Date.now() / 1000) - 900 }),
      'unknown key': (nonce) => provider.signWithUnknownKey({ ...claims, nonce }),
    };
    for (const [name, make] of Object.entries(bad)) {
      const r = await signIn(t, make);
      expect(r.callback.statusCode, name).toBe(400);
      expect(r.session, name).toBeUndefined();
    }
  });

  it('signs out at the provider with the ID token as a hint', async () => {
    const admin = await setupAdmin(t.app);
    const { client } = await signIn(t, person('sub-o', 'out@example.com', CLIENT_ID, 'employee'));
    const res = await client.post('/api/auth/logout');
    const url = new URL(res.json().logoutUrl);
    expect(url.origin + url.pathname).toBe(`${provider.issuer}/logout`);
    expect(url.searchParams.get('id_token_hint')).toMatch(/^ey/);
    expect(url.searchParams.get('post_logout_redirect_uri')).toBe(`${PUBLIC_URL}/`);
    expect((await client.get('/api/me')).statusCode).toBe(401);
    // A password session signs out locally only.
    expect((await admin.post('/api/auth/logout')).json()).toEqual({ ok: true });
  });

  it('keeps password sign-in, setup and user management with AUTH_LOCAL_LOGIN on', async () => {
    const status = (await new Client(t.app).get('/api/auth/status')).json();
    expect(status).toMatchObject({ setupRequired: true, localLogin: true });
    const admin = await setupAdmin(t.app);
    expect((await admin.get('/api/auth/status')).json().canChangePassword).toBe(true);
    await userClient(t.app, admin, 'employee', 'employee@example.com');
  });

  it('does not let the web client swallow the sign-in routes', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bc-client-'));
    try {
      writeFileSync(join(dir, 'index.html'), '<!doctype html><div id="root"></div>');
      const withClient = await makeApp(new Date(`${TODAY}T09:00:00`), { ...ssoConfig(true), clientDir: dir });
      expect((await withClient.app.inject({ method: 'GET', url: '/auth/oidc/login?next=/history' })).statusCode).toBe(303);
      expect((await withClient.app.inject({ method: 'GET', url: '/auth/oidc/callback?state=x' })).statusCode).toBe(400);
      expect((await withClient.app.inject({ method: 'GET', url: '/checklists' })).body).toContain('id="root"');
      await withClient.app.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('limits the rate of single sign-on per client address', async () => {
    const start = () => t.app.inject({ method: 'GET', url: '/auth/oidc/login?next=/', remoteAddress: '192.0.2.10' });
    for (let i = 0; i < SIGN_IN_LIMIT.max; i++) expect((await start()).statusCode).toBe(303);
    const limited = await start();
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ error: 'rate_limited' });
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    // The callback counts on its own, and another address is not limited.
    expect((await t.app.inject({ method: 'GET', url: '/auth/oidc/callback?state=x', remoteAddress: '192.0.2.10' })).statusCode).toBe(400);
    expect((await t.app.inject({ method: 'GET', url: '/auth/oidc/login?next=/', remoteAddress: '192.0.2.11' })).statusCode).toBe(303);
    // Password sign-in keeps its own limiter of failed attempts and is not counted here.
    expect((await t.app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '192.0.2.10', headers: { 'x-requested-with': 'business-checklists' }, payload: { email: 'nobody@example.com', password: 'not the password' } })).statusCode).toBe(401);
  });

  it('limits the rate of the suite endpoints per client address', async () => {
    const tasks = () => t.app.inject({ method: 'GET', url: '/api/suite/tasks?ids=checklist-1', remoteAddress: '192.0.2.20' });
    for (let i = 0; i < SUITE_LIMIT.max; i++) expect((await tasks()).statusCode).toBe(401);
    const limited = await tasks();
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ error: 'rate_limited' });
    expect(limited.headers['cache-control']).toBe('no-store');
    // Each route counts on its own.
    expect((await t.app.inject({ method: 'GET', url: '/api/suite/summary', remoteAddress: '192.0.2.20' })).statusCode).toBe(401);
  });
});

describe('single sign-on only (AUTH_LOCAL_LOGIN=false)', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(false));
  });

  it('turns off password sign-in, the setup page and password management', async () => {
    const anon = new Client(t.app);
    expect((await anon.get('/api/auth/status')).json()).toMatchObject({ setupRequired: false, localLogin: false, user: null });
    expect((await anon.post('/api/auth/setup', ADMIN)).statusCode).toBe(404);
    expect((await anon.post('/api/auth/login', { email: ADMIN.email, password: ADMIN.password })).statusCode).toBe(404);
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM users').get()).toEqual({ n: 0 });

    // The first person with the admin role administers the app.
    const { client: admin } = await signIn(t, person('sub-a', 'boss@example.com', CLIENT_ID, 'admin'));
    expect((await admin.get('/api/auth/status')).json()).toMatchObject({ user: { role: 'admin' }, canChangePassword: false });
    const { client: employee } = await signIn(t, person('sub-e', 'worker@example.com', CLIENT_ID, 'employee'));
    const employeeId = userRow(t, 'worker@example.com')!.id;
    expect((await admin.post('/api/users', { name: 'X', email: 'x@example.com', password: 'a long password', role: 'employee' })).statusCode).toBe(404);
    expect((await admin.patch(`/api/users/${employeeId}`, { password: 'a long password' })).statusCode).toBe(400);
    expect((await employee.post('/api/me/password', { currentPassword: 'x', newPassword: 'a new long password' })).statusCode).toBe(404);
    // Roles and deactivation can still be changed in the app (the next sign-in replaces the role).
    expect((await admin.patch(`/api/users/${employeeId}`, { role: 'manager' })).statusCode).toBe(200);
    expect((await admin.patch(`/api/users/${employeeId}`, { disabled: true })).statusCode).toBe(200);
  });
});

describe('sign-in page with single sign-on only', () => {
  let t: TestApp;
  beforeEach(async () => {
    t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(false));
  });

  const status = (cookie = '') => t.app.inject({ method: 'GET', url: '/api/auth/status', headers: cookie ? { cookie } : {} });

  it('goes straight to single sign-on, at most once a minute', async () => {
    const first = await status();
    expect(first.json()).toMatchObject({ user: null, ssoAuto: true, signedOut: false });
    // The loop guard: a short-lived cookie for the whole app.
    const guard = cookieOf(first.headers['set-cookie'], SSO_AUTO_COOKIE)!;
    expect(guard).toBe('bc_sso_auto=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=60');
    const again = await status(guard.split(';')[0]);
    expect(again.json()).toMatchObject({ user: null, ssoAuto: false, signedOut: false });
    expect(again.headers['set-cookie']).toBeUndefined();
    // Single sign-on returns to the page the person wanted, and only to a local one.
    expect((await signIn(t, person('sub-n', 'next@example.com', CLIENT_ID, 'employee'), { next: '/checklists/7?tab=items' })).callback.headers.location).toBe('/checklists/7?tab=items');
    for (const next of ['//evil.example', 'https://evil.example']) {
      expect((await signIn(t, person('sub-n', 'next@example.com', CLIENT_ID, 'employee'), { next })).callback.headers.location).toBe('/');
    }
  });

  it('stays on the sign-in page with a notice after signing out', async () => {
    const { client } = await signIn(t, person('sub-o', 'out@example.com', CLIENT_ID, 'employee'));
    const signedInStatus = await client.get('/api/auth/status');
    expect(signedInStatus.json()).toMatchObject({ user: { email: 'out@example.com' }, ssoAuto: false, signedOut: false });
    expect(signedInStatus.headers['set-cookie']).toBeUndefined();
    const out = await client.post('/api/auth/logout');
    expect(out.json().logoutUrl).toBeTruthy();
    const flag = cookieOf(out.headers['set-cookie'], SIGNED_OUT_COOKIE)!;
    expect(flag).toBe('bc_signed_out=1; Path=/; HttpOnly; SameSite=Lax; Max-Age=600');
    expect(cookieOf(out.headers['set-cookie'], 'bc_session')).toMatch(/Max-Age=0/);
    // Back from the provider's sign-out: the page shows the notice and waits for a click.
    const back = await status(flag.split(';')[0]);
    expect(back.json()).toMatchObject({ user: null, ssoAuto: false, signedOut: true });
    expect(back.headers['set-cookie']).toBeUndefined();
    // Signing in again clears the flag.
    const again = await signIn(t, person('sub-o', 'out@example.com', CLIENT_ID, 'employee'));
    const cleared = await status(`${again.client.cookie}; ${flag.split(';')[0]}`);
    expect(cleared.json()).toMatchObject({ user: { email: 'out@example.com' }, signedOut: false });
    expect(cookieOf(cleared.headers['set-cookie'], SIGNED_OUT_COOKIE)).toMatch(/^bc_signed_out=; .*Max-Age=0/);
  });

  it('marks the flags Secure like the session cookie', async () => {
    const secure = await makeApp(new Date(`${TODAY}T09:00:00`), { ...ssoConfig(false), cookieSecure: true });
    expect(cookieOf((await secure.app.inject({ method: 'GET', url: '/api/auth/status' })).headers['set-cookie'], SSO_AUTO_COOKIE)).toMatch(/; Secure$/);
    await secure.app.close();
  });

  it('changes nothing with password sign-in on or without single sign-on', async () => {
    for (const overrides of [ssoConfig(true), {}]) {
      const other = await makeApp(new Date(`${TODAY}T09:00:00`), overrides);
      const anon = await other.app.inject({ method: 'GET', url: '/api/auth/status', headers: { cookie: 'bc_signed_out=1' } });
      expect(anon.json()).not.toHaveProperty('ssoAuto');
      expect(anon.json()).not.toHaveProperty('signedOut');
      expect(anon.headers['set-cookie']).toBeUndefined();
      const admin = await setupAdmin(other.app);
      const out = await admin.post('/api/auth/logout');
      expect(cookieOf(out.headers['set-cookie'], SIGNED_OUT_COOKIE)).toBeUndefined();
      await other.app.close();
    }
  });
});

describe('suite summary', () => {
  const summary = (t: TestApp, token?: string, lang?: string) =>
    t.app.inject({
      method: 'GET',
      url: '/api/suite/summary',
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(lang ? { 'accept-language': lang } : {}) },
    });
  type Summary = { contract: number; app: string; items: { id: string; label: string; value: number; tone: string; url: string }[] };
  const byId = (s: Summary) => Object.fromEntries(s.items.map((i) => [i.id, i]));

  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    expect((await summary(plain, 'x')).statusCode).toBe(404);
  });

  it('checks the bearer token and counts with the person’s own permissions', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const employee = await userClient(t.app, admin, 'employee', 'employee@example.com');
    const other = await userClient(t.app, admin, 'employee', 'other@example.com');
    const tpl = (await admin.post('/api/templates', { title: 'Opening', items: [{ title: 'Unlock' }] })).json() as { id: number };
    const start = async (body: Record<string, unknown>) => expect((await admin.post('/api/checklists', { templateId: tpl.id, ...body })).statusCode).toBe(201);
    await start({ dueDate: '2026-06-08', assigneeId: employee.userId }); // overdue, the employee's
    await start({ dueDate: '2026-06-09', assigneeId: other.userId }); // overdue, someone else's
    await start({ dueDate: TODAY, assigneeId: null }); // due today, shared
    await start({ dueDate: '2026-06-12', assigneeId: employee.userId });

    const noToken = await summary(t);
    expect(noToken.statusCode).toBe(401);
    expect(noToken.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(noToken.headers['cache-control']).toBe('no-store');

    const claims = person('sub-admin', ADMIN.email, CLIENT_ID, 'admin');
    const now = Math.floor(Date.now() / 1000);
    const invalid: Record<string, string> = {
      garbage: 'not.a.token',
      'unknown key': await provider.signWithUnknownKey(claims),
      'wrong issuer': await provider.sign({ ...claims, iss: 'https://elsewhere.example.test' }),
      'wrong audience': await provider.sign({ ...claims, aud: ['suite-portal', 'meeting-minutes'] }),
      expired: await provider.sign({ ...claims, exp: now - 600, iat: now - 900 }),
      'no expiry': await provider.sign({ ...claims, exp: undefined }),
    };
    for (const [name, token] of Object.entries(invalid)) {
      const res = await summary(t, token);
      expect(res.statusCode, name).toBe(401);
      expect(res.headers['www-authenticate'], name).toMatch(/^Bearer error="invalid_token"/);
    }
    expect((await summary(t, await provider.sign(person('sub-x', 'x@example.com', CLIENT_ID)))).statusCode).toBe(403);

    // The suite dashboard's token has several audiences.
    const adminToken = await provider.sign({ ...claims, aud: ['suite-portal', CLIENT_ID, 'meeting-minutes'] });
    const fiRes = await summary(t, adminToken, 'fi');
    expect(fiRes.statusCode, fiRes.body).toBe(200);
    expect(fiRes.headers['cache-control']).toBe('no-store');
    const fi = fiRes.json() as Summary;
    expect(fi.contract).toBe(1);
    expect(fi.app).toBe('business-checklists');
    expect(fi.items.length).toBeGreaterThan(0);
    expect(fi.items.length).toBeLessThanOrEqual(4);
    for (const item of fi.items) {
      expect(item.id).toMatch(/^[a-z_]+$/);
      expect(Number.isInteger(item.value)).toBe(true);
      expect(item.url.startsWith(`${PUBLIC_URL}/checklists?`)).toBe(true);
      if (item.value === 0) expect(item.tone).toBe('neutral');
    }
    expect(byId(fi).overdue).toMatchObject({ value: 2, tone: 'danger', label: 'Myöhässä olevat tarkistuslistat', url: `${PUBLIC_URL}/checklists?status=overdue` });
    expect(byId(fi).due_today).toMatchObject({ value: 1, tone: 'warning', url: `${PUBLIC_URL}/checklists?status=today` });
    expect(byId(fi).my_open).toMatchObject({ value: 0, tone: 'neutral' });

    const en = (await summary(t, adminToken, 'en-GB,en;q=0.8')).json() as Summary;
    expect(en.items.map((i) => i.label)).toEqual(['Overdue checklists', 'Due today', 'My open checklists', 'Shared open checklists']);

    // An employee counts only their own and shared checklists, like on their own pages.
    const emp = (await summary(t, await provider.sign(person('sub-e', 'employee@example.com', CLIENT_ID, 'employee')), 'en')).json() as Summary;
    expect(byId(emp).overdue!.value).toBe(1);
    expect(byId(emp).my_open!.value).toBe(2);
    expect(byId(emp).shared_open!.value).toBe(1);
    // The role comes from the access token, and the URLs list exactly what was counted.
    expect(userRow(t, 'employee@example.com')).toMatchObject({ oidc_subject: 'sub-e', role: 'employee' });
    expect((await employee.get('/api/checklists?status=overdue')).json().total).toBe(1);
    expect((await employee.get('/api/checklists?status=active&assignee=me')).json().total).toBe(2);
    expect((await admin.get('/api/checklists?status=today')).json().total).toBe(1);

    // A new person is created; a deactivated one is refused.
    expect((await summary(t, await provider.sign(person('sub-n', 'newcomer@example.com', CLIENT_ID, 'manager')))).statusCode).toBe(200);
    expect(userRow(t, 'newcomer@example.com')!.role).toBe('manager');
    await admin.patch(`/api/users/${other.userId}`, { disabled: true });
    expect((await summary(t, await provider.sign(person('sub-o', 'other@example.com', CLIENT_ID, 'employee')))).statusCode).toBe(403);
  });
});

describe('suite feed', () => {
  const feed = (t: TestApp, token?: string, query = '', lang?: string) =>
    t.app.inject({
      method: 'GET',
      url: `/api/suite/feed${query}`,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(lang ? { 'accept-language': lang } : {}) },
    });
  type Item = { id: string; kind: string; time: string; allDay: boolean; end?: string; title: string; detail?: string; tone: string; url: string };
  type Feed = { contract: number; app: string; date: string; items: Item[] };

  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    expect((await feed(plain, 'x')).statusCode).toBe(404);
  });

  it('checks the bearer token, the role and the query', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const other = await userClient(t.app, admin, 'employee', 'other@example.com');

    const noToken = await feed(t);
    expect(noToken.statusCode).toBe(401);
    expect(noToken.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(noToken.headers['cache-control']).toBe('no-store');
    const invalid = await feed(t, await provider.signWithUnknownKey(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin')));
    expect(invalid.statusCode).toBe(401);
    expect(invalid.headers['www-authenticate']).toMatch(/^Bearer error="invalid_token"/);
    expect((await feed(t, await provider.sign(person('sub-x', 'x@example.com', CLIENT_ID)))).statusCode).toBe(403);
    await admin.patch(`/api/users/${other.userId}`, { disabled: true });
    expect((await feed(t, await provider.sign(person('sub-o', 'other@example.com', CLIENT_ID, 'employee')))).statusCode).toBe(403);

    const token = await provider.sign(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin'));
    for (const query of ['?date=2026-02-30', '?date=tomorrow', '?date=2026-6-1', '?tz=Mars/Olympus_Mons', '?tz=', '?date=2026-06-10&tz=%2B02:00', '?tz=Europe/Nowhere']) {
      const res = await feed(t, token, query);
      expect(res.statusCode, query).toBe(400);
      expect(res.json().error, query).toBe('validation');
    }
    const ok = await feed(t, token, `?date=${TODAY}&tz=America/New_York`);
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.json()).toEqual({ contract: 1, app: 'business-checklists', date: TODAY, items: [] });
  });

  it('lists the person’s checklists due on the day and what was completed during it', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const employee = await userClient(t.app, admin, 'employee', 'employee@example.com');
    const other = await userClient(t.app, admin, 'employee', 'other@example.com');
    const tpl = (await admin.post('/api/templates', { title: 'Opening', items: [{ title: 'Unlock', required: false }, { title: 'Lights', required: false }] })).json() as {
      id: number;
    };
    const start = async (title: string, dueDate: string, assigneeId: number | null) => {
      const res = await admin.post('/api/checklists', { templateId: tpl.id, title, dueDate, assigneeId });
      expect(res.statusCode, res.body).toBe(201);
      return (res.json() as { id: number }).id;
    };
    const mine = await start('Open the shop', TODAY, employee.userId);
    const shared = await start('Water the plants', TODAY, null);
    const others = await start('Count the till', TODAY, other.userId);
    await start('Weekly cleaning', '2026-06-11', employee.userId);
    await start('Yesterday’s round', '2026-06-09', employee.userId);
    const doneYesterday = await start('Close the shop', '2026-06-09', employee.userId);
    const doneByOther = await start('Order supplies', '2026-06-12', other.userId);
    const doneShared = await start('Empty the bins', '2026-06-12', null);

    t.clock.now = new Date('2026-06-09T18:00:00');
    expect((await employee.post(`/api/checklists/${doneYesterday}/complete`, {})).statusCode).toBe(200);
    t.clock.now = new Date(`${TODAY}T08:15:00`);
    expect((await other.post(`/api/checklists/${doneByOther}/complete`, {})).statusCode).toBe(200);
    t.clock.now = new Date(`${TODAY}T07:30:00`);
    expect((await employee.patch(`/api/checklists/${mine}/items/${(await employee.get(`/api/checklists/${mine}`)).json().items[0].id}`, { done: true })).statusCode).toBe(200);
    expect((await employee.post(`/api/checklists/${doneShared}/complete`, {})).statusCode).toBe(200);
    t.clock.now = new Date(`${TODAY}T09:00:00`);

    const employeeToken = await provider.sign(person('sub-e', 'employee@example.com', CLIENT_ID, 'employee'));
    const res = await feed(t, employeeToken, `?date=${TODAY}&tz=Europe/Helsinki`, 'en');
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as Feed;
    expect(body).toMatchObject({ contract: 1, app: 'business-checklists', date: TODAY });
    // Own first, then shared; another person's checklist is not visible to an employee at all.
    expect(body.items).toEqual([
      {
        id: `checklist:${mine}:due`,
        kind: 'agenda',
        time: '2026-06-10T00:00:00+03:00',
        allDay: true,
        title: 'Checklist due: Open the shop',
        detail: 'Your checklist, 1 of 2 items done',
        tone: 'warning',
        url: `${PUBLIC_URL}/checklists/${mine}`,
        mine: true,
      },
      {
        id: `checklist:${shared}:due`,
        kind: 'agenda',
        time: '2026-06-10T00:00:00+03:00',
        allDay: true,
        title: 'Checklist due: Water the plants',
        detail: 'Shared with the team, 0 of 2 items done',
        tone: 'warning',
        url: `${PUBLIC_URL}/checklists/${shared}`,
        mine: false,
      },
      {
        id: `checklist:${doneShared}:completed`,
        kind: 'activity',
        time: '2026-06-10T07:30:00+03:00',
        allDay: false,
        title: 'Checklist completed: Empty the bins',
        detail: 'Completed by employee user',
        tone: 'good',
        url: `${PUBLIC_URL}/checklists/${doneShared}`,
        mine: true,
      },
    ]);
    expect(body.items.some((i) => i.id.startsWith(`checklist:${others}:`) || i.id.startsWith(`checklist:${doneByOther}:`))).toBe(false);
    // The same as the employee's own pages show.
    expect((await employee.get(`/api/checklists/${others}`)).statusCode).toBe(404);
    expect((await employee.get(`/api/checklists/${doneByOther}`)).statusCode).toBe(404);

    // Finnish, and the person's day in another time zone: 07:30 in Helsinki is 00:30 in New York.
    const fi = (await feed(t, employeeToken, `?date=${TODAY}&tz=America/New_York`, 'fi')).json() as Feed;
    expect(fi.items.map((i) => [i.time, i.title, i.detail])).toEqual([
      ['2026-06-10T00:00:00-04:00', 'Tarkistuslista erääntyy: Open the shop', 'Oma tarkistuslista, 1/2 kohtaa tehty'],
      ['2026-06-10T00:00:00-04:00', 'Tarkistuslista erääntyy: Water the plants', 'Yhteinen tarkistuslista, 0/2 kohtaa tehty'],
      ['2026-06-10T00:30:00-04:00', 'Tarkistuslista valmis: Empty the bins', 'Kuittasi employee user'],
    ]);
    const nyYesterday = (await feed(t, employeeToken, '?date=2026-06-09&tz=America/New_York')).json() as Feed;
    expect(nyYesterday.items.map((i) => [i.kind, i.time])).toEqual([
      ['agenda', '2026-06-09T00:00:00-04:00'],
      ['activity', '2026-06-09T11:00:00-04:00'],
    ]);

    // A manager sees everyone's checklists, as in the app: their own and shared ones first.
    const managerToken = await provider.sign(person('sub-m', 'manager@example.com', CLIENT_ID, 'manager'));
    const manager = (await feed(t, managerToken, '', 'en')).json() as Feed;
    expect(manager.date).toBe(TODAY);
    expect(manager.items.map((i) => i.id)).toEqual([
      `checklist:${shared}:due`,
      `checklist:${mine}:due`,
      `checklist:${others}:due`,
      `checklist:${doneShared}:completed`,
      `checklist:${doneByOther}:completed`,
    ]);
    expect(manager.items[1]).toMatchObject({ detail: 'Responsible: Test sub-e, 1 of 2 items done', mine: false });
    expect(manager.items[4]).toMatchObject({ time: '2026-06-10T08:15:00+03:00', detail: 'Completed by employee user' });

    // Other days: yesterday's completion, nothing due tomorrow that is not the person's; no activity in the future.
    const yesterday = (await feed(t, employeeToken, '?date=2026-06-09&tz=Europe/Helsinki', 'en')).json() as Feed;
    expect(yesterday.items.map((i) => i.id)).toEqual([expect.stringMatching(/:due$/), `checklist:${doneYesterday}:completed`]);
    expect(yesterday.items[1]!.time).toBe('2026-06-09T18:00:00+03:00');
    const tomorrow = (await feed(t, employeeToken, '?date=2026-06-11&tz=Europe/Helsinki', 'en')).json() as Feed;
    expect(tomorrow.items.map((i) => [i.kind, i.title])).toEqual([['agenda', 'Checklist due: Weekly cleaning']]);
  });

  it('leaves out completions later than now and returns at most 50 items, sorted by time', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const tpl = (await admin.post('/api/templates', { title: 'Round', items: [{ title: 'Check', required: false }] })).json() as { id: number };
    const ids: number[] = [];
    for (let i = 0; i < 55; i += 1) {
      const res = await admin.post('/api/checklists', { templateId: tpl.id, title: `Round ${i}`, dueDate: i < 52 ? TODAY : '2026-06-12', assigneeId: null });
      ids.push((res.json() as { id: number }).id);
    }
    t.clock.now = new Date(`${TODAY}T08:00:00`);
    await admin.post(`/api/checklists/${ids[53]}/complete`, {});
    await admin.post(`/api/checklists/${ids[54]}/complete`, {});
    t.clock.now = new Date(`${TODAY}T09:00:00`);
    // A completion stamped later than now (a clock that went back) is not shown yet.
    t.db.prepare('UPDATE checklists SET completed_at = ? WHERE id = ?').run(new Date(`${TODAY}T10:00:00`).toISOString(), ids[54]!);

    const token = await provider.sign(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin'));
    const items = ((await feed(t, token, `?date=${TODAY}&tz=Europe/Helsinki`)).json() as Feed).items;
    expect(items).toHaveLength(50);
    expect(items.every((i) => i.kind === 'agenda' && i.url.startsWith(`${PUBLIC_URL}/checklists/`))).toBe(true);
    for (const i of items) expect(i.id).toMatch(/^[a-z0-9_.:-]{1,80}$/);

    // Fewer agenda items leave room for the activity, after them in time.
    t.db.prepare("UPDATE checklists SET status = 'cancelled' WHERE id IN (SELECT id FROM checklists WHERE due_date = ? LIMIT 50)").run(TODAY);
    const rest = ((await feed(t, token, `?date=${TODAY}&tz=Europe/Helsinki`)).json() as Feed).items;
    expect(rest.map((i) => [i.kind, i.time])).toEqual([
      ['agenda', '2026-06-10T00:00:00+03:00'],
      ['agenda', '2026-06-10T00:00:00+03:00'],
      ['activity', '2026-06-10T08:00:00+03:00'],
    ]);
    const times = rest.map((i) => Date.parse(i.time));
    expect([...times].sort((a, b) => a - b)).toEqual(times);
    // A long title is cut to 160 characters.
    t.db.prepare('UPDATE checklists SET title = ? WHERE id = ?').run('x'.repeat(200), ids[53]!);
    const long = ((await feed(t, token, `?date=${TODAY}&tz=Europe/Helsinki`)).json() as Feed).items.find((i) => i.kind === 'activity')!;
    expect(long.title).toHaveLength(160);
    expect(long.title.endsWith('…')).toBe(true);
  });
});

describe('suite agenda', () => {
  const get = (t: TestApp, path: string, token?: string, lang?: string) =>
    t.app.inject({
      method: 'GET',
      url: path,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(lang ? { 'accept-language': lang } : {}) },
    });
  type Item = { id: string; kind: string; time: string; allDay: boolean; end?: string; title: string; detail?: string; tone: string; url: string };
  type Agenda = { contract: number; app: string; from: string; to: string; items: Item[] };
  const sorted = (items: Item[]) =>
    items.every((x, i) => i === 0 || Date.parse(items[i - 1]!.time) < Date.parse(x.time) || (items[i - 1]!.time === x.time && items[i - 1]!.id < x.id));

  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    expect((await get(plain, `/api/suite/agenda?from=${TODAY}&to=${TODAY}`, 'x')).statusCode).toBe(404);
  });

  it('checks the bearer token, the role and the range, and returns at most 500 items', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const noToken = await get(t, `/api/suite/agenda?from=${TODAY}&to=${TODAY}`);
    expect(noToken.statusCode).toBe(401);
    expect(noToken.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(noToken.headers['cache-control']).toBe('no-store');
    expect((await get(t, `/api/suite/agenda?from=${TODAY}&to=${TODAY}`, await provider.signWithUnknownKey(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin')))).statusCode).toBe(401);
    expect((await get(t, `/api/suite/agenda?from=${TODAY}&to=${TODAY}`, await provider.sign(person('sub-x', 'x@example.com', CLIENT_ID)))).statusCode).toBe(403);

    const token = await provider.sign(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin'));
    const bad = [
      '',
      `?to=${TODAY}`,
      `?from=${TODAY}`,
      `?from=2026-02-30&to=${TODAY}`,
      `?from=${TODAY}&to=tomorrow`,
      `?from=2026-6-1&to=${TODAY}`,
      `?from=${TODAY}&to=${TODAY}&tz=Mars/Olympus_Mons`,
      `?from=${TODAY}&to=${TODAY}&tz=`,
      `?from=${TODAY}&to=${TODAY}&tz=%2B02:00`,
      `?from=${TODAY}&to=2026-06-09`,
      `?from=${TODAY}&to=2026-09-10`, // 93 days
    ];
    for (const query of bad) {
      const res = await get(t, `/api/suite/agenda${query}`, token);
      expect(res.statusCode, query).toBe(400);
      expect(res.json().error, query).toBe('validation');
    }
    const empty = await get(t, `/api/suite/agenda?from=${TODAY}&to=${TODAY}`, token);
    expect(empty.statusCode, empty.body).toBe(200);
    expect(empty.headers['cache-control']).toBe('no-store');
    expect(empty.json()).toEqual({ contract: 1, app: 'business-checklists', from: TODAY, to: TODAY, items: [] });

    // Seven daily shared schedules over 92 days are 644 checklists: the first 500 by time and id.
    for (let i = 0; i < 7; i += 1) {
      const tpl = (await admin.post('/api/templates', { title: `Round ${i}`, items: [{ title: 'Check' }] })).json() as { id: number };
      expect((await admin.post(`/api/templates/${tpl.id}/schedules`, { frequency: 'daily', startDate: TODAY })).statusCode).toBe(201);
    }
    const full = await get(t, `/api/suite/agenda?from=${TODAY}&to=2026-09-09&tz=Europe/Helsinki`, token);
    expect(full.statusCode, full.body).toBe(200);
    const items = (full.json() as Agenda).items;
    expect(items).toHaveLength(500);
    expect(sorted(items)).toBe(true);
    expect(new Set(items.map((i) => i.id)).size).toBe(500);
    for (const i of items) expect(i.id).toMatch(/^[a-z0-9_.:-]{1,80}$/);
    expect(items[0]).toMatchObject({ kind: 'agenda', allDay: true, time: `${TODAY}T00:00:00+03:00`, tone: 'warning' });
    expect(items[499]!.time.slice(0, 10) < '2026-09-09').toBe(true);
  });

  it('lists the person’s checklists of every day in the range, with recurring ones expanded and the feed’s ids', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const employee = await userClient(t.app, admin, 'employee', 'employee@example.com');
    const other = await userClient(t.app, admin, 'employee', 'other@example.com');
    const template = async (title: string) =>
      ((await admin.post('/api/templates', { title, items: [{ title: 'One', required: false }, { title: 'Two', required: false }] })).json() as { id: number }).id;
    const tpl = await template('Opening');
    const start = async (title: string, dueDate: string, assigneeId: number | null) =>
      ((await admin.post('/api/checklists', { templateId: tpl, title, dueDate, assigneeId })).json() as { id: number }).id;
    const overdue = await start('Yesterday’s round', '2026-06-09', employee.userId);
    const shared = await start('Water the plants', TODAY, null);
    await start('Count the till', '2026-06-11', other.userId);
    const later = await start('Order supplies', '2026-06-20', employee.userId);
    await start('Outside after', '2026-06-22', employee.userId);
    await start('Outside before', '2026-06-07', employee.userId);
    const schedule = async (title: string, body: Record<string, unknown>) => {
      const res = await admin.post(`/api/templates/${await template(title)}/schedules`, { startDate: TODAY, ...body });
      expect(res.statusCode, res.body).toBe(201);
      return res.json() as { id: number; templateId: number };
    };
    const weekly = await schedule('Weekly cleaning', { frequency: 'weekly', weekdays: [5] });
    const fridge = await schedule('Fridge log', { frequency: 'daily', interval: 3, dueOffsetDays: 1, assigneeId: employee.userId });
    await schedule('Delivery check', { frequency: 'weekly', weekdays: [1, 3, 5], assigneeId: other.userId });

    const employeeToken = await provider.sign(person('sub-e', 'employee@example.com', CLIENT_ID, 'employee'));
    const agenda = async (token: string, query: string, lang = 'en') => {
      const res = await get(t, `/api/suite/agenda${query}`, token, lang);
      expect(res.statusCode, res.body).toBe(200);
      return res.json() as Agenda;
    };
    const res = await agenda(employeeToken, '?from=2026-06-08&to=2026-06-21&tz=Europe/Helsinki');
    expect(res).toMatchObject({ contract: 1, app: 'business-checklists', from: '2026-06-08', to: '2026-06-21' });
    const fridgeToday = t.db.prepare('SELECT id FROM checklists WHERE schedule_id = ? AND occurrence_date = ?').get(fridge.id, TODAY) as { id: number };
    expect(res.items.map((i) => [i.id, i.time.slice(0, 10), i.tone])).toEqual([
      [`checklist:${overdue}:due`, '2026-06-09', 'danger'],
      [`checklist:${shared}:due`, TODAY, 'warning'],
      [`schedule:${fridge.id}:${TODAY}`, '2026-06-11', 'neutral'],
      [`schedule:${weekly.id}:2026-06-12`, '2026-06-12', 'neutral'],
      [`schedule:${fridge.id}:2026-06-13`, '2026-06-14', 'neutral'],
      [`schedule:${fridge.id}:2026-06-16`, '2026-06-17', 'neutral'],
      [`schedule:${weekly.id}:2026-06-19`, '2026-06-19', 'neutral'],
      [`checklist:${later}:due`, '2026-06-20', 'neutral'],
      [`schedule:${fridge.id}:2026-06-19`, '2026-06-20', 'neutral'],
    ]);
    expect(sorted(res.items)).toBe(true);
    expect(res.items.every((i) => i.kind === 'agenda' && i.allDay && i.time.endsWith('T00:00:00+03:00') && i.end === undefined)).toBe(true);
    // A checklist the schedule has created links to it; one it will create links to its template.
    expect(res.items[2]).toMatchObject({ title: 'Checklist due: Fridge log', detail: 'Your checklist, 0 of 2 items done', url: `${PUBLIC_URL}/checklists/${fridgeToday.id}` });
    expect(res.items[3]).toMatchObject({ title: 'Checklist due: Weekly cleaning', detail: 'Shared with the team, recurring, 2 items', url: `${PUBLIC_URL}/templates/${weekly.templateId}` });
    const fi = await agenda(employeeToken, '?from=2026-06-12&to=2026-06-14&tz=America/New_York', 'fi');
    expect(fi.items.map((i) => [i.time, i.title, i.detail])).toEqual([
      ['2026-06-12T00:00:00-04:00', 'Tarkistuslista erääntyy: Weekly cleaning', 'Yhteinen tarkistuslista, toistuva, 2 kohtaa'],
      ['2026-06-14T00:00:00-04:00', 'Tarkistuslista erääntyy: Fridge log', 'Oma tarkistuslista, toistuva, 2 kohtaa'],
    ]);

    // Each day's items are the feed's agenda items of that day, with the same ids, and with scope=all word for word.
    const all = await agenda(employeeToken, '?from=2026-06-08&to=2026-06-21&tz=Europe/Helsinki&scope=all');
    expect(all.items.map((i) => i.id)).toEqual(res.items.map((i) => i.id));
    for (let d = '2026-06-08'; d <= '2026-06-21'; d = new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) {
      const feed = (await get(t, `/api/suite/feed?date=${d}&tz=Europe/Helsinki`, employeeToken, 'en')).json() as { items: Item[] };
      const fromFeed = feed.items.filter((i) => i.kind === 'agenda');
      const fromAgenda = all.items.filter((i) => i.time.startsWith(d));
      expect(fromFeed.map((i) => i.id).sort(), d).toEqual(fromAgenda.map((i) => i.id).sort());
      for (const item of fromFeed) expect(item, d).toEqual(fromAgenda.find((i) => i.id === item.id));
    }

    // Without scope a manager's calendar has only their own and shared checklists.
    const manager = await agenda(await provider.sign(person('sub-m', 'manager@example.com', CLIENT_ID, 'manager')), '?from=2026-06-08&to=2026-06-21');
    expect(manager.items.map((i) => i.id)).toEqual([`checklist:${shared}:due`, `schedule:${weekly.id}:2026-06-12`, `schedule:${weekly.id}:2026-06-19`]);

    // Days later the schedules have created the checklists: the ids stay the same.
    t.clock.now = new Date('2026-06-13T09:00:00');
    const after = await agenda(employeeToken, '?from=2026-06-08&to=2026-06-21&tz=Europe/Helsinki');
    expect(after.items.map((i) => i.id)).toEqual(res.items.map((i) => i.id));
    const weeklyCreated = t.db.prepare('SELECT id FROM checklists WHERE schedule_id = ? AND occurrence_date = ?').get(weekly.id, '2026-06-12') as { id: number };
    expect(after.items[3]).toMatchObject({ id: `schedule:${weekly.id}:2026-06-12`, tone: 'danger', url: `${PUBLIC_URL}/checklists/${weeklyCreated.id}` });
    expect(after.items[4]).toMatchObject({ id: `schedule:${fridge.id}:2026-06-13`, tone: 'neutral' });
  });
});

describe('suite demo data', () => {
  const call = (t: TestApp, method: 'GET' | 'POST' | 'DELETE', token?: string, query = '', lang?: string) =>
    t.app.inject({
      method,
      url: `/api/suite/demo${query}`,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(lang ? { 'accept-language': lang } : {}) },
    });
  const TABLES = ['users', 'settings', 'categories', 'templates', 'template_versions', 'template_items', 'schedules', 'checklists', 'checklist_items', 'comments'];
  const demoRows = (t: TestApp) => TABLES.reduce((n, table) => n + (t.db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE demo = 1`).get() as { n: number }).n, 0);
  const allRows = (t: TestApp) => TABLES.reduce((n, table) => n + (t.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n, 0);
  /** Every real row of every table, to compare. */
  const realRows = (t: TestApp) => Object.fromEntries(TABLES.map((table) => [table, t.db.prepare(`SELECT * FROM ${table} WHERE demo = 0 ORDER BY 1`).all()]));
  const adminToken = () => provider.sign(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin'));

  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    for (const method of ['GET', 'POST', 'DELETE'] as const) expect((await call(plain, method, 'x')).statusCode).toBe(404);
  });

  it('lets anyone with a role read the state and only administrators change it', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    await setupAdmin(t.app);
    for (const method of ['GET', 'POST', 'DELETE'] as const) {
      const res = await call(t, method);
      expect(res.statusCode, method).toBe(401);
      expect(res.headers['www-authenticate'], method).toMatch(/^Bearer/);
      expect(res.headers['cache-control'], method).toBe('no-store');
      expect((await call(t, method, await provider.sign(person('sub-x', 'x@example.com', CLIENT_ID)))).statusCode, method).toBe(403);
    }
    for (const role of ['employee', 'manager']) {
      const token = await provider.sign(person(`sub-${role}`, `${role}@example.com`, CLIENT_ID, role));
      const read = await call(t, 'GET', token);
      expect(read.statusCode, role).toBe(200);
      expect(read.json(), role).toEqual({ contract: 1, app: 'business-checklists', demo: { present: false, items: 0 } });
      expect((await call(t, 'POST', token)).statusCode, role).toBe(403);
      expect((await call(t, 'DELETE', token)).statusCode, role).toBe(403);
    }
    expect(demoRows(t)).toBe(0);
    const token = await adminToken();
    for (const tz of ['Mars/Olympus_Mons', '', '%2B02:00']) expect((await call(t, 'POST', token, `?tz=${tz}`)).statusCode, tz).toBe(400);
    expect(demoRows(t)).toBe(0);
    // No CSRF header is needed: the endpoints use the bearer token only.
    const added = await call(t, 'POST', token, '?tz=Europe/Helsinki');
    expect(added.statusCode, added.body).toBe(200);
    expect(added.headers['cache-control']).toBe('no-store');
  });

  it('adds one marked set, makes the summary and the feed lively, and removes only the demo rows', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const employee = await userClient(t.app, admin, 'employee', 'employee@example.com');
    const realTpl = (await admin.post('/api/templates', { title: 'Real routine', items: [{ title: 'Do it' }] })).json() as { id: number };
    const realChecklist = (await admin.post('/api/checklists', { templateId: realTpl.id, dueDate: TODAY, assigneeId: employee.userId })).json() as { id: number };
    const token = await adminToken();
    expect((await call(t, 'GET', token)).json().demo).toEqual({ present: false, items: 0 });
    const before = realRows(t);
    const total = allRows(t);

    const started = performance.now();
    const res = await call(t, 'POST', token, '?tz=Europe/Helsinki', 'en');
    expect(performance.now() - started).toBeLessThan(2000);
    expect(res.statusCode, res.body).toBe(200);
    const demo = (res.json() as { demo: { present: boolean; items: number } }).demo;
    // Every new row is marked, and no real row changed.
    expect(demo.present).toBe(true);
    expect(demo.items).toBe(demoRows(t));
    expect(demo.items).toBe(allRows(t) - total);
    expect(realRows(t)).toEqual(before);
    const n = (sql: string) => (t.db.prepare(sql).get() as { n: number }).n;
    const checklists = n('SELECT COUNT(*) AS n FROM checklists WHERE demo = 1');
    expect(checklists).toBeGreaterThanOrEqual(10);
    expect(checklists).toBeLessThanOrEqual(30);
    expect(n('SELECT COUNT(*) AS n FROM templates WHERE demo = 1')).toBe(9);
    expect(n('SELECT COUNT(*) AS n FROM schedules WHERE demo = 1')).toBe(8);
    // The organization name was set, so the demo leaves it alone.
    expect(n("SELECT COUNT(*) AS n FROM settings WHERE demo = 1")).toBe(0);

    // Demo users: fictitious, .invalid addresses, no password and no single sign-on subject.
    const people = t.db.prepare('SELECT id, name, email, password_hash, oidc_subject, disabled FROM users WHERE demo = 1 ORDER BY id').all() as {
      id: number;
      name: string;
      email: string;
      password_hash: string;
      oidc_subject: string | null;
    }[];
    expect(people.map((p) => p.name)).toEqual(['Maija Virtanen', 'Juha Nieminen', 'Sanna Koivisto', 'Pekka Heinonen']);
    for (const p of people) {
      expect(p.email).toMatch(/^[a-z.]+@demo\.invalid$/);
      expect(hasPassword(p.password_hash)).toBe(false);
      expect(p.oidc_subject).toBeNull();
    }
    // The administrator has their own share.
    const adminId = userRow(t, ADMIN.email)!.id;
    expect(n(`SELECT COUNT(*) AS n FROM checklists WHERE demo = 1 AND status = 'open' AND assignee_id = ${adminId}`)).toBeGreaterThanOrEqual(3);
    expect(n(`SELECT COUNT(*) AS n FROM schedules WHERE demo = 1 AND assignee_id = ${adminId}`)).toBeGreaterThanOrEqual(2);
    // Nothing is stamped in the future.
    const nowIso = t.clock.now.toISOString();
    expect(n(`SELECT COUNT(*) AS n FROM checklists WHERE created_at > '${nowIso}' OR completed_at > '${nowIso}' OR updated_at > '${nowIso}'`)).toBe(0);
    expect(n(`SELECT COUNT(*) AS n FROM checklist_items WHERE done_at > '${nowIso}'`)).toBe(0);
    expect(n(`SELECT COUNT(*) AS n FROM comments WHERE created_at > '${nowIso}'`)).toBe(0);

    // Every summary number is there, with danger and warning.
    const summary = (await t.app.inject({ method: 'GET', url: '/api/suite/summary', headers: { authorization: `Bearer ${token}` } })).json() as {
      items: { id: string; value: number; tone: string }[];
    };
    for (const item of summary.items) expect(item.value, item.id).toBeGreaterThan(0);
    expect(summary.items.find((i) => i.id === 'overdue')!.tone).toBe('danger');
    expect(summary.items.find((i) => i.id === 'due_today')!.tone).toBe('warning');
    // Today's feed: the administrator's own checklist due today, and what was done earlier today.
    const feed = (await t.app.inject({ method: 'GET', url: `/api/suite/feed?date=${TODAY}&tz=Europe/Helsinki`, headers: { authorization: `Bearer ${token}`, 'accept-language': 'en' } })).json() as {
      items: { id: string; kind: string; time: string; title: string; detail?: string; tone: string }[];
    };
    expect(feed.items.some((i) => i.kind === 'agenda' && i.detail?.startsWith('Your checklist') && i.tone === 'warning')).toBe(true);
    const activity = feed.items.filter((i) => i.kind === 'activity');
    expect(activity.length).toBeGreaterThan(0);
    for (const a of activity) {
      expect(a.time.slice(0, 10)).toBe(TODAY);
      expect(Date.parse(a.time)).toBeLessThanOrEqual(t.clock.now.getTime());
    }
    expect(activity[0]).toMatchObject({ title: 'Checklist completed: Opening procedure', detail: 'Completed by Sanna Koivisto', time: `${TODAY}T07:05:00+03:00` });
    // The agenda of the next weeks has the demo's recurring checklists.
    const agenda = (await t.app.inject({ method: 'GET', url: `/api/suite/agenda?from=${TODAY}&to=2026-07-10&tz=Europe/Helsinki`, headers: { authorization: `Bearer ${token}` } })).json() as {
      items: { id: string }[];
    };
    expect(agenda.items.some((i) => i.id.startsWith('schedule:'))).toBe(true);

    // POST again: still one set.
    const again = (await call(t, 'POST', token, '?tz=Europe/Helsinki')).json() as { demo: { items: number } };
    expect(again.demo.items).toBe(demo.items);
    expect(n('SELECT COUNT(*) AS n FROM users WHERE demo = 1')).toBe(4);
    expect(n('SELECT COUNT(*) AS n FROM checklists WHERE demo = 1')).toBe(checklists);
    expect(realRows(t)).toEqual(before);

    // Real records that refer to demo records.
    const maija = people[0]!.id;
    const demoTpl = (t.db.prepare('SELECT id, category_id FROM templates WHERE demo = 1 ORDER BY id LIMIT 1').get() as { id: number; category_id: number });
    const assigned = (await admin.post('/api/checklists', { templateId: realTpl.id, dueDate: '2026-06-12', assigneeId: maija })).json() as { id: number };
    const fromDemoTpl = (await admin.post('/api/checklists', { templateId: demoTpl.id, dueDate: '2026-06-12', assigneeId: null })).json() as { id: number };
    expect((await admin.put(`/api/templates/${realTpl.id}`, { title: 'Real routine', categoryId: demoTpl.category_id, items: [{ title: 'Do it' }] })).statusCode).toBe(200);
    const realSchedule = (await admin.post(`/api/templates/${realTpl.id}/schedules`, { frequency: 'weekly', weekdays: [1], startDate: TODAY, assigneeId: maija })).json() as { id: number };
    // A checklist that a demo schedule creates later is demo data too.
    t.clock.now = new Date('2026-06-11T09:00:00');
    await t.app.inject({ method: 'GET', url: '/api/suite/summary', headers: { authorization: `Bearer ${token}` } });
    expect(n("SELECT COUNT(*) AS n FROM checklists WHERE occurrence_date = '2026-06-11' AND demo = 0")).toBe(0);
    expect(n("SELECT COUNT(*) AS n FROM checklists WHERE occurrence_date = '2026-06-11' AND demo = 1")).toBeGreaterThan(0);
    expect(n("SELECT COUNT(*) AS n FROM checklist_items i JOIN checklists k ON k.id = i.checklist_id WHERE k.demo <> i.demo")).toBe(0);

    const removed = await call(t, 'DELETE', token);
    expect(removed.statusCode, removed.body).toBe(200);
    expect(removed.json()).toEqual({ contract: 1, app: 'business-checklists', demo: { present: false, items: 0 } });
    expect(demoRows(t)).toBe(0);
    expect(t.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    // The real records are kept, detached from what was removed.
    expect((await admin.get(`/api/checklists/${assigned.id}`)).json()).toMatchObject({ assigneeId: null, title: 'Real routine' });
    expect((await admin.get(`/api/checklists/${fromDemoTpl.id}`)).json()).toMatchObject({ templateId: null, title: 'Opening procedure' });
    expect((await admin.get(`/api/checklists/${realChecklist.id}`)).statusCode).toBe(200);
    expect((await admin.get(`/api/templates/${realTpl.id}`)).json()).toMatchObject({ categoryId: null, schedules: [{ id: realSchedule.id, assigneeId: null }] });
    expect((await admin.get('/api/users')).json().map((u: { email: string }) => u.email).sort()).toEqual([ADMIN.email, 'employee@example.com']);
    // The app works as before: counts, lists and the feed.
    expect((await admin.get('/api/dashboard')).statusCode).toBe(200);
    expect((await call(t, 'GET', token)).json().demo).toEqual({ present: false, items: 0 });
    const after = (await t.app.inject({ method: 'GET', url: '/api/suite/summary', headers: { authorization: `Bearer ${token}` } })).json() as { items: { id: string; value: number }[] };
    // Only the real checklist that was due yesterday is overdue.
    expect(after.items.find((i) => i.id === 'overdue')!.value).toBe(1);
    // Removing again changes nothing.
    expect((await call(t, 'DELETE', token)).json().demo).toEqual({ present: false, items: 0 });
  });

  it('writes the demo in the requested language and fills only an empty company name', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(false));
    const token = await adminToken();
    const title = () => (t.db.prepare("SELECT v.title FROM templates t JOIN template_versions v ON v.template_id = t.id WHERE t.demo = 1 ORDER BY t.id LIMIT 1").get() as { title: string }).title;
    const org = () => (t.db.prepare("SELECT value FROM settings WHERE key = 'organizationName'").get() as { value: string } | undefined)?.value;

    expect((await call(t, 'POST', token, '', 'fi-FI,fi;q=0.9')).statusCode).toBe(200);
    expect(title()).toBe('Aamun avausrutiini');
    expect(org()).toBe('Esimerkki Oy');
    const fiFeed = (await t.app.inject({ method: 'GET', url: `/api/suite/feed?date=${TODAY}&tz=Europe/Helsinki`, headers: { authorization: `Bearer ${token}`, 'accept-language': 'fi' } })).json() as {
      items: { title: string }[];
    };
    expect(fiFeed.items.map((i) => i.title)).toContain('Tarkistuslista valmis: Aamun avausrutiini');

    expect((await call(t, 'POST', token, '?tz=Europe/Helsinki', 'en')).statusCode).toBe(200);
    expect(title()).toBe('Opening procedure');
    expect(org()).toBe('Example Ltd');
    // Without Accept-Language: the app's default, English.
    expect((await call(t, 'POST', token)).statusCode).toBe(200);
    expect(title()).toBe('Opening procedure');

    // Removing restores the empty name; a name saved in the app is kept.
    expect((await call(t, 'DELETE', token)).statusCode).toBe(200);
    expect(org()).toBeUndefined();
    await call(t, 'POST', token, '', 'fi');
    const { client: admin } = await signIn(t, person('sub-admin', ADMIN.email, CLIENT_ID, 'admin'));
    expect((await admin.put('/api/settings', { organizationName: 'Oikea Oy' })).statusCode).toBe(200);
    await call(t, 'DELETE', token);
    expect(org()).toBe('Oikea Oy');
  });

  it.each([
    ['en', '2026-06-10', '2026-06-20', 'Decide on giving notice: Office lease', 'Notice deadline: 20 Jun 2026.', 'Renew Lifting platform inspection', 'Expired on 7 Jun 2026.'],
    ['fi', '2026-06-10', '2026-06-20', 'Päätä irtisanomisesta: Toimitilan vuokrasopimus', 'Irtisanomisen määräaika: 20.6.2026.', 'Uusittava: Henkilönostimen tarkastus', 'Vanhentui 7.6.2026.'],
    // Three months from 30 November is the last day of February.
    ['en', '2026-11-30', '2026-12-10', 'Decide on giving notice: Office lease', 'Notice deadline: 10 Dec 2026.', 'Renew Lifting platform inspection', 'Expired on 27 Nov 2026.'],
  ])('has the tasks that other apps say they have sent, and gives the suite their addresses (%s, %s)', async (lang, today, due, lease, leaseDetail, lift, liftDetail) => {
    const t = await makeApp(new Date(`${today}T09:00:00`), ssoConfig(true));
    const token = await adminToken();
    expect((await call(t, 'GET', token)).json().demo).not.toHaveProperty('records');
    const demo = (await call(t, 'POST', token, '?tz=Europe/Helsinki', lang)).json().demo as { items: number; records: Record<string, string> };
    expect(Object.keys(demo.records).sort()).toEqual(['task-contract-deadline', 'task-document-renewal']);
    expect((await call(t, 'GET', token)).json().demo).toEqual(demo);
    const { client: admin } = await signIn(t, person('sub-admin', ADMIN.email, CLIENT_ID, 'admin'));
    const task = async (key: string) => {
      const url = demo.records[key]!;
      expect(url.startsWith(`${PUBLIC_URL}/checklists/`)).toBe(true);
      return (await admin.get(`/api${url.slice(PUBLIC_URL.length)}`)).json() as { description: string; createdAt: string };
    };
    const contract = await task('task-contract-deadline');
    expect(contract).toMatchObject({ title: lease, dueDate: due, status: 'open', items: [{ title: lease }], source: { app: 'contract-reminder', title: lease.split(': ')[1], url: null } });
    expect(contract.description).toContain(leaseDetail);
    const document = await task('task-document-renewal');
    const yesterday = new Date(Date.parse(`${today}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    expect(document).toMatchObject({ title: lift, dueDate: yesterday, status: 'open', source: { app: 'document-expiry-tracker', url: null } });
    expect(document.description).toContain(liftDetail);
    expect(document.createdAt.slice(0, 10)).toBe(yesterday);

    // One that is deleted is left out, and so are both when the example data is gone. Real tasks never count.
    expect((await admin.delete(`/api${demo.records['task-document-renewal']!.slice(PUBLIC_URL.length)}`)).statusCode).toBeLessThan(300);
    expect((await call(t, 'GET', token)).json().demo.records).toEqual({ 'task-contract-deadline': demo.records['task-contract-deadline'] });
    const body = { target: 'new', title: 'Real task', source: { app: 'document-expiry-tracker', title: 'Real', url: '' } };
    expect((await t.app.inject({ method: 'POST', url: '/api/suite/tasks', headers: { authorization: `Bearer ${token}` }, payload: body })).statusCode).toBe(201);
    expect((await call(t, 'GET', token)).json().demo.records).toEqual({ 'task-contract-deadline': demo.records['task-contract-deadline'] });
    expect((await call(t, 'DELETE', token)).json().demo).toEqual({ present: false, items: 0 });
  });

  it('keeps what the background job creates from demo schedules as demo data, and real data apart', async () => {
    // The app sends no email, reminders or webhooks. Its only background job creates the checklists of schedules
    // (ChecklistService.generateDue, every ten minutes): for demo schedules they are demo data, nothing else changes.
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const tpl = (await admin.post('/api/templates', { title: 'Real round', items: [{ title: 'Check' }] })).json() as { id: number };
    expect((await admin.post(`/api/templates/${tpl.id}/schedules`, { frequency: 'daily', startDate: TODAY })).statusCode).toBe(201);
    expect((await call(t, 'POST', await adminToken())).statusCode).toBe(200);
    const real = () => t.db.prepare('SELECT id, title, assignee_id, occurrence_date FROM checklists WHERE demo = 0 ORDER BY id').all();
    const realBefore = real();
    const demoBefore = demoRows(t);
    for (const date of ['2026-06-11', '2026-06-12', '2026-06-13']) {
      t.clock.now = new Date(`${date}T06:00:00`);
      expect(t.app.ctx.checklists.generateDue()).toBeGreaterThan(1);
    }
    // Three days of the real daily schedule, and the demo schedules' checklists marked like them.
    const realAfter = real() as { occurrence_date: string }[];
    expect(realAfter.slice(0, realBefore.length)).toEqual(realBefore);
    expect(realAfter.slice(realBefore.length).map((c) => c.occurrence_date)).toEqual(['2026-06-11', '2026-06-12', '2026-06-13']);
    expect(demoRows(t)).toBeGreaterThan(demoBefore);
    const n = (sql: string) => (t.db.prepare(sql).get() as { n: number }).n;
    expect(n('SELECT COUNT(*) AS n FROM checklists k JOIN schedules s ON s.id = k.schedule_id WHERE k.demo <> s.demo')).toBe(0);
    expect(n("SELECT COUNT(*) AS n FROM checklists k JOIN users u ON u.id = k.assignee_id WHERE k.demo = 0 AND u.demo = 1")).toBe(0);
    // Removing the demo data removes them too; the real schedule's checklists stay.
    expect((await call(t, 'DELETE', await adminToken())).json().demo).toEqual({ present: false, items: 0 });
    expect(real()).toEqual(realAfter);
  });

  it('never lets anyone sign in as a demo user', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    expect((await call(t, 'POST', await adminToken())).statusCode).toBe(200);
    const maija = t.db.prepare("SELECT id, email FROM users WHERE demo = 1 AND name = 'Maija Virtanen'").get() as { id: number; email: string };
    expect(maija.email).toBe('maija.virtanen@demo.invalid');

    // Single sign-on: an identity with the demo user's (verified) address is never linked to it.
    const sso = await signIn(t, person('sub-maija', maija.email, CLIENT_ID, 'manager'));
    expect(sso.callback.statusCode).toBe(403);
    expect(sso.session).toBeUndefined();
    expect((await t.app.inject({ method: 'GET', url: '/api/suite/summary', headers: { authorization: `Bearer ${await provider.sign(person('sub-maija', maija.email, CLIENT_ID, 'manager'))}` } })).statusCode).toBe(403);
    expect(userRow(t, maija.email)!.oidc_subject).toBeNull();
    expect(linkIdentity(t.db, { subject: 's', email: maija.email, emailVerified: true, name: 'M', roles: [] }, 'manager', 'en', new Date())).toEqual({ ok: false, reason: 'email_conflict' });

    // Password: none, and even one set by an administrator does not work.
    const anon = new Client(t.app);
    expect((await anon.post('/api/auth/login', { email: maija.email, password: 'anything at all' })).statusCode).toBe(401);
    expect((await admin.patch(`/api/users/${maija.id}`, { password: 'a long enough password' })).statusCode).toBe(200);
    expect((await anon.post('/api/auth/login', { email: maija.email, password: 'a long enough password' })).statusCode).toBe(401);
  });
});

describe('suite tasks', () => {
  const targets = (t: TestApp, token?: string, lang?: string) =>
    t.app.inject({
      method: 'GET',
      url: '/api/suite/tasks/targets',
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(lang ? { 'accept-language': lang } : {}) },
    });
  const send = (t: TestApp, token: string | undefined, body: unknown, key?: string) =>
    t.app.inject({
      method: 'POST',
      url: '/api/suite/tasks',
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(key !== undefined ? { 'idempotency-key': key } : {}) },
      ...(body !== undefined ? { payload: body as object } : {}),
    });
  type Created = { contract: number; app: string; task: { id: string; title: string; url: string; assignee: string | null; assignment: string } };
  const TASK = {
    target: 'new',
    title: 'Order the year-end inventory list',
    detail: 'Agreed in the weekly meeting.\nAsk the supplier for the form.',
    due: '2026-06-15',
    assignee: null,
    source: { app: 'meeting-minutes', title: 'Weekly meeting 7.6.2026', url: 'https://meetings.example.test/meetings/12' },
  };
  const tokenOf = (sub: string, email: string, role: string) => provider.sign(person(sub, email, CLIENT_ID, role));
  const adminToken = () => tokenOf('sub-admin', ADMIN.email, 'admin');
  const checklistId = (c: Created) => Number(c.task.id.replace('checklist-', ''));
  const count = (t: TestApp) => (t.db.prepare('SELECT COUNT(*) AS n FROM checklists').get() as { n: number }).n;

  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    expect((await targets(plain, 'x')).statusCode).toBe(404);
    expect((await send(plain, 'x', TASK)).statusCode).toBe(404);
  });

  it('checks the bearer token and gives every role the new one-off checklist as the target', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const other = await userClient(t.app, admin, 'employee', 'other@example.com');
    for (const res of [await targets(t), await send(t, undefined, TASK)]) {
      expect(res.statusCode).toBe(401);
      expect(res.headers['www-authenticate']).toMatch(/^Bearer/);
      expect(res.headers['cache-control']).toBe('no-store');
    }
    expect((await targets(t, 'not.a.token')).statusCode).toBe(401);
    expect((await send(t, await provider.signWithUnknownKey(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin')), TASK)).statusCode).toBe(401);
    // No role in the app, or deactivated in it: 403 and nothing is created.
    const noRole = await provider.sign(person('sub-x', 'x@example.com', CLIENT_ID));
    expect((await targets(t, noRole)).statusCode).toBe(403);
    expect((await send(t, noRole, TASK)).statusCode).toBe(403);
    await admin.patch(`/api/users/${other.userId}`, { disabled: true });
    expect((await send(t, await tokenOf('sub-o', 'other@example.com', 'employee'), TASK)).statusCode).toBe(403);
    expect(count(t)).toBe(0);

    for (const role of ROLES) {
      const res = await targets(t, await tokenOf(`sub-${role}`, `${role}@example.com`, role), 'en');
      expect(res.statusCode, role).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.json(), role).toEqual({
        contract: 1,
        app: 'business-checklists',
        name: 'Business Checklists',
        targets: [{ id: 'new', title: 'New one-off checklist', detail: 'A checklist with the task as its only item' }],
      });
    }
    const fi = (await targets(t, await adminToken(), 'fi-FI,fi;q=0.9')).json() as { name: string; targets: { id: string; title: string; detail: string }[] };
    expect(fi.name).toBe('Tarkistuslistat');
    expect(fi.targets).toEqual([{ id: 'new', title: 'Uusi kertaluonteinen tarkistuslista', detail: 'Tarkistuslista, jonka ainoa kohta on tehtävä' }]);
    for (const target of fi.targets) expect(target.id).toMatch(/^[A-Za-z0-9_.:-]{1,80}$/);
  });

  it('validates the task and answers 404 for an unknown target', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    await setupAdmin(t.app);
    const token = await adminToken();
    const invalid: Record<string, unknown> = {
      'no body': undefined,
      'not an object': ['new'],
      'no target': { title: 'x' },
      'bad target': { ...TASK, target: 'new list' },
      'long target': { ...TASK, target: 'x'.repeat(81) },
      'no title': { target: 'new' },
      'empty title': { ...TASK, title: '   ' },
      'long title': { ...TASK, title: 'x'.repeat(161) },
      'title not text': { ...TASK, title: 42 },
      'control characters': { ...TASK, title: 'a\u0007b' },
      'long detail': { ...TASK, detail: 'x'.repeat(2001) },
      'bad due': { ...TASK, due: '15.6.2026' },
      'impossible due': { ...TASK, due: '2026-02-30' },
      'bad assignee': { ...TASK, assignee: 'not an email' },
      'source without app': { ...TASK, source: { title: 'Weekly meeting' } },
      'bad source app': { ...TASK, source: { app: 'Meeting Minutes' } },
      'long source title': { ...TASK, source: { app: 'meeting-minutes', title: 'x'.repeat(201) } },
      'script source url': { ...TASK, source: { app: 'meeting-minutes', url: 'javascript:alert(1)' } },
      'relative source url': { ...TASK, source: { app: 'meeting-minutes', url: '/meetings/12' } },
      'long source url': { ...TASK, source: { app: 'meeting-minutes', url: `https://meetings.example.test/${'x'.repeat(480)}` } },
    };
    for (const [name, body] of Object.entries(invalid)) {
      const res = await send(t, token, body);
      expect(res.statusCode, name).toBe(400);
      expect(typeof res.json().message, name).toBe('string');
    }
    for (const key of ['has space', 'x'.repeat(81), 'ä']) expect((await send(t, token, TASK, key)).statusCode, key).toBe(400);
    const unknown = await send(t, token, { ...TASK, target: 'checklist-1' });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error).toBe('unknown_target');
    expect(count(t)).toBe(0);
    // The smallest valid task; unknown fields are ignored and no CSRF header is needed.
    const min = await send(t, token, { target: 'new', title: '  Call the landlord  ', priority: 'high', due: null, assignee: '', source: null });
    expect(min.statusCode, min.body).toBe(201);
    expect((min.json() as Created).task.title).toBe('Call the landlord');
    expect(count(t)).toBe(1);
  });

  it('creates a one-off checklist with one item that shows its source and appears like any other', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const res = await send(t, await adminToken(), { ...TASK, due: TODAY });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.headers['cache-control']).toBe('no-store');
    const created = res.json() as Created;
    const id = checklistId(created);
    expect(created).toEqual({
      contract: 1,
      app: 'business-checklists',
      task: { id: `checklist-${id}`, title: TASK.title, url: `${PUBLIC_URL}/checklists/${id}`, assignee: null, assignment: 'unassigned' },
    });
    expect(created.task.id).toMatch(/^[A-Za-z0-9_.:-]{1,80}$/);

    const c = (await admin.get(`/api/checklists/${id}`)).json();
    expect(c).toMatchObject({
      title: TASK.title,
      description: TASK.detail,
      dueDate: TODAY,
      status: 'open',
      assigneeId: null,
      templateId: null,
      templateVersion: null,
      scheduleId: null,
      occurrenceDate: null,
      categoryId: null,
      itemCount: 1,
      createdByName: 'Test sub-admin', // the name comes from the provider
      source: { app: 'meeting-minutes', appName: 'Meeting Minutes', title: TASK.source.title, url: TASK.source.url },
    });
    expect(c.items).toEqual([expect.objectContaining({ title: TASK.title, instructions: '', required: true, done: false })]);

    // In the app's own lists and numbers, and in the suite's summary, feed and agenda.
    expect((await admin.get('/api/checklists?status=today')).json().items.map((x: { id: number }) => x.id)).toEqual([id]);
    expect((await admin.get('/api/dashboard')).json().shared.map((x: { id: number }) => x.id)).toEqual([id]);
    const bearer = { authorization: `Bearer ${await adminToken()}` };
    const summary = (await t.app.inject({ method: 'GET', url: '/api/suite/summary', headers: bearer })).json() as { items: { id: string; value: number }[] };
    expect(summary.items.find((i) => i.id === 'due_today')!.value).toBe(1);
    const feed = (await t.app.inject({ method: 'GET', url: `/api/suite/feed?date=${TODAY}`, headers: bearer })).json() as { items: { id: string; title: string }[] };
    expect(feed.items).toEqual([expect.objectContaining({ id: `checklist:${id}:due`, title: `Checklist due: ${TASK.title}` })]);
    const agenda = (await t.app.inject({ method: 'GET', url: `/api/suite/agenda?from=${TODAY}&to=2026-06-30`, headers: bearer })).json() as { items: { id: string }[] };
    expect(agenda.items.map((i) => i.id)).toEqual([`checklist:${id}:due`]);

    // Worked through like any checklist; the PDF export carries the source too.
    const done = await admin.patch(`/api/checklists/${id}/items/${c.items[0].id}`, { done: true });
    expect(done.statusCode).toBe(200);
    expect((await admin.post(`/api/checklists/${id}/complete`, { note: '' })).json().status).toBe('completed');
    const pdf = await admin.get(`/api/checklists/${id}/export.pdf?lang=fi`);
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');

    // Without a due date: due today in the app's time zone. A source of an app the suite does not know keeps its id as
    // its name; a source address is optional.
    const other = (await send(t, await adminToken(), { ...TASK, due: undefined, source: { app: 'future-app', title: '' } })).json() as Created;
    expect((await admin.get(`/api/checklists/${checklistId(other)}`)).json()).toMatchObject({
      dueDate: TODAY,
      source: { app: 'future-app', appName: 'future-app', title: '', url: null },
    });
    // A checklist started in the app has no source.
    const tpl = (await admin.post('/api/templates', { title: 'Opening', items: [{ title: 'Unlock' }] })).json() as { id: number };
    const own = (await admin.post('/api/checklists', { templateId: tpl.id, dueDate: TODAY })).json() as { id: number; source: unknown };
    expect(own.source).toBeNull();
  });

  it('returns the same checklist for the same Idempotency-Key of the same person', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const key = 'meeting-minutes:action:41:business-checklists';
    const first = await send(t, await adminToken(), TASK, key);
    expect(first.statusCode).toBe(201);
    const again = await send(t, await adminToken(), { ...TASK, title: 'Changed in the meantime' }, key);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(count(t)).toBe(1);

    // Kept when the checklist is edited: the answer tells where it is now.
    const id = checklistId(first.json() as Created);
    const manager = await userClient(t.app, admin, 'manager', 'manager@example.com');
    expect((await admin.patch(`/api/checklists/${id}`, { title: 'Year-end inventory list', assigneeId: manager.userId })).statusCode).toBe(200);
    const edited = await send(t, await adminToken(), TASK, key);
    expect(edited.statusCode).toBe(200);
    expect((edited.json() as Created).task).toMatchObject({ id: `checklist-${id}`, title: 'Year-end inventory list', assignee: 'manager@example.com', assignment: 'assignee' });
    expect(count(t)).toBe(1);

    // Another person's key is their own; no key always creates a new checklist.
    const theirs = await send(t, await tokenOf('sub-manager', 'manager@example.com', 'manager'), TASK, key);
    expect(theirs.statusCode).toBe(201);
    expect((await send(t, await adminToken(), TASK)).statusCode).toBe(201);
    expect((await send(t, await adminToken(), TASK)).statusCode).toBe(201);
    expect(count(t)).toBe(4);

    // Deleted: the same key creates a new checklist.
    expect((await admin.delete(`/api/checklists/${id}`)).statusCode).toBe(204);
    const anew = await send(t, await adminToken(), TASK, key);
    expect(anew.statusCode).toBe(201);
    expect(checklistId(anew.json() as Created)).not.toBe(id);
    expect((await send(t, await adminToken(), TASK, key)).statusCode).toBe(200);
  });

  it('assigns like the app does: an active user by email, otherwise the caller or the team', async () => {
    const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
    const admin = await setupAdmin(t.app);
    const sara = await userClient(t.app, admin, 'employee', 'sara.nieminen@example.com');
    const left = await userClient(t.app, admin, 'employee', 'left@example.com');
    await admin.patch(`/api/users/${left.userId}`, { disabled: true });
    expect((await t.app.inject({ method: 'POST', url: '/api/suite/demo', headers: { authorization: `Bearer ${await adminToken()}` } })).statusCode).toBe(200);
    const demoUser = (t.db.prepare('SELECT email FROM users WHERE demo = 1 AND disabled = 0 LIMIT 1').get() as { email: string }).email;
    expect(demoUser.endsWith('@demo.invalid')).toBe(true);

    const assigned = async (token: string, assignee: string | null) => {
      const res = await send(t, token, { ...TASK, assignee });
      expect(res.statusCode, res.body).toBe(201);
      const task = (res.json() as Created).task;
      const row = t.db.prepare('SELECT assignee_id AS assigneeId, created_by AS createdBy FROM checklists WHERE id = ?').get(checklistId(res.json() as Created)) as {
        assigneeId: number | null;
        createdBy: number;
      };
      return { assignee: task.assignee, assignment: task.assignment, assigneeId: row.assigneeId, createdBy: row.createdBy };
    };

    // A manager or administrator: anyone active, matched case-insensitively; otherwise the caller; nobody named: the team.
    const managerToken = await tokenOf('sub-m', 'manager@example.com', 'manager');
    expect(await assigned(managerToken, 'Sara.Nieminen@Example.COM')).toMatchObject({ assignee: 'sara.nieminen@example.com', assignment: 'assignee', assigneeId: sara.userId });
    for (const email of ['nobody@example.com', 'left@example.com', demoUser]) {
      expect(await assigned(managerToken, email), email).toMatchObject({ assignee: 'manager@example.com', assignment: 'caller' });
    }
    expect(await assigned(managerToken, null)).toMatchObject({ assignee: null, assignment: 'unassigned', assigneeId: null });
    expect(await assigned(await adminToken(), 'sara.nieminen@example.com')).toMatchObject({ assignment: 'assignee', assigneeId: sara.userId });

    // An employee starts checklists only for themselves, as in the app.
    const saraToken = await tokenOf('sub-sara', 'sara.nieminen@example.com', 'employee');
    expect(await assigned(saraToken, 'SARA.NIEMINEN@example.com')).toMatchObject({ assignee: 'sara.nieminen@example.com', assignment: 'assignee', assigneeId: sara.userId });
    expect(await assigned(saraToken, 'manager@example.com')).toMatchObject({ assignee: 'sara.nieminen@example.com', assignment: 'caller', assigneeId: sara.userId });
    const own = await assigned(saraToken, null);
    expect(own).toMatchObject({ assignee: 'sara.nieminen@example.com', assignment: 'caller', assigneeId: sara.userId, createdBy: sara.userId });
    // ...and sees it in the app, with the source.
    const list = (await sara.get('/api/checklists?assignee=me')).json() as { total: number };
    expect(list.total).toBe(5);

    // None of these is demo data: removing the demo data keeps them.
    const before = count(t);
    const demoCount = (t.db.prepare('SELECT COUNT(*) AS n FROM checklists WHERE demo = 1').get() as { n: number }).n;
    expect((await t.app.inject({ method: 'DELETE', url: '/api/suite/demo', headers: { authorization: `Bearer ${await adminToken()}` } })).statusCode).toBe(200);
    expect(count(t)).toBe(before - demoCount);
    expect((t.db.prepare("SELECT COUNT(*) AS n FROM checklists WHERE source_app = 'meeting-minutes'").get() as { n: number }).n).toBe(9);
  });

  describe('task status', () => {
    type Status = { id: string; title: string; url: string; assignee: string | null; status: string; doneAt: string | null };
    const statuses = (t: TestApp, token: string | undefined, query: string) =>
      t.app.inject({
        method: 'GET',
        url: `/api/suite/tasks${query}`,
        headers: token ? { authorization: `Bearer ${token}` } : {},
      });
    const tasksOf = async (t: TestApp, token: string, ids: string[]) => {
      const res = await statuses(t, token, `?ids=${ids.map(encodeURIComponent).join(',')}`);
      expect(res.statusCode, res.body).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const body = res.json() as { contract: number; app: string; tasks: Status[] };
      expect(body.contract).toBe(1);
      expect(body.app).toBe('business-checklists');
      return body.tasks;
    };

    it('answers 404 without single sign-on and checks the bearer token', async () => {
      const plain = await makeApp();
      expect((await statuses(plain, 'x', '?ids=checklist-1')).statusCode).toBe(404);
      const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
      await setupAdmin(t.app);
      const missing = await statuses(t, undefined, '?ids=checklist-1');
      expect(missing.statusCode).toBe(401);
      expect(missing.headers['www-authenticate']).toMatch(/^Bearer/);
      expect(missing.headers['cache-control']).toBe('no-store');
      expect((await statuses(t, 'not.a.token', '?ids=checklist-1')).statusCode).toBe(401);
      expect((await statuses(t, await provider.sign(person('sub-x', 'x@example.com', CLIENT_ID)), '?ids=checklist-1')).statusCode).toBe(403);
    });

    it('validates the ids', async () => {
      const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
      await setupAdmin(t.app);
      const token = await adminToken();
      const many = Array.from({ length: 51 }, (_, i) => `checklist-${i + 1}`).join(',');
      for (const query of ['', '?ids=', '?ids=checklist-1,', '?ids=has%20space', `?ids=${'x'.repeat(81)}`, `?ids=${many}`, '?ids=a&ids=b']) {
        const res = await statuses(t, token, query);
        expect(res.statusCode, query).toBe(400);
        expect(typeof res.json().message, query).toBe('string');
      }
      // 50 ids, also when repeated ones make the list longer, and ids of another form are simply not found.
      const fifty = Array.from({ length: 50 }, (_, i) => `checklist-${i + 1}`);
      expect(await tasksOf(t, token, [...fifty, 'checklist-1', 'checklist-2'])).toEqual([]);
      expect(await tasksOf(t, token, ['task:7', 'checklist-01', 'checklist-0', 'checklist-99999999999999999999'])).toEqual([]);
    });

    it('tells the status, completion time and responsible person in the order of the ids', async () => {
      const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
      const admin = await setupAdmin(t.app);
      await userClient(t.app, admin, 'employee', 'sara.nieminen@example.com');
      const token = await adminToken();
      const create = async (title: string, assignee: string | null = null) => {
        const res = await send(t, token, { ...TASK, title, assignee });
        expect(res.statusCode, res.body).toBe(201);
        return (res.json() as Created).task.id;
      };
      const open = await create('Open one', 'sara.nieminen@example.com');
      const done = await create('Done one');
      const cancelled = await create('Cancelled one');
      const deleted = await create('Deleted one');

      const doneId = Number(done.replace('checklist-', ''));
      const item = ((await admin.get(`/api/checklists/${doneId}`)).json() as { items: { id: number }[] }).items[0]!;
      expect((await admin.patch(`/api/checklists/${doneId}/items/${item.id}`, { done: true })).statusCode).toBe(200);
      t.clock.now = new Date(`${TODAY}T10:30:00Z`);
      expect((await admin.post(`/api/checklists/${doneId}/complete`, { note: '' })).statusCode).toBe(200);
      expect((await admin.post(`/api/checklists/${cancelled.replace('checklist-', '')}/cancel`, { note: 'Not needed' })).statusCode).toBe(200);
      expect((await admin.delete(`/api/checklists/${deleted.replace('checklist-', '')}`)).statusCode).toBe(204);

      const tasks = await tasksOf(t, token, [cancelled, deleted, done, open, done]);
      expect(tasks).toEqual([
        { id: cancelled, title: 'Cancelled one', url: `${PUBLIC_URL}/checklists/${cancelled.slice(10)}`, assignee: null, status: 'cancelled', doneAt: null },
        { id: done, title: 'Done one', url: `${PUBLIC_URL}/checklists/${doneId}`, assignee: null, status: 'done', doneAt: `${TODAY}T10:30:00.000Z` },
        { id: open, title: 'Open one', url: `${PUBLIC_URL}/checklists/${open.slice(10)}`, assignee: 'sara.nieminen@example.com', status: 'open', doneAt: null },
      ]);
      for (const task of tasks) expect(task.id).toMatch(/^[A-Za-z0-9_.:-]{1,80}$/);

      // Reopened: open again, without a completion time. A rename in the app shows in the answer.
      expect((await admin.post(`/api/checklists/${doneId}/reopen`)).statusCode).toBe(200);
      expect((await admin.patch(`/api/checklists/${doneId}`, { title: 'Renamed' })).statusCode).toBe(200);
      expect(await tasksOf(t, token, [done])).toEqual([expect.objectContaining({ id: done, title: 'Renamed', status: 'open', doneAt: null })]);
    });

    it('shows employees only the checklists they may open in the app', async () => {
      const t = await makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig(true));
      const admin = await setupAdmin(t.app);
      await userClient(t.app, admin, 'employee', 'sara.nieminen@example.com');
      await userClient(t.app, admin, 'employee', 'oskari@example.com');
      const token = await adminToken();
      const create = async (assignee: string | null) => ((await send(t, token, { ...TASK, assignee })).json() as Created).task.id;
      const saras = await create('sara.nieminen@example.com');
      const oskaris = await create('oskari@example.com');
      const team = await create(null);
      const ids = [saras, oskaris, team];

      const sara = await tokenOf('sub-sara', 'sara.nieminen@example.com', 'employee');
      expect((await tasksOf(t, sara, ids)).map((x) => x.id)).toEqual([saras, team]);
      const manager = await tokenOf('sub-m', 'manager@example.com', 'manager');
      expect((await tasksOf(t, manager, ids)).map((x) => x.id)).toEqual(ids);
      expect((await tasksOf(t, token, ids)).map((x) => x.id)).toEqual(ids);
    });
  });
});

describe('configuration', () => {
  it('leaves single sign-on off and password sign-in on by default', async () => {
    const c = loadConfig({ NODE_ENV: 'test' });
    expect(c).toMatchObject({ oidc: null, localLogin: true, publicUrl: null, suiteUrl: null, suiteInternalUrl: null });
    const t = await makeApp();
    const status = (await new Client(t.app).get('/api/auth/status')).json();
    expect(status).toEqual({ setupRequired: true, user: null, localLogin: true, sso: null, suiteUrl: null, suiteBar: false });
    expect((await t.app.inject({ method: 'GET', url: '/auth/oidc/login' })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'GET', url: '/auth/oidc/callback?state=x&code=y' })).statusCode).toBe(404);
  });

  it('builds the redirect URIs from PUBLIC_URL and reads the secret from a file', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bc-secret-'));
    try {
      writeFileSync(join(dir, 'secret'), 'from-file\n');
      const c = loadConfig({ OIDC_ISSUER: 'https://auth.example.test/realms/jsp-suite/', OIDC_CLIENT_SECRET_FILE: join(dir, 'secret'), PUBLIC_URL: 'https://checklists.example.test/' });
      expect(c.oidc).toEqual({
        issuer: 'https://auth.example.test/realms/jsp-suite',
        clientId: 'business-checklists',
        clientSecret: 'from-file',
        providerName: null,
        redirectUri: 'https://checklists.example.test/auth/oidc/callback',
        postLogoutRedirectUri: 'https://checklists.example.test/',
      });
      expect(c.localLogin).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses incomplete single sign-on settings', () => {
    expect(() => loadConfig({ AUTH_LOCAL_LOGIN: 'false' })).toThrow(/AUTH_LOCAL_LOGIN=false needs single sign-on/);
    expect(() => loadConfig({ OIDC_ISSUER: 'https://auth.example.test', OIDC_CLIENT_SECRET: 's' })).toThrow(/PUBLIC_URL is required/);
    expect(() => loadConfig({ OIDC_ISSUER: 'https://auth.example.test', PUBLIC_URL: 'https://a.example.test' })).toThrow(/OIDC_CLIENT_SECRET/);
    expect(() => loadConfig({ OIDC_ISSUER: 'auth.example.test', OIDC_CLIENT_SECRET: 's', PUBLIC_URL: 'https://a.example.test' })).toThrow(/OIDC_ISSUER/);
    expect(() => loadConfig({ SUITE_URL: 'ftp://suite.example.test' })).toThrow(/SUITE_URL/);
  });
});
