import type { ScheduleInput } from '../api/types.ts';
import type { Translate } from '../i18n/index.tsx';

/** A plain-language summary of a recurrence rule, e.g. "Every week on Mon, Tue, Fri · due in 2 days". */
export function describeSchedule(
  s: ScheduleInput,
  t: Translate,
  formatDate: (date: string) => string,
  monthName: (month: number) => string,
): string {
  const n = s.interval;
  const one = n === 1;
  let main: string;
  switch (s.frequency) {
    case 'daily':
      main = one ? t('schedule.sum.daily1') : t('schedule.sum.dailyN', { n });
      break;
    case 'weekly': {
      const days = s.weekdays.map((d) => t(`weekday.short.${d}` as `weekday.short.${1 | 2 | 3 | 4 | 5 | 6 | 7}`)).join(', ');
      main = one ? t('schedule.sum.weekly1', { days }) : t('schedule.sum.weeklyN', { n, days });
      break;
    }
    case 'monthly':
      main = one ? t('schedule.sum.monthly1', { day: s.monthDay ?? 1 }) : t('schedule.sum.monthlyN', { n, day: s.monthDay ?? 1 });
      break;
    case 'yearly': {
      const date = `${s.monthDay ?? 1} ${monthName(s.month ?? 1)}`;
      main = one ? t('schedule.sum.yearly1', { date }) : t('schedule.sum.yearlyN', { n, date });
      break;
    }
  }
  const parts = [main];
  if (s.dueOffsetDays > 0) parts.push(t('schedule.sum.due', { n: s.dueOffsetDays }));
  if (s.endDate) parts.push(t('schedule.sum.until', { date: formatDate(s.endDate) }));
  return parts.join(' · ');
}
