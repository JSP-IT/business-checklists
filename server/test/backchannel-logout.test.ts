// Signing out anywhere in JSP-IT Business Suite ends the application's own sessions: OpenID Connect Back-Channel Logout
// (integration contract, "Sign-out from Keycloak").
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, setupAdmin, userClient } from './helpers.ts';
import { person, startProvider, type Claims, type FakeProvider } from './oidc-provider.ts';
import { loadConfig } from '../src/config.ts';

const CLIENT_ID = 'business-checklists';
const PATH = '/auth/oidc/backchannel-logout';
const LOGOUT_EVENT = 'http://schemas.openid.net/event/backchannel-logout';
const PERSON = (name: string) => person(`sub-${name}`, `${name}@example.com`, CLIENT_ID, 'employee');

let provider: FakeProvider;
beforeAll(async () => {
  provider = await startProvider();
});
afterAll(async () => {
  await provider.close();
});

async function start(env: Record<string, string> = {}) {
  const config = loadConfig({
    NODE_ENV: 'test',
    OIDC_ISSUER: provider.issuer,
    OIDC_CLIENT_SECRET: 'test-secret',
    PUBLIC_URL: 'https://checklists.example.test',
    ...env,
  });
  const { app } = await makeApp(undefined, { oidc: config.oidc, publicUrl: config.publicUrl, isolated: config.isolated });
  const browser = (cookie: string, idToken = '') => ({
    cookie,
    idToken,
    signedIn: async () => (await app.inject({ method: 'GET', url: '/api/me', headers: { cookie } })).statusCode === 200,
  });
  return {
    app,
    /** Anna's session with a password. */
    passwordSession: async () => browser((await userClient(app, await setupAdmin(app), 'employee', 'anna@example.com')).cookie),
    /** Signs a person in with another browser, in the session `sid` of the provider. */
    signIn: async (name: string, sid?: string) => {
      const begin = await app.inject({ method: 'GET', url: '/auth/oidc/login' });
      const q = new URL(String(begin.headers.location)).searchParams;
      const idToken = await provider.sign({ ...PERSON(name), nonce: q.get('nonce'), ...(sid ? { sid } : {}) });
      const code = `code-${Math.random()}`;
      provider.expectCode(code, idToken, q.get('code_challenge')!);
      const headers = { cookie: String(begin.headers['set-cookie']).split(';')[0]! };
      const res = await app.inject({ method: 'GET', url: `/auth/oidc/callback?code=${code}&state=${q.get('state')}`, headers });
      expect(res.statusCode, res.body).toBe(303);
      const session = [res.headers['set-cookie']].flat().find((c) => c?.startsWith('bc_session='));
      return browser(session!.split(';')[0]!, idToken);
    },
    /** What the provider sends, to the address that the app has inside the suite's network. */
    logout: (token: string) =>
      app.inject({
        method: 'POST',
        url: PATH,
        headers: { host: 'checklists:3000', 'content-type': 'application/x-www-form-urlencoded' },
        payload: new URLSearchParams({ logout_token: token }).toString(),
      }),
  };
}

const logoutToken = (claims: Claims = {}) => ({ aud: CLIENT_ID, sub: 'sub-anna', jti: 'id-1', events: { [LOGOUT_EVENT]: {} }, ...claims });

