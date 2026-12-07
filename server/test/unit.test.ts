import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, daysInMonth, formatInZone, instantInZone, isLeapYear, isoWeekday, isTimeZone, mondayOf, startOfDayInZone } from '../src/services/dates.ts';
import { maskToWeekdays, nextOccurrences, occurrencesBetween, occursOn, weekdaysToMask, type RecurrenceRule } from '../src/services/recurrence.ts';
import { checklistState, likePattern } from '../src/services/checklists.ts';
import { csvField } from '../src/export/csv.ts';
import { fill, formatDate } from '../src/export/labels.ts';
import { safe } from '../src/export/pdf.ts';
import { slug } from '../src/routes/checklists.ts';
import { scheduleBody } from '../src/validation.ts';

const rule = (r: Partial<RecurrenceRule> & Pick<RecurrenceRule, 'frequency'>): RecurrenceRule => ({
  interval: 1,
  weekdays: [],
  monthDay: null,
  month: null,
  startDate: '2026-01-01',
  endDate: null,
  ...r,
});

describe('dates', () => {
  it('adds days across month, year and leap-day boundaries', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(daysBetween('2026-03-28', '2026-03-30')).toBe(2); // across the EU daylight-saving change
  });

  it('knows weekdays, weeks and month lengths', () => {
    expect(isoWeekday('2026-06-07')).toBe(7); // Sunday
    expect(isoWeekday('2026-06-08')).toBe(1); // Monday
    expect(mondayOf('2026-06-07')).toBe('2026-06-01');
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
  });

  it('finds the start of a day in a time zone and formats instants with its offset', () => {
    const start = (date: string, tz: string) => formatInZone(startOfDayInZone(date, tz), tz);
    expect(new Date(startOfDayInZone('2026-12-07', 'Europe/Helsinki')).toISOString()).toBe('2026-12-06T22:00:00.000Z');
    expect(start('2026-03-29', 'Europe/Helsinki')).toBe('2026-03-29T00:00:00+02:00'); // the day the clocks go forward
    expect(start('2026-10-25', 'Europe/Helsinki')).toBe('2026-10-25T00:00:00+03:00'); // and back
    expect(start('2026-12-07', 'Asia/Kolkata')).toBe('2026-12-07T00:00:00+05:30');
    expect(start('2026-12-07', 'UTC')).toBe('2026-12-07T00:00:00+00:00');
    expect(start('2026-09-06', 'America/Santiago')).toBe('2026-09-06T01:00:00-03:00'); // midnight is skipped
    expect(formatInZone(Date.parse('2026-06-10T04:30:15.250Z'), 'America/New_York')).toBe('2026-06-10T00:30:15-04:00');
    expect(formatInZone(instantInZone('2026-12-07', '10:15', 'Europe/Helsinki'), 'UTC')).toBe('2026-12-07T08:15:00+00:00');
    expect(formatInZone(instantInZone('2026-03-29', '03:30', 'Europe/Helsinki'), 'Europe/Helsinki')).toBe('2026-03-29T04:30:00+03:00');
    expect(isTimeZone('Europe/Helsinki')).toBe(true);
    expect(isTimeZone('Mars/Olympus_Mons')).toBe(false);
    expect(isTimeZone('+02:00')).toBe(false);
    expect(isTimeZone('')).toBe(false);
  });
});

