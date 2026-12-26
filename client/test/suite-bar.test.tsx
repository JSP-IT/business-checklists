import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRoutes } from '../src/App.tsx';
import { SUITE_BAR_REFRESH_MS } from '../src/components/SuiteBar.tsx';
import { employee, mockFetch, renderWithProviders } from './helpers.tsx';

const SUITE_URL = 'https://apps.example.test';
const dashboard = { today: '2026-06-10', counts: { overdue: 0, dueToday: 0, open: 0, completedThisWeek: 0 }, mine: [], shared: [], overdue: [], recentlyCompleted: [], upcoming: [] };
const bar = {
  unread: 3,
  unreadText: '3 unread',
  complete: true,
  panelUrl: `${SUITE_URL}/notifications?from=app`,
  messages: [
    { id: 7, severity: 'warning', text: 'Service break on Saturday from 8 to 10.', link: 'https://status.example.test/' },
    { id: 8, severity: 'info', text: '<img src=x onerror="alert(1)"> New price list', link: null },
  ],
};

type Answer = { status?: number; body?: unknown };

function routes(answer: () => Answer, status: Record<string, unknown> = {}) {
  return (url: string) => {
    if (url === '/api/auth/status') return { body: { setupRequired: false, user: employee, suiteUrl: SUITE_URL, suiteBar: true, ...status } };
    if (url === '/api/dashboard') return { body: dashboard };
    if (url === '/api/suite-bar') return answer();
    if (url.startsWith('/api/suite-bar/messages/')) return { status: 204 };
    return undefined;
  };
}

/** One in the top bar (small screens) and one in the sidebar; the styles show one of them. */
const suiteLinks = () => screen.queryAllByRole('link', { name: 'JSP-IT Business Suite' });
const bells = () => screen.getAllByRole('link', { name: /^Notifications/ });

afterEach(() => {
  vi.useRealTimers();
});

