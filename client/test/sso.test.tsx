import { describe, expect, it, vi } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRoutes } from '../src/App.tsx';
import { browser } from '../src/browser.ts';
import { manager, mockFetch, renderWithProviders } from './helpers.tsx';

const admin = { ...manager, id: 1, name: 'Anna Admin', email: 'admin@example.com', role: 'admin' };
const sso = { providerName: 'JSP-IT Business Suite' };
const dashboard = { today: '2026-06-10', counts: { overdue: 0, dueToday: 0, open: 0, completedThisWeek: 0 }, mine: [], shared: [], overdue: [], recentlyCompleted: [], upcoming: [] };

describe('single sign-on', () => {
  it('offers only single sign-on when password sign-in is off', async () => {
    mockFetch((url) => (url === '/api/auth/status' ? { body: { setupRequired: false, user: null, localLogin: false, sso } } : undefined));
    renderWithProviders(<AppRoutes />, { path: '/checklists?status=overdue' });
    const button = await screen.findByRole('link', { name: 'Sign in with JSP-IT Business Suite' });
    expect(button).toHaveAttribute('href', `/auth/oidc/login?next=${encodeURIComponent('/checklists?status=overdue')}`);
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  it('offers both ways when password sign-in is on, with a generic text without a provider name', async () => {
    mockFetch((url) => (url === '/api/auth/status' ? { body: { setupRequired: false, user: null, localLogin: true, sso: { providerName: null } } } : undefined));
    renderWithProviders(<AppRoutes />, { locale: 'fi' });
    expect(await screen.findByRole('link', { name: 'Kirjaudu kertakirjautumisella' })).toHaveAttribute('href', '/auth/oidc/login?next=%2F');
    expect(screen.getByText('Tai kirjaudu sähköpostiosoitteella ja salasanalla:')).toBeInTheDocument();
    expect(screen.getByLabelText('Salasana')).toBeInTheDocument();
  });

  it('shows no single sign-on without it', async () => {
    mockFetch((url) => (url === '/api/auth/status' ? { body: { setupRequired: false, user: null, localLogin: true, sso: null } } : undefined));
    renderWithProviders(<AppRoutes />);
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /single sign-on/ })).not.toBeInTheDocument();
  });

  it('links back to the suite and signs out at the provider', async () => {
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
    mockFetch((url) => {
      if (url === '/api/auth/status') return { body: { setupRequired: false, user: admin, localLogin: false, sso, suiteUrl: 'https://suite.example.test' } };
      if (url === '/api/dashboard') return { body: dashboard };
      if (url === '/api/auth/logout') return { body: { ok: true, logoutUrl: 'https://auth.example.test/logout?id_token_hint=x' } };
      return undefined;
    });
    renderWithProviders(<AppRoutes />);
    for (const link of await screen.findAllByRole('link', { name: 'JSP-IT Business Suite' })) expect(link).toHaveAttribute('href', 'https://suite.example.test/');
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://auth.example.test/logout?id_token_hint=x'));
  });

  it('goes straight to single sign-on with password sign-in off, returning to the wanted page', async () => {
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
    mockFetch((url) => (url === '/api/auth/status' ? { body: { setupRequired: false, user: null, localLogin: false, sso, ssoAuto: true } } : undefined));
    renderWithProviders(<AppRoutes />, { path: '/checklists?status=overdue' });
    await waitFor(() => expect(assign).toHaveBeenCalledWith(`/auth/oidc/login?next=${encodeURIComponent('/checklists?status=overdue')}`));
    expect(screen.queryByRole('link', { name: 'Sign in with JSP-IT Business Suite' })).not.toBeInTheDocument();
  });

  it('goes to single sign-on from the start page with next=/', async () => {
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
    mockFetch((url) => (url === '/api/auth/status' ? { body: { setupRequired: false, user: null, localLogin: false, sso, ssoAuto: true } } : undefined));
    renderWithProviders(<AppRoutes />);
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/auth/oidc/login?next=%2F'));
  });

  it('stays on the sign-in page with a notice after signing out', async () => {
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
    mockFetch((url) => (url === '/api/auth/status' ? { body: { setupRequired: false, user: null, localLogin: false, sso, ssoAuto: false, signedOut: true } } : undefined));
    renderWithProviders(<AppRoutes />, { locale: 'fi' });
    expect(await screen.findByText('Olet kirjautunut ulos.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Kirjaudu: JSP-IT Business Suite' })).toHaveAttribute('href', '/auth/oidc/login?next=%2F');
    expect(assign).not.toHaveBeenCalled();
  });

  it('shows the notice after a sign-out that does not go to the provider', async () => {
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
    mockFetch((url) => {
      if (url === '/api/auth/status') return { body: { setupRequired: false, user: admin, localLogin: false, sso, ssoAuto: false, signedOut: false } };
      if (url === '/api/dashboard') return { body: dashboard };
      if (url === '/api/auth/logout') return { body: { ok: true } };
      return undefined;
    });
    renderWithProviders(<AppRoutes />);
    await userEvent.click(await screen.findByRole('button', { name: 'Sign out' }));
    expect(await screen.findByText('You have signed out.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in with JSP-IT Business Suite' })).toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it('stays on the sign-in page when the session has ended or it already went to single sign-on a moment ago', async () => {
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
    mockFetch((url) => {
      if (url === '/api/auth/status') return { body: { setupRequired: false, user: admin, localLogin: false, sso, ssoAuto: false } };
      if (url === '/api/dashboard') return { status: 401, body: { error: 'unauthenticated', message: 'Authentication required' } };
      return undefined;
    });
    renderWithProviders(<AppRoutes />);
    expect(await screen.findByText('Your session has ended. Please sign in again.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in with JSP-IT Business Suite' })).toBeInTheDocument();
    cleanup();
    // The loop guard: the server leaves ssoAuto off for a minute after going to single sign-on.
    mockFetch((url) => (url === '/api/auth/status' ? { body: { setupRequired: false, user: null, localLogin: false, sso, ssoAuto: false } } : undefined));
    renderWithProviders(<AppRoutes />, { path: '/history' });
    expect(await screen.findByRole('link', { name: 'Sign in with JSP-IT Business Suite' })).toHaveAttribute('href', '/auth/oidc/login?next=%2Fhistory');
    expect(screen.queryByText('You have signed out.')).not.toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it('never goes to single sign-on by itself with password sign-in on', async () => {
    const assign = vi.spyOn(browser, 'assign').mockImplementation(() => undefined);
    mockFetch((url) => (url === '/api/auth/status' ? { body: { setupRequired: false, user: null, localLogin: true, sso, ssoAuto: true, signedOut: true } } : undefined));
    renderWithProviders(<AppRoutes />);
    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in with JSP-IT Business Suite' })).toBeInTheDocument();
    expect(screen.queryByText('You have signed out.')).not.toBeInTheDocument();
    expect(assign).not.toHaveBeenCalled();
  });

  it('hides adding users and passwords and explains that roles come from single sign-on', async () => {
    mockFetch((url) => {
      if (url === '/api/auth/status') return { body: { setupRequired: false, user: admin, localLogin: false, sso, canChangePassword: false } };
      if (url === '/api/users') return { body: [{ ...admin, disabled: false, createdAt: '2026-06-01T08:00:00Z' }] };
      return undefined;
    });
    renderWithProviders(<AppRoutes />, { path: '/users' });
    expect(await screen.findByText('People are added and removed in the single sign-on service.')).toBeInTheDocument();
    expect(screen.getByLabelText('Role: Anna Admin')).toHaveAccessibleDescription('Set by single sign-on: the next sign-in replaces a change made here.');
    expect(screen.queryByRole('button', { name: 'Set password' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add user' })).not.toBeInTheDocument();
  });

  it('replaces the password change with a note on the settings page', async () => {
    mockFetch((url) => {
      if (url === '/api/auth/status') return { body: { setupRequired: false, user: admin, localLogin: false, sso, canChangePassword: false } };
      if (url === '/api/settings') return { body: { organizationName: '' } };
      if (url === '/api/categories') return { body: [] };
      return undefined;
    });
    renderWithProviders(<AppRoutes />, { path: '/settings' });
    expect(await screen.findByText('You sign in with single sign-on. Change your password and other sign-in details there.')).toBeInTheDocument();
    expect(screen.queryByLabelText('Current password')).not.toBeInTheDocument();
  });
});

describe('isolated mode', () => {
  const settings = (isolated: boolean, locale: 'en' | 'fi') => (url: string) => {
    if (url === '/api/auth/status') return { body: { setupRequired: false, user: { ...admin, locale }, localLogin: true, sso: null, ...(isolated ? { isolated: true } : {}) } };
    if (url === '/api/settings') return { body: { organizationName: '' } };
    if (url === '/api/categories') return { body: [] };
    return undefined;
  };

  it.each([
    ['en', 'Isolated', /makes no outbound connections/],
    ['fi', 'Eristetty', /ei ota yhteyksiä ulospäin/],
  ] as const)('is told to administrators on every page and on the settings page in %s', async (locale, badge, notice) => {
    mockFetch(settings(true, locale));
    renderWithProviders(<AppRoutes />, { path: '/settings', locale });
    expect((await screen.findAllByText(badge)).length).toBeGreaterThan(0);
    expect(screen.getByText(notice)).toBeInTheDocument();
  });

  it('shows nothing of it otherwise', async () => {
    mockFetch(settings(false, 'en'));
    renderWithProviders(<AppRoutes />, { path: '/settings' });
    await screen.findByRole('heading', { name: 'Settings' });
    expect(screen.queryByText('Isolated')).not.toBeInTheDocument();
    expect(screen.queryByText(/outbound connections/)).not.toBeInTheDocument();
  });

  it('asks for the code of the log when no administrator has a password', async () => {
    const calls = mockFetch((url) => {
      if (url === '/api/auth/status') return { body: { setupRequired: true, setupCode: true, user: null, localLogin: true, sso: null } };
      if (url === '/api/auth/setup') return { status: 400, body: { error: 'wrong_setup_code', message: 'The code is not correct' } };
      return undefined;
    });
    renderWithProviders(<AppRoutes />);
    await userEvent.type(await screen.findByLabelText('Code'), 'guess');
    expect(screen.queryByLabelText(/Organization name/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Create account/ }));
    expect(await screen.findByText(/The code is not correct/)).toBeInTheDocument();
    expect(screen.getByLabelText('Code')).toHaveAttribute('aria-invalid', 'true');
    expect(JSON.parse(String(calls.find((c) => c.url === '/api/auth/setup')?.init.body))).toMatchObject({ code: 'guess' });
  });
});
