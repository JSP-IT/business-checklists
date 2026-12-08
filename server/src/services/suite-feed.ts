// The person's day in this app for the JSP-IT Business Suite dashboard's "Today" feed, and their agenda of a range of
// days for the suite's calendars (integration contract version 1).
import type { SessionUser } from '../auth/sessions.ts';
import { fill, type Lang } from '../export/labels.ts';
import type { AppContext } from '../http.ts';
import { addDays, dateInZone, formatInZone, startOfDayInZone } from './dates.ts';
import type { Tone } from './suite-summary.ts';

/** At most this many items in an answer. */
export const MAX_FEED_ITEMS = 50;

export interface FeedItem {
  id: string;
  kind: 'agenda' | 'activity';
  time: string;
  allDay: boolean;
  end?: string;
  title: string;
  detail?: string;
  tone: Tone;
  url: string;
}

/** The day of the feed: a calendar date and the IANA time zone that defines it. */
export interface FeedDay {
  date: string;
  tz: string;
}

/** The days of the agenda: from and to (YYYY-MM-DD, inclusive) and the IANA time zone that defines them. */
export interface AgendaRange {
  from: string;
  to: string;
  tz: string;
}

/** At most this many items in an agenda answer, and at most this many days in its range. */
export const MAX_AGENDA_ITEMS = 500;
export const MAX_AGENDA_DAYS = 92;

type LabelKey = 'due' | 'completed' | 'mine' | 'shared' | 'progress' | 'recurring' | 'completedBy';

const labels: Record<Lang, Record<LabelKey, string>> = {
  en: {
    due: 'Checklist due: {title}',
    completed: 'Checklist completed: {title}',
    mine: 'Your checklist',
    shared: 'Shared with the team',
    progress: '{done} of {total} items done',
    recurring: 'recurring, {total} items',
    completedBy: 'Completed by {name}',
  },
  fi: {
    due: 'Tarkistuslista erääntyy: {title}',
    completed: 'Tarkistuslista valmis: {title}',
    mine: 'Oma tarkistuslista',
    shared: 'Yhteinen tarkistuslista',
    progress: '{done}/{total} kohtaa tehty',
    recurring: 'toistuva, {total} kohtaa',
    completedBy: 'Kuittasi {name}',
  },
};

/** Plain text of at most `max` characters, cut with an ellipsis. */
export const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/** An item with its instant and its place among items of the same instant (own before shared before activity). */
export interface RankedItem {
  at: number;
  rank: number;
  item: FeedItem;
}

/**
 * Id of a checklist that is due: a checklist of a schedule is named by its schedule and occurrence, so the agenda
 * item keeps its id when the schedule creates the checklist on its day; other checklists by their own id.
 */
const dueId = (c: { id: number; scheduleId: number | null; occurrenceDate: string | null }) =>
  c.scheduleId !== null && c.occurrenceDate ? `schedule:${c.scheduleId}:${c.occurrenceDate}` : `checklist:${c.id}:due`;

/**
 * The agenda of the days from `from` to `to` (inclusive) in `range.tz`: the person's own and shared open checklists
 * due on each day, and the checklists their schedules will create after today and that will be due on the day. All
 * are all-day items at the start of their day: danger when overdue, warning when due today and neutral later. Both
 * the feed (one day) and the agenda endpoint (up to 92 days) use this, so the same thing has the same id in both.
 * Scheduled checklists that are due have to be created first (ChecklistService.generateDue).
 */
