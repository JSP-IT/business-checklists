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
    OIDC_PROVIDER_NAME: 'JSP Business Suite',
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
async function signIn(t: TestApp, claims: Claims | ((nonce: string) => Promise<string>), opts: { lang?: string; next?: string } = {}) {
  const start = await t.app.inject({ method: 'GET', url: `/auth/oidc/login?next=${encodeURIComponent(opts.next ?? '/checklists?status=overdue')}` });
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
    expect(status.sso).toEqual({ providerName: 'JSP Business Suite' });
    expect(status.suiteUrl).toBe('https://suite.example.test');
    expect(userRow(t, 'new.person@example.com')).toMatchObject({ oidc_subject: 'sub-new', role: 'manager' });
    // A user created by single sign-on cannot sign in with a password.
    const pw = await new Client(t.app).post('/api/auth/login', { email: 'new.person@example.com', password: NO_PASSWORD });
    expect(pw.statusCode).toBe(401);
    // Nor change a password they do not have.
    expect((await client.post('/api/me/password', { currentPassword: '', newPassword: 'a new long password' })).statusCode).toBe(404);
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

describe('configuration', () => {
  it('leaves single sign-on off and password sign-in on by default', async () => {
    const c = loadConfig({ NODE_ENV: 'test' });
    expect(c).toMatchObject({ oidc: null, localLogin: true, publicUrl: null, suiteUrl: null });
    const t = await makeApp();
    const status = (await new Client(t.app).get('/api/auth/status')).json();
    expect(status).toEqual({ setupRequired: true, user: null, localLogin: true, sso: null, suiteUrl: null });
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
