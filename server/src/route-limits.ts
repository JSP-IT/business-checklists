// Rate limits of the routes that check a single sign-on or a bearer access token, or call the JSP-IT Business Suite
// dashboard: they call the single sign-on provider or the dashboard, verify signatures and write to the database, so
// a flood of requests must not tie up the server, the provider or the dashboard. Password sign-in has its own limiter
// of failed attempts (auth/rate-limit.ts).
//
// The limits count requests per client address (with TRUST_PROXY, the address the proxy forwards). Behind a reverse
// proxy that does not forward it, such as the one of JSP-IT Business Suite, every person and the suite dashboard share
// one address, so the limits are sized for a whole organisation and its dashboard, not for one browser.
import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance } from 'fastify';
import { HttpError } from './http.ts';

const MINUTE = 60_000;

/** Single sign-on: starting it and the provider's callback. A person signing in makes one request of each. */
export const SIGN_IN_LIMIT = { max: 120, timeWindow: MINUTE };

/**
 * Sign-outs that the provider tells about. They all come from the provider's one address, also when an administrator
 * ends everyone's sessions at once, and a refused one would leave a session open.
 */
export const LOGOUT_LIMIT = { max: 6000, timeWindow: MINUTE };

/**
 * The JSP-IT Business Suite endpoints. The dashboard asks the summary, the feed and the notifications when a person
 * opens it (and keeps the answers for a while), the calendars ask the agenda every few minutes for each person, and
 * other apps send tasks and ask how they are doing.
 */
export const SUITE_LIMIT = { max: 600, timeWindow: MINUTE };

/**
 * The suite bar's routes for the web client. Every open page asks once when it is opened and then every five minutes;
 * the server keeps the dashboard's answer for a minute per session.
 */
export const SUITE_BAR_LIMIT = { max: 600, timeWindow: MINUTE };

/** Registers the rate limiter; only the routes that name a limit in their `config.rateLimit` are limited. */
export async function registerRouteLimits(app: FastifyInstance): Promise<void> {
  await app.register(rateLimit, {
    global: false,
    // Thrown to the error handler, which answers with the API's usual error body; the Retry-After header stays.
    errorResponseBuilder: (_req, context) =>
      new HttpError(429, `Too many requests. Try again in ${context.after}.`, 'rate_limited'),
  });
}