describe('suite bar', () => {
  it('shows the bell with the unread count and the messages as banners, texts escaped', async () => {
    const calls = mockFetch(routes(() => ({ body: bar })));
    const { container } = renderWithProviders(<AppRoutes />);
    await waitFor(() => expect(bells().length).toBeGreaterThan(0));
    for (const bell of bells()) {
      expect(bell).toHaveAccessibleName('Notifications, 3 unread');
      expect(bell).toHaveAttribute('href', `${SUITE_URL}/notifications?from=app`);
      expect(within(bell).getByText('3')).toHaveAttribute('aria-hidden', 'true');
      expect(bell.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    }
    // The link back to the dashboard stays.
    for (const link of suiteLinks()) expect(link).toHaveAttribute('href', `${SUITE_URL}/`);
    // The severity in words, the text as plain text and "Read more".
    expect(screen.getByText('Warning:')).toBeInTheDocument();
    expect(screen.getByText('Service break on Saturday from 8 to 10.', { exact: false })).toBeInTheDocument();
    const more = screen.getByRole('link', { name: /^Read more/ });
    expect(more).toHaveAttribute('href', 'https://status.example.test/');
    expect(more).toHaveAttribute('target', '_blank');
    expect(more).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('Notice:')).toBeInTheDocument();
    expect(screen.getByText('<img src=x onerror="alert(1)"> New price list', { exact: false })).toBeInTheDocument();
    expect(container.querySelector('img')).toBeNull();
    // Asked once, after the page appeared, with the session cookie only.
    const asked = calls.filter((c) => c.url === '/api/suite-bar');
    expect(asked).toHaveLength(1);
    expect(asked[0]!.init.credentials).toBe('same-origin');
  });

  it('has the link back to the suite first in the header, before the name of the app and outside the menu', async () => {
    mockFetch(routes(() => ({ body: bar })));
    const { container } = renderWithProviders(<AppRoutes />);
    await waitFor(() => expect(suiteLinks()).toHaveLength(2));
    const inTopbar = container.querySelector('.topbar .suite-link')!;
    expect(container.querySelector('.topbar')!.querySelector('a, button')).toBe(inTopbar);
    expect(container.querySelector('.topbar__brand')).toHaveTextContent('Business Checklists');
    expect(container.querySelector('.sidebar')!.querySelector('a')).toHaveClass('suite-link');
    for (const link of suiteLinks()) {
      // Always the whole name.
      expect(link.textContent!.trim()).toBe('JSP-IT Business Suite');
      expect(link.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    }
  });

  it('has no link without SUITE_URL', async () => {
    mockFetch(routes(() => ({ body: bar }), { suiteUrl: null, suiteBar: false }));
    renderWithProviders(<AppRoutes />);
    await screen.findByRole('button', { name: 'Sign out' });
    expect(suiteLinks()).toHaveLength(0);
  });

  it('dismisses a message: forwards it with the CSRF header, removes the banner and moves focus to the main content', async () => {
    const calls = mockFetch(routes(() => ({ body: bar })));
    renderWithProviders(<AppRoutes />);
    const dismiss = await screen.findAllByRole('button', { name: 'Dismiss' });
    expect(dismiss).toHaveLength(2);
    await userEvent.click(dismiss[0]!);
    await waitFor(() => expect(screen.queryByText('Warning:')).not.toBeInTheDocument());
    expect(screen.getByText('Notice:')).toBeInTheDocument();
    expect(document.activeElement).toBe(document.getElementById('main'));
    const post = calls.find((c) => c.url === '/api/suite-bar/messages/7/dismiss')!;
    expect(post.init.method).toBe('POST');
    expect((post.init.headers as Record<string, string>)['X-Requested-With']).toBe('business-checklists');
  });

  it('shows nothing but the link back to the dashboard when there is no bar', async () => {
    for (const answer of [{ status: 204 }, { status: 401, body: { error: 'unauthenticated', message: 'x' } }, { status: 500, body: {} }, { body: { unread: 'many' } }]) {
      const calls = mockFetch(routes(() => answer));
      const view = renderWithProviders(<AppRoutes />);
      await waitFor(() => expect(suiteLinks()).toHaveLength(2));
      await waitFor(() => expect(calls.some((c) => c.url === '/api/suite-bar')).toBe(true));
      await act(async () => undefined);
      expect(screen.queryByRole('link', { name: /^Notifications/ })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Dismiss' })).not.toBeInTheDocument();
      // The page itself works, and a 401 of the bar does not end the session.
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
      view.unmount();
    }
  });

  it('does not ask without the suite bar (no SUITE_URL or no single sign-on)', async () => {
    const calls = mockFetch(routes(() => ({ body: bar }), { suiteBar: false }));
    renderWithProviders(<AppRoutes />);
    await waitFor(() => expect(suiteLinks()).toHaveLength(2));
    await act(async () => undefined);
    expect(calls.some((c) => c.url === '/api/suite-bar')).toBe(false);
    expect(screen.queryByRole('link', { name: /^Notifications/ })).not.toBeInTheDocument();
  });

  it('shows 99+ above 99, and no badge at zero, in Finnish', async () => {
    const fi = { user: { ...employee, locale: 'fi' } };
    mockFetch(routes(() => ({ body: { ...bar, unread: 120, unreadText: '120 lukematonta', messages: [{ id: 9, severity: 'warning', text: 'Huoltokatko', link: null }] } }), fi));
    const view = renderWithProviders(<AppRoutes />, { locale: 'fi' });
    await waitFor(() => expect(screen.getAllByRole('link', { name: 'Ilmoitukset, 120 lukematonta' }).length).toBeGreaterThan(0));
    expect(screen.getAllByText('99+').length).toBeGreaterThan(0);
    expect(screen.getByText('Varoitus:')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sulje' })).toBeInTheDocument();
    view.unmount();
    mockFetch(routes(() => ({ body: { ...bar, unread: 0, unreadText: '0 lukematonta', messages: [] } }), fi));
    const { container } = renderWithProviders(<AppRoutes />, { locale: 'fi' });
    await waitFor(() => expect(screen.getAllByRole('link', { name: 'Ilmoitukset' }).length).toBeGreaterThan(0));
    expect(container.querySelector('.suite-bell__badge')).toBeNull();
  });

  /** A server that keeps the person's language, and a dashboard with its own. */
  function languages(saved: 'fi' | 'en', suite: () => unknown) {
    const state = { saved };
    const base = routes(() => ({ body: { ...bar, messages: [], language: suite() } }));
    const calls = mockFetch((url) => {
      if (url === '/api/auth/status') return { body: { setupRequired: false, user: { ...employee, locale: state.saved }, suiteUrl: SUITE_URL, suiteBar: true } };
      if (url !== '/api/me') return base(url);
      state.saved = (JSON.parse(String(calls.at(-1)!.init.body)) as { locale: 'fi' | 'en' }).locale;
      return { body: { ...employee, locale: state.saved } };
    });
    const sent = () => calls.filter((c) => c.url === '/api/me').map((c) => JSON.parse(String(c.init.body)) as unknown);
    return { state, calls, sent };
  }

  it('takes the language of the suite into use in place, once, and saves it', async () => {
    const { state, calls, sent } = languages('en', () => 'fi');
    renderWithProviders(<AppRoutes />);
    await screen.findByRole('button', { name: 'Kirjaudu ulos' });
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/suite-bar')).toHaveLength(2));
    await act(async () => undefined);
    expect(state.saved).toBe('fi');
    expect(sent()).toEqual([{ locale: 'fi', fromSuite: true }]);
    expect(document.documentElement.lang).toBe('fi');
    expect(localStorage.getItem('bc.locale')).toBe('fi');
  });

  it('stays in its own language when the suite has none or an unknown one', async () => {
    for (const language of [undefined, null, 'sv']) {
      const { calls, sent } = languages('en', () => language);
      const view = renderWithProviders(<AppRoutes />);
      await waitFor(() => expect(bells().length).toBeGreaterThan(0));
      expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
      expect(sent()).toEqual([]);
      expect(calls.filter((c) => c.url === '/api/suite-bar')).toHaveLength(1);
      view.unmount();
    }
  });

  it('the switch changes the page at once, and the bar is asked again only when the choice is saved', async () => {
    let suite = 'en';
    const { calls, sent } = languages('en', () => suite);
    renderWithProviders(<AppRoutes />);
    await waitFor(() => expect(bells().length).toBeGreaterThan(0));
    suite = 'fi';
    await userEvent.click(screen.getAllByRole('button', { name: 'Suomi' })[0]!);
    await screen.findByRole('button', { name: 'Kirjaudu ulos' });
    await waitFor(() => expect(calls.filter((c) => c.url === '/api/suite-bar')).toHaveLength(2));
    await act(async () => undefined);
    expect(sent()).toEqual([{ locale: 'fi' }]);
    const order = calls.map((c) => c.url).filter((u) => u === '/api/me' || u === '/api/suite-bar');
    expect(order).toEqual(['/api/suite-bar', '/api/me', '/api/suite-bar']);
    expect(screen.getByRole('button', { name: 'Kirjaudu ulos' })).toBeInTheDocument();
  });

  it('asks again every five minutes and announces only a growing count', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let unread = 3;
    const calls = mockFetch(routes(() => ({ body: { ...bar, unread, unreadText: `${unread} unread`, messages: [] } })));
    renderWithProviders(<AppRoutes />);
    await waitFor(() => expect(bells()[0]).toHaveAccessibleName('Notifications, 3 unread'));
    const live = document.querySelector('.suite-bar__live')!;
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live).toHaveTextContent('');

    unread = 5;
    await act(() => vi.advanceTimersByTimeAsync(SUITE_BAR_REFRESH_MS));
    await waitFor(() => expect(bells()[0]).toHaveAccessibleName('Notifications, 5 unread'));
    expect(live).toHaveTextContent('5 unread');

    unread = 2;
    await act(() => vi.advanceTimersByTimeAsync(SUITE_BAR_REFRESH_MS));
    await waitFor(() => expect(bells()[0]).toHaveAccessibleName('Notifications, 2 unread'));
    expect(live).toHaveTextContent('5 unread');
    expect(calls.filter((c) => c.url === '/api/suite-bar')).toHaveLength(3);
  });
});
