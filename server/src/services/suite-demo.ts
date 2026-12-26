// Demo data for JSP-IT Business Suite (GET, POST and DELETE /api/suite/demo): the checklists of a small Finnish café
// company, added for an administrator who wants to try the app and removed again without touching real data.
//
// Every row the demo creates has demo = 1 (migration 003). Checklists that a demo schedule creates later inherit the
// mark from their schedule (ChecklistService.create). Removing the demo data deletes exactly the marked rows; the
// database's foreign keys then detach real rows that referred to them, as when such a row is deleted in the app.
import { NO_PASSWORD } from '../auth/password.ts';
import type { SessionUser } from '../auth/sessions.ts';
import { transaction, type Db } from '../db/database.ts';
import type { Lang } from '../export/labels.ts';
import type { AppContext } from '../http.ts';
import { CATEGORIES, TEMPLATES, type ItemDef, type TemplateDef, type Text } from '../seed.ts';
import { ruleOf, type Actor, type ScheduleInput, type TemplateItemInput } from './checklists.ts';
import { addDays, dateInZone, daysInMonth, instantInZone, parts, startOfDayInZone } from './dates.ts';
import { occursOn } from './recurrence.ts';

/** Tables that can hold demo rows, children before their parents (the order of removal). */
const DEMO_TABLES = [
  'comments',
  'checklist_items',
  'checklists',
  'schedules',
  'template_items',
  'template_versions',
  'templates',
  'categories',
  'settings',
  'users',
] as const;

/** Tables whose new rows (by id) are marked after the demo data is built. */
const ID_TABLES = DEMO_TABLES.filter((t) => t !== 'settings');

export interface DemoStatus {
  present: boolean;
  /** Demo records stored now, in every table. */
  items: number;
}

/** Fictitious demo people. Their addresses use the reserved .invalid domain, which no provider can verify. */
const PEOPLE = [
  { name: 'Maija Virtanen', local: 'maija.virtanen', role: 'manager' },
  { name: 'Juha Nieminen', local: 'juha.nieminen', role: 'employee' },
  { name: 'Sanna Koivisto', local: 'sanna.koivisto', role: 'employee' },
  { name: 'Pekka Heinonen', local: 'pekka.heinonen', role: 'employee' },
] as const;
export const DEMO_EMAIL_DOMAIN = 'demo.invalid';

const ORGANIZATION: Text = ['Example Ltd', 'Esimerkki Oy'];

/** Two templates of the demo besides the sample data's seven. */
const EXTRA_TEMPLATES: TemplateDef[] = [
  {
    key: 'stock',
    category: 3,
    title: ['Monthly stock count', 'Kuukauden varastoinventaario'],
    description: ['On the last day of the month, after closing.', 'Kuukauden viimeisenä päivänä sulkemisen jälkeen.'],
    items: [
      [['Count the dry storage, fridges and freezer', 'Laske kuivavarasto, kylmiöt ja pakastin']],
      [['Compare the counts with the till system', 'Vertaa määriä kassajärjestelmän saldoihin'], ['Note differences over 5 % in the item note.', 'Kirjaa yli 5 %:n erot tehtävän huomioon.']],
      [['Record waste and expired products', 'Kirjaa hävikki ja vanhentuneet tuotteet']],
      [['Send the stock value to the accountant', 'Lähetä varaston arvo tilitoimistoon']],
    ],
  },
  {
    key: 'induction',
    category: 4,
    title: ['New employee induction', 'Uuden työntekijän perehdytys'],
    description: ['During the first two weeks of a new employee.', 'Uuden työntekijän kahden ensimmäisen viikon aikana.'],
    items: [
      [['Employment contract and tax card received', 'Työsopimus ja verokortti vastaanotettu']],
      [['Keys, alarm code and staff locker handed over', 'Avaimet, hälytyskoodi ja kaappi luovutettu']],
      [['Hygiene passport checked', 'Hygieniapassi tarkistettu']],
      [['Fire safety and first aid walk-through', 'Paloturvallisuus- ja ensiapuperehdytys']],
      [['Till and payment terminal training', 'Kassan ja maksupäätteen koulutus']],
      [['Shifts of the first weeks agreed', 'Ensimmäisten viikkojen työvuorot sovittu'], undefined, false],
    ],
  },
];

/**
 * Tasks that two other apps say in their example data they sent here yesterday: Contract Reminder the notice deadline
 * of the office lease, Document Expiry Tracker the renewal of an expired inspection. Titles, texts and dates are what
 * those apps would send. Each is the only example checklist from its app, which is how demoRecords finds it.
 */
