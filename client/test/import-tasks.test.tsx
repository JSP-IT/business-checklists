import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AppRoutes } from '../src/App.tsx';
import { employee, manager, mockFetch, renderWithProviders } from './helpers.tsx';

const SOURCE = 'stock-counter:discrepancy:3f2a9c0d5b7e4816a1c4d8e2f6079b35-';
const task = (n: number, name: string, extra: Record<string, unknown> = {}) => ({
  sourceId: `${SOURCE}${n}`, kind: 'missing', product: { sku: `SKU-${n}`, barcode: '', name, location: 'Shelf A', unit: 'pcs' },
  expected: '20 pcs', counted: '18 pcs', difference: '−2 pcs', title: `Investigate missing stock: ${name}`, instructions: `Product: ${name}`, imported: null, ...extra,
});
const preview = {
  count: { name: 'December count', completedAt: '2026-12-30T14:05:00.000Z' },
  checklistTitle: 'Stock count discrepancies: December count',
  tasks: [task(1, 'Espresso beans'), task(2, 'Spice mix'), task(3, 'Tea', { imported: { checklist: { id: 5, title: 'Earlier follow-up', status: 'open' } } })],
  destinations: [{ id: 9, title: 'Warehouse week', dueDate: '2026-12-31', assigneeName: null }],
};
const FILE = { format: 'stock-counter-discrepancy-tasks', formatVersion: 1 };
const file = (content = JSON.stringify(FILE)) => new File([content], 'tasks.json', { type: 'application/json' });

function open(user: typeof manager, answers: Record<string, { status?: number; body: unknown }>, locale: 'en' | 'fi' = 'en') {
  const calls = mockFetch((url) => {
    if (url === '/api/auth/status') return { body: { setupRequired: false, user: { ...user, locale }, organizationName: '' } };
    if (url === '/api/users/directory') return { body: [{ id: 3, name: 'Sara Nieminen', email: 'sara@example.com' }] };
    return answers[url];
  });
  renderWithProviders(<AppRoutes />, { path: '/checklists/import', locale });
  return calls;
}
const sent = (calls: ReturnType<typeof mockFetch>, url: string) => calls.filter((c) => c.url === url).map((c) => JSON.parse(String(c.init.body)) as unknown);

describe('importing tasks from a stock count', () => {
  it('shows the tasks first and creates the chosen ones with the edited texts only after the confirmation', async () => {
    const calls = open(manager, {
      '/api/discrepancy-tasks/preview': { body: preview },
      '/api/discrepancy-tasks/import': { status: 201, body: { checklistId: 12, created: 1, alreadyImported: [] } },
    });
    await userEvent.upload(await screen.findByLabelText('Task file'), file());
    expect(await screen.findByText(/3 discrepancies in the file/)).toBeInTheDocument();
    expect(sent(calls, '/api/discrepancy-tasks/preview')).toEqual([{ file: FILE, lang: 'en' }]);

    // The task that is in the app already is told apart and cannot be chosen.
    const earlier = screen.getByRole('region', { name: 'Imported earlier' });
    expect(within(earlier).getByText('Already imported')).toBeInTheDocument();
    expect(within(earlier).getByRole('link', { name: 'Earlier follow-up' })).toHaveAttribute('href', '/checklists/5');
    expect(within(earlier).queryByRole('checkbox')).toBeNull();

    await userEvent.click(screen.getByRole('checkbox', { name: '2. Spice mix' }));
    const description = screen.getByLabelText(/Description of item 1/);
    await userEvent.clear(description);
    await userEvent.type(description, 'Look behind the oven');
    expect(screen.getByText('1 task will be created in the new checklist “Stock count discrepancies: December count”.')).toBeInTheDocument();
    expect(sent(calls, '/api/discrepancy-tasks/import')).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Create 1 task' }));
    expect(await screen.findByText('1 task was created.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the checklist' })).toHaveAttribute('href', '/checklists/12');
    expect(sent(calls, '/api/discrepancy-tasks/import')).toEqual([
      {
        file: FILE,
        destination: { type: 'new', title: 'Stock count discrepancies: December count', dueDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), assigneeId: null },
        tasks: [{ sourceId: `${SOURCE}1`, title: 'Investigate missing stock: Espresso beans', instructions: 'Look behind the oven' }],
      },
    ]);
  });

  it('adds to an open checklist, and tells when someone imported the same tasks in the meantime', async () => {
    const calls = open(employee, {
      '/api/discrepancy-tasks/preview': { body: preview },
      '/api/discrepancy-tasks/import': { body: { checklistId: null, created: 0, alreadyImported: [`${SOURCE}1`, `${SOURCE}2`] } },
    }, 'fi');
    await userEvent.upload(await screen.findByLabelText('Tehtävätiedosto'), file());
    await userEvent.click(await screen.findByRole('radio', { name: 'Avoin tarkistuslista' }));
    expect(screen.getByRole('button', { name: 'Luo 2 tehtävää' })).toBeDisabled();
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Tarkistuslista' }), '9');
    await userEvent.click(screen.getByRole('button', { name: 'Luo 2 tehtävää' }));
    expect(await screen.findByText('2 tehtävää oli jo sovelluksessa, eikä niitä luotu uudelleen.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Avaa tarkistuslista' })).toBeNull();
    expect(sent(calls, '/api/discrepancy-tasks/import')).toMatchObject([{ destination: { type: 'existing', checklistId: 9 } }]);
  });

  it('says what is wrong with a file and sends nothing that cannot be a task file', async () => {
    const calls = open(manager, {
      '/api/discrepancy-tasks/preview': { status: 400, body: { error: 'unsupported_version', message: 'This app reads version 1' } },
    });
    const input = await screen.findByLabelText('Task file');
    await userEvent.upload(input, file('SKU;Name'));
    expect(await screen.findByRole('alert')).toHaveTextContent('The file could not be read.');
    await userEvent.upload(input, file('"' + 'x'.repeat(1024 * 1024) + '"'));
    expect(await screen.findByText('The file is larger than 1 MB.')).toBeInTheDocument();
    expect(sent(calls, '/api/discrepancy-tasks/preview')).toEqual([]);
    await userEvent.upload(input, file());
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('newer version of Stock Counter'));
    expect(screen.queryByRole('button', { name: /Create/ })).toBeNull();
  });
});

