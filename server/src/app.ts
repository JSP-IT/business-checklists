import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ZodError } from 'zod';
import type { Config } from './config.ts';
import type { Db } from './db/database.ts';
import { resolveSession, SESSION_COOKIE } from './auth/sessions.ts';
import { CSRF_HEADER, CSRF_VALUE, HttpError, parseCookies, type AppContext } from './http.ts';
import { AttemptLimiter } from './auth/rate-limit.ts';
import { OidcClient, PendingLogins } from './auth/oidc.ts';
import { CategoryService, ChecklistService, ConflictError, ForbiddenError, NotFoundError, ScheduleService, TemplateService } from './services/checklists.ts';
import { localDate } from './services/dates.ts';
import { outboundFetch } from './outbound.ts';
import { registerAuthRoutes } from './routes/auth.ts';
import { registerChecklistRoutes } from './routes/checklists.ts';
import { registerCorrectiveActionRoutes } from './routes/corrective-actions.ts';
import { registerDiscrepancyTaskRoutes } from './routes/discrepancy-tasks.ts';
import { registerTemplateRoutes } from './routes/templates.ts';
import { registerAdminRoutes } from './routes/admin.ts';
import { registerSsoRoutes } from './routes/sso.ts';
import { registerSuiteBarRoutes } from './routes/suite-bar.ts';
import { registerRouteLimits } from './route-limits.ts';
import { SuiteBar } from './services/suite-bar.ts';
import { SuiteCalls } from './services/suite-calls.ts';

export interface AppDeps {
  config: Config;
  db: Db;
  /** Injected clock, so tests can control "today". */
  now?: () => Date;
  logger?: boolean | object;
  /** Injected fetch for calls to the Business Suite dashboard, so tests can control them. */
  fetch?: typeof fetch;
}

const SECURITY_HEADERS: Record<string, string> = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
};

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, db } = deps;
  const now = deps.now ?? (() => new Date());
  const today = () => localDate(now());
  const templates = new TemplateService(db, now);
  const schedules = new ScheduleService(db, now, today);
  const oidc = config.oidc ? new OidcClient(config.oidc, outboundFetch(config.isolated)) : null;
  // The suite bar asks the dashboard with the person's own access token: only with single sign-on and SUITE_URL.
  const suiteCalls = oidc && config.suiteInternalUrl ? new SuiteCalls({ db, oidc, now, fetch: outboundFetch(config.isolated, deps.fetch) }) : null;
  const suiteBar =
    suiteCalls && config.suiteUrl && config.suiteInternalUrl
      ? new SuiteBar({ calls: suiteCalls, url: config.suiteInternalUrl, suiteUrl: config.suiteUrl, now })
      : null;
  const ctx: AppContext = {
    config,
    db,
    now,
    today,
    categories: new CategoryService(db, now),
    templates,
    schedules,
    checklists: new ChecklistService(db, now, today, templates, schedules),
    loginLimiter: new AttemptLimiter(10, 15 * 60_000),
    oidc,
    pendingLogins: new PendingLogins(),
    setupCode: randomBytes(12).toString('base64url'),
    suiteCalls,
    suiteBar,
  };

  const app = Fastify({
    logger: deps.logger ?? false,
    trustProxy: config.trustProxy,
    bodyLimit: 1024 * 1024,
  });

  app.decorate('ctx', ctx);
  app.decorate('setupCode', ctx.setupCode);
  app.decorateRequest('user', null);
  app.decorateRequest('sessionToken', null);

  app.addHook('onSend', async (req, reply, payload) => {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) reply.header(k, v);
    if (config.cookieSecure) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    return payload;
  });

  app.addHook('onRequest', async (req: FastifyRequest) => {
    if (!req.url.startsWith('/api/')) return;
    const method = req.method.toUpperCase();
    // The Business Suite endpoints authenticate with a bearer token only, never with the session cookie.
    const bearerOnly = req.url.startsWith('/api/suite/');
    if (!bearerOnly && !['GET', 'HEAD', 'OPTIONS'].includes(method) && req.headers[CSRF_HEADER] !== CSRF_VALUE) {
      throw new HttpError(403, 'Missing or invalid request header', 'csrf');
    }
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) {
      const user = resolveSession(db, token, { idleMinutes: config.sessionIdleMinutes, maxHours: config.sessionMaxHours }, now());
      if (user) {
        req.user = user;
        req.sessionToken = token;
      }
    }
  });

  app.setErrorHandler((err: unknown, req: FastifyRequest, reply: FastifyReply) => {
    if (err instanceof ZodError) {
      return reply.status(400).send({
        error: 'validation',
        message: 'Some fields are invalid',
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    if (err instanceof HttpError) return reply.status(err.statusCode).send({ error: err.code, message: err.message });
    if (err instanceof NotFoundError) return reply.status(404).send({ error: 'not_found', message: err.message });
    if (err instanceof ConflictError) return reply.status(409).send({ error: err.code, message: err.message });
    if (err instanceof ForbiddenError) return reply.status(403).send({ error: 'forbidden', message: err.message });
    const e = err as { statusCode?: number; message?: string };
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.status(e.statusCode).send({ error: 'bad_request', message: e.message ?? 'Bad request' });
    }
    req.log.error(err);
    return reply.status(500).send({ error: 'internal', message: 'Internal server error' });
  });

  app.get('/api/health', async () => ({ status: 'ok' }));

  await registerRouteLimits(app);
  await registerAuthRoutes(app, ctx);
  await registerTemplateRoutes(app, ctx);
  await registerChecklistRoutes(app, ctx);
  await registerDiscrepancyTaskRoutes(app, ctx);
  await registerCorrectiveActionRoutes(app, ctx);
  await registerAdminRoutes(app, ctx);
  await registerSsoRoutes(app, ctx);
  await registerSuiteBarRoutes(app, ctx);

  app.all('/api/*', async () => {
    throw new HttpError(404, 'Not found', 'not_found');
  });

  if (config.clientDir && existsSync(join(config.clientDir, 'index.html'))) {
    await app.register(fastifyStatic, { root: config.clientDir, wildcard: false, index: false });
    // Single-page app: unknown page paths render index.html; missing files (paths with an extension) are 404.
    app.setNotFoundHandler((req, reply) => {
      const path = req.url.split('?')[0] ?? '';
      if ((req.method !== 'GET' && req.method !== 'HEAD') || path.startsWith('/api/') || /\.[A-Za-z0-9]+$/.test(path)) {
        return reply.status(404).send({ error: 'not_found', message: 'Not found' });
      }
      return reply.type('text/html').sendFile('index.html');
    });
  }

  return app;
}
