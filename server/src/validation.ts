import { z } from 'zod';
import { MIN_PASSWORD_LENGTH } from './auth/password.ts';
import { daysBetween, isTimeZone } from './services/dates.ts';
import { MAX_AGENDA_DAYS } from './services/suite-feed.ts';
import { MAX_INTERVAL } from './services/recurrence.ts';

/** Trimmed text with a maximum length. Control characters other than tab/newline are rejected. */
export const text = (max: number) =>
  z
    .string()
    .max(max * 2) // pre-trim guard
    .transform((s) => s.trim())
    .pipe(
      z
        .string()
        .max(max)
        .refine((s) => !/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(s), 'Contains control characters'),
    );
const requiredText = (max: number) => text(max).pipe(z.string().min(1, 'Required'));

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Expected YYYY-MM-DD')
  .refine((s) => {
    const d = new Date(`${s}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(s) && s >= '2000-01-01' && s <= '2199-12-31';
  }, 'Invalid date');

/** An IANA time zone the runtime knows, e.g. Europe/Helsinki. */
export const timeZone = z.string().max(64).refine(isTimeZone, 'Unknown time zone');

/** Query of the Business Suite feed: the day and the time zone that defines it, both optional. */
export const suiteFeedQuery = z.object({ date: isoDate.optional(), tz: timeZone.optional() });

/**
 * Query of the Business Suite agenda: the first and last day (inclusive, at most 92 days), an optional zone, and
 * `scope`, of which only `all` means anything.
 */
export const suiteAgendaQuery = z
  .object({ from: isoDate, to: isoDate, tz: timeZone.optional(), scope: z.unknown().optional() })
  .superRefine((q, ctx) => {
    if (q.to < q.from) ctx.addIssue({ code: 'custom', path: ['to'], message: 'Must not be before from' });
    else if (daysBetween(q.from, q.to) + 1 > MAX_AGENDA_DAYS) ctx.addIssue({ code: 'custom', path: ['to'], message: `At most ${MAX_AGENDA_DAYS} days` });
  });

/** An RFC 3339 time with an offset, e.g. 2026-11-12T08:00:00Z, as epoch milliseconds. */
export const rfc3339 = z
  .string()
  .max(40)
  // A "+" of an offset that was not percent-encoded arrives as a space.
  .transform((s) => s.replace(/ (\d{2}:\d{2})$/, '+$1'))
  .pipe(
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}[Tt]([01]\d|2[0-3]):[0-5]\d:[0-5]\d(\.\d{1,9})?([Zz]|[+-]([01]\d|2[0-3]):[0-5]\d)$/, 'Expected an RFC 3339 time')
      .refine((s) => isoDate.safeParse(s.slice(0, 10)).success, 'Invalid date')
      .transform((s) => Date.parse(s.toUpperCase()))
      .refine((ms) => Number.isFinite(ms), 'Invalid time'),
  );

/** Query of the Business Suite notifications: the oldest time wanted, optional. */
export const suiteNotificationsQuery = z.object({ since: rfc3339.optional() });

/** Query of adding the Business Suite demo data: the time zone its dates follow, optional. */
export const suiteDemoQuery = z.object({ tz: timeZone.optional() });

export const id = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const idParams = z.object({ id });
export const itemParams = z.object({ id, itemId: id });
export const versionParams = z.object({ id, version: z.coerce.number().int().min(1).max(100_000) });

export const locale = z.enum(['en', 'fi']);
export const role = z.enum(['admin', 'manager', 'employee']);
export const email = z
  .string()
  .trim()
  .max(254)
  .pipe(z.email('Invalid email address'))
  .transform((s) => s.toLowerCase());
export const password = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `At least ${MIN_PASSWORD_LENGTH} characters`)
  .max(256);

export const setupBody = z.object({
  name: requiredText(120),
  email,
  password,
  organizationName: text(160).default(''),
  locale: locale.default('en'),
  /** The code from the server's log, when there are accounts already (isolated mode). */
  code: z.string().max(100).default(''),
});

export const loginBody = z.object({
  email: z.string().trim().max(254).toLowerCase(),
  password: z.string().max(256),
});

export const profileBody = z.object({
  name: requiredText(120).optional(),
  locale: locale.optional(),
  /** The locale comes from the suite bar, so the dashboard already has it. */
  fromSuite: z.boolean().optional(),
});

export const changePasswordBody = z.object({
  currentPassword: z.string().max(256),
  newPassword: password,
});

export const createUserBody = z.object({
  name: requiredText(120),
  email,
  password,
  role,
  locale: locale.default('en'),
});

export const updateUserBody = z.object({
  name: requiredText(120).optional(),
  role: role.optional(),
  locale: locale.optional(),
  disabled: z.boolean().optional(),
  password: password.optional(),
});

export const settingsBody = z.object({
  organizationName: text(160),
});

export const categoryColor = z.enum(['teal', 'blue', 'indigo', 'purple', 'rose', 'orange', 'amber', 'green', 'slate']);
export const categoryBody = z.object({
  name: requiredText(80),
  color: categoryColor.default('teal'),
});

export const templateBody = z.object({
  title: requiredText(200),
  description: text(2000).default(''),
  categoryId: id.nullable().default(null),
  items: z
    .array(
      z.object({
        title: requiredText(300),
        instructions: text(4000).default(''),
        required: z.boolean().default(true),
      }),
    )
    .min(1, 'Add at least one item')
    .max(200),
});

export const templatesQuery = z.object({
  q: text(200).default(''),
  categoryId: id.optional(),
  archived: z.enum(['exclude', 'include', 'only']).default('exclude'),
});

export const duplicateBody = z.object({ title: requiredText(200) });

export const scheduleBody = z
  .object({
    frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
    interval: z.number().int().min(1).default(1),
    weekdays: z.array(z.number().int().min(1).max(7)).max(7).default([]),
    monthDay: z.number().int().min(1).max(31).nullable().default(null),
    month: z.number().int().min(1).max(12).nullable().default(null),
    startDate: isoDate,
    endDate: isoDate.nullable().default(null),
    dueOffsetDays: z.number().int().min(0).max(365).default(0),
    assigneeId: id.nullable().default(null),
    active: z.boolean().default(true),
  })
  .superRefine((s, ctx) => {
    if (s.interval > MAX_INTERVAL[s.frequency]) {
      ctx.addIssue({ code: 'custom', path: ['interval'], message: `At most ${MAX_INTERVAL[s.frequency]}` });
    }
    if (s.endDate !== null && s.endDate < s.startDate) {
      ctx.addIssue({ code: 'custom', path: ['endDate'], message: 'End date must not be before the start date' });
    }
    if (s.frequency === 'weekly' && s.weekdays.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['weekdays'], message: 'Choose at least one weekday' });
    }
    if ((s.frequency === 'monthly' || s.frequency === 'yearly') && s.monthDay === null) {
      ctx.addIssue({ code: 'custom', path: ['monthDay'], message: 'Required' });
    }
    if (s.frequency === 'yearly' && s.month === null) {
      ctx.addIssue({ code: 'custom', path: ['month'], message: 'Required' });
    }
  })
  .transform((s) => ({ ...s, weekdays: [...new Set(s.weekdays)].sort() }));

export const checklistStatusFilter = z.enum(['active', 'open', 'overdue', 'today', 'completed', 'cancelled', 'all']);
export const checklistsQuery = z.object({
  q: text(200).default(''),
  status: checklistStatusFilter.default('active'),
  categoryId: id.optional(),
  templateId: id.optional(),
  assignee: z.union([z.enum(['me', 'unassigned', 'any']), id]).default('any'),
  from: isoDate.optional(),
  to: isoDate.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const createChecklistBody = z.object({
  templateId: id,
  dueDate: isoDate,
  assigneeId: id.nullable().default(null),
  title: text(200).default(''),
});

export const updateChecklistBody = z.object({
  title: requiredText(200).optional(),
  dueDate: isoDate.optional(),
  assigneeId: id.nullable().optional(),
});

export const itemBody = z
  .object({
    done: z.boolean().optional(),
    note: text(2000).optional(),
  })
  .refine((b) => b.done !== undefined || b.note !== undefined, 'Nothing to change');

export const noteBody = z.object({ note: text(2000).default('') });
export const commentBody = z.object({ body: requiredText(4000) });

/** The most tasks in one file of tasks. */
export const MAX_IMPORT_TASKS = 200;

/** Body of the preview of a file of tasks. The file itself is checked by parseDiscrepancyFile or parseActionFile. */
export const taskFilePreviewBody = z.object({ file: z.unknown(), lang: locale.optional() });

/**
 * Body of the import of a file of tasks: the same file, the tasks chosen from it with their edited texts, and the
 * destination, a new checklist or an open one.
 */
export const taskFileImportBody = z.object({
  file: z.unknown(),
  destination: z.discriminatedUnion('type', [
    z.object({ type: z.literal('new'), title: requiredText(200), dueDate: isoDate, assigneeId: id.nullable().default(null) }),
    z.object({ type: z.literal('existing'), checklistId: id }),
  ]),
  tasks: z
    .array(z.object({ sourceId: z.string().max(80), title: requiredText(300), instructions: text(4000).default('') }))
    .min(1, 'Choose at least one task')
    .max(MAX_IMPORT_TASKS)
    .refine((tasks) => new Set(tasks.map((x) => x.sourceId)).size === tasks.length, 'The same task twice'),
});

export const exportQuery = z.object({ lang: locale.optional() });

/** Ids of task targets and idempotency keys of Business Suite. */
export const SUITE_TOKEN = /^[A-Za-z0-9_.:-]{1,80}$/;

/** An absolute http or https address of at most `max` characters, without spaces or control characters. */
export const httpUrl = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((s) => {
      if (/[\s\u0000-\u001F\u007F]/.test(s)) return false;
      try {
        const u = new URL(s);
        return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '';
      } catch {
        return false;
      }
    }, 'Expected an http or https address');

/**
 * Body of POST /api/suite/tasks: a task that another app of the suite sends. Unknown fields are ignored. An empty
 * assignee or source address counts as none.
 */
export const suiteTaskBody = z.object({
  target: z.string().regex(SUITE_TOKEN, 'Invalid target'),
  title: requiredText(160),
  detail: text(2000).nullish().transform((s) => s ?? ''),
  due: isoDate.nullish().transform((s) => s ?? null),
  assignee: z
    .union([z.literal(''), email])
    .nullish()
    .transform((s) => s || null),
  source: z
    .object({
      app: z.string().regex(/^[a-z0-9-]{1,40}$/, 'Invalid app'),
      title: text(200).nullish().transform((s) => s ?? ''),
      url: z
        .union([z.literal(''), httpUrl(500)])
        .nullish()
        .transform((s) => s || ''),
    })
    .nullish()
    .transform((s) => s ?? null),
});

/** The most task ids that GET /api/suite/tasks?ids= takes at once. */
export const MAX_TASK_IDS = 50;

/**
 * Query of GET /api/suite/tasks: `ids`, 1 to 50 comma-separated task ids as POST /api/suite/tasks gave them. Repeated
 * ids count once; the order of their first appearance is kept.
 */
export const suiteTaskStatusQuery = z.object({
  ids: z
    .string()
    .max(MAX_TASK_IDS * 82)
    .transform((s) => [...new Set(s.split(','))])
    .refine((ids) => ids.every((x) => SUITE_TOKEN.test(x)), 'Expected comma-separated task ids')
    .refine((ids) => ids.length <= MAX_TASK_IDS, `At most ${MAX_TASK_IDS} ids`),
});

/** The optional Idempotency-Key header of POST /api/suite/tasks. */
export const idempotencyKey = z.string().regex(SUITE_TOKEN, 'Invalid Idempotency-Key').optional();