describe('recurrence rules', () => {
  it('daily: every n days from the start date', () => {
    const r = rule({ frequency: 'daily', interval: 3, startDate: '2026-06-01' });
    expect(occurrencesBetween(r, '2026-05-25', '2026-06-10')).toEqual(['2026-06-01', '2026-06-04', '2026-06-07', '2026-06-10']);
  });

  it('weekly: chosen weekdays, every n weeks counted from the start week', () => {
    const weekdays = rule({ frequency: 'weekly', weekdays: [1, 2, 3, 4, 5], startDate: '2026-06-03' });
    expect(occurrencesBetween(weekdays, '2026-06-01', '2026-06-09')).toEqual(['2026-06-03', '2026-06-04', '2026-06-05', '2026-06-08', '2026-06-09']);

    const biweekly = rule({ frequency: 'weekly', interval: 2, weekdays: [5], startDate: '2026-06-03' });
    expect(occurrencesBetween(biweekly, '2026-06-01', '2026-07-01')).toEqual(['2026-06-05', '2026-06-19']);
  });

  it('weekly: defaults to the weekday of the start date', () => {
    expect(nextOccurrences(rule({ frequency: 'weekly', startDate: '2026-06-10' }), '2026-06-01', 2)).toEqual(['2026-06-10', '2026-06-17']);
  });

  it('monthly: clamps days the month does not have to its last day', () => {
    const r = rule({ frequency: 'monthly', monthDay: 31, startDate: '2026-01-31' });
    expect(nextOccurrences(r, '2026-01-01', 5)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
    expect(nextOccurrences(rule({ frequency: 'monthly', monthDay: 30, startDate: '2028-01-01' }), '2028-02-01', 1)).toEqual(['2028-02-29']);
  });

  it('monthly: every n months counted from the start month', () => {
    const quarterly = rule({ frequency: 'monthly', interval: 3, monthDay: 15, startDate: '2026-01-15' });
    expect(nextOccurrences(quarterly, '2026-01-01', 4)).toEqual(['2026-01-15', '2026-04-15', '2026-07-15', '2026-10-15']);
    // A start date after the month day: the first occurrence is the following cycle.
    expect(nextOccurrences(rule({ frequency: 'monthly', monthDay: 1, startDate: '2026-06-10' }), '2026-06-01', 1)).toEqual(['2026-07-01']);
  });

  it('yearly: 29 February falls on 28 February in common years', () => {
    const r = rule({ frequency: 'yearly', month: 2, monthDay: 29, startDate: '2028-01-01' });
    expect(nextOccurrences(r, '2028-01-01', 3)).toEqual(['2028-02-29', '2029-02-28', '2030-02-28']);
  });

  it('yearly: every n years', () => {
    const r = rule({ frequency: 'yearly', interval: 2, month: 12, monthDay: 31, startDate: '2026-01-01' });
    expect(nextOccurrences(r, '2026-01-01', 3)).toEqual(['2026-12-31', '2028-12-31', '2030-12-31']);
  });

  it('never occurs before the start or after the end date', () => {
    const r = rule({ frequency: 'daily', startDate: '2026-06-05', endDate: '2026-06-07' });
    expect(occurrencesBetween(r, '2026-06-01', '2026-06-30')).toEqual(['2026-06-05', '2026-06-06', '2026-06-07']);
    expect(occursOn(r, '2026-06-08')).toBe(false);
    expect(nextOccurrences(r, '2026-06-08', 3)).toEqual([]);
  });

  it('stores weekdays as a bit mask', () => {
    expect(weekdaysToMask([1, 7])).toBe(0b1000001);
    expect(maskToWeekdays(weekdaysToMask([2, 4, 6]))).toEqual([2, 4, 6]);
  });
});

describe('schedule validation', () => {
  const base = { startDate: '2026-06-01' };
  it('requires the parts each frequency needs', () => {
    expect(scheduleBody.safeParse({ ...base, frequency: 'weekly' }).success).toBe(false);
    expect(scheduleBody.safeParse({ ...base, frequency: 'monthly' }).success).toBe(false);
    expect(scheduleBody.safeParse({ ...base, frequency: 'yearly', monthDay: 1 }).success).toBe(false);
    expect(scheduleBody.safeParse({ ...base, frequency: 'yearly', monthDay: 1, month: 2 }).success).toBe(true);
  });

  it('limits intervals per frequency and checks the date range', () => {
    expect(scheduleBody.safeParse({ ...base, frequency: 'yearly', month: 1, monthDay: 1, interval: 11 }).success).toBe(false);
    expect(scheduleBody.safeParse({ ...base, frequency: 'daily', interval: 365 }).success).toBe(true);
    expect(scheduleBody.safeParse({ ...base, frequency: 'daily', endDate: '2026-05-31' }).success).toBe(false);
    expect(scheduleBody.safeParse({ ...base, frequency: 'daily', startDate: '2026-02-30' }).success).toBe(false);
  });

  it('removes duplicate weekdays', () => {
    expect(scheduleBody.parse({ ...base, frequency: 'weekly', weekdays: [5, 1, 5] }).weekdays).toEqual([1, 5]);
  });
});

describe('checklist state', () => {
  it('is overdue only after the due date', () => {
    expect(checklistState('open', '2026-06-10', '2026-06-10')).toBe('open');
    expect(checklistState('open', '2026-06-09', '2026-06-10')).toBe('overdue');
    expect(checklistState('completed', '2026-06-01', '2026-06-10')).toBe('completed');
  });

  it('escapes LIKE wildcards in searches', () => {
    expect(likePattern('50%_off!')).toBe('%50!%!_off!!%');
  });
});

describe('exports', () => {
  it('neutralizes spreadsheet formulas and quotes CSV fields', () => {
    expect(csvField('=HYPERLINK("x")', ',')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvField('+1', ';')).toBe("'+1");
    expect(csvField('-5', ';')).toBe("'-5");
    expect(csvField('@SUM(A1)', ';')).toBe("'@SUM(A1)");
    expect(csvField('a;b', ';')).toBe('"a;b"');
    expect(csvField('a;b', ',')).toBe('a;b');
    expect(csvField('line\nbreak', ',')).toBe('"line\nbreak"');
    expect(csvField(null, ',')).toBe('');
  });

  it('formats dates per language and fills placeholders', () => {
    expect(formatDate('2026-03-09', 'fi')).toBe('9.3.2026');
    expect(formatDate('2026-03-09', 'en')).toBe('9 Mar 2026');
    expect(fill('{done} of {total} done', { done: 2, total: 5 })).toBe('2 of 5 done');
  });

  it('keeps PDF text encodable', () => {
    expect(safe('Ääkköset – €5 ✓\u0007')).toBe('Ääkköset – €5 ?');
  });

  it('makes safe file names', () => {
    expect(slug('Aamun avausrutiini')).toBe('aamun-avausrutiini');
    expect(slug('Ääkköset & "quotes" / ..')).toBe('aakkoset-quotes');
    expect(slug('***')).toBe('checklist');
  });
});
