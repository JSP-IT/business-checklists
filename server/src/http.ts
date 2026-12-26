import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import type { Config } from './config.ts';
import type { Db } from './db/database.ts';
import type { AttemptLimiter } from './auth/rate-limit.ts';
import type { OidcClient, PendingLogins } from './auth/oidc.ts';
import { SESSION_COOKIE, type SessionUser } from './auth/sessions.ts';
import type { CategoryService, ChecklistService, ScheduleService, TemplateService } from './services/checklists.ts';
import type { SuiteBar } from './services/suite-bar.ts';
import type { SuiteCalls } from './services/suite-calls.ts';

declare module 'fastify' {
  interface FastifyInstance {
    ctx: AppContext;
    setupCode: string;
  }
  interface FastifyRequest {
    user: SessionUser | null;
    sessionToken: string | null;
  }
}

export type Role = SessionUser['role'];

export interface AppContext {
  config: Config;
  db: Db;
  now: () => Date;
  today: () => string;
  categories: CategoryService;
  templates: TemplateService;
  schedules: ScheduleService;
  checklists: ChecklistService;
  loginLimiter: AttemptLimiter;
  /** Single sign-on client, or null when OIDC_ISSUER is not set. */
  oidc: OidcClient | null;
  pendingLogins: PendingLogins;
  /** The code from the server's log for the setup page of isolated mode (see setupState). New at every start. */
  setupCode: string;
  /** Calls to the JSP-IT Business Suite dashboard with the person's token; null without SUITE_URL and single sign-on. */
  suiteCalls: SuiteCalls | null;
  /** The suite bar (bell and messages); null without SUITE_URL and single sign-on. */
  suiteBar: SuiteBar | null;
}

/** Header every state-changing API request must carry. Browsers cannot send it cross-site without CORS. */
export const CSRF_HEADER = 'x-requested-with';
export const CSRF_VALUE = 'business-checklists';

export class HttpError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, message: string, code = 'error') {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  return schema.parse(value);
}

export function requireUser(req: FastifyRequest): SessionUser {
  if (!req.user) throw new HttpError(401, 'Authentication required', 'unauthenticated');
  return req.user;
}

const RANK: Record<Role, number> = { employee: 0, manager: 1, admin: 2 };
export function requireRole(req: FastifyRequest, role: Role): SessionUser {
  const user = requireUser(req);
  if (RANK[user.role] < RANK[role]) throw new HttpError(403, 'You do not have permission to do this', 'forbidden');
  return user;
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k && !(k in out)) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

export function sessionCookie(token: string, config: Config, maxAgeSeconds: number): string {
  const attrs = [`${SESSION_COOKIE}=${token}`, 'Path=/', 'HttpOnly', 'SameSite=Strict', `Max-Age=${maxAgeSeconds}`];
  if (config.cookieSecure) attrs.push('Secure');
  return attrs.join('; ');
}

