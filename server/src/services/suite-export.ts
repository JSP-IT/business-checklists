// Moving the organization's data to another Business Suite installation: GET /api/suite/export gives every
// piece of the organization's own content as one document, GET /api/suite/import tells whether the app can take one,
// and POST /api/suite/import loads it into an empty app (integration contract version 1).
//
// Demo data is never exported. The export reads the database as DELETE /api/suite/demo would leave it: inside a
// transaction that removes the demo rows and is always rolled back, so real rows that refer to demo rows come out
// detached (null) or, where removing the demo would delete them with their parent, not at all.
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { NO_PASSWORD } from '../auth/password.ts';
import { transaction, type Db } from '../db/database.ts';
import type { AppContext } from '../http.ts';
import { categoryColor, email, isoDate, locale, SUITE_TOKEN } from '../validation.ts';
import { maskToWeekdays, MAX_INTERVAL, weekdaysToMask } from './recurrence.ts';
import { demoStatus, removeDemo } from './suite-demo.ts';
import { APP_ID } from './suite-summary.ts';

export const EXPORT_FORMAT = `${APP_ID}-suite-export`;
/** The newest version of the export document this app writes and reads. */
export const FORMAT_VERSION = 1;
/** Body limit of POST /api/suite/import. */
export const IMPORT_BODY_LIMIT = 64 * 1024 * 1024;
/** The settings key that holds the exportId of the last import. */
const IMPORTED_FROM_KEY = 'suiteImportedFrom';
/** The role of a user that an import creates; the next single sign-on gives the real one. */
const IMPORTED_USER_ROLE = 'employee';

const APP_VERSION = (JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string }).version;

// ---------------------------------------------------------------------------------------------------------------
// The document's `data`: the shared settings and one array per table, rows sorted by id, with the original ids.

