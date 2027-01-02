import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
// eslint-disable-next-line no-restricted-imports -- createServer only listens: nothing connects to other servers with it
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';

/** The folder with a settings file for each organization. Without it the server is for one organization, as always. */
export const FOLDER_SETTING = 'ORGANIZATIONS_PATH';
/** Where the data of the organizations is, by default /data: a folder for each. */
export const DATA_SETTING = 'ORGANIZATIONS_DATA_PATH';
/** More hosts that lead to an organization, such as the name that other apps use inside the network. */
const HOSTS_SETTING = 'HOSTS';
const ISOLATED_SETTING = 'ISOLATED_MODE';

/** How often the folder is read again. */
const INTERVAL_MS = 5_000;
/** How soon an organization that did not start is tried again, for example because its database was away. */
const TRY_AGAIN_MS = 30_000;
/** How long the requests that have begun may go on when their organization stops. */
const LAST_REQUESTS_MS = 10_000;

export type Settings = Record<string, string>;

/** An application that runs but does not listen, and how to stop it and close its database. */
export interface RunningApp {
  app: FastifyInstance;
  close(): Promise<void>;
}

/** What this application needs to serve several organizations. The rest of this file is the same in every app. */
export interface Hosting {
  /** The name in the texts for people. */
  name: string;
  healthPath: string;
  /** Settings of the process that concern every organization. */
  shared: readonly string[];
  /** Settings that an organization can have in its file. Those that are not also shared are refused in the process. */
  own: readonly string[];
  /** Puts the database into the settings and returns what tells it from the databases of the others. */
  database(settings: Settings, dataFolder: string): string;
  /** Opens the database and builds the application. Nothing stays open when it throws. */
  start(settings: Settings, organization: string): Promise<RunningApp>;
}

export interface Organization {
  name: string;
  /** The first one is the host of PUBLIC_URL. */
  hosts: string[];
  settings: Settings;
  database: string;
}

/** The name of the organization whose file this is, or null when it is not a file of an organization. */
export function organizationName(file: string): string | null {
  return /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)\.json$/.exec(file)?.[1] ?? null;
}

/** A host as it is compared: without the port and the dot at the end, in small letters. Null when it is not a host. */
export function hostName(host: string): string | null {
  const name = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(:\d*)?$/i.exec(host.trim())?.[1]?.toLowerCase();
  return name ? name.replace(/\.$/, '') || null : null;
}

/** Throws when the process has settings that belong to an organization: they would concern everybody. */
export function checkProcess(hosting: Hosting, env: NodeJS.ProcessEnv): void {
  const wrong = [...hosting.own, HOSTS_SETTING].filter((key) => !hosting.shared.includes(key) && env[key]?.trim());
  if (wrong.length) throw new Error(`Invalid configuration: with ${FOLDER_SETTING}, ${wrong.join(', ')} must be in the file of each organization`);
}

