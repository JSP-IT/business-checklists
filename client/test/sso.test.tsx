import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRoutes } from '../src/App.tsx';
import { browser } from '../src/browser.ts';
import { manager, mockFetch, renderWithProviders } from './helpers.tsx';

const admin = { ...manager, id: 1, name: 'Anna Admin', email: 'admin@example.com', role: 'admin' };
const sso = { providerName: 'JSP Business Suite' };
const dashboard = { today: '2026-06-10', counts: { overdue: 0, dueToday: 0, open: 0, completedThisWeek: 0 }, mine: [], shared: [], overdue: [], recentlyCompleted: [], upcoming: [] };

describe('single sign-on', () => {
  it('offers only single sign-on when password sign-in is off', async () => {
    mockFetch((url) => (url === '/api/auth/status' ? { body: { setupRequired: false, user: null, localLogin: false, sso } } : undefined));
    renderWithProviders(<AppRoutes />, { path: '/checklists?status=overdue' });
    const button = await screen.findByRole('link', { name: 'Sign in with JSP Business Suite' });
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
    expect(await screen.findByRole('link', { name: 'Back to JSP Business Suite' })).toHaveAttribute('href', 'https://suite.example.test');
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('https://auth.example.test/logout?id_token_hint=x'));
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
