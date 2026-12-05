import type { ReactNode } from 'react';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { I18nProvider } from '../src/i18n/index.tsx';
import { ThemeProvider } from '../src/theme.tsx';
import { AuthProvider } from '../src/auth.tsx';
import type { Locale } from '../src/api/types.ts';

type Route = (url: string, init: RequestInit) => { status?: number; body?: unknown } | undefined;

/** Replaces fetch with a router of canned JSON responses and records every call. */
export function mockFetch(route: Route) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init = {}) => {
    const url = String(input);
    calls.push({ url, init });
    const res = route(url, init) ?? { status: 404, body: { error: 'not_found', message: 'Not found' } };
    const status = res.status ?? 200;
    return new Response(status === 204 ? null : JSON.stringify(res.body ?? {}), {
      status,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  return calls;
}

export function renderWithProviders(ui: ReactNode, { locale = 'en' as Locale, path = '/' } = {}) {
  return render(
    <ThemeProvider>
      <I18nProvider locale={locale}>
        <AuthProvider>
          <MemoryRouter initialEntries={[path]}>{ui}</MemoryRouter>
        </AuthProvider>
      </I18nProvider>
    </ThemeProvider>,
  );
}

export const manager = { id: 2, email: 'manager@example.com', name: 'Mikko Laine', role: 'manager', locale: 'en' };
export const employee = { ...manager, id: 3, name: 'Sara Nieminen', email: 'employee@example.com', role: 'employee' };