/** Reads and checks the file of an organization. Throws with the reason when it cannot be used. */
export function loadOrganization(hosting: Hosting, name: string, file: string, env: NodeJS.ProcessEnv): Organization {
  let parsed: unknown;
  try {
    parsed = JSON.parse(file);
  } catch {
    // The message of the parser would show a piece of the file, and the file can have secrets.
    throw new Error('The file is not JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw new Error('The file must be a JSON object with the settings');
  const given: Settings = {};
  for (const [key, value] of Object.entries(parsed)) {
    // A setting with a typing error would be off without anybody knowing, for example the one that turns passwords off.
    if (key !== HOSTS_SETTING && !hosting.own.includes(key)) throw new Error(`Unknown setting: ${key}`);
    if (!['string', 'number', 'boolean'].includes(typeof value)) throw new Error(`${key} must be text, a number, true or false`);
    given[key] = String(value);
  }
  if (env[ISOLATED_SETTING]?.trim() && ISOLATED_SETTING in given) {
    throw new Error(`${ISOLATED_SETTING} has been set for every organization, so it cannot be in the file of one`);
  }
  // Nothing else of the process reaches an organization.
  const settings: Settings = {};
  for (const key of hosting.shared) if (env[key] !== undefined) settings[key] = env[key];
  Object.assign(settings, given);
  delete settings[HOSTS_SETTING];

  const address = settings.PUBLIC_URL?.trim();
  if (!address || !URL.canParse(address)) throw new Error('PUBLIC_URL is required: it is the address that leads to this organization');
  const hosts = [new URL(address).hostname, ...(given[HOSTS_SETTING] ?? '').split(',').filter((h) => h.trim())].map((host) => {
    const compared = hostName(host);
    if (!compared) throw new Error(`${HOSTS_SETTING} must have names of hosts, separated by commas`);
    return compared;
  });
  // The folder gets its name from the name of the file, never from what is in it.
  const database = hosting.database(settings, resolve(env[DATA_SETTING]?.trim() || '/data', name));
  return { name, hosts: [...new Set(hosts)], settings, database };
}

interface Known {
  digest: string;
  organization: Organization | null;
  running: (RunningApp & { responses: Set<ServerResponse> }) | null;
  at: number;
}

/**
 * Keeps an application for each file in the folder of ORGANIZATIONS_PATH. Every organization has all of its own: settings,
 * database, sign-in, caches and background work. They share the program in memory, the process and the port. The folder is
 * read again every few seconds: a new file starts an organization, a changed one starts it again, and a removed one stops
 * it. Its data stays.
 */
export class Organizations {
  readonly #hosting: Hosting;
  readonly #env: NodeJS.ProcessEnv;
  readonly #folder: string;
  readonly #log: () => FastifyBaseLogger;
  readonly #now: () => number;
  readonly #known = new Map<string, Known>();
  #hosts = new Map<string, Known>();
  #reading: Promise<void> = Promise.resolve();
  #timer: NodeJS.Timeout | undefined;
  #stopping = false;
  /** The folder has been read once, and every organization has been started or its fault has been logged. */
  #ready = false;

  constructor(hosting: Hosting, env: NodeJS.ProcessEnv, log: () => FastifyBaseLogger, now: () => number = Date.now) {
    this.#hosting = hosting;
    this.#env = env;
    this.#folder = env[FOLDER_SETTING]!.trim();
    this.#log = log;
    this.#now = now;
  }

  /** Reads the folder now and every few seconds from now on. */
  async watch(): Promise<void> {
    await this.read();
    this.#ready = true;
    if (!this.#stopping) this.#timer = setTimeout(() => void this.watch(), INTERVAL_MS);
  }

  /** Reads the folder and starts and stops what has changed in it. */
  read(): Promise<void> {
    this.#reading = this.#reading.then(() => this.#readOnce());
    return this.#reading;
  }

  /** Stops every organization. */
  async stop(): Promise<void> {
    this.#stopping = true;
    clearTimeout(this.#timer);
    await this.#reading;
    await Promise.all([...this.#known.keys()].map((name) => this.#stop(name)));
  }

  /** Gives a request to the application of its organization, or answers it here when there is none. */
  handle(req: IncomingMessage, res: ServerResponse): void {
    // Only the Host header chooses, and only when there is one of it. What a proxy says in other headers does not.
    const given = req.headersDistinct.host;
    const host = given?.length === 1 ? hostName(given[0]!) : null;
    const known = host === null ? undefined : this.#hosts.get(host);
    const running = known?.running;
    if (running) {
      running.responses.add(res);
      res.once('close', () => running.responses.delete(res));
      running.app.routing(req, res);
    } else if (known) {
      // It is starting or stopping, or it did not start: the log tells why.
      answer(res, 503, `${this.#hosting.name} is not available just now. Try again in a moment.`, { 'Retry-After': '10' });
    } else if (req.url?.split('?')[0] === this.#hosting.healthPath) {
      // The health of the process. Each organization has its own at its own address.
      answer(res, this.#ready ? 200 : 503, this.#ready ? 'ok' : 'starting');
    } else {
      answer(res, 404, 'There is nothing at this address.');
    }
  }

  async #readOnce(): Promise<void> {
    if (this.#stopping) return;
    const files = new Map<string, string>();
    try {
      for (const file of readdirSync(this.#folder).sort()) {
        const name = organizationName(file);
        if (name) files.set(name, readFileSync(join(this.#folder, file), 'utf8'));
      }
    } catch (err) {
      // Those that run go on. A folder that cannot be read is not the same as an empty one.
      this.#log().error({ reason: (err as Error).message }, 'the folder of the organizations cannot be read');
      return;
    }
    for (const name of [...this.#known.keys()].filter((n) => !files.has(n))) {
      await this.#stop(name);
      this.#known.delete(name);
      this.#publish();
      this.#log().info({ organization: name }, 'organization stopped: its file is gone, its data stays');
    }
    for (const [name, file] of files) {
      if (this.#stopping) return;
      const digest = createHash('sha256').update(file).digest('hex');
      const old = this.#known.get(name);
      if (old?.digest === digest && (old.running || this.#now() < old.at + TRY_AGAIN_MS)) continue;
      await this.#stop(name);
      this.#known.set(name, await this.#start(name, digest, file));
      this.#publish();
    }
  }

  async #start(name: string, digest: string, file: string): Promise<Known> {
    let organization: Organization | null = null;
    try {
      const loaded = loadOrganization(this.#hosting, name, file, this.#env);
      // The one that has the address or the database keeps it, whatever the file of another says.
      for (const [other, { organization: its }] of this.#known) {
        if (other === name || !its) continue;
        const host = its.hosts.find((h) => loaded.hosts.includes(h));
        if (host) throw new Error(`${host} is already the address of ${other}`);
        if (its.database === loaded.database) throw new Error(`The database is already that of ${other}`);
      }
      organization = loaded;
      const running = await this.#hosting.start(loaded.settings, name);
      this.#log().info({ organization: name }, 'organization started');
      return { digest, organization, running: { ...running, responses: new Set() }, at: this.#now() };
    } catch (err) {
      // The fault of one organization does not stop the others.
      this.#log().error({ organization: name, reason: (err as Error).message }, 'the organization does not run');
      return { digest, organization, running: null, at: this.#now() };
    }
  }

  /**
   * Stops the application of an organization. Its address answers 503 until the organization has been started again or taken
   * away, so an address that answers 404 tells that nothing uses its database any more.
   */
  async #stop(name: string): Promise<void> {
    const known = this.#known.get(name);
    const running = known?.running;
    if (!running) return;
    known.running = null;
    const end = performance.now() + LAST_REQUESTS_MS;
    while (running.responses.size > 0 && performance.now() < end) await new Promise((done) => setTimeout(done, 20));
    for (const response of running.responses) response.destroy();
    try {
      await running.close();
    } catch (err) {
      this.#log().error({ organization: name, reason: (err as Error).message }, 'stopping the organization failed');
    }
  }

  #publish(): void {
    this.#hosts = new Map([...this.#known.values()].flatMap((known) => (known.organization?.hosts ?? []).map((host) => [host, known] as const)));
  }
}

function answer(res: ServerResponse, status: number, text: string, headers: Record<string, string> = {}): void {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers }).end(text);
}

/** The process that serves several organizations: the port, the log and the applications. It does not listen yet. */
export function buildOrganizations(hosting: Hosting, env: NodeJS.ProcessEnv, logger: boolean | object, now?: () => number): { server: FastifyInstance; organizations: Organizations } {
  const folder = env[FOLDER_SETTING]?.trim() ?? '';
  if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`Invalid configuration: ${FOLDER_SETTING} is not a folder: ${folder}`);
  const organizations = new Organizations(hosting, env, () => server.log, now);
  const server: FastifyInstance = Fastify({
    logger,
    serverFactory: (_handler, options) => {
      const http = createServer((req, res) => organizations.handle(req, res));
      http.keepAliveTimeout = (options as { keepAliveTimeout?: number }).keepAliveTimeout ?? 72_000;
      return http;
    },
  });
  server.addHook('onClose', () => organizations.stop());
  return { server, organizations };
}
