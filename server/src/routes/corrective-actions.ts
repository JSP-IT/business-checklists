import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../http.ts';
import { parse, requireUser } from '../http.ts';
import { parseActionFile, proposedChecklistTitle, proposedTask, SOURCE_APP, sourceIdOf } from '../services/corrective-actions.ts';
import { IMPORT_BODY_LIMIT, MAX_FILE_BYTES } from '../services/discrepancy-tasks.ts';
import { taskFileImportBody, taskFilePreviewBody } from '../validation.ts';
import { importChosenTasks } from './import-chosen.ts';

/** Tasks from a file of corrective actions: a preview that changes nothing, and the import, as for discrepancies. */
export async function registerCorrectiveActionRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  app.post('/api/corrective-actions/preview', { bodyLimit: MAX_FILE_BYTES + 1024 }, async (req) => {
    const user = requireUser(req);
    const body = parse(taskFilePreviewBody, req.body);
    const lang = body.lang ?? user.locale;
    const file = parseActionFile(body.file, lang);
    const imported = ctx.checklists.importedTasks(file.actions.map(sourceIdOf), user);
    return {
      exportedAt: new Date(file.exportedAt).toISOString(),
      checklistTitle: proposedChecklistTitle(lang),
      tasks: file.actions.map((a) => ({
        sourceId: sourceIdOf(a),
        severity: a.severity,
        risk: a.risk,
        dueOn: a.dueOn,
        url: a.url,
        ...proposedTask(a, lang),
        imported: imported.get(sourceIdOf(a)) ?? null,
      })),
      destinations: ctx.checklists.importDestinations(user),
    };
  });

  /** Creates the chosen tasks. 201 when something was created, 200 when every one had been imported already. */
  app.post('/api/corrective-actions/import', { bodyLimit: IMPORT_BODY_LIMIT }, async (req, reply) => {
    const user = requireUser(req);
    const body = parse(taskFileImportBody, req.body);
    const file = parseActionFile(body.file, user.locale);
    const result = importChosenTasks(ctx, user, body, { app: SOURCE_APP, title: '' }, new Map(file.actions.map((a) => [sourceIdOf(a), a.url ?? ''])));
    return reply.status(result.created > 0 ? 201 : 200).send(result);
  });
}
