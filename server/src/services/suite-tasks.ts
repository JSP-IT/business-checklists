// Tasks that other apps of JSP-IT Business Suite send to this app, such as the action items of Meeting Minutes
// (integration contract version 1): GET /api/suite/tasks/targets and POST /api/suite/tasks.
import type { z } from 'zod';
import type { SessionUser } from '../auth/sessions.ts';
import type { Lang } from '../export/labels.ts';
import { transaction } from '../db/database.ts';
import type { AppContext } from '../http.ts';
import { isManager } from './checklists.ts';
import type { suiteTaskBody } from '../validation.ts';

/** The one target: a new one-off checklist. */
export const NEW_TARGET = 'new';

export interface TaskTarget {
  id: string;
  title: string;
  detail: string;
}

const targetLabels: Record<Lang, { title: string; detail: string }> = {
  en: { title: 'New one-off checklist', detail: 'A checklist with the task as its only item' },
  fi: { title: 'Uusi kertaluonteinen tarkistuslista', detail: 'Tarkistuslista, jonka ainoa kohta on tehtävä' },
};

/**
 * Where a task can go. Every role can start a checklist in the app (employees only for themselves), so everyone gets
 * the one target. Adding an item to an existing checklist is not offered: a checklist keeps the items it was created
 * with.
 */
export function suiteTaskTargets(lang: Lang): TaskTarget[] {
  return [{ id: NEW_TARGET, ...targetLabels[lang] }];
}

/**
 * Who the checklist went to: `assignee` (the person asked for), `caller` (the person behind the token, because the
 * person asked for is not an active user here or the caller may not assign to them) or `unassigned` (shared with the
 * team, when no one was asked for and the caller is a manager or administrator).
 */
export type Assignment = 'assignee' | 'caller' | 'unassigned';

export interface CreatedTask {
  /** 201 for a new checklist, 200 for one created earlier with the same idempotency key. */
  status: 200 | 201;
  task: { id: string; title: string; url: string; assignee: string | null; assignment: Assignment };
}

type TaskInput = z.output<typeof suiteTaskBody>;

/**
 * Picks the responsible person like the app's own "Start a checklist" does: managers and administrators may assign
 * anyone active or share the checklist with the team; employees start checklists only for themselves. The email is
 * matched case-insensitively to an active user. Demo users (example data) never match, as the new checklist is not
 * example data.
 */
function assign(ctx: AppContext, user: SessionUser, email: string | null): { assigneeId: number | null; assignment: Assignment } {
  if (email === null) return isManager(user) ? { assigneeId: null, assignment: 'unassigned' } : { assigneeId: user.id, assignment: 'caller' };
  const match = ctx.db.prepare('SELECT id FROM users WHERE email = ? COLLATE NOCASE AND disabled = 0 AND demo = 0').get(email) as
    | { id: number }
    | undefined;
  if (match && (isManager(user) || match.id === user.id)) return { assigneeId: match.id, assignment: 'assignee' };
  return { assigneeId: user.id, assignment: 'caller' };
}

function answer(ctx: AppContext, id: number, status: 200 | 201, asked: string | null, assignment?: Assignment): CreatedTask {
  const row = ctx.db
    .prepare(
      `SELECT k.title, k.assignee_id AS assigneeId, k.created_by AS createdBy, u.email
         FROM checklists k LEFT JOIN users u ON u.id = k.assignee_id WHERE k.id = ?`,
    )
    .get(id) as { title: string; assigneeId: number | null; createdBy: number | null; email: string | null };
  // A repeated request is told where the checklist is now, which may have changed in the app since.
  const now: Assignment =
    row.assigneeId === null
      ? 'unassigned'
      : asked !== null && row.email?.toLowerCase() === asked
        ? 'assignee'
        : row.assigneeId === row.createdBy
          ? 'caller'
          : 'assignee';
  return {
    status,
    task: {
      id: `checklist-${id}`,
      title: row.title,
      url: `${ctx.config.publicUrl ?? ''}/checklists/${id}`,
      assignee: row.email,
      assignment: assignment ?? now,
    },
  };
}

/** How a task is doing, for the caller that created it: open, done (completed) or cancelled (it will not be done). */
export type TaskStatus = 'open' | 'done' | 'cancelled';

export interface TaskState {
  id: string;
  title: string;
  url: string;
  assignee: string | null;
  status: TaskStatus;
  /** When the checklist was completed (UTC), or null unless it is done. */
  doneAt: string | null;
}

const TASK_ID = /^checklist-([1-9]\d{0,15})$/;

/**
 * The status of the tasks `ids` (as POST /api/suite/tasks gave them), in the order of `ids`: the checklists that
 * exist and that the person may open in the app (managers and administrators every checklist, employees their own
 * and the team's). Other ids, also ones of another form, are left out.
 */
export function suiteTaskStatuses(ctx: AppContext, user: SessionUser, ids: string[]): TaskState[] {
  const wanted = ids.map((id) => Number(TASK_ID.exec(id)?.[1] ?? 0)).filter((n) => n > 0 && Number.isSafeInteger(n));
  const found = new Map(ctx.checklists.statuses(wanted, user).map((r) => [r.id, r]));
  const out: TaskState[] = [];
  for (const n of wanted) {
    const r = found.get(n);
    if (!r) continue;
    const status: TaskStatus = r.status === 'completed' ? 'done' : r.status === 'cancelled' ? 'cancelled' : 'open';
    out.push({
      id: `checklist-${n}`,
      title: r.title,
      url: `${ctx.config.publicUrl ?? ''}/checklists/${n}`,
      assignee: r.assigneeEmail,
      status,
      doneAt: status === 'done' ? r.completedAt : null,
    });
  }
  return out;
}

/**
 * Creates a one-off checklist with one item from a task, or returns the one the same person created earlier with
 * the same idempotency key. Due today (in the app's time zone) when the task has no due date. The target must have
 * been checked (only `new` exists).
 */
export function createSuiteTask(ctx: AppContext, user: SessionUser, input: TaskInput, key: string | null): CreatedTask {
  return transaction(ctx.db, () => {
    const existing = key ? ctx.checklists.bySuiteKey(user.id, key) : null;
    if (existing !== null) return answer(ctx, existing, 200, input.assignee);
    const { assigneeId, assignment } = assign(ctx, user, input.assignee);
    const id = ctx.checklists.createTask(
      { title: input.title, detail: input.detail, dueDate: input.due ?? ctx.today(), assigneeId, source: input.source, key },
      user,
    );
    return answer(ctx, id, 201, input.assignee, assignment);
  });
}
