import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ApiError } from '../src/api/client.ts';
import { I18nProvider, translate, type Translate } from '../src/i18n/index.tsx';
import { CategoryChip, errorMessage, Field, Progress, StateBadge } from '../src/components/ui.tsx';
import { describeSchedule } from '../src/components/schedule.ts';
import type { ScheduleInput } from '../src/api/types.ts';

describe('a refused change', () => {
  it('is told in the language of the person, and in the words of the server when the reason is new', () => {
    const fi: Translate = (key, vars) => translate('fi', key, vars);
    expect(errorMessage(new ApiError(409, 'not_open', 'The checklist is no longer open'), fi)).toBe('Tarkistuslista ei ole enää avoinna. Lataa sivu uudelleen.');
    expect(errorMessage(new ApiError(409, 'something_new', 'Something new'), fi)).toBe('Something new');
  });
});

describe('status indicators', () => {
  it('show text, not only colour', () => {
    render(
      <I18nProvider locale="en">
        <StateBadge state="overdue" />
        <StateBadge state="skipped" />
        <CategoryChip name={null} color={null} />
      </I18nProvider>,
    );
    expect(screen.getByText('Overdue')).toBeInTheDocument();
    expect(screen.getByText('Not done')).toBeInTheDocument();
    expect(screen.getByText('Uncategorized')).toBeInTheDocument();
  });

  it('are translated to Finnish', () => {
    render(
      <I18nProvider locale="fi">
        <StateBadge state="completed" />
      </I18nProvider>,
    );
    expect(screen.getByText('Valmis')).toBeInTheDocument();
  });

  it('progress has an accessible name, value and text', () => {
    render(
      <I18nProvider locale="en">
        <Progress done={3} total={7} label="Progress of Opening" />
      </I18nProvider>,
    );
    const bar = screen.getByRole('progressbar', { name: 'Progress of Opening' });
    expect(bar).toHaveAttribute('value', '3');
    expect(bar).toHaveAttribute('max', '7');
    expect(screen.getByText(/3 of 7 done/)).toBeInTheDocument();
  });
});

describe('Field', () => {
  it('links the label, hint and error to the control', () => {
    render(
      <I18nProvider locale="en">
        <Field label="Title" hint="Short and clear" error="Required">
          {(p) => <input {...p} />}
        </Field>
      </I18nProvider>,
    );
    const input = screen.getByLabelText('Title');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Short and clear Required');
  });
});

describe('schedule summary', () => {
  const base: ScheduleInput = { frequency: 'weekly', interval: 1, weekdays: [1, 3, 5], monthDay: null, month: null, startDate: '2026-06-01', endDate: null, dueOffsetDays: 0, assigneeId: null, active: true };
  const fmt = (d: string) => d;
  const month = (m: number) => ['January', 'February'][m - 1] ?? String(m);
  const en = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('en', k, v);
  const fi = (k: Parameters<typeof translate>[1], v?: Record<string, string | number>) => translate('fi', k, v);

  it('describes rules in plain language', () => {
    expect(describeSchedule(base, en, fmt, month)).toBe('Every week on Mon, Wed, Fri');
    expect(describeSchedule({ ...base, interval: 2, dueOffsetDays: 3 }, en, fmt, month)).toBe('Every 2 weeks on Mon, Wed, Fri · due in 3 days');
    expect(describeSchedule({ ...base, frequency: 'monthly', interval: 3, monthDay: 15 }, en, fmt, month)).toBe('Every 3 months on day 15');
    expect(describeSchedule({ ...base, frequency: 'yearly', month: 2, monthDay: 1, endDate: '2030-01-01' }, en, fmt, month)).toBe('Every year on 1 February · until 2030-01-01');
    expect(describeSchedule({ ...base, frequency: 'daily' }, fi, fmt, month)).toBe('Joka päivä');
  });
});
