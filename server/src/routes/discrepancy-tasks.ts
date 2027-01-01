import type { FastifyInstance } from 'fastify';
import type { AppContext } from '../http.ts';
import { parse, requireUser } from '../http.ts';
import {
  IMPORT_BODY_LIMIT,
  kindOf,
  MAX_FILE_BYTES,
  parseDiscrepancyFile,
  proposedChecklistTitle,
  proposedTask,
  quantityText,
  SOURCE_APP,
} from '../services/discrepancy-tasks.ts';
import { taskFileImportBody, taskFilePreviewBody } from '../validation.ts';
import { importChosenTasks } from './import-chosen.ts';

/** Follow-up tasks from a file of stock count discrepancies: a preview that changes nothing, and the import. */
export async function registerDiscrepancyTaskRoutes(app: FastifyInstance, ctx: AppContext): Promise<void> {
  // The body has the file inside, so its limit is a little more than the file's.
  app.post('/api/discrepancy-tasks/preview', { bodyLimit: MAX_FILE_BYTES + 1024 }, async (req) => {
    const user = requireUser(req);
    const body = parse(taskFilePreviewBody, req.body);
    const lang = body.lang ?? user.locale;
    const file = parseDiscrepancyFile(body.file);
    const imported = ctx.checklists.importedTasks(
      file.tasks.map((d) => d.sourceId),
      user,
    );
    return {
      count: { name: file.count.name, completedAt: new Date(file.count.completedAt).toISOString() },
      checklistTitle: proposedChecklistTitle(file, lang),
      tasks: file.tasks.map((d) => ({
        sourceId: d.sourceId,
        kind: kindOf(d),
        product: d.product,
        expected: d.expected === null ? null : quantityText(d.expected, d.product.unit, lang),
        counted: d.counted === null ? null : quantityText(d.counted, d.product.unit, lang),
        difference: quantityText(d.difference, d.product.unit, lang, true),
        ...proposedTask(file, d, lang),
        imported: imported.get(d.sourceId) ?? null,
      })),
      destinations: ctx.checklists.importDestinations(user),
    };
  });

  /** Creates the chosen tasks. 201 when something was created, 200 when every one had been imported already. */
  app.post('/api/discrepancy-tasks/import', { bodyLimit: IMPORT_BODY_LIMIT }, async (req, reply) => {
    const user = requireUser(req);
    const body = parse(taskFileImportBody, req.body);
    const file = parseDiscrepancyFile(body.file);
    const result = importChosenTasks(ctx, user, body, { app: SOURCE_APP, title: file.count.name }, new Map(file.tasks.map((d) => [d.sourceId, ''])));
    return reply.status(result.created > 0 ? 201 : 200).send(result);
  });
}