const CONTROL_CHARS = /[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/;
const str = (max: number) => z.string().max(max).refine((s) => !CONTROL_CHARS.test(s), 'Contains control characters');
const requiredStr = (max: number) => str(max).refine((s) => s.trim() !== '', 'Required');
const rowId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const rowRef = rowId.nullable();
/** A user's `ref` in the document's `users`. */
const userRef = z.string().min(1).max(100).nullable();
const position = z.number().int().min(0).max(1_000_000);
const timestamp = z
  .string()
  .max(40)
  .refine((s) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(s) && !Number.isNaN(Date.parse(s)), 'Expected a UTC time');
/** An absolute http or https address, or '' for none. */
const isLinkOrEmpty = (s: string) => {
  if (s === '') return true;
  if (s.length > 500 || /[\s\x00-\x1F\x7F]/.test(s)) return false;
  try {
    const u = new URL(s);
    return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname !== '';
  } catch {
    return false;
  }
};

const ROWS = {
  categories: z.object({
    id: rowId,
    name: requiredStr(80),
    color: categoryColor,
    createdAt: timestamp,
  }),
  templates: z.object({
    id: rowId,
    categoryId: rowRef,
    currentVersion: z.number().int().min(1).max(1_000_000),
    archivedAt: timestamp.nullable(),
    createdBy: userRef,
    createdAt: timestamp,
    updatedAt: timestamp,
  }),
  templateVersions: z.object({
    id: rowId,
    templateId: rowId,
    version: z.number().int().min(1).max(1_000_000),
    title: requiredStr(200),
    description: str(2000),
    createdBy: userRef,
    createdAt: timestamp,
  }),
  templateItems: z.object({
    id: rowId,
    versionId: rowId,
    position,
    title: requiredStr(300),
    instructions: str(4000),
    required: z.boolean(),
  }),
  schedules: z
    .object({
      id: rowId,
      templateId: rowId,
      frequency: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
      interval: z.number().int().min(1).max(365),
      weekdays: z.array(z.number().int().min(1).max(7)).max(7),
      monthDay: z.number().int().min(1).max(31).nullable(),
      month: z.number().int().min(1).max(12).nullable(),
      startDate: isoDate,
      endDate: isoDate.nullable(),
      dueOffsetDays: z.number().int().min(0).max(365),
      assignee: userRef,
      active: z.boolean(),
      lastGeneratedOn: isoDate.nullable(),
      createdAt: timestamp,
      updatedAt: timestamp,
    })
    .superRefine((s, issue) => {
      const fail = (path: string, message: string) => issue.addIssue({ code: 'custom', path: [path], message });
      if (s.interval > MAX_INTERVAL[s.frequency]) fail('interval', `At most ${MAX_INTERVAL[s.frequency]}`);
      if (s.endDate !== null && s.endDate < s.startDate) fail('endDate', 'End date must not be before the start date');
      if (new Set(s.weekdays).size !== s.weekdays.length) fail('weekdays', 'Repeated weekday');
      if (s.frequency === 'weekly' && s.weekdays.length === 0) fail('weekdays', 'Required');
      if ((s.frequency === 'monthly' || s.frequency === 'yearly') && s.monthDay === null) fail('monthDay', 'Required');
      if (s.frequency === 'yearly' && s.month === null) fail('month', 'Required');
    }),
  checklists: z.object({
    id: rowId,
    templateId: rowRef,
    templateVersion: z.number().int().min(1).max(1_000_000).nullable(),
    scheduleId: rowRef,
    occurrenceDate: isoDate.nullable(),
    title: requiredStr(200),
    description: str(2000),
    categoryId: rowRef,
    assignee: userRef,
    dueDate: isoDate,
    status: z.enum(['open', 'completed', 'cancelled']),
    completionNote: str(2000),
    completedAt: timestamp.nullable(),
    completedBy: userRef,
    completedByName: str(120),
    createdBy: userRef,
    createdAt: timestamp,
    updatedAt: timestamp,
    sourceApp: z.union([z.literal(''), z.string().regex(/^[a-z0-9-]{1,40}$/)]),
    sourceTitle: str(200),
    sourceUrl: z.string().refine(isLinkOrEmpty, 'Expected an http or https address'),
    suiteKey: z.string().regex(SUITE_TOKEN).nullable(),
  }),
  checklistItems: z.object({
    id: rowId,
    checklistId: rowId,
    position,
    title: requiredStr(300),
    instructions: str(4000),
    required: z.boolean(),
    done: z.boolean(),
    doneAt: timestamp.nullable(),
    doneBy: userRef,
    doneByName: str(120),
    note: str(2000),
    // Not in the documents of versions before the import of tasks from a file.
    sourceId: z.string().regex(SUITE_TOKEN).nullable().default(null),
    sourceUrl: z.string().refine(isLinkOrEmpty, 'Expected an http or https address').default(''),
  }),
  comments: z.object({
    id: rowId,
    checklistId: rowId,
    user: userRef,
    authorName: str(120),
    body: requiredStr(4000),
    createdAt: timestamp,
  }),
};

type TableKey = keyof typeof ROWS;
type Row = Record<string, unknown> & { id: number };

/**
 * How a column is written in the document: as it is, 0/1 as a boolean, a user id as the user's `ref`, the weekday
 * bit mask as a list of weekdays (1 = Monday), or a row id of another table (checked as a reference).
 */
type Field = { col: string; key: string; kind?: 'bool' | 'user' | 'weekdays'; ref?: TableKey; nullable?: boolean };

/** The tables of `data`, parents before children (the order of inserting). */
const TABLES: { key: TableKey; table: string; fields: Field[] }[] = [
  {
    key: 'categories',
    table: 'categories',
    fields: [
      { col: 'id', key: 'id' },
      { col: 'name', key: 'name' },
      { col: 'color', key: 'color' },
      { col: 'created_at', key: 'createdAt' },
    ],
  },
  {
    key: 'templates',
    table: 'templates',
    fields: [
      { col: 'id', key: 'id' },
      { col: 'category_id', key: 'categoryId', ref: 'categories', nullable: true },
      { col: 'current_version', key: 'currentVersion' },
      { col: 'archived_at', key: 'archivedAt' },
      { col: 'created_by', key: 'createdBy', kind: 'user' },
      { col: 'created_at', key: 'createdAt' },
      { col: 'updated_at', key: 'updatedAt' },
    ],
  },
  {
    key: 'templateVersions',
    table: 'template_versions',
    fields: [
      { col: 'id', key: 'id' },
      { col: 'template_id', key: 'templateId', ref: 'templates' },
      { col: 'version', key: 'version' },
      { col: 'title', key: 'title' },
      { col: 'description', key: 'description' },
      { col: 'created_by', key: 'createdBy', kind: 'user' },
      { col: 'created_at', key: 'createdAt' },
    ],
  },
  {
    key: 'templateItems',
    table: 'template_items',
    fields: [
      { col: 'id', key: 'id' },
      { col: 'version_id', key: 'versionId', ref: 'templateVersions' },
      { col: 'position', key: 'position' },
      { col: 'title', key: 'title' },
      { col: 'instructions', key: 'instructions' },
      { col: 'required', key: 'required', kind: 'bool' },
    ],
  },
  {
    key: 'schedules',
    table: 'schedules',
    fields: [
      { col: 'id', key: 'id' },
      { col: 'template_id', key: 'templateId', ref: 'templates' },
      { col: 'frequency', key: 'frequency' },
      { col: 'interval', key: 'interval' },
      { col: 'weekdays', key: 'weekdays', kind: 'weekdays' },
      { col: 'month_day', key: 'monthDay' },
      { col: 'month', key: 'month' },
      { col: 'start_date', key: 'startDate' },
      { col: 'end_date', key: 'endDate' },
      { col: 'due_offset_days', key: 'dueOffsetDays' },
      { col: 'assignee_id', key: 'assignee', kind: 'user' },
      { col: 'active', key: 'active', kind: 'bool' },
      { col: 'last_generated_on', key: 'lastGeneratedOn' },
      { col: 'created_at', key: 'createdAt' },
      { col: 'updated_at', key: 'updatedAt' },
    ],
  },
  {
    key: 'checklists',
    table: 'checklists',
    fields: [
      { col: 'id', key: 'id' },
      { col: 'template_id', key: 'templateId', ref: 'templates', nullable: true },
      { col: 'template_version', key: 'templateVersion' },
      { col: 'schedule_id', key: 'scheduleId', ref: 'schedules', nullable: true },
      { col: 'occurrence_date', key: 'occurrenceDate' },
      { col: 'title', key: 'title' },
      { col: 'description', key: 'description' },
      { col: 'category_id', key: 'categoryId', ref: 'categories', nullable: true },
      { col: 'assignee_id', key: 'assignee', kind: 'user' },
      { col: 'due_date', key: 'dueDate' },
      { col: 'status', key: 'status' },
      { col: 'completion_note', key: 'completionNote' },
      { col: 'completed_at', key: 'completedAt' },
      { col: 'completed_by', key: 'completedBy', kind: 'user' },
      { col: 'completed_by_name', key: 'completedByName' },
      { col: 'created_by', key: 'createdBy', kind: 'user' },
      { col: 'created_at', key: 'createdAt' },
      { col: 'updated_at', key: 'updatedAt' },
      { col: 'source_app', key: 'sourceApp' },
      { col: 'source_title', key: 'sourceTitle' },
      { col: 'source_url', key: 'sourceUrl' },
      { col: 'suite_key', key: 'suiteKey' },
    ],
  },
  {
    key: 'checklistItems',
    table: 'checklist_items',
    fields: [
      { col: 'id', key: 'id' },
      { col: 'checklist_id', key: 'checklistId', ref: 'checklists' },
      { col: 'position', key: 'position' },
      { col: 'title', key: 'title' },
      { col: 'instructions', key: 'instructions' },
      { col: 'required', key: 'required', kind: 'bool' },
      { col: 'done', key: 'done', kind: 'bool' },
      { col: 'done_at', key: 'doneAt' },
      { col: 'done_by', key: 'doneBy', kind: 'user' },
      { col: 'done_by_name', key: 'doneByName' },
      { col: 'note', key: 'note' },
      { col: 'source_id', key: 'sourceId' },
      { col: 'source_url', key: 'sourceUrl' },
    ],
  },
  {
    key: 'comments',
    table: 'comments',
    fields: [
      { col: 'id', key: 'id' },
      { col: 'checklist_id', key: 'checklistId', ref: 'checklists' },
      { col: 'user_id', key: 'user', kind: 'user' },
      { col: 'author_name', key: 'authorName' },
      { col: 'body', key: 'body' },
      { col: 'created_at', key: 'createdAt' },
    ],
  },
];

/** The main kinds of records, counted in `counts`, `imported` and `blocking`. */
const COUNTED = ['categories', 'templates', 'schedules', 'checklists', 'comments'] as const satisfies readonly TableKey[];
type Counts = Partial<Record<(typeof COUNTED)[number], number>>;

/** Stored absolute addresses that may point to suite apps, rewritten by `urlRewrites`. */
const URL_FIELDS: { key: TableKey; field: string }[] = [
  { key: 'checklists', field: 'sourceUrl' },
  { key: 'checklistItems', field: 'sourceUrl' },
];

const userSchema = z.object({
  ref: z.string().min(1).max(100),
  email,
  name: requiredStr(120),
  active: z.boolean(),
  prefs: z.object({ locale: locale.optional() }),
});

const documentSchema = z.object({
  users: z.array(userSchema),
  data: z.object({
    settings: z.object({ organizationName: str(160) }),
    ...tableArrays(),
  }),
});

function tableArrays() {
  return Object.fromEntries(Object.entries(ROWS).map(([k, schema]) => [k, z.array(schema)])) as {
    [K in TableKey]: z.ZodArray<(typeof ROWS)[K]>;
  };
}

type ExportUser = z.output<typeof userSchema>;
type ExportData = { settings: { organizationName: string } } & Record<TableKey, Row[]>;

export interface ExportDocument {
  contract: 1;
  app: string;
  format: string;
  formatVersion: number;
  appVersion: string;
  exportedAt: string;
  users: ExportUser[];
  data: ExportData;
  counts: Counts;
}

// ---------------------------------------------------------------------------------------------------------------
// Export

/**
 * Runs `read` on the database as it would be without the demo data, then undoes the removal. Nothing else can write
 * in between: the database calls are synchronous.
 */
function withoutDemo<T>(db: Db, read: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    removeDemo(db);
    return read();
  } finally {
    db.exec('ROLLBACK');
  }
}

