import type { z } from 'zod';
import type { AppContext } from '../http.ts';
import { HttpError } from '../http.ts';
import type { SessionUser } from '../auth/sessions.ts';
import { isManager } from '../services/checklists.ts';
import type { taskFileImportBody } from '../validation.ts';

/**
 * Creates the tasks that a person chose from a checked file. `links` has the id of every task of the file with the
 * address where its source opens ('' for none): the address is always the file's, never one of the request.
 */
export function importChosenTasks(
  ctx: AppContext,
  user: SessionUser,
  { destination: to, tasks }: z.output<typeof taskFileImportBody>,
  source: { app: string; title: string },
  links: ReadonlyMap<string, string>,
) {
  if (tasks.some((task) => !links.has(task.sourceId))) throw new HttpError(400, 'A chosen task is not in the file', 'unknown_task');
  return ctx.checklists.importTasks(
    // Employees start checklists only for themselves, as in "Start a checklist".
    to.type === 'new' ? { ...to, assigneeId: isManager(user) ? to.assigneeId : user.id } : to,
    source,
    tasks.map((task) => ({ ...task, sourceUrl: links.get(task.sourceId)! })),
    user,
  );
}
