import { beforeEach, describe, expect, it } from 'vitest';
import { Client, makeApp, setupAdmin, userClient, type TestApp } from './helpers.ts';
import { openDatabase } from '../src/db/database.ts';
import { seed } from '../src/seed.ts';

// The test clock starts on Wednesday 10 June 2026 at 09:00 local time.
const TODAY = '2026-06-10';

const ITEMS = [
  { title: 'Unlock the door', instructions: 'Use the staff entrance', required: true },
  { title: 'Check fridge temperatures', instructions: '', required: true },
  { title: 'Water the plants', instructions: '', required: false },
];

async function createTemplate(c: Client, overrides: Record<string, unknown> = {}) {
  const res = await c.post('/api/templates', { title: 'Opening procedure', description: 'Every morning', items: ITEMS, ...overrides });
  expect(res.statusCode, res.body).toBe(201);
  return JSON.parse(res.body) as { id: number; version: number; items: { id: number; title: string }[] };
}

async function startChecklist(c: Client, templateId: number, body: Record<string, unknown> = {}) {
  const res = await c.post('/api/checklists', { templateId, dueDate: TODAY, ...body });
  expect(res.statusCode, res.body).toBe(201);
  return JSON.parse(res.body) as ChecklistJson;
}

interface ChecklistJson {
  id: number;
  title: string;
  status: string;
  state: string;
  assigneeId: number | null;
  templateVersion: number;
  doneCount: number;
  itemCount: number;
  completedByName: string;
  completionNote: string;
  items: { id: number; title: string; done: boolean; doneByName: string; state: string; note: string }[];
  comments: { authorName: string; body: string }[];
  permissions: { canWork: boolean; canManage: boolean; canDelete: boolean };
}

const json = <T>(res: { body: string }) => JSON.parse(res.body) as T;

let t: TestApp;
let admin: Client;
let manager: Client;
let employee: Client;
let other: Client;

beforeEach(async () => {
  t = await makeApp(new Date(`${TODAY}T09:00:00`));
  admin = await setupAdmin(t.app);
  manager = await userClient(t.app, admin, 'manager', 'manager@example.com');
  employee = await userClient(t.app, admin, 'employee', 'employee@example.com');
  other = await userClient(t.app, admin, 'employee', 'other@example.com');
});