const settingValue = (db: Db, key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;

function countsOf(n: (key: TableKey) => number): Counts {
  return Object.fromEntries(COUNTED.map((k) => [k, n(k)]));
}

/** The organization's own data (no demo data, sessions, passwords or single sign-on subjects). */
export function exportDocument(ctx: Pick<AppContext, 'db' | 'now'>): ExportDocument {
  const db = ctx.db;
  return withoutDemo(db, () => {
    // Every user, in the order of their email address; `ref` follows that order, so it does not depend on local ids.
    const users = (db.prepare('SELECT id, email, name, locale, disabled FROM users').all() as { id: number; email: string; name: string; locale: 'en' | 'fi'; disabled: number }[])
      .map((u) => ({ ...u, email: u.email.toLowerCase() }))
      .sort((a, b) => (a.email < b.email ? -1 : a.email > b.email ? 1 : a.id - b.id));
    const refOf = new Map(users.map((u, i) => [u.id, `u${i + 1}`]));
    const data = { settings: { organizationName: settingValue(db, 'organizationName') ?? '' } } as ExportData;
    for (const t of TABLES) {
      const rows = db.prepare(`SELECT * FROM ${t.table} ORDER BY id`).all() as Record<string, unknown>[];
      data[t.key] = rows.map((row) => {
        const out: Record<string, unknown> = {};
        for (const f of t.fields) {
          const v = row[f.col];
          if (f.kind === 'bool') out[f.key] = v === 1;
          else if (f.kind === 'user') out[f.key] = v === null ? null : (refOf.get(v as number) ?? null);
          else if (f.kind === 'weekdays') out[f.key] = maskToWeekdays(v as number);
          else out[f.key] = v;
        }
        return out as Row;
      });
    }
    return {
      contract: 1,
      app: APP_ID,
      format: EXPORT_FORMAT,
      formatVersion: FORMAT_VERSION,
      appVersion: APP_VERSION,
      exportedAt: ctx.now().toISOString(),
      users: users.map((u) => ({ ref: refOf.get(u.id)!, email: u.email, name: u.name, active: u.disabled === 0, prefs: { locale: u.locale } })),
      data,
      counts: countsOf((k) => data[k].length),
    };
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Import

/** A refused import: the status and the body of the answer. Nothing was changed. */
export class ImportRefused extends Error {
  readonly status: number;
  readonly body: Record<string, unknown>;
  constructor(status: number, body: Record<string, unknown>) {
    super(String(body.error));
    this.status = status;
    this.body = body;
  }
}

const invalid = (detail: string) => new ImportRefused(400, { error: 'invalid_document', detail });

/** Own records (not demo data, users or settings) that keep the app from taking an import, by kind; {} when empty. */
function blockingCounts(db: Db): Counts {
  const n = (k: TableKey) => (db.prepare(`SELECT COUNT(*) AS n FROM ${TABLES.find((t) => t.key === k)!.table}`).get() as { n: number }).n;
  return Object.fromEntries(Object.entries(countsOf(n)).filter(([, v]) => v > 0));
}

export interface ImportStatus {
  contract: 1;
  app: string;
  empty: boolean;
  blocking: Counts;
  demo: boolean;
  accepts: { format: string; formatVersions: number[] }[];
  importedFrom: string | null;
}

export function importStatus(db: Db): ImportStatus {
  const blocking = withoutDemo(db, () => blockingCounts(db));
  return {
    contract: 1,
    app: APP_ID,
    empty: Object.keys(blocking).length === 0,
    blocking,
    demo: demoStatus(db).present,
    accepts: [{ format: EXPORT_FORMAT, formatVersions: [FORMAT_VERSION] }],
    importedFrom: settingValue(db, IMPORTED_FROM_KEY) ?? null,
  };
}

const rewriteSchema = z
  .array(
    z.object({
      from: z.string().min(1).refine(isLinkOrEmpty, 'Expected an http or https address'),
      to: z.string().min(1).refine(isLinkOrEmpty, 'Expected an http or https address'),
    }),
  )
  .max(100);

const issueText = (err: z.ZodError, prefix: string) => {
  const i = err.issues[0]!;
  return `${[prefix, ...i.path].join('.')}: ${i.message}`;
};

/** Checks the whole request before anything is written. */
function parseRequest(body: unknown): { exportId: string; rewrites: z.output<typeof rewriteSchema>; doc: z.output<typeof documentSchema> } {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw invalid('The body must be a JSON object');
  const b = body as Record<string, unknown>;
  if (b.contract !== 1) throw invalid('contract: Expected 1');
  if (typeof b.exportId !== 'string' || !SUITE_TOKEN.test(b.exportId)) throw invalid('exportId: Expected an id');
  const rewrites = rewriteSchema.safeParse(b.urlRewrites ?? []);
  if (!rewrites.success) throw invalid(issueText(rewrites.error, 'urlRewrites'));
  const d = b.document;
  if (typeof d !== 'object' || d === null || Array.isArray(d)) throw invalid('document: Expected an object');
  const { format, formatVersion } = d as Record<string, unknown>;
  if (format !== EXPORT_FORMAT || typeof formatVersion !== 'number' || !Number.isInteger(formatVersion) || formatVersion < 1 || formatVersion > FORMAT_VERSION) {
    throw new ImportRefused(400, { error: 'unsupported_format' });
  }
  const doc = documentSchema.safeParse(d);
  if (!doc.success) throw invalid(issueText(doc.error, 'document'));
  return { exportId: b.exportId, rewrites: rewrites.data, doc: doc.data };
}

/** Replaces a leading `from` with `to`, the longest `from` first; other addresses are left alone. */
function rewriteUrl(url: string, rewrites: { from: string; to: string }[]): string {
  const hit = [...rewrites].sort((a, b) => b.from.length - a.from.length).find((r) => url.startsWith(r.from));
  return hit ? hit.to + url.slice(hit.from.length) : url;
}

/** Duplicate ids and keys, references to rows or users that are not in the document, and the database's unique rules. */
function checkReferences(doc: z.output<typeof documentSchema>): void {
  const refs = new Set<string>();
  const emails = new Set<string>();
  for (const [i, u] of doc.users.entries()) {
    if (refs.has(u.ref)) throw invalid(`document.users.${i}.ref: Duplicate ref ${u.ref}`);
    if (emails.has(u.email)) throw invalid(`document.users.${i}.email: Duplicate email address`);
    refs.add(u.ref);
    emails.add(u.email);
  }
  const data = doc.data as unknown as ExportData;
  const ids = {} as Record<TableKey, Set<number>>;
  for (const t of TABLES) {
    ids[t.key] = new Set();
    for (const [i, row] of data[t.key].entries()) {
      if (ids[t.key].has(row.id)) throw invalid(`document.data.${t.key}.${i}.id: Duplicate id ${row.id}`);
      ids[t.key].add(row.id);
    }
  }
  for (const t of TABLES) {
    for (const [i, row] of data[t.key].entries()) {
      for (const f of t.fields) {
        const v = row[f.key];
        if (v === null) continue;
        if (f.kind === 'user' && !refs.has(v as string)) throw invalid(`document.data.${t.key}.${i}.${f.key}: Unknown user ${String(v)}`);
        if (f.ref && !ids[f.ref].has(v as number)) throw invalid(`document.data.${t.key}.${i}.${f.key}: No ${f.ref} with id ${String(v)}`);
      }
    }
  }
  const unique = (key: TableKey, what: string, keyOf: (row: Row) => string | null) => {
    const seen = new Set<string>();
    for (const [i, row] of data[key].entries()) {
      const k = keyOf(row);
      if (k === null) continue;
      if (seen.has(k)) throw invalid(`document.data.${key}.${i}: Duplicate ${what}`);
      seen.add(k);
    }
  };
  // SQLite's NOCASE folds only ASCII letters.
  unique('categories', 'category name', (r) => (r.name as string).replace(/[A-Z]/g, (c) => c.toLowerCase()));
  unique('templateVersions', 'template version', (r) => `${r.templateId as number}:${r.version as number}`);
  unique('checklists', 'occurrence of a schedule', (r) => (r.scheduleId === null || r.occurrenceDate === null ? null : `${r.scheduleId as number}:${r.occurrenceDate as string}`));
  unique('checklists', 'Idempotency-Key of a person', (r) => (r.suiteKey === null || r.createdBy === null ? null : JSON.stringify([r.createdBy, r.suiteKey])));
  unique('checklistItems', 'sourceId', (r) => r.sourceId as string | null);
  const versions = new Set(data.templateVersions.map((v) => `${v.templateId as number}:${v.version as number}`));
  for (const [i, t] of data.templates.entries()) {
    if (!versions.has(`${t.id}:${t.currentVersion as number}`)) throw invalid(`document.data.templates.${i}.currentVersion: No such version of the template`);
  }
}

export interface ImportResult {
  contract: 1;
  app: string;
  imported: Counts;
  users: { matched: number; created: number };
}

/**
 * Loads an export document into the app, all or nothing. The demo data is removed first, and the app must then have
 * no own records (409 otherwise). Users are matched by email address or created without a password, records keep
 * their ids, the shared settings are replaced, and nothing is sent to anyone.
 */
export function importDocument(ctx: Pick<AppContext, 'db' | 'now'>, body: unknown): ImportResult {
  const { exportId, rewrites, doc } = parseRequest(body);
  const data = doc.data as unknown as ExportData;
  for (const { key, field } of URL_FIELDS) {
    for (const [i, row] of data[key].entries()) {
      const url = rewriteUrl(row[field] as string, rewrites);
      if (!isLinkOrEmpty(url)) throw invalid(`document.data.${key}.${i}.${field}: Not an http or https address after urlRewrites`);
      row[field] = url;
    }
  }
  checkReferences(doc);

  const db = ctx.db;
  const ts = ctx.now().toISOString();
  try {
    return transaction(db, (): ImportResult => {
      removeDemo(db);
      const blocking = blockingCounts(db);
      if (Object.keys(blocking).length > 0) throw new ImportRefused(409, { error: 'not_empty', blocking });

      const userIds = new Map<string, number>();
      let matched = 0;
      for (const u of doc.users) {
        const local = db.prepare('SELECT id FROM users WHERE email = ?').get(u.email) as { id: number } | undefined;
        if (local) {
          matched += 1;
          userIds.set(u.ref, local.id);
          continue;
        }
        const r = db
          .prepare('INSERT INTO users (email, name, password_hash, role, locale, disabled, created_at, updated_at, oidc_subject) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)')
          .run(u.email, u.name, NO_PASSWORD, IMPORTED_USER_ROLE, u.prefs.locale ?? 'en', u.active ? 0 : 1, ts, ts);
        userIds.set(u.ref, Number(r.lastInsertRowid));
      }

      for (const t of TABLES) {
        const insert = db.prepare(`INSERT INTO ${t.table} (${t.fields.map((f) => f.col).join(', ')}) VALUES (${t.fields.map(() => '?').join(', ')})`);
        for (const row of data[t.key]) {
          insert.run(
            ...t.fields.map((f) => {
              const v = row[f.key];
              if (f.kind === 'bool') return v ? 1 : 0;
              if (f.kind === 'user') return v === null ? null : userIds.get(v as string)!;
              if (f.kind === 'weekdays') return weekdaysToMask(v as number[]);
              return v as string | number | null;
            }),
          );
        }
      }
      // SQLite gives new rows the next id after the largest one, so the imported ids need nothing more.

      db.prepare("DELETE FROM settings WHERE key = 'organizationName'").run();
      if (doc.data.settings.organizationName !== '') {
        db.prepare("INSERT INTO settings (key, value) VALUES ('organizationName', ?)").run(doc.data.settings.organizationName);
      }
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, demo = 0').run(IMPORTED_FROM_KEY, exportId);

      return {
        contract: 1,
        app: APP_ID,
        imported: countsOf((k) => data[k].length),
        users: { matched, created: doc.users.length - matched },
      };
    });
  } catch (err) {
    if (err instanceof ImportRefused) throw err;
    // A rule of the database that the checks above did not catch; the transaction was rolled back.
    throw invalid(`The document does not fit the database: ${(err as Error).message}`);
  }
}