describe('a sign-out that the provider tells about', () => {
  it('ends the session that came from that session of the provider, and no other', async () => {
    const w = await start();
    const password = await w.passwordSession();
    const [here, elsewhere, other] = [await w.signIn('anna', 'sid-1'), await w.signIn('anna', 'sid-2'), await w.signIn('ben', 'sid-3')];
    const res = await w.logout(await provider.sign(logoutToken({ sid: 'sid-1' })));
    expect([res.statusCode, res.body, res.headers['cache-control']]).toEqual([200, '', 'no-store']);
    expect(await Promise.all([here, elsewhere, other, password].map((b) => b.signedIn()))).toEqual([false, true, true, true]);
    // The person can come back at once.
    expect(await (await w.signIn('anna', 'sid-4')).signedIn()).toBe(true);
  });

  it('answers 200 when there is no such session', async () => {
    const w = await start();
    const here = await w.signIn('anna', 'sid-1');
    expect((await w.logout(await provider.sign(logoutToken({ sid: 'unknown' })))).statusCode).toBe(200);
    expect((await w.logout(await provider.sign(logoutToken({ sub: 'unknown' })))).statusCode).toBe(200);
    expect(await here.signedIn()).toBe(true);
  });

  it("with only the person, ends all of the person's sessions from single sign-on", async () => {
    const w = await start();
    const password = await w.passwordSession();
    // Not every provider gives a session id.
    const [first, second, other] = [await w.signIn('anna', 'sid-1'), await w.signIn('anna'), await w.signIn('ben', 'sid-3')];
    expect((await w.logout(await provider.sign(logoutToken()))).statusCode).toBe(200);
    expect(await Promise.all([first, second, other, password].map((b) => b.signedIn()))).toEqual([false, false, true, true]);
  });

  it('is refused when the token is not a valid logout token, and then nothing ends', async () => {
    const w = await start();
    const here = await w.signIn('anna', 'sid-1');
    const now = Math.floor(Date.now() / 1000);
    const good = logoutToken({ sid: 'sid-1' });
    const without = (key: string) => Object.fromEntries(Object.entries(good).filter(([k]) => k !== key));
    const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
    const signed = (await provider.sign(logoutToken({ sid: 'other' }))).split('.');
    const refused: Record<string, string> = {
      empty: '',
      garbage: 'garbage',
      'a key the provider does not have': await provider.signWithUnknownKey(good),
      'changed after signing': [signed[0], part({ iss: provider.issuer, iat: now, exp: now + 300, ...good }), signed[2]].join('.'),
      unsigned: `${part({ alg: 'none' })}.${part({ iss: provider.issuer, iat: now, exp: now + 300, ...good })}.`,
      'another issuer': await provider.sign({ ...good, iss: 'https://other.example.test' }),
      'another client': await provider.sign({ ...good, aud: 'other-app' }),
      expired: await provider.sign({ ...good, iat: now - 900, exp: now - 600 }),
      'from the future': await provider.sign({ ...good, iat: now + 600, exp: now + 900 }),
      'no iat': await provider.sign({ ...good, iat: undefined }),
      'no exp': await provider.sign({ ...good, exp: undefined }),
      'no events': await provider.sign(without('events')),
      'another event': await provider.sign({ ...good, events: { 'https://example.test/event': {} } }),
      'events that are not an object': await provider.sign({ ...good, events: LOGOUT_EVENT }),
      'a nonce': await provider.sign({ ...good, nonce: 'n' }),
      'neither a session nor a person': await provider.sign({ ...without('sid'), sub: undefined }),
      'a session id that is not text': await provider.sign({ ...good, sid: 1 }),
      "the session's own ID token": here.idToken,
      'an access token': await provider.sign({ ...PERSON('anna'), sid: 'sid-1' }),
    };
    for (const [name, token] of Object.entries(refused)) {
      const res = await w.logout(token);
      expect([res.statusCode, res.json(), res.headers['cache-control']], name).toEqual([400, { error: 'invalid_request' }, 'no-store']);
    }
    // A cookie, JSON or no body at all does not help either.
    const send = (headers: Record<string, string>, payload = '') => w.app.inject({ method: 'POST', url: PATH, headers, payload });
    expect((await send({ cookie: here.cookie })).statusCode).toBe(400);
    expect((await send({ 'content-type': 'application/json' }, JSON.stringify({ logout_token: await provider.sign(good) }))).statusCode).toBe(400);
    expect((await w.logout('x'.repeat(70_000))).statusCode).toBe(413);
    expect((await w.app.inject({ method: 'GET', url: PATH })).statusCode).toBe(404);
    expect(await here.signedIn()).toBe(true);
  });

  it('answers 503 while the keys cannot be read, and unknown keys do not make it read them again and again', async () => {
    const w = await start();
    const here = await w.signIn('anna', 'sid-1');
    const token = await provider.sign(logoutToken({ sid: 'sid-1' }));
    provider.keysDown = true;
    try {
      const res = await w.logout(token);
      expect([res.statusCode, res.json(), res.headers['cache-control']]).toEqual([503, { error: 'unavailable' }, 'no-store']);
      expect(await here.signedIn()).toBe(true);
    } finally {
      provider.keysDown = false;
    }
    const before = provider.keyRequests;
    for (let i = 0; i < 5; i++) expect((await w.logout(await provider.signWithUnknownKey(logoutToken({ sid: 'sid-1' })))).statusCode).toBe(400);
    expect(provider.keyRequests - before).toBe(1);
    expect((await w.logout(token)).statusCode).toBe(200);
    expect(await here.signedIn()).toBe(false);
  });

  it('does not exist without single sign-on or in isolated mode', async () => {
    for (const [name, value] of [['OIDC_ISSUER', ''], ['ISOLATED_MODE', 'true']] as const) {
      const w = await start({ [name]: value });
      const res = await w.logout(await provider.sign(logoutToken({ sid: 'sid-1' })));
      expect([res.statusCode, res.headers['cache-control']]).toEqual([404, 'no-store']);
    }
  });
});