describe('authentication and security', () => {
  it('requires a session for the API', async () => {
    const anon = new Client(t.app);
    expect((await anon.get('/api/dashboard')).statusCode).toBe(401);
    expect((await anon.get('/api/checklists')).statusCode).toBe(401);
    expect((await anon.get('/api/templates')).statusCode).toBe(401);
  });

  it('rejects state-changing requests without the CSRF header', async () => {
    const res = await manager.request('POST', '/api/templates', { title: 'x', items: ITEMS }, { 'x-requested-with': 'evil' });
    expect(res.statusCode).toBe(403);
  });

  it('sends security headers and no-store on API responses', async () => {
    const res = await manager.get('/api/dashboard');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('locks sign-in after repeated failures', async () => {
    const c = new Client(t.app);
    for (let i = 0; i < 10; i++) await c.post('/api/auth/login', { email: 'manager@example.com', password: 'wrong password!' });
    const res = await c.post('/api/auth/login', { email: 'manager@example.com', password: 'another secret phrase' });
    expect(res.statusCode).toBe(429);
  });

  it('allows setup only once', async () => {
    const res = await new Client(t.app).post('/api/auth/setup', { name: 'X', email: 'x@example.com', password: 'long enough password' });
    expect(res.statusCode).toBe(409);
  });
});

describe('permissions', () => {
  it('lets only managers and admins maintain templates and categories', async () => {
    expect((await employee.post('/api/templates', { title: 'x', items: ITEMS })).statusCode).toBe(403);
    expect((await employee.post('/api/categories', { name: 'Cleaning' })).statusCode).toBe(403);
    expect((await manager.post('/api/categories', { name: 'Cleaning' })).statusCode).toBe(201);
    await createTemplate(manager);
  });

  it('lets only admins manage users and settings', async () => {
    expect((await manager.get('/api/users')).statusCode).toBe(403);
    expect((await manager.put('/api/settings', { organizationName: 'X' })).statusCode).toBe(403);
    expect((await admin.put('/api/settings', { organizationName: 'X' })).statusCode).toBe(200);
  });

  it('hides other employees’ checklists from employees', async () => {
    const tpl = await createTemplate(manager);
    const mine = await startChecklist(manager, tpl.id, { assigneeId: employee.userId });
    const theirs = await startChecklist(manager, tpl.id, { assigneeId: other.userId, title: 'Theirs' });
    const shared = await startChecklist(manager, tpl.id, { title: 'Shared' });

    const list = json<{ items: { id: number }[] }>(await employee.get('/api/checklists'));
    expect(list.items.map((c) => c.id).sort()).toEqual([mine.id, shared.id].sort());
    expect((await employee.get(`/api/checklists/${theirs.id}`)).statusCode).toBe(404);
    expect((await employee.patch(`/api/checklists/${theirs.id}/items/${theirs.items[0]!.id}`, { done: true })).statusCode).toBe(404);
    expect((await employee.get(`/api/checklists/${theirs.id}/export.pdf`)).statusCode).toBe(404);

    // Shared checklists can be worked on by anyone.
    const res = await employee.patch(`/api/checklists/${shared.id}/items/${shared.items[0]!.id}`, { done: true });
    expect(res.statusCode).toBe(200);
    expect(json<ChecklistJson>(res).items[0]!.doneByName).toBe('employee user');

    // Managers see everything.
    expect(json<{ total: number }>(await manager.get('/api/checklists')).total).toBe(3);
  });

  it('starts employees’ own checklists for themselves only', async () => {
    const tpl = await createTemplate(manager);
    const c = await startChecklist(employee, tpl.id, { assigneeId: other.userId });
    expect(c.assigneeId).toBe(employee.userId);
    expect(c.permissions).toEqual({ canWork: true, canManage: false, canDelete: false });
  });

  it('keeps reassigning, cancelling, reopening and deleting for managers and admins', async () => {
    const tpl = await createTemplate(manager);
    const c = await startChecklist(manager, tpl.id, { assigneeId: employee.userId });
    expect((await employee.patch(`/api/checklists/${c.id}`, { assigneeId: null })).statusCode).toBe(403);
    expect((await employee.post(`/api/checklists/${c.id}/cancel`, {})).statusCode).toBe(403);
    expect((await manager.delete(`/api/checklists/${c.id}`)).statusCode).toBe(403);

    const patched = json<ChecklistJson>(await manager.patch(`/api/checklists/${c.id}`, { assigneeId: null, dueDate: '2026-06-12' }));
    expect(patched.assigneeId).toBeNull();
    expect((await manager.post(`/api/checklists/${c.id}/cancel`, { note: 'Closed for inventory' })).statusCode).toBe(200);
    expect((await admin.delete(`/api/checklists/${c.id}`)).statusCode).toBe(204);
  });
});

describe('templates and versioning', () => {
  it('adds a version when the content changes, not when only the category changes', async () => {
    const tpl = await createTemplate(manager);
    const cat = json<{ id: number }>(await manager.post('/api/categories', { name: 'Opening and closing', color: 'teal' }));

    const sameContent = json<{ version: number; newVersion: boolean }>(
      await manager.put(`/api/templates/${tpl.id}`, { title: 'Opening procedure', description: 'Every morning', categoryId: cat.id, items: ITEMS }),
    );
    expect(sameContent).toMatchObject({ version: 1, newVersion: false });

    const changed = json<{ version: number; newVersion: boolean; versions: unknown[] }>(
      await manager.put(`/api/templates/${tpl.id}`, { title: 'Opening procedure', description: 'Every morning', categoryId: cat.id, items: [...ITEMS, { title: 'Count the float' }] }),
    );
    expect(changed).toMatchObject({ version: 2, newVersion: true });
    expect(changed.versions).toHaveLength(2);

    const v1 = json<{ items: unknown[] }>(await manager.get(`/api/templates/${tpl.id}/versions/1`));
    expect(v1.items).toHaveLength(3);
    expect((await manager.get(`/api/templates/${tpl.id}/versions/9`)).statusCode).toBe(404);
  });

  it('preserves historical checklist results when the template changes', async () => {
    const tpl = await createTemplate(manager);
    const c = await startChecklist(manager, tpl.id, { assigneeId: employee.userId });
    for (const item of c.items.slice(0, 2)) await employee.patch(`/api/checklists/${c.id}/items/${item.id}`, { done: true });
    await employee.post(`/api/checklists/${c.id}/complete`, { note: 'All good' });

    await manager.put(`/api/templates/${tpl.id}`, { title: 'Morning routine', items: [{ title: 'Something completely different' }] });

    const after = json<ChecklistJson>(await manager.get(`/api/checklists/${c.id}`));
    expect(after.title).toBe('Opening procedure');
    expect(after.templateVersion).toBe(1);
    expect(after.items.map((i) => i.title)).toEqual(ITEMS.map((i) => i.title));
    expect(after.items.map((i) => i.state)).toEqual(['done', 'done', 'skipped']);

    const next = await startChecklist(manager, tpl.id);
    expect(next.title).toBe('Morning routine');
    expect(next.templateVersion).toBe(2);
    expect(next.items).toHaveLength(1);
  });

  it('validates templates', async () => {
    expect((await manager.post('/api/templates', { title: 'Empty', items: [] })).statusCode).toBe(400);
    expect((await manager.post('/api/templates', { title: ' ', items: ITEMS })).statusCode).toBe(400);
    expect((await manager.post('/api/templates', { title: 'x', items: ITEMS, categoryId: 999 })).statusCode).toBe(409);
    expect((await manager.post('/api/templates', { title: 'bad\u0007', items: ITEMS })).statusCode).toBe(400);
  });

  it('does not start checklists from archived templates', async () => {
    const tpl = await createTemplate(manager);
    await manager.post(`/api/templates/${tpl.id}/archive`);
    expect((await manager.post('/api/checklists', { templateId: tpl.id, dueDate: TODAY })).statusCode).toBe(409);
    expect(json<unknown[]>(await manager.get('/api/templates'))).toHaveLength(0);
    expect(json<unknown[]>(await manager.get('/api/templates?archived=only'))).toHaveLength(1);
  });

  it('duplicates a template as a new version-1 template', async () => {
    const tpl = await createTemplate(manager);
    const copy = json<{ id: number }>(await manager.post(`/api/templates/${tpl.id}/duplicate`, { title: 'Weekend opening' }));
    const detail = json<{ title: string; version: number; items: unknown[] }>(await manager.get(`/api/templates/${copy.id}`));
    expect(detail).toMatchObject({ title: 'Weekend opening', version: 1 });
    expect(detail.items).toHaveLength(3);
  });

  it('keeps category names unique and uncategorizes templates of a removed category', async () => {
    const cat = json<{ id: number }>(await manager.post('/api/categories', { name: 'Safety', color: 'rose' }));
    expect((await manager.post('/api/categories', { name: 'safety' })).statusCode).toBe(409);
    const tpl = await createTemplate(manager, { categoryId: cat.id });
    expect((await manager.delete(`/api/categories/${cat.id}`)).statusCode).toBe(204);
    expect(json<{ categoryId: number | null }>(await manager.get(`/api/templates/${tpl.id}`)).categoryId).toBeNull();
  });
});

describe('completing checklists', () => {
  it('records who did each item and when, and completes once required items are done', async () => {
    const tpl = await createTemplate(manager);
    const c = await startChecklist(manager, tpl.id, { assigneeId: employee.userId });
    expect(c.items.map((i) => i.state)).toEqual(['pending', 'pending', 'pending']);

    await employee.patch(`/api/checklists/${c.id}/items/${c.items[0]!.id}`, { done: true, note: 'Door was already open' });
    const early = await employee.post(`/api/checklists/${c.id}/complete`, {});
    expect(early.statusCode).toBe(409);
    expect(json<{ error: string }>(early).error).toBe('required_items_open');

    t.clock.now = new Date(`${TODAY}T09:05:00`);
    const r = json<ChecklistJson>(await employee.patch(`/api/checklists/${c.id}/items/${c.items[1]!.id}`, { done: true }));
    expect(r.doneCount).toBe(2);
    expect(r.items[0]).toMatchObject({ done: true, doneByName: 'employee user', note: 'Door was already open' });

    const done = json<ChecklistJson>(await employee.post(`/api/checklists/${c.id}/complete`, { note: 'Fridge 2 at +7 °C, reported' }));
    expect(done).toMatchObject({ status: 'completed', state: 'completed', completedByName: 'employee user', completionNote: 'Fridge 2 at +7 °C, reported' });
    expect(done.permissions.canWork).toBe(false);

    // Completed checklists are locked.
    expect((await employee.patch(`/api/checklists/${c.id}/items/${c.items[2]!.id}`, { done: true })).statusCode).toBe(409);
    expect((await employee.post(`/api/checklists/${c.id}/reopen`)).statusCode).toBe(403);
    const reopened = json<ChecklistJson>(await manager.post(`/api/checklists/${c.id}/reopen`));
    expect(reopened).toMatchObject({ status: 'open', completedByName: '' });
    expect(reopened.items.filter((i) => i.done)).toHaveLength(2);
  });

  it('unchecking an item clears who did it', async () => {
    const tpl = await createTemplate(manager);
    const c = await startChecklist(manager, tpl.id);
    await manager.patch(`/api/checklists/${c.id}/items/${c.items[0]!.id}`, { done: true });
    const r = json<ChecklistJson>(await manager.patch(`/api/checklists/${c.id}/items/${c.items[0]!.id}`, { done: false }));
    expect(r.items[0]).toMatchObject({ done: false, doneByName: '' });
    expect((await manager.patch(`/api/checklists/${c.id}/items/${c.items[0]!.id}`, {})).statusCode).toBe(400);
    expect((await manager.patch(`/api/checklists/${c.id}/items/999999`, { done: true })).statusCode).toBe(404);
  });

  it('marks open checklists and their pending items overdue after the due date', async () => {
    const tpl = await createTemplate(manager);
    const c = await startChecklist(manager, tpl.id, { assigneeId: employee.userId });
    await employee.patch(`/api/checklists/${c.id}/items/${c.items[0]!.id}`, { done: true });

    t.clock.now = new Date('2026-06-11T08:00:00');
    const later = json<ChecklistJson>(await employee.get(`/api/checklists/${c.id}`));
    expect(later.state).toBe('overdue');
    expect(later.items.map((i) => i.state)).toEqual(['done', 'overdue', 'overdue']);
    const dash = json<{ counts: { overdue: number; dueToday: number } }>(await employee.get('/api/dashboard'));
    expect(dash.counts).toMatchObject({ overdue: 1, dueToday: 0 });
    expect(json<{ total: number }>(await employee.get('/api/checklists?status=overdue')).total).toBe(1);
    expect(json<{ total: number }>(await employee.get('/api/checklists?status=open')).total).toBe(0);
  });

  it('adds comments, also on completed checklists', async () => {
    const tpl = await createTemplate(manager);
    const c = await startChecklist(manager, tpl.id, { assigneeId: employee.userId });
    expect((await employee.post(`/api/checklists/${c.id}/comments`, { body: 'The grinder needs service' })).statusCode).toBe(201);
    expect((await employee.post(`/api/checklists/${c.id}/comments`, { body: '   ' })).statusCode).toBe(400);
    expect((await other.post(`/api/checklists/${c.id}/comments`, { body: 'Sneaky' })).statusCode).toBe(404);
    const detail = json<ChecklistJson>(await manager.get(`/api/checklists/${c.id}`));
    expect(detail.comments).toEqual([expect.objectContaining({ authorName: 'employee user', body: 'The grinder needs service' })]);
  });
});

describe('recurring schedules', () => {
  const weekly = (assigneeId: number | null = null) => ({
    frequency: 'weekly',
    weekdays: [1, 2, 3, 4, 5],
    startDate: '2026-06-01',
    assigneeId,
  });

  it('creates today’s checklist when a schedule is added, without back-filling the past', async () => {
    const tpl = await createTemplate(manager);
    const res = await manager.post(`/api/templates/${tpl.id}/schedules`, weekly(employee.userId));
    expect(res.statusCode, res.body).toBe(201);
    expect(json<{ nextOccurrences: string[] }>(res).nextOccurrences).toEqual(['2026-06-10', '2026-06-11', '2026-06-12']);

    const list = json<{ items: { dueDate: string; assigneeId: number; occurrenceDate: string }[] }>(await manager.get('/api/checklists'));
    expect(list.items).toEqual([expect.objectContaining({ dueDate: TODAY, assigneeId: employee.userId, occurrenceDate: TODAY })]);
  });

  it('creates each occurrence exactly once', async () => {
    const tpl = await createTemplate(manager);
    await manager.post(`/api/templates/${tpl.id}/schedules`, weekly());
    for (let i = 0; i < 3; i++) await manager.get('/api/dashboard');
    expect(t.app.ctx.checklists.generateDue()).toBe(0);

    t.clock.now = new Date('2026-06-15T07:00:00'); // Monday; Thursday and Friday were missed
    expect(json<{ total: number }>(await manager.get('/api/checklists?status=all')).total).toBe(4);
    t.clock.now = new Date('2026-06-15T18:00:00');
    expect(t.app.ctx.checklists.generateDue()).toBe(0);
    const dates = t.db.prepare('SELECT occurrence_date AS d FROM checklists ORDER BY d').all().map((r) => (r as { d: string }).d);
    expect(dates).toEqual(['2026-06-10', '2026-06-11', '2026-06-12', '2026-06-15']);
  });

  it('catches up at most a week of missed occurrences', async () => {
    const tpl = await createTemplate(manager);
    await manager.post(`/api/templates/${tpl.id}/schedules`, { frequency: 'daily', startDate: TODAY });
    t.clock.now = new Date('2026-07-10T08:00:00');
    expect(t.app.ctx.checklists.generateDue()).toBe(7);
    const first = t.db.prepare('SELECT MIN(occurrence_date) AS d FROM checklists WHERE occurrence_date > ?').get(TODAY) as { d: string };
    expect(first.d).toBe('2026-07-04');
  });

  it('applies the due offset and leaves paused schedules and archived templates alone', async () => {
    const tpl = await createTemplate(manager);
    const monthly = json<{ id: number }>(
      await manager.post(`/api/templates/${tpl.id}/schedules`, { frequency: 'monthly', monthDay: 1, startDate: '2026-06-01', dueOffsetDays: 7 }),
    );
    t.clock.now = new Date('2026-07-01T08:00:00');
    expect(t.app.ctx.checklists.generateDue()).toBe(1);
    expect((t.db.prepare('SELECT due_date AS d FROM checklists').get() as { d: string }).d).toBe('2026-07-08');

    await manager.put(`/api/schedules/${monthly.id}`, { frequency: 'monthly', monthDay: 1, startDate: '2026-06-01', dueOffsetDays: 7, active: false });
    t.clock.now = new Date('2026-08-01T08:00:00');
    expect(t.app.ctx.checklists.generateDue()).toBe(0);

    await manager.put(`/api/schedules/${monthly.id}`, { frequency: 'monthly', monthDay: 1, startDate: '2026-06-01', dueOffsetDays: 7, active: true });
    expect(t.db.prepare('SELECT COUNT(*) AS n FROM checklists').get()).toEqual({ n: 2 });
    await manager.post(`/api/templates/${tpl.id}/archive`);
    t.clock.now = new Date('2026-09-01T08:00:00');
    expect(t.app.ctx.checklists.generateDue()).toBe(0);
  });

  it('creates shared checklists when the responsible person is deactivated', async () => {
    const tpl = await createTemplate(manager);
    await manager.post(`/api/templates/${tpl.id}/schedules`, { frequency: 'daily', startDate: '2026-06-11', assigneeId: employee.userId });
    await admin.patch(`/api/users/${employee.userId}`, { disabled: true });
    t.clock.now = new Date('2026-06-11T08:00:00');
    t.app.ctx.checklists.generateDue();
    expect((t.db.prepare('SELECT assignee_id AS a FROM checklists').get() as { a: number | null }).a).toBeNull();
  });

  it('rejects invalid rules and previews valid ones', async () => {
    const tpl = await createTemplate(manager);
    expect((await manager.post(`/api/templates/${tpl.id}/schedules`, { frequency: 'weekly', startDate: TODAY })).statusCode).toBe(400);
    expect((await manager.post(`/api/templates/${tpl.id}/schedules`, { frequency: 'daily', startDate: TODAY, assigneeId: 9999 })).statusCode).toBe(409);
    expect((await employee.post(`/api/templates/${tpl.id}/schedules`, { frequency: 'daily', startDate: TODAY })).statusCode).toBe(403);
    const preview = json<{ dates: string[] }>(
      await manager.post('/api/schedules/preview', { frequency: 'monthly', monthDay: 31, startDate: '2026-06-01' }),
    );
    expect(preview.dates).toEqual(['2026-06-30', '2026-07-31', '2026-08-31', '2026-09-30', '2026-10-31']);
  });

  it('shows upcoming occurrences on the dashboard', async () => {
    const tpl = await createTemplate(manager);
    await manager.post(`/api/templates/${tpl.id}/schedules`, { frequency: 'weekly', weekdays: [5], startDate: '2026-06-01' });
    const dash = json<{ upcoming: { date: string; title: string }[] }>(await employee.get('/api/dashboard'));
    // The next seven days: Thursday 11 June to Wednesday 17 June.
    expect(dash.upcoming).toEqual([expect.objectContaining({ date: '2026-06-12', title: 'Opening procedure' })]);
  });
});

describe('search, history and exports', () => {
  async function completedChecklist(note = '') {
    const tpl = await createTemplate(manager);
    const c = await startChecklist(manager, tpl.id, { assigneeId: employee.userId });
    for (const item of c.items.slice(0, 2)) await employee.patch(`/api/checklists/${c.id}/items/${item.id}`, { done: true, note });
    await employee.post(`/api/checklists/${c.id}/complete`, { note: '=cmd|calc' });
    return c;
  }

  it('searches titles and item notes and filters history by completion date', async () => {
    await completedChecklist('Fridge at +9 °C');
    expect(json<{ total: number }>(await manager.get('/api/checklists?status=completed&q=%2B9')).total).toBe(1);
    expect(json<{ total: number }>(await manager.get('/api/checklists?status=completed&q=freezer')).total).toBe(0);
    expect(json<{ total: number }>(await manager.get(`/api/checklists?status=completed&from=${TODAY}&to=${TODAY}`)).total).toBe(1);
    expect(json<{ total: number }>(await manager.get('/api/checklists?status=completed&from=2026-06-11')).total).toBe(0);
    expect(json<{ total: number }>(await manager.get('/api/checklists?status=completed&q=100%25')).total).toBe(0);
    expect((await manager.get('/api/checklists?status=bogus')).statusCode).toBe(400);
  });

  it('exports a checklist as PDF', async () => {
    const c = await completedChecklist();
    const res = await employee.get(`/api/checklists/${c.id}/export.pdf?lang=fi`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(`attachment; filename="opening-procedure-${TODAY}.pdf"`);
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('exports history as CSV in the chosen language without live formulas', async () => {
    await completedChecklist();
    const en = await manager.get('/api/checklists/export.csv?status=completed&lang=en');
    expect(en.headers['content-type']).toBe('text/csv; charset=utf-8');
    const lines = en.body.replace(/^\uFEFF/, '').trim().split('\r\n');
    expect(en.body.startsWith('\uFEFF')).toBe(true);
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/^Checklist ID,Checklist,Category,Responsible,Due date,Status/);
    expect(lines[1]).toContain(',Completed,');
    expect(lines[1]).toContain(",'=cmd|calc");
    expect(lines[3]).toContain('Water the plants,no,no');

    const fi = await manager.get('/api/checklists/export.csv?status=completed&lang=fi');
    expect(fi.body).toContain('Listan tunniste;Tarkistuslista;');
    expect(fi.body).toContain(';Valmis;');
  });

  it('limits CSV exports to what the user may see', async () => {
    await completedChecklist();
    const csv = (await other.get('/api/checklists/export.csv?status=completed')).body;
    expect(csv.replace(/^\uFEFF/, '').trim().split('\r\n')).toHaveLength(1);
  });
});

describe('sample data', () => {
  it.each(['en', 'fi'] as const)('loads in %s', async (lang) => {
    const db = openDatabase(':memory:');
    await seed(db, new Date(`${TODAY}T09:00:00`), { lang });
    const counts = db.prepare("SELECT status, COUNT(*) AS n FROM checklists GROUP BY status ORDER BY status").all() as { status: string; n: number }[];
    expect(counts.find((c) => c.status === 'completed')!.n).toBeGreaterThan(10);
    expect(counts.find((c) => c.status === 'open')!.n).toBeGreaterThanOrEqual(3);
    expect((db.prepare('SELECT COUNT(*) AS n FROM templates').get() as { n: number }).n).toBe(7);
    expect((db.prepare('SELECT MAX(version) AS v FROM template_versions').get() as { v: number }).v).toBe(2);
    const title = (db.prepare('SELECT title FROM template_versions WHERE version = 2').get() as { title: string }).title;
    expect(title).toBe(lang === 'fi' ? 'Aamun avausrutiini' : 'Opening procedure');
    await expect(seed(db)).rejects.toThrow(/already has users/);
  });
});
