// The numbers this app shows on the JSP-IT Business Suite dashboard (integration contract version 1).
import type { SessionUser } from '../auth/sessions.ts';
import type { Lang } from '../export/labels.ts';
import type { AppContext } from '../http.ts';
import { SUITE_APP_NAMES } from './suite-apps.ts';

/** The app's id in the summary: its repository name. */
export const APP_ID = 'business-checklists';
/** The app's own name in each language. */
export const APP_NAMES = SUITE_APP_NAMES[APP_ID]!;

export type Tone = 'neutral' | 'good' | 'warning' | 'danger';

export interface SummaryItem {
  id: string;
  label: string;
  value: number;
  tone: Tone;
  url: string;
}

const labels: Record<Lang, Record<'overdue' | 'due_today' | 'my_open' | 'shared_open', string>> = {
  en: {
    overdue: 'Overdue checklists',
    due_today: 'Due today',
    my_open: 'My open checklists',
    shared_open: 'Shared open checklists',
  },
  fi: {
    overdue: 'Myöhässä olevat tarkistuslistat',
    due_today: 'Erääntyy tänään',
    my_open: 'Omat avoimet tarkistuslistat',
    shared_open: 'Yhteiset avoimet tarkistuslistat',
  },
};

/** Warning and danger only for a value that is not zero. */
const tone = (value: number, nonZero: Tone): Tone => (value === 0 ? 'neutral' : nonZero);

/**
 * Up to four counts of the checklists the user can see, with the same visibility as the app's own pages: managers
 * and admins count every checklist, employees their own and the shared ones. Each links to the filtered list.
 */
export function suiteSummaryItems(ctx: AppContext, user: SessionUser, lang: Lang, publicUrl: string): SummaryItem[] {
  // Like the Today view: scheduled checklists that are due are created first.
  ctx.checklists.generateDue();
  const c = ctx.checklists.counts(user);
  const l = labels[lang];
  const url = (query: string) => `${publicUrl}/checklists?${query}`;
  return [
    { id: 'overdue', label: l.overdue, value: c.overdue, tone: tone(c.overdue, 'danger'), url: url('status=overdue') },
    { id: 'due_today', label: l.due_today, value: c.dueToday, tone: tone(c.dueToday, 'warning'), url: url('status=today') },
    { id: 'my_open', label: l.my_open, value: c.mine, tone: 'neutral', url: url('status=active&assignee=me') },
    { id: 'shared_open', label: l.shared_open, value: c.shared, tone: 'neutral', url: url('status=active&assignee=unassigned') },
  ];
}
