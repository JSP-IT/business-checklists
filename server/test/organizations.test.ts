import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { Agent, request as httpRequest, type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildOrganizations, checkProcess, hostName, loadOrganization, organizationName, type Organizations } from '../src/organizations.ts';
import { hosting } from '../src/start.ts';
import { CSRF_HEADER, CSRF_VALUE } from '../src/http.ts';
import { addRecord, CLIENT_ID, EXAMPLE, records, SETUP } from './organizations-app.ts';
import { Databases } from './organizations-databases.ts';
import { person, startProvider, type FakeProvider } from './oidc-provider.ts';

// The same tests are in every app that can serve several organizations. What differs is in organizations-app.ts and
// organizations-databases.ts.

const SUITE_PATH = '/api/suite/summary';
const ACME = 'acme.example.test';
const BETA = 'beta.example.test';

interface Answer {
  status: number;
  headers: IncomingHttpHeaders;
  body: string;
}

/** A real server for several organizations: the host of a request chooses, so the requests must go through a connection. */
class TestServer {
  readonly root = mkdtempSync(join(tmpdir(), 'organizations-'));
  readonly files = join(this.root, 'files');
  readonly databases = new Databases(join(this.root, 'data'), EXAMPLE.database);
  readonly #providers = new Map<string, FakeProvider>();
  organizations!: Organizations;
  port = 0;
  /** What is added to the time of the clock. */
  later = 0;
  close: () => Promise<void> = async () => {};

  constructor() {
    mkdirSync(this.files);
  }

  write(name: string, settings: object | string): void {
    writeFileSync(join(this.files, `${name}.json`), typeof settings === 'string' ? settings : JSON.stringify(settings));
  }

  /** Writes a good file for an organization, which has a sign-in provider of its own. */
  async add(name: string, more: object = {}): Promise<void> {
    const host = `${name}.example.test`;
    const provider = this.#providers.get(host) ?? (await startProvider());
    this.#providers.set(host, provider);
    this.write(name, { PUBLIC_URL: `https://${host}`, OIDC_ISSUER: provider.issuer, OIDC_CLIENT_SECRET: 'test-secret', ...(await this.databases.settings(name)), ...more });
  }

  provider(host: string): FakeProvider {
    return this.#providers.get(host)!;
  }

  remove(name: string): void {
    rmSync(join(this.files, `${name}.json`));
  }

