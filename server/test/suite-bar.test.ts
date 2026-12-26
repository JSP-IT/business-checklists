// The suite bar: this app's server keeps the person's tokens from single sign-on (encrypted, with the session), asks
// the JSP-IT Business Suite dashboard (a fake on a local HTTP server) for the person's unread notifications and the
// administrators' messages with the person's own token, and forwards dismissals. No network access.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { openDatabase } from '../src/db/database.ts';
import { sessionProviderTokens } from '../src/auth/sessions.ts';
import { CSRF_HEADER, CSRF_VALUE } from '../src/http.ts';
import { parseBar } from '../src/services/suite-bar.ts';
import { OIDC_COOKIE } from '../src/routes/sso.ts';
import { SUITE_BAR_LIMIT } from '../src/route-limits.ts';
import { Client, setupAdmin, type TestApp } from './helpers.ts';
import { person, startProvider, type FakeProvider, type IssuedTokens } from './oidc-provider.ts';

const CLIENT_ID = 'business-checklists';
const PUBLIC_URL = 'https://checklists.example.test';
const SUITE_URL = 'https://apps.example.test';

interface Received {
  method: string;
  path: string;
  headers: IncomingMessage['headers'];
  body: string;
}
type Answer = { status: number; body?: unknown; raw?: string };

interface FakeDashboard {
  url: string;
  received: Received[];
  answers: Map<string, Answer>;
  close(): Promise<void>;
}

