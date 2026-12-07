// The person's day in this app for the JSP Business Suite dashboard's "Today" feed (integration contract version 1).
import type { SessionUser } from '../auth/sessions.ts';
import { fill, type Lang } from '../export/labels.ts';
import type { AppContext } from '../http.ts';
import { addDays, formatInZone, startOfDayInZone } from './dates.ts';
import type { ChecklistSummary } from './checklists.ts';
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

const labels: Record<Lang, Record<'due' | 'completed' | 'mine' | 'shared' | 'progress' | 'completedBy', string>> = {
  en: {
    due: 'Checklist due: {title}',
    completed: 'Checklist completed: {title}',
    mine: 'Your checklist',
    shared: 'Shared with the team',
    progress: '{done} of {total} items done',
    completedBy: 'Completed by {name}',
  },
  fi: {
    due: 'Tarkistuslista erääntyy: {title}',
    completed: 'Tarkistuslista valmis: {title}',
    mine: 'Oma tarkistuslista',
    shared: 'Tiimin yhteinen',
    progress: '{done}/{total} kohtaa tehty',
    completedBy: 'Kuittaaja: {name}',
  },
};

/** Plain text of at most `max` characters, cut with an ellipsis. */
export const clip = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/**
 * The person's checklists on the day, with the same visibility as the app's own pages:
 *
 * - agenda: open checklists due on the date that are the person's own or shared with the team (warning, all day);
 * - activity: checklists the person can see (managers and admins: all, employees: their own and shared ones) that
 *   were completed during the day, up to now, with who completed them (good).
 */
export function suiteFeedItems(ctx: AppContext, user: SessionUser, lang: Lang, publicUrl: string, day: FeedDay): FeedItem[] {
  // Like the Today view: scheduled checklists that are due are created first.
  ctx.checklists.generateDue();
  const l = labels[lang];
  const start = startOfDayInZone(day.date, day.tz);
  const end = Math.min(startOfDayInZone(addDays(day.date, 1), day.tz), ctx.now().getTime() + 1);
  const url = (c: ChecklistSummary) => `${publicUrl}/checklists/${c.id}`;
  const { due, completed } = ctx.checklists.feed(user, day.date, new Date(start).toISOString(), new Date(Math.max(start, end)).toISOString(), MAX_FEED_ITEMS);

  const ranked: { at: number; rank: number; item: FeedItem }[] = [];
  for (const c of due) {
    const progress = c.itemCount > 0 ? `, ${fill(l.progress, { done: c.doneCount, total: c.itemCount })}` : '';
    ranked.push({
      at: start,
      rank: c.assigneeId === null ? 1 : 0,
      item: {
        id: `checklist:${c.id}:due`,
        kind: 'agenda',
        time: formatInZone(start, day.tz),
        allDay: true,
        title: clip(fill(l.due, { title: c.title }), 160),
        detail: clip(`${c.assigneeId === null ? l.shared : l.mine}${progress}`, 200),
        tone: 'warning',
        url: url(c),
      },
    });
  }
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
        url: url(c),
      },
    });
  }
  return ranked
    .sort((a, b) => a.at - b.at || a.rank - b.rank)
    .slice(0, MAX_FEED_ITEMS)
    .map((r) => r.item);
}
