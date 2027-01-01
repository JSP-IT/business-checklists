import { transaction, type Db } from '../db/database.ts';
import { addDays, maxDate } from './dates.ts';
import { suiteAppName } from './suite-apps.ts';
import { maskToWeekdays, nextOccurrences, occurrencesBetween, weekdaysToMask, type Frequency, type RecurrenceRule } from './recurrence.ts';

export type Role = 'admin' | 'manager' | 'employee';
export type CategoryColor = 'teal' | 'blue' | 'indigo' | 'purple' | 'rose' | 'orange' | 'amber' | 'green' | 'slate';
export type ChecklistStatus = 'open' | 'completed' | 'cancelled';
/** Status as shown to people: an open checklist past its due date is overdue. */
export type ChecklistState = 'open' | 'overdue' | 'completed' | 'cancelled';
export type ItemState = 'done' | 'pending' | 'overdue' | 'skipped';

export interface Actor {
  id: number;
  name: string;
  role: Role;
}

export class NotFoundError extends Error {}
export class ConflictError extends Error {
  readonly code: string;
  constructor(message: string, code = 'conflict') {
    super(message);
    this.code = code;
  }
}
export class ForbiddenError extends Error {}

export const isManager = (a: Actor) => a.role === 'admin' || a.role === 'manager';

/** Missed occurrences older than this are not created when the server was down or a schedule was paused. */
export const CATCH_UP_DAYS = 7;

// ---------------------------------------------------------------------------------------------------------------
// Categories

export interface Category {
  id: number;
  name: string;
  color: CategoryColor;
  templateCount: number;
}

export class CategoryService {
  private readonly db: Db;
  private readonly now: () => Date;

  constructor(db: Db, now: () => Date) {
    this.db = db;
    this.now = now;
  }

  list(): Category[] {
    return this.db
      .prepare(
        `SELECT c.id, c.name, c.color,
                (SELECT COUNT(*) FROM templates t WHERE t.category_id = c.id AND t.archived_at IS NULL) AS templateCount
           FROM categories c ORDER BY c.name COLLATE NOCASE`,
      )
      .all() as unknown as Category[];
  }

  save(input: { name: string; color: CategoryColor }, id?: number): Category {
    const existing = this.db.prepare('SELECT id FROM categories WHERE name = ? AND id IS NOT ?').get(input.name, id ?? null);
    if (existing) throw new ConflictError('A category with this name already exists', 'category_exists');
    if (id === undefined) {
      const r = this.db
        .prepare('INSERT INTO categories (name, color, created_at) VALUES (?, ?, ?)')
        .run(input.name, input.color, this.now().toISOString());
      id = Number(r.lastInsertRowid);
    } else {
      const r = this.db.prepare('UPDATE categories SET name = ?, color = ? WHERE id = ?').run(input.name, input.color, id);
      if (r.changes === 0) throw new NotFoundError('Category not found');
    }
    return this.list().find((c) => c.id === id)!;
  }

