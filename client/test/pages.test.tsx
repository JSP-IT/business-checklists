import { describe, expect, it } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRoutes } from '../src/App.tsx';
import { employee, manager, mockFetch, renderWithProviders } from './helpers.tsx';

const item = (id: number, title: string, extra: Record<string, unknown> = {}) => ({
  id, position: id - 1, title, instructions: '', required: true, done: false, doneAt: null, doneByName: '', note: '', state: 'pending', ...extra,
});

const checklist = {
  id: 7, title: 'Opening procedure', categoryId: 1, categoryName: 'Opening and closing', categoryColor: 'teal',
  assigneeId: 3, assigneeName: 'Sara Nieminen', dueDate: '2026-06-10', status: 'open', state: 'open', templateId: 2,
  templateVersion: 1, scheduleId: 1, occurrenceDate: '2026-06-10', itemCount: 2, doneCount: 0, requiredCount: 1,
  requiredDoneCount: 0, completedAt: null, completedByName: '', createdAt: '2026-06-10T04:00:00.000Z', description: 'Every morning',
  completionNote: '', createdByName: null, templateCurrentVersion: 2, source: null, comments: [],
  items: [item(1, 'Unlock the door', { instructions: 'Use the staff entrance' }), item(2, 'Water the plants', { required: false })],
  permissions: { canWork: true, canManage: false, canDelete: false },
};

const status = (user: typeof manager) => ({ body: { setupRequired: false, user, organizationName: 'Kaneli Bakery Oy' } });

describe('sign-in', () => {
  it('shows setup on an empty installation', async () => {
    mockFetch((url) => (url === '/api/auth/status' ? { body: { setupRequired: true, user: null } } : undefined));
    renderWithProviders(<AppRoutes />);
    expect(await screen.findByRole('heading', { name: 'Set up Business Checklists' })).toBeInTheDocument();
  });

  it('reports invalid credentials and sends the CSRF header', async () => {
    const calls = mockFetch((url) => {
      if (url === '/api/auth/status') return { body: { setupRequired: false, user: null } };
      if (url === '/api/auth/login') return { status: 401, body: { error: 'invalid_credentials', message: 'x' } };
      return undefined;
    });
    renderWithProviders(<AppRoutes />);
    await userEvent.type(await screen.findByLabelText('Email'), 'a@example.com');
    await userEvent.type(screen.getByLabelText('Password'), 'wrong password');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password.');
    const login = calls.find((c) => c.url === '/api/auth/login')!;
    expect((login.init.headers as Record<string, string>)['X-Requested-With']).toBe('business-checklists');
  });
});