const TASKS: { record: string; app: string; sent: string; title: Text; source: Text; due: (sent: string) => string; detail: (lang: Lang, sent: string) => string }[] = [
  {
    record: 'task-contract-deadline',
    app: 'contract-reminder',
    sent: '13:40',
    title: ['Decide on giving notice: Office lease', 'Päätä irtisanomisesta: Toimitilan vuokrasopimus'],
    source: ['Office lease', 'Toimitilan vuokrasopimus'],
    due: noticeDeadline,
    detail: (lang, sent) =>
      lang === 'fi'
        ? `Irtisanomisen määräaika: ${dateText(noticeDeadline(sent), lang)}. Viimeinen päivä irtisanoa sopimus, jotta se ei uusiudu.\n\nKumppani: Esimerkkikiinteistöt Oy\n\nViite: VS-2021-004`
        : `Notice deadline: ${dateText(noticeDeadline(sent), lang)}. Last day to give notice so that the contract does not renew.\n\nPartner: Example Properties Ltd\n\nReference: VS-2021-004`,
  },
  {
    record: 'task-document-renewal',
    app: 'document-expiry-tracker',
    sent: '14:10',
    title: ['Renew Lifting platform inspection', 'Uusittava: Henkilönostimen tarkastus'],
    source: ['Lifting platform inspection', 'Henkilönostimen tarkastus'],
    // The inspection expired two days before the task was sent, and such a task is due on the day it is sent.
    due: (sent) => sent,
    detail: (lang, sent) =>
      lang === 'fi'
        ? `Vanhentui ${dateText(addDays(sent, -2), lang)}.\nNumero tai tunniste: INSP-1177\nKoskee: Henkilönostin\nMyöntäjä: Tarkastuslaitos\nKun uusiminen on tehty, kirjaa uusi päättymispäivä Document Expiry Trackeriin.`
        : `Expired on ${dateText(addDays(sent, -2), lang)}.\nNumber or identifier: INSP-1177\nConcerns: Lifting platform\nIssued by: Inspection company\nWhen the renewal is done, record the new expiry date in Document Expiry Tracker.`,
  },
];

