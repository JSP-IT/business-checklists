// The person's notifications for the JSP-IT Business Suite dashboard's bell and notification panel (integration
// contract version 1, "Notifications endpoint"). Only what the person must do or know, from data the app keeps.
import type { SessionUser } from '../auth/sessions.ts';
import { fill, formatDate, type Lang } from '../export/labels.ts';
import type { AppContext } from '../http.ts';
import { addDays, formatInZone, localDate, serverTimeZone, startOfDayInZone } from './dates.ts';
import { clip } from './suite-feed.ts';

/** At most this many notifications in an answer, the newest. */
export const MAX_NOTIFICATIONS = 100;
/** Without `since`: this many days back. */
export const NOTIFICATION_DAYS = 30;

export type NotificationKind = 'checklist_assigned' | 'checklist_due_today' | 'checklist_overdue' | 'comment_on_your_checklist';

export interface NotificationItem {
  id: string;
  kind: NotificationKind;
  severity: 'info' | 'warning' | 'danger';
  title: string;
  detail?: string;
  time: string;
  url: string;
}

const KINDS: NotificationKind[] = ['checklist_assigned', 'checklist_due_today', 'checklist_overdue', 'comment_on_your_checklist'];

const ID_PATTERN = /^[a-z0-9_.:-]{1,80}$/;

type TextKey = 'assigned' | 'assignedBy' | 'assignedDue' | 'dueToday' | 'overdue' | 'progress' | 'comment' | 'commentBy';

const labels: Record<Lang, Record<NotificationKind | TextKey, string>> = {
  en: {
    checklist_assigned: 'Checklists given to you by someone else',
    checklist_due_today: 'Your checklists due today',
    checklist_overdue: 'Your overdue checklists',
    comment_on_your_checklist: 'Comments by others on your checklists',
    assigned: 'Checklist given to you: {title}',
    assignedBy: 'From {name}, due {date}',
    assignedDue: 'Due {date}',
    dueToday: 'Checklist due today: {title}',
    overdue: 'Checklist overdue, was due {date}: {title}',
    progress: '{done} of {total} items done',
    comment: 'New comment on your checklist: {title}',
    commentBy: '{name}: {body}',
  },
  fi: {
    checklist_assigned: 'Muiden sinulle antamat tarkistuslistat',
    checklist_due_today: 'Omat tänään erääntyvät tarkistuslistat',
    checklist_overdue: 'Omat myöhässä olevat tarkistuslistat',
    comment_on_your_checklist: 'Muiden kommentit omiin tarkistuslistoihisi',
    assigned: 'Sinulle annettiin tarkistuslista: {title}',
    assignedBy: 'Antoi {name}, määräpäivä {date}',
    assignedDue: 'Määräpäivä {date}',
    dueToday: 'Tarkistuslista erääntyy tänään: {title}',
    overdue: 'Tarkistuslista myöhässä, määräpäivä {date}: {title}',
    progress: '{done}/{total} kohtaa tehty',
    comment: 'Uusi kommentti omaan tarkistuslistaasi: {title}',
    commentBy: '{name}: {body}',
  },
};

/** Every role can be responsible for a checklist, so everyone gets every kind. */
export function notificationKinds(lang: Lang): { id: NotificationKind; label: string }[] {
  return KINDS.map((id) => ({ id, label: labels[lang][id] }));
}

/** Text on one line: line breaks and tabs of a comment become spaces. */
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * The person's notifications from `since` (epoch milliseconds) to now, newest first, at most MAX_NOTIFICATIONS:
 *
 * - `checklist_assigned:<id>` (info): someone else gave the person an open checklist, by hand or as a task from another
 *   app, at the time it was made (checklists of a schedule are left out: the person sees them when they are due);
 * - `checklist_due_today:<id>` (warning): the person's open checklist is due today, from the start of the day in the
 *   app's time zone;
 * - `checklist_overdue:<id>` (danger): the person's open checklist is past its due date, from the start of the day
 *   after the due date;
 * - `comment_on_your_checklist:<comment id>` (info): someone else commented on a checklist the person is
 *   responsible for, at the time of the comment.
 *
 * A changed due date gives the item a later time, so it is new again. Shared checklists (no responsible person) are
 * not anyone's own, so they give no notifications.
 */
export function suiteNotifications(ctx: AppContext, user: SessionUser, lang: Lang, publicUrl: string, since: number): NotificationItem[] {
  // Like the Today view: scheduled checklists that are due are created first.
  ctx.checklists.generateDue();
  const l = labels[lang];
  const tz = serverTimeZone();
  const now = ctx.now().getTime();
  const today = ctx.today();
  const { assigned, due, comments } = ctx.checklists.suiteNotifications(
    user.id,
    // An overdue checklist's time is the day after its due date, so one day before `since` can still count.
    { since: new Date(since).toISOString(), until: new Date(now).toISOString(), dueFrom: addDays(localDate(new Date(since)), -1), today },
    MAX_NOTIFICATIONS,
  );
  const url = (id: number) => `${publicUrl}/checklists/${id}`;

  const ranked: { at: number; item: NotificationItem }[] = [];
  for (const c of assigned) {
    const date = formatDate(c.dueDate, lang);
    ranked.push({
      at: Date.parse(c.createdAt),
      item: {
        id: `checklist_assigned:${c.id}`,
        kind: 'checklist_assigned',
        severity: 'info',
        title: clip(fill(l.assigned, { title: c.title }), 160),
        detail: clip(c.createdByName ? fill(l.assignedBy, { name: c.createdByName, date }) : fill(l.assignedDue, { date }), 200),
        time: '',
        url: url(c.id),
      },
    });
  }
  for (const c of due) {
    const progress = c.itemCount > 0 ? { detail: clip(fill(l.progress, { done: c.doneCount, total: c.itemCount }), 200) } : {};
    if (c.dueDate < today) {
      ranked.push({
        at: startOfDayInZone(addDays(c.dueDate, 1), tz),
        item: {
          id: `checklist_overdue:${c.id}`,
          kind: 'checklist_overdue',
          severity: 'danger',
          title: clip(fill(l.overdue, { date: formatDate(c.dueDate, lang), title: c.title }), 160),
          ...progress,
          time: '',
          url: url(c.id),
        },
      });
    } else {
      ranked.push({
        at: startOfDayInZone(c.dueDate, tz),
        item: {
          id: `checklist_due_today:${c.id}`,
          kind: 'checklist_due_today',
          severity: 'warning',
          title: clip(fill(l.dueToday, { title: c.title }), 160),
          ...progress,
          time: '',
          url: url(c.id),
        },
      });
    }
  }
  for (const c of comments) {
    ranked.push({
      at: Date.parse(c.createdAt),
      item: {
        id: `comment_on_your_checklist:${c.id}`,
        kind: 'comment_on_your_checklist',
        severity: 'info',
        title: clip(fill(l.comment, { title: c.title }), 160),
        detail: clip(fill(l.commentBy, { name: oneLine(c.authorName), body: oneLine(c.body) }), 200),
        time: '',
        url: url(c.checklistId),
      },
    });
  }
  return ranked
    .filter((r) => Number.isFinite(r.at) && r.at >= since && r.at <= now && ID_PATTERN.test(r.item.id))
    .sort((a, b) => b.at - a.at || (a.item.id < b.item.id ? -1 : a.item.id > b.item.id ? 1 : 0))
    .slice(0, MAX_NOTIFICATIONS)
    .map((r) => ({ ...r.item, time: formatInZone(r.at, tz) }));
}