describe('working through a checklist', () => {
  it('ticks an item off and shows who did it', async () => {
    const done = {
      ...checklist,
      doneCount: 1,
      requiredDoneCount: 1,
      items: [item(1, 'Unlock the door', { done: true, state: 'done', doneByName: 'Sara Nieminen', doneAt: '2026-06-10T04:30:00.000Z' }), checklist.items[1]],
    };
    const calls = mockFetch((url, init) => {
      if (url === '/api/auth/status') return status(employee);
      if (url === '/api/checklists/7' && init.method === 'GET') return { body: checklist };
      if (url === '/api/checklists/7/items/1' && init.method === 'PATCH') return { body: done };
      return undefined;
    });
    renderWithProviders(<AppRoutes />, { path: '/checklists/7' });

    expect(await screen.findByText('1 required item is still open.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Complete checklist/ })).toBeDisabled();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Mark “Unlock the door” as done' }));

    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Mark “Unlock the door” as done' })).toBeChecked());
    expect(screen.getByText(/Sara Nieminen, /)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Complete checklist/ })).toBeEnabled();
    const patch = calls.find((c) => c.url === '/api/checklists/7/items/1')!;
    expect(JSON.parse(String(patch.init.body))).toEqual({ done: true });
  });

  it('shows instructions on request and that the template has changed since', async () => {
    mockFetch((url) => {
      if (url === '/api/auth/status') return status(employee);
      if (url === '/api/checklists/7') return { body: checklist };
      return undefined;
    });
    renderWithProviders(<AppRoutes />, { path: '/checklists/7' });
    await userEvent.click(await screen.findByText('Instructions'));
    expect(screen.getByText('Use the staff entrance')).toBeVisible();
    expect(screen.getByText(/now version 2/)).toBeInTheDocument();
    expect(screen.getByText('Optional')).toBeInTheDocument();
  });

  it('is read-only when the user cannot work on it', async () => {
    mockFetch((url) => {
      if (url === '/api/auth/status') return status(employee);
      if (url === '/api/checklists/7') return { body: { ...checklist, permissions: { canWork: false, canManage: false, canDelete: false } } };
      return undefined;
    });
    renderWithProviders(<AppRoutes />, { path: '/checklists/7' });
    expect(await screen.findByText('You can view this checklist but not work on it.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Mark “Unlock the door” as done' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Complete checklist/ })).not.toBeInTheDocument();
  });

  it('shows where a task from another suite app came from, with a link in a new tab', async () => {
    const task = {
      ...checklist, templateId: null, templateVersion: null, templateCurrentVersion: null, scheduleId: null, occurrenceDate: null,
      title: 'Order the inventory list', description: 'Agreed in the weekly meeting.', itemCount: 1,
      items: [item(1, 'Order the inventory list')],
      source: { app: 'meeting-minutes', appName: 'Meeting Minutes', title: 'Weekly meeting 7.12.2026', url: 'https://meetings.example.test/meetings/12' },
    };
    let body: Record<string, unknown> = task;
    let user = employee;
    mockFetch((url) => {
      if (url === '/api/auth/status') return status(user);
      if (url === '/api/checklists/7') return { body };
      return undefined;
    });
    const { unmount } = renderWithProviders(<AppRoutes />, { path: '/checklists/7' });
    const link = await screen.findByRole('link', { name: /Weekly meeting 7\.12\.2026/ });
    expect(link).toHaveAttribute('href', 'https://meetings.example.test/meetings/12');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(link.closest('p')).toHaveTextContent('From Meeting Minutes: Weekly meeting 7.12.2026');
    expect(screen.queryByText('Template')).not.toBeInTheDocument();
    unmount();

    // In Finnish; an address that is not http or https is never a link.
    body = { ...task, source: { ...task.source, url: 'javascript:alert(1)' } };
    user = { ...employee, locale: 'fi' };
    renderWithProviders(<AppRoutes />, { path: '/checklists/7', locale: 'fi' });
    expect(await screen.findByText(/Sovelluksesta Kokousmuistio: Weekly meeting 7\.12\.2026/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Weekly meeting/ })).not.toBeInTheDocument();
  });

  it('links an imported task to its source', async () => {
    const source = { sourceApp: 'security-audit-toolkit', sourceUrl: 'https://audit.example.test/o/1/risks/12' };
    const body = { ...checklist, items: [{ ...item(1, 'Two-step sign-in'), ...source }, { ...item(2, 'Update the firewall'), ...source, sourceUrl: 'javascript:alert(1)' }, item(3, 'Sweep')] };
    mockFetch((url) => (url === '/api/auth/status' ? status(employee) : url === '/api/checklists/7' ? { body } : undefined));
    renderWithProviders(<AppRoutes />, { path: '/checklists/7' });
    const link = await screen.findByRole('link', { name: /Open in Security Audit Toolkit/ });
    expect(link).toHaveAttribute('href', source.sourceUrl);
    expect(link).toHaveAttribute('target', '_blank');
    expect(screen.getAllByText('From Security Audit Toolkit')).toHaveLength(2);
  });

  it('offers exports in the chosen language', async () => {
    mockFetch((url) => {
      if (url === '/api/auth/status') return status(employee);
      if (url === '/api/checklists/7') return { body: checklist };
      return undefined;
    });
    renderWithProviders(<AppRoutes />, { path: '/checklists/7' });
    expect(await screen.findByRole('link', { name: 'PDF' })).toHaveAttribute('href', '/api/checklists/7/export.pdf?lang=en');
    await userEvent.selectOptions(screen.getByLabelText('Export language'), 'fi');
    expect(screen.getByRole('link', { name: 'CSV' })).toHaveAttribute('href', '/api/checklists/7/export.csv?lang=fi');
  });
});