export function agendaItems(ctx: AppContext, user: SessionUser, lang: Lang, publicUrl: string, range: AgendaRange, limit: number): RankedItem[] {
  const l = labels[lang];
  const today = dateInZone(ctx.now().getTime(), range.tz);
  const tone = (dueDate: string): Tone => (dueDate < today ? 'danger' : dueDate === today ? 'warning' : 'neutral');
  const dayStart = new Map<string, number>();
  const startOf = (date: string) => {
    let ms = dayStart.get(date);
    if (ms === undefined) dayStart.set(date, (ms = startOfDayInZone(date, range.tz)));
    return ms;
  };
  const out: RankedItem[] = [];
  for (const c of ctx.checklists.dueBetween(user, range.from, range.to, limit)) {
    const at = startOf(c.dueDate);
    const progress = c.itemCount > 0 ? `, ${fill(l.progress, { done: c.doneCount, total: c.itemCount })}` : '';
    out.push({
      at,
      rank: c.assigneeId === null ? 1 : 0,
      item: {
        id: dueId(c),
        kind: 'agenda',
        time: formatInZone(at, range.tz),
        allDay: true,
        title: clip(fill(l.due, { title: c.title }), 160),
        detail: clip(`${c.assigneeId === null ? l.shared : l.mine}${progress}`, 200),
        tone: tone(c.dueDate),
        url: `${publicUrl}/checklists/${c.id}`,
      },
    });
  }
  for (const p of ctx.schedules.projected(user.id, range.from, range.to)) {
    const at = startOf(p.dueDate);
    out.push({
      at,
      rank: p.shared ? 1 : 0,
      item: {
        id: dueId({ id: 0, scheduleId: p.scheduleId, occurrenceDate: p.occurrenceDate }),
        kind: 'agenda',
        time: formatInZone(at, range.tz),
        allDay: true,
        title: clip(fill(l.due, { title: p.title }), 160),
        detail: clip(`${p.shared ? l.shared : l.mine}, ${fill(l.recurring, { total: p.itemCount })}`, 200),
        tone: tone(p.dueDate),
        url: `${publicUrl}/templates/${p.templateId}`,
      },
    });
  }
  return out;
}

/**
 * The person's checklists on the day, with the same visibility as the app's own pages:
 *
 * - agenda: open checklists due on the date that are the person's own or shared with the team, and those that the
 *   schedules will create (see agendaItems);
 * - activity: checklists the person can see (managers and admins: all, employees: their own and shared ones) that
 *   were completed during the day, up to now, with who completed them (good).
 */
export function suiteFeedItems(ctx: AppContext, user: SessionUser, lang: Lang, publicUrl: string, day: FeedDay): FeedItem[] {
  // Like the Today view: scheduled checklists that are due are created first.
  ctx.checklists.generateDue();
  const l = labels[lang];
  const start = startOfDayInZone(day.date, day.tz);
  const end = Math.min(startOfDayInZone(addDays(day.date, 1), day.tz), ctx.now().getTime() + 1);
  const ranked = agendaItems(ctx, user, lang, publicUrl, { from: day.date, to: day.date, tz: day.tz }, MAX_FEED_ITEMS);
  const completed = ctx.checklists.completedBetween(user, new Date(start).toISOString(), new Date(Math.max(start, end)).toISOString(), MAX_FEED_ITEMS);
  for (const c of completed) {
    const at = Date.parse(c.completedAt!);
    ranked.push({
      at,
      rank: 2,
      item: {
        id: `checklist:${c.id}:completed`,
        kind: 'activity',
        time: formatInZone(at, day.tz),
        allDay: false,
        title: clip(fill(l.completed, { title: c.title }), 160),
        ...(c.completedByName ? { detail: clip(fill(l.completedBy, { name: c.completedByName }), 200) } : {}),
        tone: 'good',
        url: `${publicUrl}/checklists/${c.id}`,
      },
    });
  }
  return ranked
    .sort((a, b) => a.at - b.at || a.rank - b.rank)
    .slice(0, MAX_FEED_ITEMS)
    .map((r) => r.item);
}

/**
 * The person's agenda for the JSP-IT Business Suite calendar: every day from `range.from` to `range.to`, as in the feed's
 * agenda, with recurring checklists expanded. At most 500 items, sorted by time and then id.
 */
export function suiteAgendaItems(ctx: AppContext, user: SessionUser, lang: Lang, publicUrl: string, range: AgendaRange): FeedItem[] {
  ctx.checklists.generateDue();
  // Every open checklist of the range is read (at most a safe ceiling), so the 500 kept are the first by time and id.
  return agendaItems(ctx, user, lang, publicUrl, range, MAX_AGENDA_ITEMS * 10)
    .sort((a, b) => a.at - b.at || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0))
    .slice(0, MAX_AGENDA_ITEMS)
    .map((r) => r.item);
}
