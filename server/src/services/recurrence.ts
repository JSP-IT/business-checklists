import { addDays, daysBetween, daysInMonth, isoWeekday, maxDate, minDate, mondayOf, parts } from './dates.ts';

export type Frequency = 'daily' | 'weekly' | 'monthly' | 'yearly';

/**
 * When a recurring checklist is due. Dates are calendar dates (YYYY-MM-DD) in the server time zone.
 *
 * - daily:   every `interval` days, counted from `startDate`.
 * - weekly:  on the `weekdays` (1 = Monday … 7 = Sunday) of every `interval`-th week, counted from the week of
 *            `startDate`. No weekdays means the weekday of `startDate`.
 * - monthly: on `monthDay` of every `interval`-th month, counted from the month of `startDate`. A day that the
 *            month does not have (e.g. 31 in April) falls on the month's last day.
 * - yearly:  on `month`/`monthDay` of every `interval`-th year. 29 February falls on 28 February in common years.
 *
 * Nothing occurs before `startDate` or after `endDate`.
 */
export interface RecurrenceRule {
  frequency: Frequency;
  interval: number;
  weekdays: number[];
  monthDay: number | null;
  month: number | null;
  startDate: string;
  endDate: string | null;
}

export const MAX_INTERVAL: Record<Frequency, number> = { daily: 365, weekly: 52, monthly: 24, yearly: 10 };

export function weekdaysToMask(days: number[]): number {
  return days.reduce((mask, d) => mask | (1 << (d - 1)), 0);
}

export function maskToWeekdays(mask: number): number[] {
  return [1, 2, 3, 4, 5, 6, 7].filter((d) => mask & (1 << (d - 1)));
}

/** True when the rule has an occurrence on `date`. */
export function occursOn(rule: RecurrenceRule, date: string): boolean {
  if (date < rule.startDate || (rule.endDate !== null && date > rule.endDate)) return false;
  const start = parts(rule.startDate);
  const d = parts(date);
  switch (rule.frequency) {
    case 'daily':
      return daysBetween(rule.startDate, date) % rule.interval === 0;
    case 'weekly': {
      const days = rule.weekdays.length ? rule.weekdays : [isoWeekday(rule.startDate)];
      if (!days.includes(isoWeekday(date))) return false;
      const weeks = daysBetween(mondayOf(rule.startDate), mondayOf(date)) / 7;
      return weeks % rule.interval === 0;
    }
    case 'monthly': {
      const months = (d.year - start.year) * 12 + (d.month - start.month);
      if (months % rule.interval !== 0) return false;
      return d.day === Math.min(rule.monthDay ?? start.day, daysInMonth(d.year, d.month));
    }
    case 'yearly': {
      if ((d.year - start.year) % rule.interval !== 0) return false;
      const month = rule.month ?? start.month;
      if (d.month !== month) return false;
      return d.day === Math.min(rule.monthDay ?? start.day, daysInMonth(d.year, month));
    }
  }
}

/** Occurrences between `from` and `to`, both inclusive, in date order. */
export function occurrencesBetween(rule: RecurrenceRule, from: string, to: string): string[] {
  const first = maxDate(from, rule.startDate);
  const last = rule.endDate ? minDate(to, rule.endDate) : to;
  const out: string[] = [];
  for (let d = first; d <= last; d = addDays(d, 1)) if (occursOn(rule, d)) out.push(d);
  return out;
}

/** The first `count` occurrences on or after `from`. Searches at most one full cycle of the longest rule. */
export function nextOccurrences(rule: RecurrenceRule, from: string, count: number): string[] {
  const out: string[] = [];
  const limit = addDays(maxDate(from, rule.startDate), 366 * (MAX_INTERVAL.yearly + 1) + 1);
  for (let d = maxDate(from, rule.startDate); d <= limit && out.length < count; d = addDays(d, 1)) {
    if (rule.endDate !== null && d > rule.endDate) break;
    if (occursOn(rule, d)) out.push(d);
  }
  return out;
}
