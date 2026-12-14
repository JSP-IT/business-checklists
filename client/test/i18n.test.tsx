import { describe, expect, it } from 'vitest';
import { en } from '../src/i18n/en.ts';
import { fi } from '../src/i18n/fi.ts';
import { translate } from '../src/i18n/index.tsx';

describe('localization', () => {
  it('has a Finnish translation for every English message', () => {
    expect(Object.keys(fi).sort()).toEqual(Object.keys(en).sort());
    for (const [k, v] of Object.entries(fi)) expect(v, k).not.toBe('');
  });

  it('keeps the same placeholders in both languages', () => {
    const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    for (const k of Object.keys(en) as (keyof typeof en)[]) expect(vars(fi[k]), k).toBe(vars(en[k]));
  });

  it('interpolates variables', () => {
    expect(translate('en', 'common.pageOf', { page: 2, pages: 5 })).toBe('Page 2 of 5');
    expect(translate('fi', 'checklist.progress', { done: 3, total: 7 })).toBe('3/7 tehty');
  });

  it('uses the singular form for one', () => {
    expect(translate('fi', 'templates.schedules', { count: 1 })).toBe('1 aktiivinen aikataulu');
    expect(translate('fi', 'templates.schedules', { count: 2 })).toBe('2 aktiivista aikataulua');
    expect(translate('en', 'templates.schedules', { count: 1 })).toBe('1 active schedule');
    expect(translate('en', 'templates.schedules', { count: 0 })).toBe('0 active schedules');
    expect(translate('fi', 'common.results', { count: 1 })).toBe('1 tarkistuslista');
    expect(translate('en', 'run.requiredLeft', { count: 1 })).toBe('1 required item is still open.');
    expect(translate('fi', 'schedule.sum.due', { n: 1 })).toBe('aikaa 1 päivä');
    expect(translate('en', 'schedule.sum.due', { n: 3 })).toBe('due in 3 days');
  });

  it('has a plural message for every singular form', () => {
    for (const k of Object.keys(en).filter((key) => key.endsWith('.one'))) expect(Object.keys(en), k).toContain(k.slice(0, -4));
  });
});