  /** Templates and checklists of a removed category become uncategorized; history is kept. */
  remove(id: number): void {
    const r = this.db.prepare('DELETE FROM categories WHERE id = ?').run(id);
    if (r.changes === 0) throw new NotFoundError('Category not found');
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Templates

export interface TemplateItemInput {
  title: string;
  instructions: string;
  required: boolean;
}

export interface TemplateInput {
  title: string;
  description: string;
  categoryId: number | null;
  items: TemplateItemInput[];
}

export interface TemplateItem extends TemplateItemInput {
  id: number;
  position: number;
}

export interface TemplateSummary {
  id: number;
  title: string;
  description: string;
  categoryId: number | null;
  categoryName: string | null;
  categoryColor: CategoryColor | null;
  version: number;
  itemCount: number;
  scheduleCount: number;
  archivedAt: string | null;
  updatedAt: string;
}

export interface TemplateVersionInfo {
  version: number;
  title: string;
  itemCount: number;
  createdAt: string;
  createdByName: string | null;
}

export interface TemplateDetail extends TemplateSummary {
  items: TemplateItem[];
  versions: TemplateVersionInfo[];
  schedules: Schedule[];
}

const TEMPLATE_SUMMARY_SQL = `
  SELECT t.id, v.title, v.description, t.category_id AS categoryId, c.name AS categoryName, c.color AS categoryColor,
         t.current_version AS version,
         (SELECT COUNT(*) FROM template_items i WHERE i.version_id = v.id) AS itemCount,
         (SELECT COUNT(*) FROM schedules s WHERE s.template_id = t.id AND s.active = 1) AS scheduleCount,
         t.archived_at AS archivedAt, t.updated_at AS updatedAt
    FROM templates t
    JOIN template_versions v ON v.template_id = t.id AND v.version = t.current_version
    LEFT JOIN categories c ON c.id = t.category_id`;

/** A LIKE pattern for "contains q", for use with ESCAPE '!'. */
export function likePattern(q: string): string {
  return `%${q.replace(/[!%_]/g, (m) => `!${m}`)}%`;
}

export class TemplateService {
  private readonly db: Db;
  private readonly now: () => Date;

  constructor(db: Db, now: () => Date) {
    this.db = db;
    this.now = now;
  }

  list(filter: { q?: string; categoryId?: number | undefined; archived?: 'exclude' | 'include' | 'only' } = {}): TemplateSummary[] {
    const where: string[] = [];
    const params: (string | number)[] = [];
    if (filter.q) {
      where.push("(v.title LIKE ? ESCAPE '!' OR v.description LIKE ? ESCAPE '!')");
      params.push(likePattern(filter.q), likePattern(filter.q));
    }
    if (filter.categoryId !== undefined) {
      where.push('t.category_id = ?');
      params.push(filter.categoryId);
    }
    const archived = filter.archived ?? 'exclude';
    if (archived === 'exclude') where.push('t.archived_at IS NULL');
    if (archived === 'only') where.push('t.archived_at IS NOT NULL');
    const sql = `${TEMPLATE_SUMMARY_SQL} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY c.name IS NULL, c.name COLLATE NOCASE, v.title COLLATE NOCASE`;
    return this.db.prepare(sql).all(...params) as unknown as TemplateSummary[];
  }

  summary(id: number): TemplateSummary {
    const row = this.db.prepare(`${TEMPLATE_SUMMARY_SQL} WHERE t.id = ?`).get(id) as TemplateSummary | undefined;
    if (!row) throw new NotFoundError('Template not found');
    return row;
  }

  items(templateId: number, version: number): TemplateItem[] {
    return (
      this.db
        .prepare(
          `SELECT i.id, i.position, i.title, i.instructions, i.required
             FROM template_items i JOIN template_versions v ON v.id = i.version_id
            WHERE v.template_id = ? AND v.version = ? ORDER BY i.position`,
        )
        .all(templateId, version) as unknown as (Omit<TemplateItem, 'required'> & { required: number })[]
    ).map((i) => ({ ...i, required: i.required === 1 }));
  }

  get(id: number, schedules: ScheduleService): TemplateDetail {
    const s = this.summary(id);
    const versions = this.db
      .prepare(
        `SELECT v.version, v.title, v.created_at AS createdAt, u.name AS createdByName,
                (SELECT COUNT(*) FROM template_items i WHERE i.version_id = v.id) AS itemCount
           FROM template_versions v LEFT JOIN users u ON u.id = v.created_by
          WHERE v.template_id = ? ORDER BY v.version DESC`,
      )
      .all(id) as unknown as TemplateVersionInfo[];
    return { ...s, items: this.items(id, s.version), versions, schedules: schedules.forTemplate(id) };
  }

  /** A past version, for reviewing what older checklists were created from. */
  version(id: number, version: number): { version: number; title: string; description: string; createdAt: string; items: TemplateItem[] } {
    const v = this.db
      .prepare('SELECT version, title, description, created_at AS createdAt FROM template_versions WHERE template_id = ? AND version = ?')
      .get(id, version) as { version: number; title: string; description: string; createdAt: string } | undefined;
    if (!v) throw new NotFoundError('Template version not found');
    return { ...v, items: this.items(id, version) };
  }

  create(input: TemplateInput, actor: Actor | null): number {
    return transaction(this.db, () => {
      this.assertCategory(input.categoryId);
      const ts = this.now().toISOString();
      const r = this.db
        .prepare('INSERT INTO templates (category_id, current_version, created_by, created_at, updated_at) VALUES (?, 1, ?, ?, ?)')
        .run(input.categoryId, actor?.id ?? null, ts, ts);
      const id = Number(r.lastInsertRowid);
      this.insertVersion(id, 1, input, actor, ts);
      return id;
    });
  }

  /**
   * Saves a template. Changing the title, description or items adds a new version; checklists that already exist
   * keep their own copy of the items, so their results are never rewritten. A category change alone is not a new
   * version.
   */
  update(id: number, input: TemplateInput, actor: Actor | null): { version: number; newVersion: boolean } {
    return transaction(this.db, () => {
      const current = this.summary(id);
      this.assertCategory(input.categoryId);
      const ts = this.now().toISOString();
      const oldItems = this.items(id, current.version).map(({ title, instructions, required }) => ({ title, instructions, required }));
      const changed =
        current.title !== input.title ||
        current.description !== input.description ||
        JSON.stringify(oldItems) !== JSON.stringify(input.items.map(({ title, instructions, required }) => ({ title, instructions, required })));
      let version = current.version;
      if (changed) {
        version += 1;
        this.insertVersion(id, version, input, actor, ts);
      }
      this.db
        .prepare('UPDATE templates SET category_id = ?, current_version = ?, updated_at = ? WHERE id = ?')
        .run(input.categoryId, version, ts, id);
      return { version, newVersion: changed };
    });
  }

  duplicate(id: number, title: string, actor: Actor | null): number {
    const s = this.summary(id);
    const items = this.items(id, s.version).map(({ title: t, instructions, required }) => ({ title: t, instructions, required }));
    return this.create({ title, description: s.description, categoryId: s.categoryId, items }, actor);
  }

  setArchived(id: number, archived: boolean): void {
    const ts = this.now().toISOString();
    const r = this.db.prepare('UPDATE templates SET archived_at = ?, updated_at = ? WHERE id = ?').run(archived ? ts : null, ts, id);
    if (r.changes === 0) throw new NotFoundError('Template not found');
  }

  private insertVersion(templateId: number, version: number, input: TemplateInput, actor: Actor | null, ts: string): void {
    const v = this.db
      .prepare('INSERT INTO template_versions (template_id, version, title, description, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(templateId, version, input.title, input.description, actor?.id ?? null, ts);
    const insert = this.db.prepare('INSERT INTO template_items (version_id, position, title, instructions, required) VALUES (?, ?, ?, ?, ?)');
    input.items.forEach((item, i) => insert.run(Number(v.lastInsertRowid), i, item.title, item.instructions, item.required ? 1 : 0));
  }

  private assertCategory(categoryId: number | null): void {
    if (categoryId !== null && !this.db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) {
      throw new ConflictError('The category does not exist', 'unknown_category');
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Schedules

export interface ScheduleInput {
  frequency: Frequency;
  interval: number;
  weekdays: number[];
  monthDay: number | null;
  month: number | null;
  startDate: string;
  endDate: string | null;
  dueOffsetDays: number;
  assigneeId: number | null;
  active: boolean;
}

export interface Schedule extends ScheduleInput {
  id: number;
  templateId: number;
  assigneeName: string | null;
  lastGeneratedOn: string | null;
  nextOccurrences: string[];
}

/** A checklist that a schedule will create on a later day. */
export interface ProjectedChecklist {
  scheduleId: number;
  templateId: number;
  title: string;
  itemCount: number;
  occurrenceDate: string;
  dueDate: string;
  /** Who will be responsible; null when it will be shared with the team. */
  assigneeId: number | null;
  assigneeName: string | null;
}

interface ScheduleRow {
  id: number;
  template_id: number;
  frequency: Frequency;
  interval: number;
  weekdays: number;
  month_day: number | null;
  month: number | null;
  start_date: string;
  end_date: string | null;
  due_offset_days: number;
  assignee_id: number | null;
  assignee_name: string | null;
  assignee_disabled: number | null;
  active: number;
  last_generated_on: string | null;
}

export function ruleOf(s: Pick<ScheduleInput, 'frequency' | 'interval' | 'weekdays' | 'monthDay' | 'month' | 'startDate' | 'endDate'>): RecurrenceRule {
  return {
    frequency: s.frequency,
    interval: s.interval,
    weekdays: s.frequency === 'weekly' ? s.weekdays : [],
    monthDay: s.frequency === 'monthly' || s.frequency === 'yearly' ? s.monthDay : null,
    month: s.frequency === 'yearly' ? s.month : null,
    startDate: s.startDate,
    endDate: s.endDate,
  };
}

const SCHEDULE_SQL = `
  SELECT s.*, u.name AS assignee_name, u.disabled AS assignee_disabled
    FROM schedules s LEFT JOIN users u ON u.id = s.assignee_id`;

export class ScheduleService {
  private readonly db: Db;
  private readonly now: () => Date;
  private readonly today: () => string;

  constructor(db: Db, now: () => Date, today: () => string) {
    this.db = db;
    this.now = now;
    this.today = today;
  }

  private map(r: ScheduleRow): Schedule {
    const s: Schedule = {
      id: r.id,
      templateId: r.template_id,
      frequency: r.frequency,
      interval: r.interval,
      weekdays: maskToWeekdays(r.weekdays),
      monthDay: r.month_day,
      month: r.month,
      startDate: r.start_date,
      endDate: r.end_date,
      dueOffsetDays: r.due_offset_days,
      assigneeId: r.assignee_id,
      assigneeName: r.assignee_name,
      active: r.active === 1,
      lastGeneratedOn: r.last_generated_on,
      nextOccurrences: [],
    };
    s.nextOccurrences = s.active ? nextOccurrences(ruleOf(s), this.today(), 3) : [];
    return s;
  }

  forTemplate(templateId: number): Schedule[] {
    return (this.db.prepare(`${SCHEDULE_SQL} WHERE s.template_id = ? ORDER BY s.id`).all(templateId) as unknown as ScheduleRow[]).map(
      (r) => this.map(r),
    );
  }

  get(id: number): Schedule {
    const r = this.db.prepare(`${SCHEDULE_SQL} WHERE s.id = ?`).get(id) as ScheduleRow | undefined;
    if (!r) throw new NotFoundError('Schedule not found');
    return this.map(r);
  }

  /**
   * Creates or replaces a schedule. Occurrences before today are never back-filled for a new or changed rule:
   * the first checklist is the one for today (if the rule occurs today) or the next occurrence.
   */
  save(templateId: number, input: ScheduleInput, id?: number): Schedule {
    return transaction(this.db, () => {
      if (!this.db.prepare('SELECT 1 FROM templates WHERE id = ?').get(templateId)) throw new NotFoundError('Template not found');
      this.assertAssignee(input.assigneeId);
      const ts = this.now().toISOString();
      const lastGenerated = addDays(maxDate(input.startDate, this.today()), -1);
      const values = [
        input.frequency,
        input.interval,
        weekdaysToMask(input.weekdays),
        input.monthDay,
        input.month,
        input.startDate,
        input.endDate,
        input.dueOffsetDays,
        input.assigneeId,
        input.active ? 1 : 0,
      ] as const;
      if (id === undefined) {
        const r = this.db
          .prepare(
            `INSERT INTO schedules (frequency, interval, weekdays, month_day, month, start_date, end_date, due_offset_days,
               assignee_id, active, template_id, last_generated_on, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(...values, templateId, lastGenerated, ts, ts);
        id = Number(r.lastInsertRowid);
      } else {
        const existing = this.db.prepare('SELECT last_generated_on FROM schedules WHERE id = ? AND template_id = ?').get(id, templateId) as
          | { last_generated_on: string | null }
          | undefined;
        if (!existing) throw new NotFoundError('Schedule not found');
        // Keep today's checklist from being created twice when only the assignee or due offset changes.
        const last = existing.last_generated_on && existing.last_generated_on > lastGenerated ? existing.last_generated_on : lastGenerated;
        this.db
          .prepare(
            `UPDATE schedules SET frequency = ?, interval = ?, weekdays = ?, month_day = ?, month = ?, start_date = ?, end_date = ?,
               due_offset_days = ?, assignee_id = ?, active = ?, last_generated_on = ?, updated_at = ? WHERE id = ?`,
          )
          .run(...values, last, ts, id);
      }
      return this.get(id);
    });
  }

  remove(id: number): number {
    const row = this.db.prepare('SELECT template_id FROM schedules WHERE id = ?').get(id) as { template_id: number } | undefined;
    if (!row) throw new NotFoundError('Schedule not found');
    this.db.prepare('DELETE FROM schedules WHERE id = ?').run(id);
    return row.template_id;
  }

  /** Upcoming occurrences of every active schedule of an active template, for the dashboard. */
  upcoming(days: number): { date: string; templateId: number; title: string; assigneeName: string | null }[] {
    const today = this.today();
    const to = addDays(today, days);
    const rows = this.db
      .prepare(
        `SELECT s.*, u.name AS assignee_name, u.disabled AS assignee_disabled, v.title
           FROM schedules s
           JOIN templates t ON t.id = s.template_id AND t.archived_at IS NULL
           JOIN template_versions v ON v.template_id = t.id AND v.version = t.current_version
           LEFT JOIN users u ON u.id = s.assignee_id
          WHERE s.active = 1`,
      )
      .all() as unknown as (ScheduleRow & { title: string })[];
    const out: { date: string; templateId: number; title: string; assigneeName: string | null }[] = [];
    for (const r of rows) {
      const s = this.map(r);
      for (const date of occurrencesBetween(ruleOf(s), addDays(today, 1), to)) {
        out.push({ date, templateId: r.template_id, title: r.title, assigneeName: r.assignee_name });
      }
    }
    return out.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title)).slice(0, 20);
  }

  /**
   * The checklists that the active schedules will create after today and that are due from `from` to `to` (dates,
   * inclusive), for the Business Suite agenda: those of the user and the shared ones, or everyone's when `userId`
   * is null. A schedule whose responsible person was deactivated creates shared checklists, so those count as shared.
   */
  projected(userId: number | null, from: string, to: string): ProjectedChecklist[] {
    const today = this.today();
    const rows = this.db
      .prepare(
        `SELECT s.*, u.name AS assignee_name, u.disabled AS assignee_disabled, v.title,
                (SELECT COUNT(*) FROM template_items i WHERE i.version_id = v.id) AS item_count
           FROM schedules s
           JOIN templates t ON t.id = s.template_id AND t.archived_at IS NULL
           JOIN template_versions v ON v.template_id = t.id AND v.version = t.current_version
           LEFT JOIN users u ON u.id = s.assignee_id
          WHERE s.active = 1 AND (? IS NULL OR s.assignee_id IS NULL OR s.assignee_id = ? OR u.disabled = 1)`,
      )
      .all(userId, userId) as unknown as (ScheduleRow & { title: string; item_count: number })[];
    const out: ProjectedChecklist[] = [];
    for (const r of rows) {
      const s = this.map(r);
      // Occurrences up to today (and up to the last generated one) already have their checklists.
      const first = addDays(maxDate(today, s.lastGeneratedOn ?? today), 1);
      const start = maxDate(first, addDays(from, -s.dueOffsetDays));
      const end = addDays(to, -s.dueOffsetDays);
      if (start > end) continue;
      const shared = r.assignee_id === null || r.assignee_disabled === 1;
      for (const date of occurrencesBetween(ruleOf(s), start, end)) {
        out.push({
          scheduleId: r.id,
          templateId: r.template_id,
          title: r.title,
          itemCount: r.item_count,
          occurrenceDate: date,
          dueDate: addDays(date, s.dueOffsetDays),
          assigneeId: shared ? null : r.assignee_id,
          assigneeName: shared ? null : r.assignee_name,
        });
      }
    }
    return out;
  }

  /** Schedules whose checklists are due to be created, with the occurrence dates to create. */
  pending(today: string): { schedule: Schedule; assigneeActive: boolean; dates: string[] }[] {
    const rows = this.db
      .prepare(
        `${SCHEDULE_SQL} JOIN templates t ON t.id = s.template_id
          WHERE s.active = 1 AND t.archived_at IS NULL AND (s.last_generated_on IS NULL OR s.last_generated_on < ?)`,
      )
      .all(today) as unknown as ScheduleRow[];
    return rows.map((r) => {
      const s = this.map(r);
      let from = s.lastGeneratedOn ? addDays(s.lastGeneratedOn, 1) : s.startDate;
      from = maxDate(from, addDays(today, -(CATCH_UP_DAYS - 1)));
      return { schedule: s, assigneeActive: r.assignee_disabled === 0, dates: occurrencesBetween(ruleOf(s), from, today) };
    });
  }

  markGenerated(id: number, today: string): void {
    this.db.prepare('UPDATE schedules SET last_generated_on = ? WHERE id = ?').run(today, id);
  }

  private assertAssignee(userId: number | null): void {
    if (userId !== null && !this.db.prepare('SELECT 1 FROM users WHERE id = ? AND disabled = 0').get(userId)) {
      throw new ConflictError('The responsible person is not an active user', 'unknown_user');
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Checklists

export interface ChecklistSummary {
  id: number;
  title: string;
  categoryId: number | null;
  categoryName: string | null;
  categoryColor: CategoryColor | null;
  assigneeId: number | null;
  assigneeName: string | null;
  dueDate: string;
  status: ChecklistStatus;
  state: ChecklistState;
  templateId: number | null;
  templateVersion: number | null;
  scheduleId: number | null;
  occurrenceDate: string | null;
  itemCount: number;
  doneCount: number;
  requiredCount: number;
  requiredDoneCount: number;
  completedAt: string | null;
  completedByName: string;
  createdAt: string;
}

export interface ChecklistItem {
  id: number;
  position: number;
  title: string;
  instructions: string;
  required: boolean;
  done: boolean;
  doneAt: string | null;
  doneByName: string;
  note: string;
  state: ItemState;
  /** The app whose file the item was imported from, such as `stock-counter`, or null. */
  sourceApp: string | null;
  /** An http or https address in that app, such as the risk of a corrective action, or null. */
  sourceUrl: string | null;
}

export interface Comment {
  id: number;
  userId: number | null;
  authorName: string;
  body: string;
  createdAt: string;
}

/** Where a checklist came from when another app of Business Suite sent it as a task. */
export interface ChecklistSource {
  /** The other app's id, e.g. meeting-minutes, and its display name. */
  app: string;
  appName: string;
  /** What in the other app it came from, e.g. the meeting; may be empty. */
  title: string;
  /** An http or https address of it, or null. */
  url: string | null;
}

export interface ChecklistDetail extends ChecklistSummary {
  description: string;
  completionNote: string;
  createdByName: string | null;
  templateCurrentVersion: number | null;
  source: ChecklistSource | null;
  items: ChecklistItem[];
  comments: Comment[];
  permissions: { canWork: boolean; canManage: boolean; canDelete: boolean };
}

export interface ChecklistFilter {
  q?: string;
  status?: 'active' | 'open' | 'overdue' | 'today' | 'completed' | 'cancelled' | 'all';
  categoryId?: number | undefined;
  templateId?: number | undefined;
  assignee?: 'me' | 'unassigned' | 'any' | number;
  from?: string | undefined;
  to?: string | undefined;
  page?: number;
  pageSize?: number;
}

/** The address when it can be a link: only http and https addresses are. */
const linkOrNull = (url: string) => (/^https?:\/\//i.test(url) ? url : null);

const SUMMARY_SQL = `
  SELECT k.id, k.title, k.category_id AS categoryId, c.name AS categoryName, c.color AS categoryColor,
         k.assignee_id AS assigneeId, u.name AS assigneeName, k.due_date AS dueDate, k.status,
         k.template_id AS templateId, k.template_version AS templateVersion, k.schedule_id AS scheduleId,
         k.occurrence_date AS occurrenceDate,
         (SELECT COUNT(*) FROM checklist_items i WHERE i.checklist_id = k.id) AS itemCount,
         (SELECT COUNT(*) FROM checklist_items i WHERE i.checklist_id = k.id AND i.done = 1) AS doneCount,
         (SELECT COUNT(*) FROM checklist_items i WHERE i.checklist_id = k.id AND i.required = 1) AS requiredCount,
         (SELECT COUNT(*) FROM checklist_items i WHERE i.checklist_id = k.id AND i.required = 1 AND i.done = 1) AS requiredDoneCount,
         k.completed_at AS completedAt, k.completed_by_name AS completedByName, k.created_at AS createdAt
    FROM checklists k
    LEFT JOIN categories c ON c.id = k.category_id
    LEFT JOIN users u ON u.id = k.assignee_id`;

export function checklistState(status: ChecklistStatus, dueDate: string, today: string): ChecklistState {
  if (status !== 'open') return status;
  return dueDate < today ? 'overdue' : 'open';
}

export class ChecklistService {
  private readonly db: Db;
  private readonly now: () => Date;
  private readonly today: () => string;
  private readonly templates: TemplateService;
  private readonly schedules: ScheduleService;

  constructor(db: Db, now: () => Date, today: () => string, templates: TemplateService, schedules: ScheduleService) {
    this.db = db;
    this.now = now;
    this.today = today;
    this.templates = templates;
    this.schedules = schedules;
  }

  /** Visibility: managers see everything; employees see their own checklists and unassigned (shared) ones. */
  private scope(actor: Actor, alias = 'k'): { sql: string; params: number[] } {
    if (isManager(actor)) return { sql: '1 = 1', params: [] };
    return { sql: `(${alias}.assignee_id = ? OR ${alias}.assignee_id IS NULL)`, params: [actor.id] };
  }

  private withState<T extends { status: ChecklistStatus; dueDate: string }>(row: T): T & { state: ChecklistState } {
    return { ...row, state: checklistState(row.status, row.dueDate, this.today()) };
  }

  list(actor: Actor, f: ChecklistFilter = {}): { items: ChecklistSummary[]; total: number; page: number; pageSize: number } {
    const today = this.today();
    const scope = this.scope(actor);
    const where = [scope.sql];
    const params: (string | number)[] = [...scope.params];
    const add = (sql: string, ...p: (string | number)[]) => {
      where.push(sql);
      params.push(...p);
    };
    const status = f.status ?? 'active';
    if (status === 'active') add("k.status = 'open'");
    if (status === 'open') add("k.status = 'open' AND k.due_date >= ?", today);
    if (status === 'overdue') add("k.status = 'open' AND k.due_date < ?", today);
    if (status === 'today') add("k.status = 'open' AND k.due_date = ?", today);
    if (status === 'completed' || status === 'cancelled') add('k.status = ?', status);
    if (f.q) {
      const p = likePattern(f.q);
      add(
        `(k.title LIKE ? ESCAPE '!' OR k.description LIKE ? ESCAPE '!' OR EXISTS (
           SELECT 1 FROM checklist_items i WHERE i.checklist_id = k.id AND (i.title LIKE ? ESCAPE '!' OR i.note LIKE ? ESCAPE '!')))`,
        p,
        p,
        p,
        p,
      );
    }
    if (f.categoryId !== undefined) add('k.category_id = ?', f.categoryId);
    if (f.templateId !== undefined) add('k.template_id = ?', f.templateId);
    if (f.assignee === 'me') add('k.assignee_id = ?', actor.id);
    else if (f.assignee === 'unassigned') add('k.assignee_id IS NULL');
    else if (typeof f.assignee === 'number') add('k.assignee_id = ?', f.assignee);
    // Completed and cancelled checklists are filtered by the day they were closed, others by due date.
    const dateCol = status === 'completed' || status === 'cancelled' ? 'substr(k.completed_at, 1, 10)' : 'k.due_date';
    if (f.from) add(`${dateCol} >= ?`, f.from);
    if (f.to) add(`${dateCol} <= ?`, f.to);
    const order =
      status === 'completed'
        ? 'k.completed_at DESC, k.id DESC'
        : status === 'active' || status === 'open' || status === 'overdue' || status === 'today'
          ? 'k.due_date ASC, k.id ASC'
          : 'k.due_date DESC, k.id DESC';
    const pageSize = f.pageSize ?? 25;
    const page = f.page ?? 1;
    const whereSql = `WHERE ${where.join(' AND ')}`;
    const total = (this.db.prepare(`SELECT COUNT(*) AS n FROM checklists k ${whereSql}`).get(...params) as { n: number }).n;
    const rows = this.db
      .prepare(`${SUMMARY_SQL} ${whereSql} ORDER BY ${order} LIMIT ? OFFSET ?`)
      .all(...params, pageSize, (page - 1) * pageSize) as unknown as Omit<ChecklistSummary, 'state'>[];
    return { items: rows.map((r) => this.withState(r)), total, page, pageSize };
  }

  /** All checklist ids matching a filter (no paging), for exports. */
  ids(actor: Actor, f: ChecklistFilter, max = 5000): number[] {
    return this.list(actor, { ...f, page: 1, pageSize: max }).items.map((c) => c.id);
  }

  private row(id: number): Omit<ChecklistSummary, 'state'> & {
    description: string;
    completionNote: string;
    createdByName: string | null;
    templateCurrentVersion: number | null;
    sourceApp: string;
    sourceTitle: string;
    sourceUrl: string;
  } {
    const row = this.db
      .prepare(
        `${SUMMARY_SQL.replace(
          'FROM checklists k',
          `, k.description, k.completion_note AS completionNote, cb.name AS createdByName, t.current_version AS templateCurrentVersion,
             k.source_app AS sourceApp, k.source_title AS sourceTitle, k.source_url AS sourceUrl
           FROM checklists k LEFT JOIN users cb ON cb.id = k.created_by LEFT JOIN templates t ON t.id = k.template_id`,
        )} WHERE k.id = ?`,
      )
      .get(id) as ReturnType<ChecklistService['row']> | undefined;
    if (!row) throw new NotFoundError('Checklist not found');
    return row;
  }

  /** Throws NotFound (not Forbidden) for checklists outside the actor's scope, so their existence is not revealed. */
  private visible(id: number, actor: Actor): ReturnType<ChecklistService['row']> {
    const row = this.row(id);
    if (!isManager(actor) && row.assigneeId !== null && row.assigneeId !== actor.id) throw new NotFoundError('Checklist not found');
    return row;
  }

  get(id: number, actor: Actor): ChecklistDetail {
    const { sourceApp, sourceTitle, sourceUrl, ...row } = this.visible(id, actor);
    const today = this.today();
    const state = checklistState(row.status, row.dueDate, today);
    const items = (
      this.db
        .prepare(
          `SELECT id, position, title, instructions, required, done, done_at AS doneAt, done_by_name AS doneByName, note, source_id AS sourceId, source_url AS sourceUrl
             FROM checklist_items WHERE checklist_id = ? ORDER BY position`,
        )
        .all(id) as unknown as (Omit<ChecklistItem, 'required' | 'done' | 'state' | 'sourceApp' | 'sourceUrl'> & { required: number; done: number; sourceId: string | null; sourceUrl: string })[]
    ).map(({ sourceId, sourceUrl: itemUrl, ...i }) => {
      const done = i.done === 1;
      const itemState: ItemState = done ? 'done' : row.status === 'completed' ? 'skipped' : state === 'overdue' ? 'overdue' : 'pending';
      return { ...i, required: i.required === 1, done, state: itemState, sourceApp: sourceId?.split(':')[0] ?? null, sourceUrl: linkOrNull(itemUrl) };
    });
    const comments = this.db
      .prepare('SELECT id, user_id AS userId, author_name AS authorName, body, created_at AS createdAt FROM comments WHERE checklist_id = ? ORDER BY created_at, id')
      .all(id) as unknown as Comment[];
    const source: ChecklistSource | null = sourceApp
      ? { app: sourceApp, appName: suiteAppName(sourceApp, 'en'), title: sourceTitle, url: linkOrNull(sourceUrl) }
      : null;
    return {
      ...row,
      state,
      items,
      comments,
      source,
      permissions: { canWork: this.canWork(row, actor), canManage: isManager(actor), canDelete: actor.role === 'admin' },
    };
  }

  private canWork(row: { status: ChecklistStatus; assigneeId: number | null }, actor: Actor): boolean {
    return row.status === 'open' && (isManager(actor) || row.assigneeId === null || row.assigneeId === actor.id);
  }

  private assertCanWork(id: number, actor: Actor): ReturnType<ChecklistService['row']> {
    const row = this.visible(id, actor);
    if (row.status !== 'open') throw new ConflictError('The checklist is no longer open', 'not_open');
    if (!this.canWork(row, actor)) throw new ForbiddenError('You cannot work on this checklist');
    return row;
  }

  /**
   * Creates a checklist from the template's current version. The title, description and items are copied, so later
   * template changes do not alter it. Returns null when a scheduled occurrence already has a checklist. A checklist
   * of a demo schedule is demo data too, so removing the demo data removes it.
   */
  create(
    templateId: number,
    opts: { dueDate: string; assigneeId: number | null; title?: string; scheduleId?: number; occurrenceDate?: string },
    actor: Actor | null,
  ): number | null {
    return transaction(this.db, () => {
      const t = this.templates.summary(templateId);
      if (t.archivedAt && !opts.scheduleId) throw new ConflictError('The template is archived', 'template_archived');
      if (opts.assigneeId !== null && !this.db.prepare('SELECT 1 FROM users WHERE id = ? AND disabled = 0').get(opts.assigneeId)) {
        throw new ConflictError('The responsible person is not an active user', 'unknown_user');
      }
      const ts = this.now().toISOString();
      const r = this.db
        .prepare(
          `INSERT INTO checklists (template_id, template_version, schedule_id, occurrence_date, title, description, category_id,
             assignee_id, due_date, status, created_by, created_at, updated_at, demo)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, COALESCE((SELECT demo FROM schedules WHERE id = ?), 0))
           ON CONFLICT (schedule_id, occurrence_date) DO NOTHING`,
        )
        .run(
          templateId,
          t.version,
          opts.scheduleId ?? null,
          opts.occurrenceDate ?? null,
          opts.title || t.title,
          t.description,
          t.categoryId,
          opts.assigneeId,
          opts.dueDate,
          actor?.id ?? null,
          ts,
          ts,
          opts.scheduleId ?? null,
        );
      if (r.changes === 0) return null;
      const id = Number(r.lastInsertRowid);
      const insert = this.db.prepare(
        `INSERT INTO checklist_items (checklist_id, position, title, instructions, required, demo)
         VALUES (?, ?, ?, ?, ?, (SELECT demo FROM checklists WHERE id = ?))`,
      );
      for (const item of this.templates.items(templateId, t.version)) insert.run(id, item.position, item.title, item.instructions, item.required ? 1 : 0, id);
      return id;
    });
  }

  /**
   * Creates a one-off checklist that comes from no template or schedule, with one required item: a task that another
   * app of Business Suite sent (POST /api/suite/tasks). The title is the checklist's and the item's, the detail
   * the checklist's description. The source and the caller's idempotency key are kept with the checklist; the same key
   * of the same person (the creator) never creates a second checklist (see bySuiteKey).
   */
  createTask(
    input: {
      title: string;
      detail: string;
      dueDate: string;
      assigneeId: number | null;
      source: { app: string; title: string; url: string } | null;
      key: string | null;
    },
    actor: Actor,
  ): number {
    return transaction(this.db, () => {
      if (input.assigneeId !== null && !this.db.prepare('SELECT 1 FROM users WHERE id = ? AND disabled = 0').get(input.assigneeId)) {
        throw new ConflictError('The responsible person is not an active user', 'unknown_user');
      }
      const ts = this.now().toISOString();
      const r = this.db
        .prepare(
          `INSERT INTO checklists (title, description, assignee_id, due_date, status, created_by, created_at, updated_at,
             source_app, source_title, source_url, suite_key)
           VALUES (?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          input.title,
          input.detail,
          input.assigneeId,
          input.dueDate,
          actor.id,
          ts,
          ts,
          input.source?.app ?? '',
          input.source?.title ?? '',
          input.source?.url ?? '',
          input.key,
        );
      const id = Number(r.lastInsertRowid);
      this.db.prepare("INSERT INTO checklist_items (checklist_id, position, title, instructions, required) VALUES (?, 0, ?, '', 1)").run(id, input.title);
      return id;
    });
  }

  /**
   * The checklists with these ids that exist and that the actor may open, as in get(): their title, status, when they
   * were completed and the responsible person's email. Ids that are missing or outside the actor's scope are left out.
   */
  statuses(
    ids: number[],
    actor: Actor,
  ): { id: number; title: string; status: ChecklistStatus; completedAt: string | null; assigneeEmail: string | null }[] {
    if (ids.length === 0) return [];
    const scope = this.scope(actor);
    return this.db
      .prepare(
        `SELECT k.id, k.title, k.status, k.completed_at AS completedAt, u.email AS assigneeEmail
           FROM checklists k LEFT JOIN users u ON u.id = k.assignee_id
          WHERE k.id IN (SELECT value FROM json_each(?)) AND ${scope.sql}`,
      )
      .all(JSON.stringify(ids), ...scope.params) as unknown as {
      id: number;
      title: string;
      status: ChecklistStatus;
      completedAt: string | null;
      assigneeEmail: string | null;
    }[];
  }

  /** Which open checklists take imported tasks: see importDestinations. */
  private destinationScope(actor: Actor): { sql: string; params: (string | number)[] } {
    return {
      sql: `k.status = 'open' AND k.demo = 0 AND k.suite_key IS NULL AND k.source_app IN ('', 'stock-counter', 'security-audit-toolkit')${isManager(actor) ? '' : ' AND k.assignee_id = ?'}`,
      params: isManager(actor) ? [] : [actor.id],
    };
  }

  /**
   * The open checklists that the actor may add imported tasks to, by due date, at most `limit`: managers every one,
   * employees their own, because a task on a shared checklist is work for the whole team. Example data is left out, as
   * removing it would remove the tasks too, and so is a task of another app, which waits for that one task to be done.
   */
  importDestinations(actor: Actor, limit = 500): { id: number; title: string; dueDate: string; assigneeName: string | null }[] {
    const scope = this.destinationScope(actor);
    return this.db
      .prepare(
        `SELECT k.id, k.title, k.due_date AS dueDate, u.name AS assigneeName
           FROM checklists k LEFT JOIN users u ON u.id = k.assignee_id
          WHERE ${scope.sql} ORDER BY k.due_date, k.id LIMIT ?`,
      )
      .all(...scope.params, limit) as unknown as ReturnType<ChecklistService['importDestinations']>;
  }

  /**
   * Which of the ids have been imported already, by anyone, and to which checklist. The checklist is null when the
   * actor may not open it: they learn only that the task exists.
   */
  importedTasks(sourceIds: string[], actor: Actor): Map<string, { checklist: { id: number; title: string; status: ChecklistStatus } | null }> {
    const scope = this.scope(actor);
    const rows = this.db
      .prepare(
        `SELECT i.source_id AS sourceId, k.id, k.title, k.status, ${scope.sql} AS visible
           FROM checklist_items i JOIN checklists k ON k.id = i.checklist_id
          WHERE i.source_id IN (SELECT value FROM json_each(?))`,
      )
      .all(...scope.params, JSON.stringify(sourceIds)) as unknown as { sourceId: string; id: number; title: string; status: ChecklistStatus; visible: number }[];
    return new Map(rows.map((r) => [r.sourceId, { checklist: r.visible ? { id: r.id, title: r.title, status: r.status } : null }]));
  }

  /**
   * Adds tasks from a file as required items to a new one-off checklist or to the end of an open one, all or nothing.
   * A task whose id has been imported before is left out and told in `alreadyImported`; when nothing is left, no
   * checklist is made and `checklistId` is null.
   */
  importTasks(
    to: { type: 'new'; title: string; dueDate: string; assigneeId: number | null } | { type: 'existing'; checklistId: number },
    source: { app: string; title: string },
    tasks: { sourceId: string; title: string; instructions: string; sourceUrl: string }[],
    actor: Actor,
  ): { checklistId: number | null; created: number; alreadyImported: string[] } {
    return transaction(this.db, () => {
      if (to.type === 'existing') this.assertDestination(to.checklistId, actor);
      const imported = this.importedTasks(
        tasks.map((x) => x.sourceId),
        actor,
      );
      const alreadyImported = tasks.filter((x) => imported.has(x.sourceId)).map((x) => x.sourceId);
      const fresh = tasks.filter((x) => !imported.has(x.sourceId));
      if (fresh.length === 0) return { checklistId: null, created: 0, alreadyImported };
      const ts = this.now().toISOString();
      let id: number;
      if (to.type === 'existing') {
        id = to.checklistId;
        this.db.prepare('UPDATE checklists SET updated_at = ? WHERE id = ?').run(ts, id);
      } else {
        this.assertActiveUser(to.assigneeId);
        const r = this.db
          .prepare(
            `INSERT INTO checklists (title, assignee_id, due_date, status, created_by, created_at, updated_at, source_app, source_title)
             VALUES (?, ?, ?, 'open', ?, ?, ?, ?, ?)`,
          )
          .run(to.title, to.assigneeId, to.dueDate, actor.id, ts, ts, source.app, source.title);
        id = Number(r.lastInsertRowid);
      }
      const { next } = this.db.prepare('SELECT COALESCE(MAX(position) + 1, 0) AS next FROM checklist_items WHERE checklist_id = ?').get(id) as { next: number };
      const insert = this.db.prepare('INSERT INTO checklist_items (checklist_id, position, title, instructions, required, source_id, source_url) VALUES (?, ?, ?, ?, 1, ?, ?)');
      for (const [i, x] of fresh.entries()) insert.run(id, next + i, x.title, x.instructions, x.sourceId, x.sourceUrl);
      return { checklistId: id, created: fresh.length, alreadyImported };
    });
  }

  private assertDestination(id: number, actor: Actor): void {
    const row = this.visible(id, actor);
    if (row.status !== 'open') throw new ConflictError('The checklist is no longer open', 'not_open');
    if (!isManager(actor) && row.assigneeId !== actor.id) throw new ForbiddenError('You can add tasks only to your own checklists');
    const scope = this.destinationScope(actor);
    if (!this.db.prepare(`SELECT 1 FROM checklists k WHERE k.id = ? AND ${scope.sql}`).get(id, ...scope.params)) {
      throw new ConflictError('Tasks cannot be added to this checklist', 'not_a_destination');
    }
  }

  private assertActiveUser(id: number | null): void {
    if (id !== null && !this.db.prepare('SELECT 1 FROM users WHERE id = ? AND disabled = 0').get(id)) {
      throw new ConflictError('The responsible person is not an active user', 'unknown_user');
    }
  }

  /** The checklist that a person created with an idempotency key, if it still exists. */
  bySuiteKey(userId: number, key: string): number | null {
    const row = this.db.prepare('SELECT id FROM checklists WHERE created_by = ? AND suite_key = ?').get(userId, key) as { id: number } | undefined;
    return row?.id ?? null;
  }

  /**
   * Creates the checklists of every schedule occurrence up to today that does not have one yet. Safe to run at any
   * time and from several places: the unique (schedule, occurrence) key makes it idempotent.
   */
  generateDue(): number {
    const today = this.today();
    let created = 0;
    transaction(this.db, () => {
      for (const { schedule, assigneeActive, dates } of this.schedules.pending(today)) {
        for (const date of dates) {
          const id = this.create(
            schedule.templateId,
            {
              dueDate: addDays(date, schedule.dueOffsetDays),
              // A schedule whose responsible person was deactivated creates shared checklists instead.
              assigneeId: assigneeActive ? schedule.assigneeId : null,
              scheduleId: schedule.id,
              occurrenceDate: date,
            },
            null,
          );
          if (id !== null) created += 1;
        }
        this.schedules.markGenerated(schedule.id, today);
      }
    });
    return created;
  }

  update(id: number, patch: { title?: string | undefined; dueDate?: string | undefined; assigneeId?: number | null | undefined }, actor: Actor): void {
    if (!isManager(actor)) throw new ForbiddenError('Only managers can change checklists');
    transaction(this.db, () => {
      this.row(id);
      if (patch.assigneeId != null && !this.db.prepare('SELECT 1 FROM users WHERE id = ? AND disabled = 0').get(patch.assigneeId)) {
        throw new ConflictError('The responsible person is not an active user', 'unknown_user');
      }
      this.db
        .prepare(
          `UPDATE checklists SET title = COALESCE(?, title), due_date = COALESCE(?, due_date),
             assignee_id = CASE WHEN ? THEN ? ELSE assignee_id END, updated_at = ? WHERE id = ?`,
        )
        .run(patch.title ?? null, patch.dueDate ?? null, patch.assigneeId !== undefined ? 1 : 0, patch.assigneeId ?? null, this.now().toISOString(), id);
    });
  }

  setItem(id: number, itemId: number, patch: { done?: boolean | undefined; note?: string | undefined }, actor: Actor): ChecklistDetail {
    transaction(this.db, () => {
      this.assertCanWork(id, actor);
      const item = this.db.prepare('SELECT done FROM checklist_items WHERE id = ? AND checklist_id = ?').get(itemId, id) as { done: number } | undefined;
      if (!item) throw new NotFoundError('Checklist item not found');
      const ts = this.now().toISOString();
      if (patch.done !== undefined && patch.done !== (item.done === 1)) {
        this.db
          .prepare('UPDATE checklist_items SET done = ?, done_at = ?, done_by = ?, done_by_name = ? WHERE id = ?')
          .run(patch.done ? 1 : 0, patch.done ? ts : null, patch.done ? actor.id : null, patch.done ? actor.name : '', itemId);
      }
      if (patch.note !== undefined) this.db.prepare('UPDATE checklist_items SET note = ? WHERE id = ?').run(patch.note, itemId);
      this.db.prepare('UPDATE checklists SET updated_at = ? WHERE id = ?').run(ts, id);
    });
    return this.get(id, actor);
  }

  /** Completes a checklist. Every required item must be done; optional items left open are recorded as skipped. */
  complete(id: number, note: string, actor: Actor): ChecklistDetail {
    transaction(this.db, () => {
      this.assertCanWork(id, actor);
      const { n } = this.db
        .prepare('SELECT COUNT(*) AS n FROM checklist_items WHERE checklist_id = ? AND required = 1 AND done = 0')
        .get(id) as { n: number };
      if (n > 0) throw new ConflictError('Complete every required item first', 'required_items_open');
      const ts = this.now().toISOString();
      this.db
        .prepare(
          `UPDATE checklists SET status = 'completed', completion_note = ?, completed_at = ?, completed_by = ?, completed_by_name = ?,
             updated_at = ? WHERE id = ?`,
        )
        .run(note, ts, actor.id, actor.name, ts, id);
    });
    return this.get(id, actor);
  }

  cancel(id: number, note: string, actor: Actor): ChecklistDetail {
    if (!isManager(actor)) throw new ForbiddenError('Only managers can cancel checklists');
    transaction(this.db, () => {
      const row = this.row(id);
      if (row.status !== 'open') throw new ConflictError('The checklist is no longer open', 'not_open');
      const ts = this.now().toISOString();
      this.db
        .prepare(
          `UPDATE checklists SET status = 'cancelled', completion_note = ?, completed_at = ?, completed_by = ?, completed_by_name = ?,
             updated_at = ? WHERE id = ?`,
        )
        .run(note, ts, actor.id, actor.name, ts, id);
    });
    return this.get(id, actor);
  }

  reopen(id: number, actor: Actor): ChecklistDetail {
    if (!isManager(actor)) throw new ForbiddenError('Only managers can reopen checklists');
    transaction(this.db, () => {
      const row = this.row(id);
      if (row.status === 'open') throw new ConflictError('The checklist is already open', 'already_open');
      this.db
        .prepare(
          `UPDATE checklists SET status = 'open', completion_note = '', completed_at = NULL, completed_by = NULL, completed_by_name = '',
             updated_at = ? WHERE id = ?`,
        )
        .run(this.now().toISOString(), id);
    });
    return this.get(id, actor);
  }

  remove(id: number, actor: Actor): void {
    if (actor.role !== 'admin') throw new ForbiddenError('Only administrators can delete checklists');
    const r = this.db.prepare('DELETE FROM checklists WHERE id = ?').run(id);
    if (r.changes === 0) throw new NotFoundError('Checklist not found');
  }

  addComment(id: number, body: string, actor: Actor): Comment {
    this.visible(id, actor);
    const ts = this.now().toISOString();
    const r = this.db
      .prepare('INSERT INTO comments (checklist_id, user_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(id, actor.id, actor.name, body, ts);
    return { id: Number(r.lastInsertRowid), userId: actor.id, authorName: actor.name, body, createdAt: ts };
  }

  /** Counts of the checklists the actor can see, for the Today view and the Business Suite summary. */
  counts(actor: Actor) {
    const today = this.today();
    const scope = this.scope(actor);
    const count = (cond: string, ...p: (string | number)[]) =>
      (this.db.prepare(`SELECT COUNT(*) AS n FROM checklists k WHERE ${scope.sql} AND ${cond}`).get(...scope.params, ...p) as { n: number }).n;
    return {
      overdue: count("k.status = 'open' AND k.due_date < ?", today),
      dueToday: count("k.status = 'open' AND k.due_date = ?", today),
      open: count("k.status = 'open'"),
      completedThisWeek: count("k.status = 'completed' AND substr(k.completed_at, 1, 10) >= ?", addDays(today, -6)),
      mine: count("k.status = 'open' AND k.assignee_id = ?", actor.id),
      shared: count("k.status = 'open' AND k.assignee_id IS NULL"),
    };
  }

  private summaries(actor: Actor, cond: string, order: string, limit: number, ...p: (string | number)[]): ChecklistSummary[] {
    const scope = this.scope(actor);
    return (
      this.db.prepare(`${SUMMARY_SQL} WHERE ${scope.sql} AND ${cond} ORDER BY ${order} LIMIT ?`).all(...scope.params, ...p, limit) as unknown as Omit<
        ChecklistSummary,
        'state'
      >[]
    ).map((r) => this.withState(r));
  }

  /**
   * For the Business Suite feed and agenda: the open checklists due from `from` to `to` (dates, inclusive), by due
   * date. With `all` every one that the actor can see, by the same rule as `counts`; otherwise the actor's own and the
   * shared ones. At most `limit`.
   */
  dueBetween(actor: Actor, from: string, to: string, limit: number, all: boolean): ChecklistSummary[] {
    return this.summaries(
      actor,
      "k.status = 'open' AND k.due_date >= ? AND k.due_date <= ? AND (? OR k.assignee_id = ? OR k.assignee_id IS NULL)",
      'k.due_date, k.id',
      limit,
      from,
      to,
      all ? 1 : 0,
      actor.id,
    );
  }

  /**
   * For the Business Suite feed: the checklists the actor can see that were completed from `from` (inclusive) to
   * `to` (exclusive), both UTC timestamps, and whether they are the actor's: responsible for it, or completed it. At
   * most `limit`.
   */
  completedBetween(actor: Actor, from: string, to: string, limit: number): (ChecklistSummary & { mine: boolean })[] {
    const completedBy = this.db.prepare('SELECT completed_by AS id FROM checklists WHERE id = ?');
    return this.summaries(actor, "k.status = 'completed' AND k.completed_at >= ? AND k.completed_at < ?", 'k.completed_at, k.id', limit, from, to).map(
      (c) => ({ ...c, mine: c.assigneeId === actor.id || (completedBy.get(c.id) as { id: number | null }).id === actor.id }),
    );
  }

  /**
   * For the Business Suite notifications of the person `userId`, at most `limit` of each:
   *
   * - assigned: open checklists of the person that someone else created (by hand or as a task from another app), made
   *   from `since` (a UTC timestamp) on;
   * - due: open checklists of the person due from `dueFrom` to `today` (dates, inclusive);
   * - comments: comments by others, made from `since` on, on checklists the person is responsible for.
   */
  suiteNotifications(
    userId: number,
    range: { since: string; until: string; dueFrom: string; today: string },
    limit: number,
  ): {
    assigned: { id: number; title: string; dueDate: string; createdAt: string; createdByName: string | null }[];
    due: { id: number; title: string; dueDate: string; itemCount: number; doneCount: number }[];
    comments: { id: number; checklistId: number; title: string; authorName: string; body: string; createdAt: string }[];
  } {
    const assigned = this.db
      .prepare(
        `SELECT k.id, k.title, k.due_date AS dueDate, k.created_at AS createdAt, cb.name AS createdByName
           FROM checklists k LEFT JOIN users cb ON cb.id = k.created_by
          WHERE k.assignee_id = ? AND k.status = 'open' AND k.created_by IS NOT NULL AND k.created_by <> k.assignee_id
            AND k.created_at >= ? AND k.created_at <= ?
          ORDER BY k.created_at DESC, k.id DESC LIMIT ?`,
      )
      .all(userId, range.since, range.until, limit) as unknown as ReturnType<ChecklistService['suiteNotifications']>['assigned'];
    const due = this.db
      .prepare(
        `SELECT k.id, k.title, k.due_date AS dueDate,
                (SELECT COUNT(*) FROM checklist_items i WHERE i.checklist_id = k.id) AS itemCount,
                (SELECT COUNT(*) FROM checklist_items i WHERE i.checklist_id = k.id AND i.done = 1) AS doneCount
           FROM checklists k
          WHERE k.assignee_id = ? AND k.status = 'open' AND k.due_date >= ? AND k.due_date <= ?
          ORDER BY k.due_date DESC, k.id DESC LIMIT ?`,
      )
      .all(userId, range.dueFrom, range.today, limit) as unknown as ReturnType<ChecklistService['suiteNotifications']>['due'];
    const comments = this.db
      .prepare(
        `SELECT c.id, c.checklist_id AS checklistId, k.title, c.author_name AS authorName, c.body, c.created_at AS createdAt
           FROM comments c JOIN checklists k ON k.id = c.checklist_id
          WHERE k.assignee_id = ? AND (c.user_id IS NULL OR c.user_id <> ?) AND c.created_at >= ? AND c.created_at <= ?
          ORDER BY c.created_at DESC, c.id DESC LIMIT ?`,
      )
      .all(userId, userId, range.since, range.until, limit) as unknown as ReturnType<ChecklistService['suiteNotifications']>['comments'];
    return { assigned, due, comments };
  }

  dashboard(actor: Actor) {
    const today = this.today();
    const scope = this.scope(actor);
    const { overdue, dueToday, open, completedThisWeek } = this.counts(actor);
    const summaries = (cond: string, order: string, limit: number, ...p: (string | number)[]) =>
      (this.db.prepare(`${SUMMARY_SQL} WHERE ${scope.sql} AND ${cond} ORDER BY ${order} LIMIT ?`).all(...scope.params, ...p, limit) as unknown as Omit<
        ChecklistSummary,
        'state'
      >[]).map((r) => this.withState(r));
    return {
      today,
      counts: { overdue, dueToday, open, completedThisWeek },
      mine: summaries("k.status = 'open' AND k.assignee_id = ? AND k.due_date <= ?", 'k.due_date, k.id', 20, actor.id, addDays(today, 7)),
      shared: summaries("k.status = 'open' AND k.assignee_id IS NULL AND k.due_date <= ?", 'k.due_date, k.id', 20, addDays(today, 7)),
      overdue: summaries("k.status = 'open' AND k.due_date < ?", 'k.due_date, k.id', 10, today),
      recentlyCompleted: summaries("k.status = 'completed'", 'k.completed_at DESC', 6),
      upcoming: this.schedules.upcoming(7),
    };
  }
}
