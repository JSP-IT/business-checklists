// The suite bar of JSP-IT Business Suite for the web client: the bell's count and the administrators' messages. The
// pages ask these routes (session cookie, and the CSRF header for the dismissal, like every other route); this server
// asks the dashboard with the person's own access token, which never reaches the browser. The routes are under /api/
// like all of the app's server routes.
import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../http.ts';
import { requireUser } from '../http.ts';
import { SUITE_BAR_LIMIT } from '../route-limits.ts';
import { idParams } from '../validation.ts';

export async function registerSuiteBarRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  const limited = { config: { rateLimit: SUITE_BAR_LIMIT } };

  /**
   * `{ unread, unreadText, complete, panelUrl, messages }`, or 204 when there is no bar: no SUITE_URL or single
   * sign-on, no access token in the session, or the dashboard refused, did not answer in time or answered something
   * else. 401 without a session, like every other route.
   */
  app.get('/api/suite-bar', limited, async (req, reply) => {
    const user = requireUser(req);
    reply.header('Cache-Control', 'no-store');
    if (!ctx.suiteBar || !req.sessionToken) return reply.status(204).send();
    const bar = await ctx.suiteBar.get(req.sessionToken, user.locale, req.log);
    return bar ? bar : reply.status(204).send();
  });

  /**
   * Dismisses an administrators' message for the person at the dashboard, and so in every app of the suite. Always
   * 204 for a signed-in person: when the dashboard cannot be reached, the banner still goes away on this page.
   */
  app.post('/api/suite-bar/messages/:id/dismiss', limited, async (req, reply) => {
    const user = requireUser(req);
    const params = idParams.safeParse(req.params);
    if (ctx.suiteBar && req.sessionToken && params.success) {
      await ctx.suiteBar.dismiss(req.sessionToken, params.data.id, user.locale, req.log);
    }
    return reply.header('Cache-Control', 'no-store').status(204).send();
  });
}