async function startDashboard(): Promise<FakeDashboard> {
  const received: Received[] = [];
  const answers = new Map<string, Answer>();
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      const r: Received = { method: req.method ?? '', path: req.url ?? '', headers: req.headers, body };
      received.push(r);
      const answer = answers.get(`${r.method} ${r.path}`) ?? { status: 404, body: { error: 'not_found', message: 'Not found' } };
      if (answer.status === 204) {
        res.writeHead(204);
        res.end();
        return;
      }
      res.writeHead(answer.status, { 'Content-Type': 'application/json' });
      res.end(answer.raw ?? JSON.stringify(answer.body ?? {}));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    received,
    answers,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

const bar = (extra: Record<string, unknown> = {}) => ({
  contract: 1,
  unread: 3,
  unreadText: '3 unread',
  complete: true,
  panelUrl: `${SUITE_URL}/notifications`,
  messages: [{ id: 7, severity: 'warning', text: 'Service break on Saturday from 8 to 10.', link: 'https://status.example.test/', ends: '2026-12-13T08:00:00Z' }],
  ...extra,
});

let provider: FakeProvider;
let dashboard: FakeDashboard;

beforeAll(async () => {
  provider = await startProvider();
  dashboard = await startDashboard();
});
afterAll(async () => {
  await Promise.all([provider.close(), dashboard.close()]);
});
afterEach(() => {
  dashboard.received.length = 0;
  dashboard.answers.clear();
  provider.tokenRequests.length = 0;
});

function config(env: Record<string, string> = {}): Config {
  return {
    ...loadConfig({
      NODE_ENV: 'test',
      OIDC_ISSUER: provider.issuer,
      OIDC_CLIENT_SECRET: 'test-secret',
      PUBLIC_URL,
      SUITE_URL,
      SUITE_INTERNAL_URL: dashboard.url,
      ...env,
    }),
    databasePath: ':memory:',
    clientDir: null,
    cookieSecure: false,
  };
}

async function makeBarApp(env: Record<string, string> = {}, fetchImpl?: typeof fetch): Promise<TestApp> {
  const c = config(env);
  const db = openDatabase(':memory:');
  const clock = { now: new Date() };
  const app = await buildApp({ config: c, db, now: () => clock.now, fetch: fetchImpl });
  return { app, db, config: c, clock };
}

let seq = 0;
/** Signs in by single sign-on; the provider issues `tokens`. */
async function signIn(t: TestApp, tokens?: Partial<IssuedTokens>) {
  const n = ++seq;
  const issued: IssuedTokens = { accessToken: `bar-access-${n}`, refreshToken: `bar-refresh-${n}`, expiresIn: 300, ...tokens };
  const start = await t.app.inject({ method: 'GET', url: '/auth/oidc/login?next=/' });
  const q = new URL(String(start.headers.location)).searchParams;
  const stateCookie = ([] as string[]).concat(start.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${OIDC_COOKIE}=`))!;
  const idToken = await provider.sign({ ...person(`bar-sub-${n}`, `bar${n}@example.com`, CLIENT_ID, 'employee'), nonce: q.get('nonce') });
  provider.expectCode(`bar-code-${n}`, idToken, q.get('code_challenge')!, issued);
  const callback = await t.app.inject({
    method: 'GET',
    url: `/auth/oidc/callback?code=bar-code-${n}&state=${encodeURIComponent(q.get('state')!)}`,
    headers: { cookie: stateCookie.split(';')[0]! },
  });
  expect(callback.statusCode, callback.body).toBe(303);
  const session = ([] as string[]).concat(callback.headers['set-cookie'] ?? []).find((c) => c.startsWith('bc_session='))!;
  const client = new Client(t.app);
  client.cookie = session.split(';')[0]!;
  return { client, issued, sessionToken: client.cookie.slice('bc_session='.length) };
}

const barCalls = () => dashboard.received.filter((r) => r.path === '/api/suite-bar');

describe('SUITE_INTERNAL_URL', () => {
  const base = { OIDC_ISSUER: 'https://auth.example.test', OIDC_CLIENT_SECRET: 's', PUBLIC_URL };
  it('falls back to SUITE_URL and is off without SUITE_URL or single sign-on', () => {
    expect(loadConfig({ ...base, SUITE_URL, SUITE_INTERNAL_URL: ' http://portal:8080/ ' }).suiteInternalUrl).toBe('http://portal:8080');
    expect(loadConfig({ ...base, SUITE_URL }).suiteInternalUrl).toBe(SUITE_URL);
    expect(loadConfig({ ...base, SUITE_INTERNAL_URL: 'http://portal:8080' }).suiteInternalUrl).toBeNull();
    expect(loadConfig({ SUITE_URL, SUITE_INTERNAL_URL: 'http://portal:8080' }).suiteInternalUrl).toBeNull();
  });

  it('fails start-up with a clear message for a URL that is not http(s)', () => {
    expect(() => loadConfig({ ...base, SUITE_URL, SUITE_INTERNAL_URL: 'ftp://portal' })).toThrow(/SUITE_INTERNAL_URL must start with https:\/\/ or http:\/\//);
    expect(() => loadConfig({ SUITE_INTERNAL_URL: 'not a url' })).toThrow(/SUITE_INTERNAL_URL must be an absolute/);
  });
});

describe('no bar', () => {
  it('without SUITE_URL: no tokens kept and 204', async () => {
    const t = await makeBarApp({ SUITE_URL: '', SUITE_INTERNAL_URL: '' });
    const { client, sessionToken } = await signIn(t);
    expect((await client.get('/api/auth/status')).json()).toMatchObject({ suiteBar: false, suiteUrl: null });
    expect(sessionProviderTokens(t.db, sessionToken)).toBeNull();
    const res = await client.get('/api/suite-bar');
    expect(res.statusCode).toBe(204);
    expect(res.headers['cache-control']).toBe('no-store');
    expect((await client.post('/api/suite-bar/messages/7/dismiss')).statusCode).toBe(204);
    expect(dashboard.received).toHaveLength(0);
  });

  it('without single sign-on: 204 and no call', async () => {
    const c: Config = { ...loadConfig({ NODE_ENV: 'test', SUITE_URL }), databasePath: ':memory:', clientDir: null, cookieSecure: false };
    const app = await buildApp({ config: c, db: openDatabase(':memory:') });
    const admin = await setupAdmin(app);
    expect((await admin.get('/api/auth/status')).json()).toMatchObject({ suiteBar: false, suiteUrl: SUITE_URL });
    expect((await admin.get('/api/suite-bar')).statusCode).toBe(204);
  });

  it('for a password session (no token) and for nobody signed in', async () => {
    const t = await makeBarApp();
    const admin = await setupAdmin(t.app);
    expect((await admin.get('/api/auth/status')).json()).toMatchObject({ suiteBar: true });
    expect((await admin.get('/api/suite-bar')).statusCode).toBe(204);
    const anonymous = await t.app.inject({ method: 'GET', url: '/api/suite-bar' });
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toMatchObject({ error: 'unauthenticated' });
    expect(dashboard.received).toHaveLength(0);
  });

  it('when the dashboard is down, refuses or answers garbage', async () => {
    const answers: Answer[] = [
      { status: 401, body: { error: 'invalid_token', message: 'x' } },
      { status: 403, body: { error: 'forbidden', message: 'x' } },
      { status: 503, body: { error: 'unavailable', message: 'x' } },
      { status: 200, raw: '<html>not json</html>' },
      { status: 200, body: bar({ contract: 2 }) },
      { status: 200, body: bar({ unread: -1 }) },
      { status: 200, body: bar({ unread: 2.5 }) },
      { status: 200, body: bar({ unread: '3' }) },
      { status: 200, body: [bar()] },
    ];
    for (const answer of answers) {
      const t = await makeBarApp();
      const { client } = await signIn(t);
      dashboard.answers.set('GET /api/suite-bar', answer);
      const res = await client.get('/api/suite-bar');
      expect(res.statusCode, JSON.stringify(answer)).toBe(204);
      // The session goes on.
      expect((await client.get('/api/me')).statusCode).toBe(200);
    }
    // Not reachable at all.
    const closed = await startDashboard();
    await closed.close();
    const t = await makeBarApp({ SUITE_INTERNAL_URL: closed.url });
    const { client } = await signIn(t);
    expect((await client.get('/api/suite-bar')).statusCode).toBe(204);
  });

  it('when the dashboard is slow: gives up after 3 seconds', async () => {
    let signal: AbortSignal | undefined;
    const slow: typeof fetch = (_url, init) =>
      new Promise<Response>((_resolve, reject) => {
        signal = init?.signal ?? undefined;
        signal?.addEventListener('abort', () => reject(signal!.reason));
      });
    const t = await makeBarApp({}, slow);
    const { client } = await signIn(t);
    const started = Date.now();
    const res = await client.get('/api/suite-bar');
    expect(res.statusCode).toBe(204);
    expect(signal?.aborted).toBe(true);
    expect(Date.now() - started).toBeGreaterThanOrEqual(2900);
    expect(Date.now() - started).toBeLessThan(8000);
  });
});

describe('the bar', () => {
  it('asks the dashboard with the person’s token and language, and cleans the answer', async () => {
    const t = await makeBarApp();
    const { client, issued } = await signIn(t);
    dashboard.answers.set('GET /api/suite-bar', { status: 200, body: bar() });
    const res = await client.get('/api/suite-bar');
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({
      unread: 3,
      unreadText: '3 unread',
      complete: true,
      panelUrl: `${SUITE_URL}/notifications`,
      messages: [{ id: 7, severity: 'warning', text: 'Service break on Saturday from 8 to 10.', link: 'https://status.example.test/' }],
    });
    expect(res.body).not.toContain(issued.accessToken);
    const call = barCalls()[0]!;
    expect(call.headers.authorization).toBe(`Bearer ${issued.accessToken}`);
    expect(call.headers['accept-language']).toBe('en');
    expect(call.headers.cookie).toBeUndefined();
  });

  it('keeps the answer for a minute per session; a dismissal forgets it', async () => {
    const t = await makeBarApp();
    const { client, issued } = await signIn(t);
    const other = await signIn(t);
    dashboard.answers.set('GET /api/suite-bar', { status: 200, body: bar() });
    await client.get('/api/suite-bar');
    await client.get('/api/suite-bar');
    expect(barCalls()).toHaveLength(1);
    // Another person's session asks for itself.
    await other.client.get('/api/suite-bar');
    expect(barCalls()).toHaveLength(2);
    t.clock.now = new Date(t.clock.now.getTime() + 61_000);
    await client.get('/api/suite-bar');
    expect(barCalls()).toHaveLength(3);

    // Dismissing: the CSRF header is needed, like for every change.
    const noCsrf = await t.app.inject({ method: 'POST', url: '/api/suite-bar/messages/7/dismiss', headers: { cookie: client.cookie }, payload: {} });
    expect(noCsrf.statusCode).toBe(403);
    expect(noCsrf.json()).toMatchObject({ error: 'csrf' });
    expect(dashboard.received.filter((r) => r.method === 'POST')).toHaveLength(0);

    dashboard.answers.set('POST /api/suite-bar/messages/7/dismiss', { status: 204 });
    const dismissed = await client.post('/api/suite-bar/messages/7/dismiss');
    expect(dismissed.statusCode).toBe(204);
    const post = dashboard.received.find((r) => r.method === 'POST')!;
    expect(post.path).toBe('/api/suite-bar/messages/7/dismiss');
    expect(post.headers.authorization).toBe(`Bearer ${issued.accessToken}`);
    dashboard.answers.set('GET /api/suite-bar', { status: 200, body: bar({ unread: 2, unreadText: '2 unread', messages: [] }) });
    expect((await client.get('/api/suite-bar')).json()).toMatchObject({ unread: 2, messages: [] });
    expect(barCalls()).toHaveLength(4);
  });

  it('answers 204 to a dismissal whatever the dashboard does', async () => {
    const t = await makeBarApp();
    const { client } = await signIn(t);
    dashboard.answers.set('POST /api/suite-bar/messages/8/dismiss', { status: 404, body: { error: 'not_found', message: 'x' } });
    expect((await client.post('/api/suite-bar/messages/8/dismiss')).statusCode).toBe(204);
    expect((await client.post('/api/suite-bar/messages/9/dismiss')).statusCode).toBe(204);
    // An id that is not a positive number is not forwarded.
    expect((await client.post('/api/suite-bar/messages/abc/dismiss')).statusCode).toBe(204);
    expect(dashboard.received.map((r) => r.path)).toEqual(['/api/suite-bar/messages/8/dismiss', '/api/suite-bar/messages/9/dismiss']);
    expect((await t.app.inject({ method: 'POST', url: '/api/suite-bar/messages/8/dismiss', headers: { [CSRF_HEADER]: CSRF_VALUE }, payload: {} })).statusCode).toBe(401);
  });

  it('refreshes a token that expires within 30 seconds, and shows no bar when the refresh fails', async () => {
    const t = await makeBarApp();
    const { client, issued, sessionToken } = await signIn(t, { expiresIn: 20 });
    provider.expectRefresh(issued.refreshToken!, { accessToken: 'bar-access-new', refreshToken: 'bar-refresh-new', expiresIn: 300 });
    dashboard.answers.set('GET /api/suite-bar', { status: 200, body: bar() });
    expect((await client.get('/api/suite-bar')).statusCode).toBe(200);
    expect(barCalls()[0]!.headers.authorization).toBe('Bearer bar-access-new');
    expect(provider.tokenRequests.filter((f) => f.get('grant_type') === 'refresh_token')).toHaveLength(1);
    expect(sessionProviderTokens(t.db, sessionToken)).toMatchObject({ accessToken: 'bar-access-new', refreshToken: 'bar-refresh-new' });

    // The provider refuses the next refresh: no bar and no sign-in prompt; the session goes on.
    const second = await signIn(t, { expiresIn: 20 });
    const res = await second.client.get('/api/suite-bar');
    expect(res.statusCode).toBe(204);
    expect(sessionProviderTokens(t.db, second.sessionToken)).toBeNull();
    expect((await second.client.get('/api/me')).statusCode).toBe(200);
  });

  it('refreshes once for parallel requests of one session', async () => {
    const t = await makeBarApp();
    const { client, issued } = await signIn(t, { expiresIn: 0 });
    provider.expectRefresh(issued.refreshToken!, { accessToken: 'bar-access-once', refreshToken: 'bar-refresh-once', expiresIn: 300 });
    provider.refreshDelayMs = 100;
    dashboard.answers.set('GET /api/suite-bar', { status: 200, body: bar() });
    try {
      const answers = await Promise.all([1, 2, 3].map(() => client.get('/api/suite-bar')));
      for (const res of answers) expect(res.statusCode).toBe(200);
    } finally {
      provider.refreshDelayMs = 0;
    }
    expect(provider.tokenRequests.filter((f) => f.get('grant_type') === 'refresh_token')).toHaveLength(1);
    expect(barCalls().map((r) => r.headers.authorization)).toEqual(['Bearer bar-access-once']);
  });

  it('discards the tokens at sign-out', async () => {
    const t = await makeBarApp();
    const { client, sessionToken, issued } = await signIn(t);
    expect(sessionProviderTokens(t.db, sessionToken)).not.toBeNull();
    // Kept encrypted: the database alone does not reveal them.
    const stored = t.db.prepare('SELECT provider_tokens FROM sessions').all() as { provider_tokens: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0]!.provider_tokens).not.toContain(issued.accessToken);
    expect(stored[0]!.provider_tokens).not.toContain(issued.refreshToken!);
    await client.post('/api/auth/logout');
    expect(sessionProviderTokens(t.db, sessionToken)).toBeNull();
    expect((await client.get('/api/suite-bar')).statusCode).toBe(401);
  });

  it('limits the rate per client address', async () => {
    const t = await makeBarApp();
    const { client } = await signIn(t);
    const get = () => t.app.inject({ method: 'GET', url: '/api/suite-bar', headers: { cookie: client.cookie }, remoteAddress: '192.0.2.30' });
    for (let i = 0; i < SUITE_BAR_LIMIT.max; i++) expect((await get()).statusCode).toBe(204);
    const limited = await get();
    expect(limited.statusCode).toBe(429);
    expect(limited.json()).toMatchObject({ error: 'rate_limited' });
  });
});

describe('the language of the suite', () => {
  const PUT = 'PUT /api/suite-bar/language';
  const GET = 'GET /api/suite-bar';
  const puts = () => dashboard.received.filter((r) => r.method === 'PUT');
  const localeOf = async (client: Client) => (await client.get('/api/me')).json().locale;

  it('passes on fi or en, and leaves anything else out', () => {
    expect(parseBar(bar({ language: 'fi' }), SUITE_URL, 'en')!.language).toBe('fi');
    expect(parseBar(bar({ language: 'en' }), SUITE_URL, 'fi')!.language).toBe('en');
    for (const language of [undefined, null, '', 'sv', 'FI', 'fi-FI', 1, ['fi']]) expect(parseBar(bar({ language }), SUITE_URL, 'en')).not.toHaveProperty('language');
  });

  it('the page saves the language of the bar without telling it back', async () => {
    const t = await makeBarApp();
    const { client } = await signIn(t);
    dashboard.answers.set(GET, { status: 200, body: bar({ language: 'fi' }) });
    expect((await client.get('/api/suite-bar')).json().language).toBe('fi');
    expect((await client.patch('/api/me', { locale: 'fi', fromSuite: true })).json().locale).toBe('fi');
    expect(await localeOf(client)).toBe('fi');
    expect(puts()).toHaveLength(0);
  });

  it('the app’s own switch tells the dashboard with the person’s token and forgets the kept bar', async () => {
    const t = await makeBarApp();
    const { client, issued } = await signIn(t);
    dashboard.answers.set(GET, { status: 200, body: bar({ language: 'en' }) });
    dashboard.answers.set(PUT, { status: 204 });
    await client.get('/api/suite-bar');
    expect((await client.patch('/api/me', { locale: 'fi' })).json().locale).toBe('fi');
    expect(puts()).toHaveLength(1);
    expect(puts()[0]).toMatchObject({ path: '/api/suite-bar/language', body: '{"language":"fi"}' });
    expect(puts()[0]!.headers).toMatchObject({ authorization: `Bearer ${issued.accessToken}`, 'content-type': 'application/json' });
    // Back and forth: the answer kept in the first language is not used again.
    dashboard.answers.set(GET, { status: 200, body: bar({ language: 'fi' }) });
    expect((await client.get('/api/suite-bar')).json().language).toBe('fi');
    await client.patch('/api/me', { locale: 'en' });
    dashboard.answers.set(GET, { status: 200, body: bar({ language: 'en' }) });
    expect((await client.get('/api/suite-bar')).json().language).toBe('en');
    expect(barCalls()).toHaveLength(3);
    // Another change of the profile is not about the language.
    await client.patch('/api/me', { name: 'New Name' });
    expect(puts()).toHaveLength(2);
  });

  it('a failed call still changes the app, and the dashboard’s older language does not turn it back', async () => {
    const t = await makeBarApp();
    const { client } = await signIn(t);
    dashboard.answers.set(PUT, { status: 503, body: { error: 'unavailable', message: 'x' } });
    dashboard.answers.set(GET, { status: 200, body: bar({ language: 'en' }) });
    const res = await client.patch('/api/me', { locale: 'fi' });
    expect(res.statusCode).toBe(200);
    expect(await localeOf(client)).toBe('fi');
    expect((await client.get('/api/suite-bar')).json()).not.toHaveProperty('language');
    // Once the dashboard agrees, the app follows it again.
    const later = () => (t.clock.now = new Date(t.clock.now.getTime() + 61_000));
    later();
    dashboard.answers.set(GET, { status: 200, body: bar({ language: 'fi' }) });
    expect((await client.get('/api/suite-bar')).json().language).toBe('fi');
    later();
    dashboard.answers.set(GET, { status: 200, body: bar({ language: 'en' }) });
    expect((await client.get('/api/suite-bar')).json().language).toBe('en');
  });

  it('an answer on its way during the switch is not kept, and the next one waits for the dashboard to know', async () => {
    // A dashboard whose first answer is slow, and which learns the language slowly.
    let language = 'en';
    let release = () => {};
    const slow = new Promise<void>((resolve) => (release = resolve));
    let gets = 0;
    const fake: typeof fetch = async (_url, init) => {
      if (init?.method === 'PUT') {
        await new Promise((resolve) => setTimeout(resolve, 30));
        language = (JSON.parse(String(init.body)) as { language: string }).language;
        return new Response(null, { status: 204 });
      }
      const answer = JSON.stringify(bar({ language }));
      if (++gets === 1) await slow;
      return new Response(answer, { status: 200 });
    };
    const t = await makeBarApp({}, fake);
    const { client } = await signIn(t);
    const before = client.get('/api/suite-bar');
    await expect.poll(() => gets).toBe(1);
    const change = client.patch('/api/me', { locale: 'fi' });
    await expect.poll(() => localeOf(client)).toBe('fi');
    const after = client.get('/api/suite-bar');
    expect((await after).json().language).toBe('fi');
    release();
    await Promise.all([before, change]);
    expect((await client.get('/api/suite-bar')).json().language).toBe('fi');
    expect(gets).toBe(2);
  });

  it('sends nothing without the suite, for a password session, or for the language of another person', async () => {
    const alone = await makeBarApp({ SUITE_URL: '', SUITE_INTERNAL_URL: '' });
    const person = await signIn(alone);
    expect((await person.client.patch('/api/me', { locale: 'fi' })).json().locale).toBe('fi');

    const t = await makeBarApp();
    const admin = await setupAdmin(t.app);
    const { client } = await signIn(t);
    expect((await admin.patch('/api/me', { locale: 'fi' })).json().locale).toBe('fi');
    const id = (await client.get('/api/me')).json().id as number;
    expect((await admin.patch(`/api/users/${id}`, { locale: 'fi' })).statusCode).toBe(200);
    expect(await localeOf(client)).toBe('fi');
    expect(dashboard.received).toHaveLength(0);
  });
});

describe('checking the dashboard’s answer', () => {
  it('uses panelUrl only under SUITE_URL', () => {
    for (const panelUrl of ['https://evil.example.test/notifications', `${SUITE_URL}.evil.example.test/x`, 'javascript:alert(1)', 42, null]) {
      expect(parseBar(bar({ panelUrl }), SUITE_URL, 'en')!.panelUrl, String(panelUrl)).toBe(`${SUITE_URL}/notifications`);
    }
    expect(parseBar(bar({ panelUrl: `${SUITE_URL}/notifications?app=x` }), SUITE_URL, 'en')!.panelUrl).toBe(`${SUITE_URL}/notifications?app=x`);
  });

  it('drops what is not valid and keeps texts as they are, to be shown escaped', () => {
    const messages = [
      { id: 1, severity: 'danger', text: '<b>Hello</b> & welcome', link: null },
      { id: 0, severity: 'info', text: 'zero id' },
      { id: -2, severity: 'info', text: 'negative id' },
      { id: '3', severity: 'info', text: 'string id' },
      { id: 4, severity: 'info', text: '' },
      { id: 5, severity: 'info', text: 'x'.repeat(501) },
      { id: 6, severity: 'warning', text: 'Bad link', link: 'javascript:alert(1)' },
      { id: 6, severity: 'warning', text: 'Same id again' },
      { id: 7, severity: 'info', text: 'Line\nbreak', link: 'http://status.example.test/' },
      'not an object',
      ...Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, severity: 'info', text: `Message ${i}`, link: null })),
    ];
    const parsed = parseBar(bar({ unread: 150, unreadText: 'x'.repeat(41), complete: 'no', messages }), SUITE_URL, 'fi')!;
    expect(parsed.unread).toBe(150);
    expect(parsed.unreadText).toBe('150 lukematonta');
    expect(parsed.complete).toBe(true);
    expect(parsed.messages).toHaveLength(10);
    expect(parsed.messages.slice(0, 3)).toEqual([
      { id: 1, severity: 'info', text: '<b>Hello</b> & welcome', link: null },
      { id: 6, severity: 'warning', text: 'Bad link', link: null },
      { id: 7, severity: 'info', text: 'Line break', link: 'http://status.example.test/' },
    ]);
    expect(parseBar(bar({ complete: false, messages: 'none' }), SUITE_URL, 'en')).toMatchObject({ complete: false, messages: [] });
    expect(parseBar(bar({ unreadText: undefined, unread: 0 }), SUITE_URL, 'en')!.unreadText).toBe('0 unread');
  });
});