describe('dashboard and navigation', () => {
  const dashboard = {
    today: '2026-06-10',
    counts: { overdue: 1, dueToday: 2, open: 3, completedThisWeek: 9 },
    mine: [checklist],
    shared: [],
    overdue: [{ ...checklist, id: 8, title: 'Closing procedure', state: 'overdue', dueDate: '2026-06-09' }],
    recentlyCompleted: [],
    upcoming: [{ date: '2026-06-11', templateId: 2, title: 'Opening procedure', assigneeName: null }],
  };

  it('shows counts, my checklists with progress and overdue work', async () => {
    mockFetch((url) => {
      if (url === '/api/auth/status') return status(employee);
      if (url === '/api/dashboard') return { body: dashboard };
      return undefined;
    });
    renderWithProviders(<AppRoutes />);
    expect(await screen.findByRole('heading', { name: 'Good to see you, Sara' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /1\s*Overdue/ })).toHaveAttribute('href', '/checklists?status=overdue');
    expect(screen.getByRole('progressbar', { name: 'Progress of Opening procedure' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Closing procedure' })).toHaveAttribute('href', '/checklists/8');
    expect(screen.getByText('No shared checklists right now.')).toBeInTheDocument();
  });

  it('shows user management only to administrators', async () => {
    mockFetch((url) => {
      if (url === '/api/auth/status') return status(manager);
      if (url === '/api/dashboard') return { body: dashboard };
      return undefined;
    });
    renderWithProviders(<AppRoutes />);
    await screen.findByRole('heading', { name: 'Good to see you, Mikko' });
    expect(screen.queryByRole('link', { name: 'Users' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Templates' })).toBeInTheDocument();
  });
});

describe('template editor', () => {
  const template = {
    id: 2, title: 'Opening procedure', description: '', categoryId: null, categoryName: null, categoryColor: null, version: 2,
    itemCount: 1, scheduleCount: 0, archivedAt: null, updatedAt: 'x',
    items: [{ id: 1, position: 0, title: 'Unlock the door', instructions: '', required: true }],
    versions: [
      { version: 2, title: 'Opening procedure', itemCount: 1, createdAt: '2026-06-10T08:00:00Z', createdByName: 'Mikko Laine' },
      { version: 1, title: 'Opening procedure', itemCount: 2, createdAt: '2026-06-01T08:00:00Z', createdByName: 'Mikko Laine' },
    ],
    schedules: [],
  };

  it('adds and reorders items and reports the new version', async () => {
    const calls = mockFetch((url, init) => {
      if (url === '/api/auth/status') return status(manager);
      if (url === '/api/categories') return { body: [] };
      if (url === '/api/templates/2' && init.method === 'PUT') return { body: { ...template, version: 3, newVersion: true } };
      if (url === '/api/templates/2') return { body: template };
      return undefined;
    });
    renderWithProviders(<AppRoutes />, { path: '/templates/2' });
    await screen.findByDisplayValue('Unlock the door');
    await userEvent.click(screen.getByRole('button', { name: 'Add item' }));
    await userEvent.type(screen.getByLabelText('Item 2'), 'Count the float');
    await userEvent.click(screen.getByRole('button', { name: 'Move item 2 up' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByText(/Saved as version 3/)).toBeInTheDocument();
    const put = calls.find((c) => c.init.method === 'PUT')!;
    expect(JSON.parse(String(put.init.body)).items.map((i: { title: string }) => i.title)).toEqual(['Count the float', 'Unlock the door']);
  });

  it('is read-only for employees', async () => {
    mockFetch((url) => {
      if (url === '/api/auth/status') return status(employee);
      if (url === '/api/categories') return { body: [] };
      if (url === '/api/templates/2') return { body: template };
      return undefined;
    });
    renderWithProviders(<AppRoutes />, { path: '/templates/2' });
    expect(await screen.findByText('Only managers can change templates.')).toBeInTheDocument();
    expect(screen.getByLabelText('Title')).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Add item' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add schedule' })).not.toBeInTheDocument();
  });
});