  async start(env: NodeJS.ProcessEnv = {}): Promise<this> {
    const { server, organizations } = buildOrganizations(
      hosting,
      { NODE_ENV: 'test', CLIENT_DIR: '', LOG_LEVEL: 'silent', ORGANIZATIONS_PATH: this.files, ORGANIZATIONS_DATA_PATH: join(this.root, 'data'), ...env },
      false,
      () => Date.now() + this.later,
    );
    this.organizations = organizations;
    this.close = async () => {
      this.close = async () => {};
      await server.close();
      await Promise.all([...this.#providers.values()].map((provider) => provider.close()));
      await this.databases.close();
    };
    await server.listen({ host: '127.0.0.1', port: 0 });
    this.port = (server.server.address() as AddressInfo).port;
    await organizations.read();
    return this;
  }

  send(host: string, method: string, path: string, options: { body?: unknown; headers?: OutgoingHttpHeaders; agent?: Agent } = {}): Promise<Answer> {
    const body = options.body === undefined ? undefined : JSON.stringify(options.body);
    return new Promise((done, failed) => {
      const req = httpRequest(
        {
          host: '127.0.0.1', port: this.port, method, path, agent: options.agent ?? false,
          headers: { host, [CSRF_HEADER]: CSRF_VALUE, ...(body === undefined ? {} : { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) }), ...options.headers },
        },
        (res) => {
          let text = '';
          res.setEncoding('utf8').on('data', (part: string) => (text += part)).on('end', () => done({ status: res.statusCode!, headers: res.headers, body: text }));
        },
      );
      req.on('error', failed).end(body);
    });
  }

  /** Signs in an administrator through the provider of the organization and returns the cookies of the session. */
  async admin(host: string): Promise<string> {
    const start = await this.send(host, 'GET', '/auth/oidc/login?next=/');
    expect(start.status, start.body).toBe(303);
    const provider = this.provider(host);
    const query = new URL(start.headers.location!).searchParams;
    const code = `code-${Math.random()}`;
    const claims = { ...person('sub-1', 'admin@example.test', CLIENT_ID, 'admin'), nonce: query.get('nonce') };
    provider.expectCode(code, await provider.sign(claims), query.get('code_challenge')!);
    const back = await this.send(host, 'GET', `/auth/oidc/callback?code=${code}&state=${encodeURIComponent(query.get('state')!)}`, { headers: { cookie: cookies(start) } });
    expect(back.status, back.body).toBe(303);
    return cookies(back);
  }

  async record(host: string, cookie: string, name: string): Promise<void> {
    await addRecord((...request) => this.send(host, ...request), cookie, name);
  }

  /** What the page with the records shows with the cookies. Fails with the status when it is not shown. */
  async records(host: string, cookie: string, options: { headers?: OutgoingHttpHeaders; agent?: Agent } = {}): Promise<string> {
    const answer = await records((method, path, o) => this.send(host, method, path, { ...options, ...o, headers: { ...options.headers, ...o?.headers } }), cookie);
    if (answer.status !== 200) throw new Error(`${answer.status} ${answer.body}`);
    return answer.body;
  }
}

const cookies = (answer: Answer): string => (answer.headers['set-cookie'] ?? []).map((c) => c.split(';')[0]!).filter((c) => !c.endsWith('=')).join('; ');

const open: TestServer[] = [];
function testServer(): TestServer {
  const server = new TestServer();
  open.push(server);
  return server;
}
/** A server with Acme and Beta. */
async function both(env?: NodeJS.ProcessEnv): Promise<TestServer> {
  const server = testServer();
  await server.add('acme');
  await server.add('beta');
  return server.start(env);
}
afterEach(async () => {
  for (const server of open.splice(0)) {
    await server.close();
    rmSync(server.root, { recursive: true, force: true });
  }
});

describe('several organizations', () => {
  it('each has records of its own', async () => {
    const server = await both();
    const acme = await server.admin(ACME);
    const beta = await server.admin(BETA);
    await server.record(ACME, acme, 'Secret of Acme');
    expect(await server.records(ACME, acme)).toContain('Secret of Acme');
    expect(await server.records(BETA, beta)).not.toContain('Secret of Acme');
    expect([await server.databases.exists('acme'), await server.databases.exists('beta')]).toEqual([true, true]);
  });

  it.runIf(SETUP)('each makes its first administrator and has passwords of its own', async () => {
    const server = await both();
    expect((await server.send(ACME, 'POST', '/api/auth/setup', { body: SETUP })).status).toBe(201);
    const account = { email: SETUP!.email, password: SETUP!.password };
    expect((await server.send(ACME, 'POST', '/api/auth/login', { body: account })).status).toBe(200);
    expect((await server.send(BETA, 'POST', '/api/auth/login', { body: account })).status).toBe(401);
    expect((await server.send(BETA, 'POST', '/api/auth/setup', { body: SETUP })).status).toBe(201);
    expect((await server.send(ACME, 'POST', '/api/auth/setup', { body: SETUP })).status).toBe(409);
  });

  it('a session of one is nothing in another', async () => {
    const server = await both();
    const acme = await server.admin(ACME);
    await server.admin(BETA);
    await expect(server.records(ACME, acme)).resolves.toBeDefined();
    await expect(server.records(BETA, acme)).rejects.toThrow('401');
  });

  it('a token is good only with the provider of its organization', async () => {
    const server = await both();
    const headers = { authorization: `Bearer ${await server.provider(ACME).sign(person('sub-1', 'admin@example.test', CLIENT_ID, 'admin'))}` };
    expect((await server.send(ACME, 'GET', SUITE_PATH, { headers })).status).toBe(200);
    expect((await server.send(BETA, 'GET', SUITE_PATH, { headers })).status).toBe(401);
  });

  it('only the Host header chooses', async () => {
    const server = await both({ TRUST_PROXY: 'true' });
    const acme = await server.admin(ACME);
    await server.admin(BETA);
    const headers = { 'x-forwarded-host': ACME, 'x-original-host': ACME, forwarded: `host=${ACME}` };
    await expect(server.records(BETA, acme, { headers })).rejects.toThrow('401');
  });

  it.each([
    ['another host', 'Host: other.example.test', 'starting'],
    ['no host that can be read', `Host: ${ACME}/x`, 'starting'],
    ['a user name before the host', `Host: x@${ACME}`, 'starting'],
    ['two hosts', `Host: ${ACME}\r\nHost: ${BETA}`, 'starting'],
    ['no host', 'X-Other: 1', 'HTTP/1.1 400 '],
    ['the host in capitals, with a port and a dot', 'Host: ACME.Example.Test.:8443', '{"status":"ok"'],
  ])('a request with %s', async (_what, lines, expected) => {
    const server = await both();
    const answer = await new Promise<string>((done, failed) => {
      let text = '';
      const socket = connect(server.port, '127.0.0.1', () => socket.write(`GET ${hosting.healthPath} HTTP/1.1\r\n${lines}\r\nConnection: close\r\n\r\n`));
      socket.setEncoding('utf8').on('data', (part: string) => (text += part)).on('end', () => done(text)).on('error', failed);
    });
    // At the addresses that belong to nobody the process tells about itself.
    expect(answer).toContain(expected);
  });

  it('one connection can serve both', async () => {
    const server = await both();
    const acme = await server.admin(ACME);
    const beta = await server.admin(BETA);
    await server.record(ACME, acme, 'Secret of Acme');
    const agent = new Agent({ keepAlive: true, maxSockets: 1 });
    try {
      for (let i = 0; i < 3; i++) {
        expect(await server.records(ACME, acme, { agent })).toContain('Secret of Acme');
        expect(await server.records(BETA, beta, { agent })).not.toContain('Secret of Acme');
      }
    } finally {
      agent.destroy();
    }
  });

  it('files start, change and stop organizations while the others go on', async () => {
    const server = testServer();
    await server.add('acme');
    await server.start();
    const acme = await server.admin(ACME);
    expect((await server.send(BETA, 'GET', hosting.healthPath + '?x')).body).toBe('starting');
    expect((await server.send(BETA, 'GET', '/')).status).toBe(404);

    await server.add('beta', { HOSTS: 'beta-inside, beta-other:8080' });
    await server.organizations.read();
    for (const host of [BETA, 'beta-inside:3000', 'beta-other']) expect((await server.send(host, 'GET', hosting.healthPath)).status).toBe(200);

    await server.add('beta', { PUBLIC_URL: 'https://new.example.test' });
    await server.organizations.read();
    expect((await server.send(BETA, 'GET', '/')).status).toBe(404);
    expect((await server.send('new.example.test', 'GET', hosting.healthPath)).status).toBe(200);

    server.remove('beta');
    await server.organizations.read();
    expect((await server.send('new.example.test', 'GET', '/')).status).toBe(404);
    expect(await server.databases.exists('beta')).toBe(true);
    // The sign-in of Acme is still the same one.
    await expect(server.records(ACME, acme)).resolves.toBeDefined();
  });

  it('data that is replaced while the organization is stopped is taken into use', async () => {
    const server = await both();
    const acme = await server.admin(ACME);
    server.remove('acme');
    await server.organizations.read();
    await server.databases.copy('acme');
    await server.add('acme');
    await server.organizations.read();
    await server.record(ACME, acme, 'Made after the copy');

    server.remove('acme');
    await server.organizations.read();
    await server.databases.restore('acme');
    await server.add('acme');
    await server.organizations.read();
    expect(await server.records(ACME, acme)).not.toContain('Made after the copy');
  });

  it('a fault in one does not stop the others', async () => {
    const server = testServer();
    await server.add('acme');
    await server.add('beta');
    await server.add('copy', { PUBLIC_URL: `https://${ACME}` });
    server.write('broken', '{');
    await server.databases.spoil('beta');
    await server.start();
    expect((await server.send(ACME, 'GET', hosting.healthPath)).status).toBe(200);
    const away = await server.send(BETA, 'GET', hosting.healthPath);
    expect([away.status, away.headers['retry-after'], away.headers['cache-control']]).toEqual([503, '10', 'no-store']);

    // It is tried again, but not at once.
    await server.databases.repair('beta');
    await server.organizations.read();
    expect((await server.send(BETA, 'GET', hosting.healthPath)).status).toBe(503);
    server.later = 31_000;
    await server.organizations.read();
    expect((await server.send(BETA, 'GET', hosting.healthPath)).status).toBe(200);

    // A folder that cannot be read is not an empty one.
    renameSync(server.files, `${server.files}-away`);
    await server.organizations.read();
    expect((await server.send(ACME, 'GET', hosting.healthPath)).status).toBe(200);
  });

  it('an address is not found only when nothing uses the data any more', async () => {
    const server = await both();
    const acme = await server.admin(ACME);
    // A request that has begun: the rest of it comes later.
    const begun = httpRequest({
      host: '127.0.0.1', port: server.port, method: 'POST', path: '/api/auth/logout', agent: false,
      headers: { host: ACME, [CSRF_HEADER]: CSRF_VALUE, cookie: acme, 'content-type': 'application/json', 'content-length': 2 },
    });
    const ended = new Promise<number>((done, failed) => begun.on('response', (res) => done(res.resume().statusCode!)).on('error', failed));
    begun.write('{');
    await new Promise((done) => setTimeout(done, 100));

    server.remove('acme');
    const read = server.organizations.read();
    await new Promise((done) => setTimeout(done, 100));
    expect((await server.send(ACME, 'GET', hosting.healthPath)).status).toBe(503);
    expect((await server.send(BETA, 'GET', hosting.healthPath)).status).toBe(200);
    begun.end('}');
    expect(await ended).toBeLessThan(300);
    await read;
    expect((await server.send(ACME, 'GET', '/')).status).toBe(404);
  });

  it('tells its own health at every other address', async () => {
    const server = await both();
    await server.organizations.watch();
    expect(await server.send('127.0.0.1', 'GET', hosting.healthPath)).toMatchObject({ status: 200, body: 'ok' });
    await server.close();
    await expect(server.send(ACME, 'GET', '/')).rejects.toThrow();
  });
});

describe('the files of the organizations', () => {
  const load = (file: object | string, env: NodeJS.ProcessEnv = {}) =>
    loadOrganization(hosting, 'acme', typeof file === 'string' ? file : JSON.stringify({ ...EXAMPLE.file, ...file }), env);

  it.each(hosting.own.filter((key) => !hosting.shared.includes(key)).concat('HOSTS'))('%s is refused in the process', (key) => {
    expect(() => checkProcess(hosting, { [key]: 'x' })).toThrow(key);
    expect(() => checkProcess(hosting, { [key]: ' ', LOG_LEVEL: 'info' })).not.toThrow();
  });

  it('an organization gets only what is for everybody', () => {
    const { settings, hosts, database } = load(
      { PUBLIC_URL: `https://${ACME}:8443/`, HOSTS: 'Meetings., meetings', SESSION_IDLE_MINUTES: 30 },
      { COOKIE_SECURE: 'true', SESSION_IDLE_MINUTES: '60', DATABASE_PATH: '/data/other.db', DATABASE_URL: 'postgres://other/other', PATH: '/bin', ORGANIZATIONS_DATA_PATH: '/srv' },
    );
    expect(hosts).toEqual([ACME, 'meetings']);
    expect(database).toBe(EXAMPLE.identity);
    expect(settings).toEqual({ PUBLIC_URL: `https://${ACME}:8443/`, COOKIE_SECURE: 'true', SESSION_IDLE_MINUTES: '30', ...EXAMPLE.settings });
  });

  it.each([
    ['{"PUBLIC_URL": "https://acme.example.test", "secret', 'The file is not JSON'],
    ['[]', 'must be a JSON object'],
    ['{}', 'PUBLIC_URL is required'],
    ['{"PUBLIC_URL":"acme"}', 'PUBLIC_URL is required'],
    ['{"PUBLIC_URL":"https://acme.example.test","AUTH_LOCAL_LOGINS":"false"}', 'Unknown setting: AUTH_LOCAL_LOGINS'],
    ['{"PUBLIC_URL":"https://acme.example.test","DATABASE_PATH":"/data/beta/x.db"}', 'Unknown setting: DATABASE_PATH'],
    ['{"PUBLIC_URL":"https://acme.example.test","PORT":1}', 'Unknown setting: PORT'],
    ['{"PUBLIC_URL":"https://acme.example.test","HOSTS":"a b"}', 'HOSTS must have names'],
    ['{"PUBLIC_URL":"https://acme.example.test","OIDC_ISSUER":{}}', 'OIDC_ISSUER must be text'],
  ])('a file with a mistake is refused: %s', (file, reason) => {
    expect(() => load(file)).toThrow(reason);
  });

  it('isolated mode of the process concerns everybody', () => {
    const file = { PUBLIC_URL: `https://${ACME}`, ISOLATED_MODE: false };
    expect(load(file).settings.ISOLATED_MODE).toBe('false');
    expect(() => load(file, { ISOLATED_MODE: 'true' })).toThrow('ISOLATED_MODE');
    expect(load({ PUBLIC_URL: `https://${ACME}` }, { ISOLATED_MODE: 'true' }).settings.ISOLATED_MODE).toBe('true');
  });

  it('the name comes from the file, and a host is compared without what does not matter', () => {
    expect(['acme.json', 'a-1.json', 'Acme.json', '-a.json', 'a.json.tmp', '.json', 'a..json', 'acme.txt'].map(organizationName)).toEqual(['acme', 'a-1', null, null, null, null, null, null]);
    expect(['Acme.Test:80', 'acme.test.', '[::1]:80', '', 'a/b', 'a b', '.'].map(hostName)).toEqual(['acme.test', 'acme.test', '[::1]', null, null, null, null]);
  });
});