describe('importing corrective actions', () => {
  const RISK_URL = 'https://audit.example.com/o/1/risks/12';
  const action = (n: number, title: string, extra: Record<string, unknown> = {}) => ({
    sourceId: `security-audit-toolkit:action:${n}`, severity: 'high', risk: { number: n, title: `Risk ${n}` }, dueOn: null, url: null,
    title, instructions: 'Severity: high', shortened: false, imported: null, ...extra,
  });
  const actions = {
    exportedAt: '2027-01-01T10:00:00.000Z',
    checklistTitle: 'Corrective actions of a security review',
    tasks: [
      action(12, 'Two-step sign-in', { severity: 'critical', dueOn: '2027-02-01', url: RISK_URL }),
      action(13, 'Update the firewall', { dueOn: '2027-01-20', url: 'javascript:alert(1)', shortened: true }),
      action(14, 'List the keys', { imported: { checklist: { id: 5, title: 'Earlier follow-up', status: 'open' } } }),
    ],
    destinations: [],
  };
  const ACTIONS = { format: 'business-suite/corrective-actions', version: 1 };

  it('shows the facts with a link to the risk, and proposes the earliest due date of the chosen ones', async () => {
    const calls = open(manager, {
      '/api/corrective-actions/preview': { body: actions },
      '/api/corrective-actions/import': { status: 201, body: { checklistId: 12, created: 1, alreadyImported: [] } },
    });
    await userEvent.upload(await screen.findByLabelText('Task file'), file(JSON.stringify(ACTIONS)));
    expect(await screen.findByText(/3 actions in the file/)).toBeInTheDocument();
    expect(screen.getByText(/Nothing is sent back to Security Audit Toolkit/)).toBeInTheDocument();
    expect(screen.getByText(/Severity: critical · Due: 1 Feb(ruary)? 2027/)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /^Risk R-12: Risk 12 *\(opens in a new tab\)$/ });
    expect(link).toHaveAttribute('href', RISK_URL);
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    // Only http and https addresses become links.
    expect(screen.getByText(/Risk R-13: Risk 13/)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Risk R-13/ })).toBeNull();
    expect(screen.getByLabelText(/Description of item 2/)).toHaveAccessibleDescription(/have been shortened/);
    expect(within(screen.getByRole('region', { name: 'Imported earlier' })).getByRole('link', { name: 'Earlier follow-up' })).toHaveAttribute('href', '/checklists/5');

    const due = screen.getByLabelText('Due date');
    expect(due).toHaveValue('2027-01-20');
    await userEvent.click(screen.getByRole('checkbox', { name: '2. Update the firewall' }));
    expect(due).toHaveValue('2027-02-01');
    await userEvent.selectOptions(screen.getByRole('combobox'), '3');
    await userEvent.click(screen.getByRole('button', { name: 'Create 1 task' }));
    expect(await screen.findByText('1 task was created.')).toBeInTheDocument();
    expect(sent(calls, '/api/corrective-actions/import')).toEqual([
      {
        file: ACTIONS,
        destination: { type: 'new', title: 'Corrective actions of a security review', dueDate: '2027-02-01', assigneeId: 3 },
        tasks: [{ sourceId: 'security-audit-toolkit:action:12', title: 'Two-step sign-in', instructions: 'Severity: high' }],
      },
    ]);
    expect(calls.filter((c) => c.url.startsWith('/api/discrepancy-tasks'))).toEqual([]);
  });

  it('keeps a due date that the person chose', async () => {
    open(manager, { '/api/corrective-actions/preview': { body: actions } });
    await userEvent.upload(await screen.findByLabelText('Task file'), file(JSON.stringify(ACTIONS)));
    const due = await screen.findByLabelText('Due date');
    fireEvent.change(due, { target: { value: '2027-03-15' } });
    await userEvent.click(screen.getByRole('checkbox', { name: '2. Update the firewall' }));
    expect(due).toHaveValue('2027-03-15');
  });

  it('says what is wrong with the file in the language of the page', async () => {
    const answers: Record<string, { status?: number; body: unknown }> = {
      '/api/corrective-actions/preview': { status: 400, body: { error: 'invalid_actions', message: 'Toimenpide 1: määräpäivän pitää olla oikea päivä, esimerkiksi 2027-02-01.' } },
    };
    const calls = open(manager, answers, 'fi');
    const input = await screen.findByLabelText('Tehtävätiedosto');
    await userEvent.upload(input, file(JSON.stringify(ACTIONS)));
    expect(await screen.findByRole('alert')).toHaveTextContent('Mitään ei tuotu. Toimenpide 1: määräpäivän pitää olla oikea päivä, esimerkiksi 2027-02-01.');
    expect(sent(calls, '/api/corrective-actions/preview')).toEqual([{ file: ACTIONS, lang: 'fi' }]);
    answers['/api/corrective-actions/preview'] = { status: 400, body: { error: 'unsupported_version', message: 'This app reads version 1' } };
    await userEvent.upload(input, file(JSON.stringify(ACTIONS)));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('uudemmalla versiolla sovelluksesta Tietoturvakatselmus'));
  });
});
