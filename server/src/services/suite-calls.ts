// Calls from this app's server to the JSP-IT Business Suite dashboard, with the signed-in person's own access token.
// The dashboard accepts the token because the provider puts every client the person has a role in into its audience.
// No service accounts and no shared secrets. The same mechanism as in Meeting Minutes.
import * as client from 'openid-client';
import type { Db } from '../db/database.ts';
import { OidcUnavailableError, type OidcClient } from '../auth/oidc.ts';
import { sessionProviderTokens, setSessionProviderTokens } from '../auth/sessions.ts';
import type { Lang } from '../export/labels.ts';

/**
 * How the dashboard answered: `ok`; `sign_in` when the person must sign in again (401); `forbidden` (403);
 * `unsupported` when its version does not have the endpoint (404, 405); `unavailable` for anything else, a network
 * error, a timeout or an answer that is not JSON.
 */
export type CallState = 'ok' | 'sign_in' | 'forbidden' | 'unsupported' | 'unavailable';

export interface CallResult {
  state: CallState;
  /** HTTP status of the answer, 0 without one. */
  status: number;
  /** The parsed JSON body of a 2xx answer other than 204. */
  body?: unknown;
}

/** Refresh the access token when it expires within this many milliseconds. */
export const REFRESH_MARGIN_MS = 30_000;
/** Time limit of one call. */
export const CALL_TIMEOUT_MS = 5_000;
/** Answers larger than this are not read. */
const MAX_ANSWER_BYTES = 1_000_000;

interface Logger {
  info(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

/** True for an absolute http(s) URL; other values from the dashboard are never linked or followed. */
export function isHttpUrl(value: unknown, max = 500): value is string {
  if (typeof value !== 'string' || value.length > max) return false;
  try {
    const u = new URL(value);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
}

export class SuiteCalls {
  private readonly db: Db;
  private readonly oidc: OidcClient;
  private readonly now: () => Date;
  private readonly fetch: typeof fetch;
  /** Refreshes in progress per session, so that parallel calls never use one refresh token twice. */
  private readonly refreshing = new Map<string, Promise<string | null>>();

  constructor(deps: { db: Db; oidc: OidcClient; now: () => Date; fetch: typeof fetch }) {
    this.db = deps.db;
    this.oidc = deps.oidc;
    this.now = deps.now;
    this.fetch = deps.fetch;
  }

  /**
   * The person's access token for the session `sessionToken`, refreshed first when it expires within 30 seconds.
   * Null means there is none to use: the session has no tokens (password sign-in, or a session from before the app
   * kept them) or the refresh failed.
   */
  accessToken(sessionToken: string, log?: Logger): Promise<string | null> {
    // Everything up to registering the refresh runs synchronously, so a parallel call always finds it.
    const running = this.refreshing.get(sessionToken);
    if (running) return running;
    const tokens = sessionProviderTokens(this.db, sessionToken);
    if (!tokens) return Promise.resolve(null);
    if (tokens.expiresAt - this.now().getTime() > REFRESH_MARGIN_MS) return Promise.resolve(tokens.accessToken);
    const refresh = this.refresh(sessionToken, tokens.refreshToken, log).finally(() => this.refreshing.delete(sessionToken));
    this.refreshing.set(sessionToken, refresh);
    return refresh;
  }

  private async refresh(sessionToken: string, refreshToken: string, log?: Logger): Promise<string | null> {
    if (!refreshToken) {
      setSessionProviderTokens(this.db, sessionToken, null);
      return null;
    }
    try {
      const tokens = await this.oidc.refresh(refreshToken, this.now().getTime());
      setSessionProviderTokens(this.db, sessionToken, tokens);
      return tokens.accessToken;
    } catch (err) {
      // The provider refused the refresh token (expired, revoked or used): forget the tokens. Other failures (the
      // provider not reachable) keep them for the next try. Only the error's kind is logged, never a token.
      const refused = err instanceof client.ResponseBodyError;
      if (refused) setSessionProviderTokens(this.db, sessionToken, null);
      log?.info({ reason: refused ? err.error : err instanceof OidcUnavailableError ? 'provider_unreachable' : 'refresh_failed' }, 'single sign-on token refresh failed');
      return null;
    }
  }

  /**
   * Calls the dashboard with the person's access token. Never throws; a timeout of 5 seconds unless `timeoutMs` says
   * otherwise, no redirects followed.
   */
  async call(url: string, opts: { method: 'GET' | 'POST' | 'PUT'; accessToken: string; lang: Lang; timeoutMs?: number; body?: unknown }, log?: Logger): Promise<CallResult> {
    let res: Response;
    try {
      res = await this.fetch(url, {
        method: opts.method,
        headers: {
          Accept: 'application/json',
          'Accept-Language': opts.lang,
          Authorization: `Bearer ${opts.accessToken}`,
          ...(opts.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(opts.body === undefined ? {} : { body: JSON.stringify(opts.body) }),
        redirect: 'error',
        signal: AbortSignal.timeout(opts.timeoutMs ?? CALL_TIMEOUT_MS),
      });
    } catch (err) {
      log?.warn({ url, reason: err instanceof Error ? err.name : 'error' }, 'JSP-IT Business Suite dashboard not reachable');
      return { state: 'unavailable', status: 0 };
    }
    const status = res.status;
    if (status === 401) return drain(res, { state: 'sign_in', status });
    if (status === 403) return drain(res, { state: 'forbidden', status });
    if (status === 404 || status === 405) return drain(res, { state: 'unsupported', status });
    if (status < 200 || status > 299) {
      log?.warn({ url, status }, 'JSP-IT Business Suite dashboard answered with an error');
      return drain(res, { state: 'unavailable', status });
    }
    // No content (a dismissal, or no bar): fine, and nothing to read. Callers that need a body check its shape.
    if (status === 204) return drain(res, { state: 'ok', status });
    try {
      const length = Number(res.headers.get('content-length') ?? '0');
      if (length > MAX_ANSWER_BYTES) return drain(res, { state: 'unavailable', status });
      const text = await res.text();
      if (text.length > MAX_ANSWER_BYTES) return { state: 'unavailable', status };
      return { state: 'ok', status, body: JSON.parse(text) as unknown };
    } catch {
      log?.warn({ url, status }, 'JSP-IT Business Suite dashboard sent an answer that is not JSON');
      return { state: 'unavailable', status };
    }
  }
}

/** Discards the body of an answer that is not used, so the connection can be reused. */
async function drain(res: Response, result: CallResult): Promise<CallResult> {
  await res.body?.cancel().catch(() => undefined);
  return result;
}
