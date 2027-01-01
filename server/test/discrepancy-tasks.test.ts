import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it } from 'vitest';
import { Client, makeApp, setupAdmin, userClient, type TestApp } from './helpers.ts';
import { loadMigrations, migrate, openDatabase } from '../src/db/database.ts';

// The example file of docs/discrepancy-tasks.md: two discrepancies chosen in Stock Counter. The repository of Stock
// Counter has the same file, and its test checks that the app writes exactly this.
const FIXTURE = readFileSync(new URL('../../docs/examples/stock-counter-discrepancy-tasks.json', import.meta.url), 'utf8');
const TODAY = '2026-06-10';
const [FIRST, SECOND] = ['stock-counter:discrepancy:3f2a9c0d5b7e4816a1c4d8e2f6079b35-12', 'stock-counter:discrepancy:3f2a9c0d5b7e4816a1c4d8e2f6079b35-41'] as const;

interface FileJson {
  format: string;
  formatVersion: unknown;
  count: Record<string, unknown>;
  tasks: Record<string, unknown>[];
}
const example = () => JSON.parse(FIXTURE) as FileJson;

interface Preview {
  count: { name: string; completedAt: string };
  checklistTitle: string;
  tasks: {
    sourceId: string;
    kind: string;
    expected: string | null;
    counted: string | null;
    difference: string;
    title: string;
    instructions: string;
    imported: { checklist: { id: number; title: string; status: string } | null } | null;
  }[];
  destinations: { id: number; title: string; assigneeName: string | null }[];
}
interface Result {
  checklistId: number | null;
  created: number;
  alreadyImported: string[];
}

let t: TestApp;
let admin: Client;
let manager: Client;
let employee: Client;
let other: Client;

beforeEach(async () => {
  // Isolated mode: the file needs no other system.
  t = await makeApp(new Date(`${TODAY}T09:00:00`), { isolated: true });
  admin = await setupAdmin(t.app);
  manager = await userClient(t.app, admin, 'manager', 'manager@example.com');
  employee = await userClient(t.app, admin, 'employee', 'employee@example.com');
  other = await userClient(t.app, admin, 'employee', 'other@example.com');
});