/** The date `months` later, or the last day of a shorter month. */
function addMonths(date: string, months: number): string {
  const { year, month, day } = parts(date);
  const n = year * 12 + month - 1 + months;
  const [y, m] = [Math.floor(n / 12), (n % 12) + 1];
  return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(day, daysInMonth(y, m))).padStart(2, '0')}`;
}

/** Contract Reminder's example lease ends in three months and ten days from today, with a notice period of three months. */
function noticeDeadline(sent: string): string {
  return addMonths(addDays(addMonths(addDays(sent, 1), 3), 10), -3);
}

/** The date as those apps write it: 7.12.2026, or 7 Dec 2026. */
function dateText(date: string, lang: Lang): string {
  const { year, month, day } = parts(date);
  return lang === 'fi' ? `${day}.${month}.${year}` : `${day} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][month - 1]} ${year}`;
}

const count = (db: Db, sql: string, ...p: (string | number)[]) => (db.prepare(sql).get(...p) as { n: number }).n;

export function demoStatus(db: Db): DemoStatus {
  const items = DEMO_TABLES.reduce((n, t) => n + count(db, `SELECT COUNT(*) AS n FROM ${t} WHERE demo = 1`), 0);
  return { present: items > 0, items };
}

/**
 * The addresses of the example checklists that other apps' example data refers to, by the suite's keys, so that the
 * suite can give them the links. Empty when the app's own address is not known or the checklists are gone.
 */
export function demoRecords(db: Db, publicUrl: string | null): Record<string, string> {
  const records: Record<string, string> = {};
  if (!publicUrl) return records;
  const find = db.prepare('SELECT id FROM checklists WHERE demo = 1 AND source_app = ? ORDER BY id LIMIT 1');
  for (const { record, app } of TASKS) {
    const row = find.get(app) as { id: number } | undefined;
    if (row) records[record] = `${publicUrl}/checklists/${row.id}`;
  }
  return records;
}

/**
 * Removes every demo row and nothing else. Real rows that refer to a demo row are kept and detached by the foreign
 * keys, as when the row is deleted in the app: a real checklist of a demo template or schedule keeps its own copy
 * of the items, a real template in a demo category becomes uncategorized, and a real checklist or schedule whose
 * responsible person was a demo user becomes shared. Comments and template versions belong to their checklist or
 * template and go with it. A setting the demo filled in is empty again.
 */
export function removeDemo(db: Db): DemoStatus {
  transaction(db, () => {
    for (const t of DEMO_TABLES) db.prepare(`DELETE FROM ${t} WHERE demo = 1`).run();
  });
  return demoStatus(db);
}

/**
 * Replaces the demo data with a fresh set, dated relative to today in `tz`, in one transaction. The caller (an
 * administrator, already linked to a local user) gets their own share of the checklists.
 */
export function addDemo(ctx: AppContext, caller: SessionUser, lang: Lang, tz: string): DemoStatus {
  const db = ctx.db;
  // Real scheduled checklists that are due are created first, so that none of them is created inside the demo.
  ctx.checklists.generateDue();
  transaction(db, () => {
    removeDemo(db);
    // Inside this transaction nothing else writes, and rows get ids above the current largest: every row with a
    // larger id afterwards was created by the demo.
    const before = Object.fromEntries(ID_TABLES.map((t) => [t, count(db, `SELECT COALESCE(MAX(id), 0) AS n FROM ${t}`)]));
    build(ctx, caller, lang, tz);
    for (const t of ID_TABLES) db.prepare(`UPDATE ${t} SET demo = 1 WHERE id > ?`).run(before[t]!);
  });
  return demoStatus(db);
}

function build(ctx: AppContext, caller: SessionUser, lang: Lang, tz: string): void {
  const db = ctx.db;
  const L = (t: Text) => (lang === 'fi' ? t[1] : t[0]);
  const nowMs = ctx.now().getTime();
  const nowIso = new Date(nowMs).toISOString();
  const today = dateInZone(nowMs, tz);
  const day = (offset: number) => addDays(today, offset);
  /** A wall-clock time on a date in tz, as stored (UTC), never later than now. */
  const at = (date: string, hhmm: string) => {
    const iso = new Date(instantInZone(date, hhmm, tz)).toISOString();
    return iso < nowIso ? iso : nowIso;
  };
  // "Earlier today": 07:05 when that has passed, otherwise halfway between midnight and now.
  const dayStart = startOfDayInZone(today, tz);
  const morning = instantInZone(today, '07:05', tz);
  const earlierToday = morning <= nowMs ? morning : dayStart + Math.floor((nowMs - dayStart) / 2);
  const todayAt = (minutesBefore: number) => new Date(Math.max(dayStart, earlierToday - minutesBefore * 60_000)).toISOString();

  // People: the administrator and four demo users who cannot sign in.
  const me: Actor = { id: caller.id, name: caller.name, role: caller.role };
  const created = at(day(-60), '09:00');
  const people = PEOPLE.map((p): Actor => {
    let email = `${p.local}@${DEMO_EMAIL_DOMAIN}`;
    for (let n = 2; db.prepare('SELECT 1 FROM users WHERE email = ?').get(email); n += 1) email = `${p.local}.${n}@${DEMO_EMAIL_DOMAIN}`;
    const r = db
      .prepare('INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at, oidc_subject) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)')
      .run(email, p.name, NO_PASSWORD, p.role, lang, created, created);
    return { id: Number(r.lastInsertRowid), name: p.name, role: p.role };
  });
  const [maija, juha, sanna, pekka] = people as [Actor, Actor, Actor, Actor];

  // The company name, only when it has not been set.
  const org = db.prepare("SELECT value FROM settings WHERE key = 'organizationName'").get() as { value: string } | undefined;
  if (!org?.value) {
    db.prepare("INSERT OR REPLACE INTO settings (key, value, demo) VALUES ('organizationName', ?, 1)").run(L(ORGANIZATION));
  }

  // Categories: an existing one with the same name is used as it is.
  const categoryIds = CATEGORIES.map((c) => {
    const existing = db.prepare('SELECT id FROM categories WHERE name = ?').get(L(c.name)) as { id: number } | undefined;
    return existing?.id ?? ctx.categories.save({ name: L(c.name), color: c.color }).id;
  });

  const items = (defs: ItemDef[]): TemplateItemInput[] =>
    defs.map(([title, instructions, required]) => ({ title: L(title), instructions: instructions ? L(instructions) : '', required: required ?? true }));
  const templateIds: Record<string, number> = {};
  for (const t of [...TEMPLATES, ...EXTRA_TEMPLATES]) {
    templateIds[t.key] = ctx.templates.create({ title: L(t.title), description: L(t.description), categoryId: categoryIds[t.category]!, items: items(t.items) }, maija);
  }
  const tpl = (key: string) => templateIds[key]!;
  db.prepare('UPDATE templates SET created_at = ?, updated_at = ? WHERE id >= ?').run(created, created, tpl('opening'));
  db.prepare('UPDATE template_versions SET created_at = ? WHERE template_id >= ?').run(created, tpl('opening'));

  // Schedules. The café is open every day.
  const rule = (r: Partial<ScheduleInput> & Pick<ScheduleInput, 'frequency'>): ScheduleInput => ({
    interval: 1,
    weekdays: [],
    monthDay: null,
    month: null,
    startDate: day(-60),
    endDate: null,
    dueOffsetDays: 0,
    assigneeId: null,
    active: true,
    ...r,
  });
  const year = Number(today.slice(0, 4));
  const schedules = [
    { key: 'opening', input: rule({ frequency: 'weekly', weekdays: [1, 2, 3, 4, 5, 6, 7], assigneeId: sanna.id }) },
    { key: 'closing', input: rule({ frequency: 'weekly', weekdays: [1, 2, 3, 4, 5, 6, 7] }) },
    { key: 'office', input: rule({ frequency: 'weekly', weekdays: [5], dueOffsetDays: 2, assigneeId: me.id }) },
    { key: 'quality', input: rule({ frequency: 'weekly', weekdays: [3], dueOffsetDays: 1, assigneeId: maija.id }) },
    { key: 'admin', input: rule({ frequency: 'monthly', monthDay: 1, dueOffsetDays: 7, assigneeId: me.id }) },
    { key: 'stock', input: rule({ frequency: 'monthly', monthDay: 31, dueOffsetDays: 3, assigneeId: juha.id }) },
    { key: 'safety', input: rule({ frequency: 'monthly', interval: 3, monthDay: 15, startDate: `${year - 1}-01-15`, dueOffsetDays: 14, assigneeId: maija.id }) },
    { key: 'annual', input: rule({ frequency: 'yearly', month: 2, monthDay: 1, startDate: `${year - 1}-02-01`, dueOffsetDays: 30, assigneeId: me.id }) },
  ].map((s) => ({ ...s, schedule: ctx.schedules.save(tpl(s.key), s.input) }));
  // The demo creates the checklists up to today itself.
  for (const s of schedules) db.prepare('UPDATE schedules SET last_generated_on = ?, created_at = ?, updated_at = ? WHERE id = ?').run(today, created, created, s.schedule.id);

  const start = (templateKey: string, opts: { dueDate: string; assignee: Actor | null; title?: string; scheduleId?: number; occurrenceDate?: string }, createdAt: string, by: Actor | null) => {
    const id = ctx.checklists.create(
      tpl(templateKey),
      {
        dueDate: opts.dueDate,
        assigneeId: opts.assignee?.id ?? null,
        ...(opts.title ? { title: opts.title } : {}),
        ...(opts.scheduleId ? { scheduleId: opts.scheduleId, occurrenceDate: opts.occurrenceDate! } : {}),
      },
      by,
    )!;
    db.prepare('UPDATE checklists SET created_at = ?, updated_at = ? WHERE id = ?').run(createdAt, createdAt, id);
    return id;
  };
  /** Ticks the first `n` items (all by default), each `step` minutes after the previous, ending at `end`. */
  const tick = (checklistId: number, by: Actor, end: string, n?: number, step = 4) => {
    const rows = db.prepare('SELECT id FROM checklist_items WHERE checklist_id = ? ORDER BY position').all(checklistId) as { id: number }[];
    const done = rows.slice(0, n ?? rows.length);
    done.forEach((r, i) => {
      const time = new Date(Date.parse(end) - (done.length - 1 - i) * step * 60_000).toISOString();
      db.prepare('UPDATE checklist_items SET done = 1, done_at = ?, done_by = ?, done_by_name = ? WHERE id = ?').run(time, by.id, by.name, r.id);
    });
    db.prepare('UPDATE checklists SET updated_at = ? WHERE id = ?').run(end, checklistId);
  };
  const complete = (checklistId: number, by: Actor, at: string, note = '') => {
    tick(checklistId, by, at);
    db.prepare(
      `UPDATE checklists SET status = 'completed', completion_note = ?, completed_at = ?, completed_by = ?, completed_by_name = ?, updated_at = ?
        WHERE id = ?`,
    ).run(note, at, by.id, by.name, at, checklistId);
  };
  const comment = (checklistId: number, by: Actor, body: Text, at: string) =>
    db.prepare('INSERT INTO comments (checklist_id, user_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?)').run(checklistId, by.id, by.name, L(body), at);

  // The scheduled checklists of the past week and today, mostly done on time.
  const qualityNote: Text = ['All fine. Cinnamon buns slightly light on filling, told the baker.', 'Kaikki kunnossa. Korvapuustien kanelitäyte hieman niukka, kerrottu leipojalle.'];
  for (let offset = -7; offset <= 0; offset += 1) {
    const date = day(offset);
    for (const s of schedules) {
      if (!occursOn(ruleOf(s.schedule), date)) continue;
      const assignee = s.input.assigneeId === null ? null : (people.find((p) => p.id === s.input.assigneeId) ?? me);
      const dueDate = addDays(date, s.input.dueOffsetDays);
      const id = start(s.key, { dueDate, assignee, scheduleId: s.schedule.id, occurrenceDate: date }, at(date, '05:00'), null);
      const worker = assignee ?? (offset % 2 === 0 ? juha : pekka);
      if (s.key === 'opening' && offset === 0) {
        // This morning's opening: done earlier today, the feed's activity.
        complete(id, sanna, todayAt(0));
        comment(id, sanna, ['The coffee grinder burrs are getting dull, should we order new ones?', 'Kahvimyllyn terät alkavat olla tylsät, pitäisikö tilata uudet?'], todayAt(0));
      } else if (s.key === 'closing' && offset === -1) {
        // Last night's closing was left unfinished: it is overdue.
        tick(id, worker, at(date, '21:20'), 3);
        comment(id, maija, ['The till was not closed last night. Juha, can you finish this in the morning?', 'Kassaa ei suljettu eilen illalla. Juha, voitko hoitaa tämän aamulla loppuun?'], at(date, '22:10'));
      } else if (dueDate < today) {
        const time = s.key === 'opening' ? '06:55' : s.key === 'closing' ? '21:35' : '13:30';
        complete(id, worker, at(date, time), s.key === 'quality' ? L(qualityNote) : '');
      } else if (offset < 0) {
        // Started but not due yet.
        tick(id, worker, at(date, '14:10'), 2);
      }
    }
  }

  // Checklists started by hand.
  const inspection = start('safety', { dueDate: today, assignee: me }, at(day(-3), '10:00'), maija);
  tick(inspection, me, todayAt(10), 2, 6);
  const stock = start('stock', { dueDate: day(-2), assignee: me, title: L(['Stock count before the price change', 'Inventaario ennen hinnanmuutosta']) }, at(day(-6), '09:30'), maija);
  tick(stock, me, at(day(-3), '15:10'), 1);
  start('annual', { dueDate: day(4), assignee: me }, at(day(-2), '11:00'), maija);
  const induction = start('induction', { dueDate: day(12), assignee: maija, title: L(['Café induction: Pekka Heinonen', 'Kahvilan perehdytys: Pekka Heinonen']) }, at(day(-2), '13:00'), maija);
  tick(induction, maija, at(day(-1), '14:00'), 1);
  comment(induction, maija, ['Keys and the staff locker are ordered.', 'Avaimet ja henkilökunnan kaappi on tilattu.'], at(day(-1), '14:05'));
  comment(induction, pekka, ['Thanks! I will bring my hygiene passport to my next shift.', 'Kiitos! Tuon hygieniapassin seuraavaan vuoroon.'], at(day(-1), '16:40'));
  start('admin', { dueDate: day(40), assignee: me, title: L(['Quarterly VAT return and review', 'Neljännesvuoden ALV-ilmoitus ja katsaus']) }, at(day(-1), '08:30'), maija);

  // Tasks from other apps, sent yesterday by the administrator. Without a link: the suite gives none to this app.
  for (const task of TASKS) {
    const sent = day(-1);
    const id = ctx.checklists.createTask(
      { title: L(task.title), detail: task.detail(lang, sent), dueDate: task.due(sent), assigneeId: me.id, source: { app: task.app, title: L(task.source), url: '' }, key: null },
      me,
    );
    const createdAt = at(sent, task.sent);
    db.prepare('UPDATE checklists SET created_at = ?, updated_at = ? WHERE id = ?').run(createdAt, createdAt, id);
  }
}