const count = (table: 'checklists' | 'checklist_items') => (t.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

async function preview(c: Client, file: unknown = example(), lang?: 'en' | 'fi') {
  const res = await c.post('/api/discrepancy-tasks/preview', { file, ...(lang ? { lang } : {}) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as Preview;
}

const newChecklist = (extra: Record<string, unknown> = {}) => ({ type: 'new', title: 'Stock count follow-up', dueDate: '2026-06-17', assigneeId: null, ...extra });
const chosen = (p: Preview) => p.tasks.map(({ sourceId, title, instructions }) => ({ sourceId, title, instructions }));
const importTasks = (c: Client, destination: unknown, tasks: unknown, file: unknown = example()) => c.post('/api/discrepancy-tasks/import', { file, destination, tasks });

async function startChecklist(assigneeId: number | null, title = 'Warehouse week') {
  const templates = (await manager.get('/api/templates')).json() as { id: number }[];
  const templateId = templates[0]?.id ?? ((await manager.post('/api/templates', { title: 'Warehouse', items: [{ title: 'Sweep' }, { title: 'Lock up' }] })).json() as { id: number }).id;
  const res = await manager.post('/api/checklists', { templateId, dueDate: '2026-06-12', assigneeId, title });
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as { id: number }).id;
}

describe('importing the discrepancies of a stock count', () => {
  it('makes exactly two tasks of two discrepancies, and none when the file is imported again', async () => {
    const p = await preview(manager);
    expect(p.tasks.map((x) => [x.sourceId, x.imported])).toEqual([[FIRST, null], [SECOND, null]]);
    // The preview creates nothing.
    expect([count('checklists'), count('checklist_items')]).toEqual([0, 0]);

    const res = await importTasks(manager, newChecklist(), chosen(p));
    expect(res.statusCode, res.body).toBe(201);
    const first = res.json() as Result;
    expect(first).toEqual({ checklistId: expect.any(Number), created: 2, alreadyImported: [] });
    expect([count('checklists'), count('checklist_items')]).toEqual([1, 2]);
    const checklist = (await manager.get(`/api/checklists/${first.checklistId}`)).json();
    expect(checklist).toMatchObject({
      title: 'Stock count follow-up',
      dueDate: '2026-06-17',
      status: 'open',
      source: { app: 'stock-counter', appName: 'Stock Counter', title: 'Varasto, joulukuu 2026', url: null },
      items: [
        { title: 'Investigate missing stock: Espressopavut 500 g', required: true, done: false, sourceApp: 'stock-counter' },
        { title: 'Check the storage location: Mausteseos irtomyynti', required: true, done: false, sourceApp: 'stock-counter' },
      ],
    });

    // The same file again: the preview tells where the tasks are, and importing them anyway makes nothing, for the
    // same person and for another one.
    const place = { checklist: { id: first.checklistId, title: 'Stock count follow-up', status: 'open' } };
    expect((await preview(manager)).tasks.map((x) => x.imported)).toEqual([place, place]);
    for (const c of [manager, admin]) {
      const again = await importTasks(c, newChecklist(), chosen(p));
      expect(again.statusCode, again.body).toBe(200);
      expect(again.json()).toEqual({ checklistId: null, created: 0, alreadyImported: [FIRST, SECOND] });
    }
    expect([count('checklists'), count('checklist_items')]).toEqual([1, 2]);

    // Also when the tasks are done and the checklist is completed; a deleted checklist frees them.
    for (const item of checklist.items) await manager.patch(`/api/checklists/${first.checklistId}/items/${item.id}`, { done: true });
    expect((await manager.post(`/api/checklists/${first.checklistId}/complete`)).statusCode).toBe(200);
    expect((await importTasks(manager, newChecklist(), chosen(p))).json()).toMatchObject({ created: 0 });
    expect((await admin.delete(`/api/checklists/${first.checklistId}`)).statusCode).toBe(204);
    expect((await preview(manager)).tasks.map((x) => x.imported)).toEqual([null, null]);
    expect((await importTasks(manager, newChecklist(), chosen(p))).json()).toMatchObject({ created: 2 });
  });

  it('proposes the texts in both languages and keeps the edited ones', async () => {
    const en = await preview(manager);
    expect(en).toMatchObject({ count: { name: 'Varasto, joulukuu 2026', completedAt: '2026-12-30T14:05:00.000Z' }, checklistTitle: 'Stock count discrepancies: Varasto, joulukuu 2026' });
    expect(en.tasks[0]).toMatchObject({ kind: 'missing', expected: '20 kpl', counted: '18 kpl', difference: '−2 kpl' });
    expect(en.tasks[1]).toMatchObject({ kind: 'not_listed', expected: null, counted: '2.25 kg', difference: '+2.25 kg' });
    const fi = await preview(manager, example(), 'fi');
    expect(fi.checklistTitle).toBe('Inventaarion poikkeamat: Varasto, joulukuu 2026');
    expect(fi.tasks[0]!.title).toBe('Selvitä puuttuva tavara: Espressopavut 500 g');
    expect(fi.tasks[1]!.instructions).toBe(
      'Inventaario: Varasto, joulukuu 2026\nTuote: Mausteseos irtomyynti\nViivakoodi: 2000123000992\nSijainti: Kylmiö\nOdotettu: ei tuotelistalla\nLaskettu: 2,25 kg\nErotus: +2,25 kg',
    );

    const surplus = example();
    Object.assign(surplus.tasks[0]!, { counted: '20.5', difference: '0.5' });
    Object.assign(surplus.tasks[1]!, { expected: '3', counted: null, difference: '-3' });
    const s = await preview(manager, surplus);
    expect(s.tasks.map((x) => [x.kind, x.title])).toEqual([
      ['surplus', 'Resolve an inventory discrepancy: Espressopavut 500 g'],
      ['missing', 'Investigate missing stock: Mausteseos irtomyynti'],
    ]);
    expect(s.tasks[1]!.instructions).toContain('Counted: not counted');

    // Only the chosen task, with the person's own words.
    const res = await importTasks(manager, newChecklist(), [{ sourceId: SECOND, title: '  Ask Sara about the <b>spice</b>  ', instructions: 'Shelf B?' }]);
    expect(res.json()).toMatchObject({ created: 1 });
    const { items } = (await manager.get(`/api/checklists/${(res.json() as Result).checklistId}`)).json() as { items: { title: string; instructions: string }[] };
    expect(items.map((i) => [i.title, i.instructions])).toEqual([['Ask Sara about the <b>spice</b>', 'Shelf B?']]);
    // The other one can still be imported, together with the one that is there already.
    expect((await importTasks(manager, newChecklist(), chosen(en))).json()).toMatchObject({ created: 1, alreadyImported: [SECOND] });
  });

  it('adds the tasks to the end of an open checklist and leaves its own items as they are', async () => {
    const id = await startChecklist(null);
    const before = (await manager.get(`/api/checklists/${id}`)).json() as { items: object[] };
    const p = await preview(manager);
    expect(p.destinations).toEqual([{ id, title: 'Warehouse week', dueDate: '2026-06-12', assigneeName: null }]);
    const res = await importTasks(manager, { type: 'existing', checklistId: id }, chosen(p));
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toEqual({ checklistId: id, created: 2, alreadyImported: [] });
    const after = (await manager.get(`/api/checklists/${id}`)).json() as { source: unknown; itemCount: number; items: { position: number; sourceApp: string | null }[] };
    expect(after.items.slice(0, 2)).toEqual(before.items);
    expect(after.items.map((i) => i.sourceApp)).toEqual([null, null, 'stock-counter', 'stock-counter']);
    expect(new Set(after.items.map((i) => i.position)).size).toBe(4);
    expect(after).toMatchObject({ source: null, itemCount: 4 });
  });
});

describe('who may import, and where', () => {
  it('needs a session and the request header', async () => {
    const anonymous = new Client(t.app);
    for (const url of ['/api/discrepancy-tasks/preview', '/api/discrepancy-tasks/import']) {
      expect((await anonymous.post(url, { file: example() })).statusCode).toBe(401);
      const res = await t.app.inject({ method: 'POST', url, headers: { cookie: manager.cookie }, payload: { file: example() } });
      expect(res.statusCode).toBe(403);
    }
  });

  it('gives an employee only their own checklists, also when the request says otherwise', async () => {
    const own = await startChecklist(employee.userId, 'Own');
    const shared = await startChecklist(null, 'Shared');
    const others = await startChecklist(other.userId, 'Of someone else');
    const p = await preview(employee);
    expect(p.destinations.map((d) => d.id)).toEqual([own]);
    expect((await preview(manager)).destinations.map((d) => d.id)).toEqual([own, shared, others]);

    const items = count('checklist_items');
    expect((await importTasks(employee, { type: 'existing', checklistId: shared }, chosen(p))).statusCode).toBe(403);
    // Not even its existence is told.
    expect((await importTasks(employee, { type: 'existing', checklistId: others }, chosen(p))).statusCode).toBe(404);
    expect((await importTasks(employee, { type: 'existing', checklistId: 9999 }, chosen(p))).statusCode).toBe(404);
    expect(count('checklist_items')).toBe(items);

    // A new checklist goes to the employee, whoever is named.
    const res = await importTasks(employee, newChecklist({ assigneeId: other.userId }), chosen(p).slice(0, 1));
    expect((await employee.get(`/api/checklists/${(res.json() as Result).checklistId}`)).json()).toMatchObject({ assigneeId: employee.userId });
    expect((await importTasks(employee, { type: 'existing', checklistId: own }, chosen(p).slice(1))).json()).toMatchObject({ checklistId: own, created: 1 });
    // Someone who may not open the checklist learns only that the task is there.
    expect((await preview(other)).tasks.map((x) => x.imported)).toEqual([{ checklist: null }, { checklist: null }]);
  });

  it('refuses closed checklists, example data, tasks of other apps and inactive people', async () => {
    const p = await preview(manager);
    const cancelled = await startChecklist(null);
    await manager.post(`/api/checklists/${cancelled}/cancel`);
    const demo = await startChecklist(null);
    t.db.prepare('UPDATE checklists SET demo = 1 WHERE id = ?').run(demo);
    const task = await startChecklist(null);
    t.db.prepare("UPDATE checklists SET source_app = 'meeting-minutes', suite_key = 'meeting-minutes:action:7:business-checklists' WHERE id = ?").run(task);
    expect((await preview(manager)).destinations).toEqual([]);
    for (const [checklistId, error] of [[cancelled, 'not_open'], [demo, 'not_a_destination'], [task, 'not_a_destination']] as const) {
      const res = await importTasks(manager, { type: 'existing', checklistId }, chosen(p));
      expect([res.statusCode, res.json().error]).toEqual([409, error]);
    }
    await admin.patch(`/api/users/${other.userId}`, { disabled: true });
    const res = await importTasks(manager, newChecklist({ assigneeId: other.userId }), chosen(p));
    expect([res.statusCode, res.json().error]).toEqual([409, 'unknown_user']);
    // The refused import left nothing behind.
    expect((await preview(manager)).tasks.every((x) => x.imported === null)).toBe(true);
  });
});

describe('checking the file', () => {
  it('refuses other files, newer versions and broken content, in the preview and in the import', async () => {
    const task = (change: Record<string, unknown>) => {
      const f = example();
      Object.assign(f.tasks[0]!, change);
      return f;
    };
    const cases: [string, unknown, string, RegExp][] = [
      ['not an object', 'text', 'unsupported_format', /Not a/],
      ['nothing', null, 'unsupported_format', /Not a/],
      ['another file', { ...example(), format: 'price-list-builder-backup' }, 'unsupported_format', /Not a/],
      ['a newer version', { ...example(), formatVersion: 2 }, 'unsupported_version', /version 1/],
      ['no version', { ...example(), formatVersion: '1' }, 'invalid_file', /formatVersion/],
      ['no tasks', { ...example(), tasks: [] }, 'invalid_file', /tasks/],
      ['too many tasks', { ...example(), tasks: Array.from({ length: 201 }, (_, i) => ({ ...example().tasks[0], sourceId: `${FIRST}${i}` })) }, 'invalid_file', /At most 200/],
      ['the same task twice', { ...example(), tasks: [example().tasks[0], example().tasks[0]] }, 'invalid_file', /twice/],
      ['a foreign id', task({ sourceId: 'meeting-minutes:action:7' }), 'invalid_file', /tasks\.0\.sourceId/],
      ['a number as a quantity', task({ counted: 18 }), 'invalid_file', /tasks\.0\.counted/],
      ['four decimals', task({ counted: '18.0001' }), 'invalid_file', /tasks\.0\.counted/],
      ['a negative count', task({ counted: '-18', difference: '-38' }), 'invalid_file', /tasks\.0\.counted/],
      ['a too large quantity', task({ counted: '1000000001', difference: '999999981' }), 'invalid_file', /tasks\.0\.counted/],
      ['a wrong difference', task({ difference: '-3' }), 'invalid_file', /tasks\.0\.difference/],
      ['no difference', task({ counted: '20', difference: '0' }), 'invalid_file', /tasks\.0\.difference/],
      ['no product', task({ product: { location: 'Hylly A' } }), 'invalid_file', /tasks\.0\.product/],
      ['a too long name', task({ product: { name: 'x'.repeat(301) } }), 'invalid_file', /tasks\.0\.product\.name/],
      ['control characters', task({ product: { name: 'Coffee\u0000' } }), 'invalid_file', /tasks\.0\.product\.name/],
      ['no time', { ...example(), count: { name: 'Count' } }, 'invalid_file', /count\.completedAt/],
    ];
    const tasks = [{ sourceId: FIRST, title: 'Task' }];
    for (const [what, file, error, message] of cases) {
      for (const res of [await manager.post('/api/discrepancy-tasks/preview', { file }), await importTasks(manager, newChecklist(), tasks, file)]) {
        expect([res.statusCode, res.json().error], what).toEqual([400, error]);
        expect(res.json().message, what).toMatch(message);
      }
    }
    expect(count('checklists')).toBe(0);
  });

  it('takes a file with 200 tasks and fields it does not know, and refuses a larger body', async () => {
    const long = 'ä'.repeat(300);
    const big = {
      ...example(),
      appVersion: '9.9.9',
      tasks: Array.from({ length: 200 }, (_, i) => ({ ...example().tasks[0], sourceId: `${FIRST}${i}`, price: 'secret', product: { name: long, sku: long.slice(0, 100), location: long.slice(0, 100) } })),
    };
    const p = await preview(manager, big);
    expect(p.tasks).toHaveLength(200);
    expect(p.tasks[0]!.title).toHaveLength(300);
    expect(JSON.stringify(p)).not.toContain('secret');
    expect((await importTasks(manager, newChecklist(), chosen(p), big)).json()).toMatchObject({ created: 200 });
    expect((await manager.post('/api/discrepancy-tasks/preview', { file: { ...example(), extra: 'x'.repeat(1024 * 1024 + 2048) } })).statusCode).toBe(413);
  });

  it('checks the chosen tasks and the destination', async () => {
    const task = { sourceId: FIRST, title: 'Task', instructions: '' };
    const cases: [string, unknown, unknown, string][] = [
      ['a task that is not in the file', newChecklist(), [{ ...task, sourceId: `${FIRST}9` }], 'unknown_task'],
      ['no tasks', newChecklist(), [], 'validation'],
      ['the same task twice', newChecklist(), [task, task], 'validation'],
      ['an empty title', newChecklist(), [{ ...task, title: ' ' }], 'validation'],
      ['too long instructions', newChecklist(), [{ ...task, instructions: 'x'.repeat(4001) }], 'validation'],
      ['no destination', undefined, [task], 'validation'],
      ['an unknown destination', { type: 'all' }, [task], 'validation'],
      ['an impossible date', newChecklist({ dueDate: '2026-02-30' }), [task], 'validation'],
    ];
    for (const [what, destination, tasks, error] of cases) {
      const res = await importTasks(manager, destination, tasks);
      expect([res.statusCode, res.json().error], what).toEqual([400, error]);
    }
    expect(count('checklists')).toBe(0);
  });

  it('neutralizes formulas from the file in the CSV export', async () => {
    const file = example();
    file.tasks[0]!.product = { name: '=HYPERLINK("https://evil.example")' };
    const res = await importTasks(manager, newChecklist({ title: '=1+1' }), [{ sourceId: FIRST, title: '=1+2' }], file);
    const csv = (await manager.get(`/api/checklists/${(res.json() as Result).checklistId}/export.csv?lang=en`)).body;
    expect(csv).toContain("'=1+1");
    expect(csv).toContain("'=1+2");
  });
});

describe('the database migration', () => {
  it('keeps the checklists of version 0.9.0 and then takes imports', () => {
    const dir = mkdtempSync(join(tmpdir(), 'bc-migration-'));
    const path = join(dir, 'app.db');
    try {
      const old = new DatabaseSync(path);
      migrate(old, loadMigrations().filter((m) => m.version <= 6));
      const ts = '2026-06-01T08:00:00.000Z';
      old.prepare("INSERT INTO checklists (id, title, due_date, created_at, updated_at) VALUES (1, 'Opening', '2026-06-01', ?, ?)").run(ts, ts);
      old.exec("INSERT INTO checklist_items (checklist_id, position, title, done, note) VALUES (1, 0, 'Unlock', 1, 'ok'), (1, 1, 'Coffee', 0, '')");
      const before = old.prepare('SELECT * FROM checklist_items ORDER BY id').all();
      old.close();

      const db = openDatabase(path);
      expect(db.prepare('SELECT * FROM checklist_items ORDER BY id').all()).toEqual(before.map((r) => ({ ...r, source_id: null, source_url: '' })));
      const add = (id: string | null) => db.prepare("INSERT INTO checklist_items (checklist_id, position, title, source_id) VALUES (1, 2, 'New', ?)").run(id);
      add(null);
      add(FIRST);
      expect(() => add(FIRST)).toThrow(/UNIQUE/);
      db.close();
      openDatabase(path).close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
