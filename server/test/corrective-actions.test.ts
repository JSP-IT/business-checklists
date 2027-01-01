import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { Client, makeApp, setupAdmin, userClient, type TestApp } from './helpers.ts';

// The example file of docs/corrective-actions.md: two corrective actions of Security Audit Toolkit.
const FIXTURE = readFileSync(new URL('../../docs/examples/security-audit-toolkit-corrective-actions.json', import.meta.url), 'utf8');
const STOCK_FIXTURE = readFileSync(new URL('../../docs/examples/stock-counter-discrepancy-tasks.json', import.meta.url), 'utf8');
const ids = ['7c1f0a52-3d0b-4f6e-9a57-2b8f4c6d1e90', 'e48b6d13-90a4-4c27-8f3e-5a1d7b2c0f64'] as const;
const [FIRST, SECOND] = [`security-audit-toolkit:action:${ids[0]}`, `security-audit-toolkit:action:${ids[1]}`];
const RISK_URL = 'https://audit.example.com/o/1/risks/12';

interface FileJson {
  [field: string]: unknown;
  actions: Record<string, unknown>[];
}
const example = () => JSON.parse(FIXTURE) as FileJson;
const action = (change: Record<string, unknown>) => {
  const f = example();
  Object.assign(f.actions[0]!, change);
  return f;
};

interface Preview {
  exportedAt: string;
  checklistTitle: string;
  tasks: { sourceId: string; title: string; instructions: string; shortened: boolean; dueOn: string | null; url: string | null; imported: unknown }[];
  destinations: { id: number }[];
}
interface Checklist {
  items: { title: string; instructions: string; sourceApp: string | null; sourceUrl: string | null }[];
}

let t: TestApp;
let admin: Client;
let manager: Client;
let employee: Client;

beforeEach(async () => {
  // Isolated mode: the file needs no other system.
  t = await makeApp(new Date('2027-01-01T12:00:00'), { isolated: true });
  admin = await setupAdmin(t.app);
  manager = await userClient(t.app, admin, 'manager', 'manager@example.com');
  employee = await userClient(t.app, admin, 'employee', 'employee@example.com');
});

const count = (table: 'checklists' | 'checklist_items') => (t.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
async function preview(c: Client, file: unknown = example(), lang?: 'en' | 'fi') {
  const res = await c.post('/api/corrective-actions/preview', { file, ...(lang ? { lang } : {}) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as Preview;
}
const newChecklist = (extra: Record<string, unknown> = {}) => ({ type: 'new', title: 'Security follow-up', dueDate: '2027-02-01', assigneeId: null, ...extra });
const chosen = (p: Preview) => p.tasks.map(({ sourceId, title, instructions }) => ({ sourceId, title, instructions }));
const importTasks = (c: Client, destination: unknown, tasks: unknown, file: unknown = example()) => c.post('/api/corrective-actions/import', { file, destination, tasks });
const checklist = async (c: Client, id: number | null) => (await c.get(`/api/checklists/${id}`)).json() as Checklist;

describe('importing corrective actions', () => {
  it('proposes a task for each action with the severity, the risk and the due date, in both languages', async () => {
    const en = await preview(manager);
    expect(en).toEqual({
      exportedAt: '2027-01-01T10:00:00.000Z',
      checklistTitle: 'Corrective actions of a security review',
      destinations: [],
      tasks: [
        {
          sourceId: FIRST,
          severity: 'critical',
          risk: { number: 12, title: 'Remote access lacks two-step sign-in' },
          dueOn: '2027-02-01',
          url: RISK_URL,
          title: 'Require two-step sign-in for remote access',
          instructions:
            'Turn on two-step sign-in in the VPN service for every account.\nTest it with one person first.\n\nSeverity: critical\nRisk R-12: Remote access lacks two-step sign-in\nDue: 1 Feb 2027',
          shortened: false,
          imported: null,
        },
        {
          sourceId: SECOND,
          severity: 'low',
          risk: { number: 15, title: 'Keys to the server room are not listed' },
          dueOn: null,
          url: null,
          title: 'Write down who may open the server room',
          instructions: 'Severity: low\nRisk R-15: Keys to the server room are not listed',
          shortened: false,
          imported: null,
        },
      ],
    });
    const fi = await preview(manager, example(), 'fi');
    expect(fi.checklistTitle).toBe('Tietoturvakatselmuksen korjaavat toimenpiteet');
    expect(fi.tasks[0]!.instructions).toMatch(/\n\nVakavuus: kriittinen\nRiski R-12: Remote access lacks two-step sign-in\nMääräpäivä: 1\.2\.2027$/);
    // The preview creates nothing.
    expect([count('checklists'), count('checklist_items')]).toEqual([0, 0]);
  });

  it('makes each task once, also from a newer file, and keeps the link to the risk', async () => {
    const p = await preview(manager);
    // An address in the request is not used: the link is the one of the file.
    const res = await importTasks(manager, newChecklist({ assigneeId: employee.userId }), chosen(p).map((x) => ({ ...x, sourceUrl: 'https://evil.example', url: 'https://evil.example' })));
    expect(res.statusCode, res.body).toBe(201);
    const { checklistId } = res.json() as { checklistId: number };
    expect(res.json()).toEqual({ checklistId, created: 2, alreadyImported: [] });
    expect(await checklist(employee, checklistId)).toMatchObject({
      title: 'Security follow-up',
      dueDate: '2027-02-01',
      assigneeId: employee.userId,
      source: { app: 'security-audit-toolkit', appName: 'Security Audit Toolkit', title: '', url: null },
      items: [
        { title: 'Require two-step sign-in for remote access', required: true, done: false, sourceApp: 'security-audit-toolkit', sourceUrl: RISK_URL },
        { title: 'Write down who may open the server room', required: true, done: false, sourceApp: 'security-audit-toolkit', sourceUrl: null },
      ],
    });
    expect((await manager.get(`/api/checklists/${checklistId}/export.pdf`)).statusCode).toBe(200);

    // A newer file has the first action with other texts, and one more.
    const newer = { ...example(), exportedAt: '2027-01-15T08:30:00.1234567+02:00' };
    Object.assign(newer.actions[0]!, { title: 'Another title', severity: 'high', url: 'https://audit.example.com/o/1/risks/99' });
    newer.actions[1]!.id = 'a-new-one';
    const again = await preview(manager, newer);
    expect(again.tasks.map((x) => x.imported)).toEqual([{ checklist: { id: checklistId, title: 'Security follow-up', status: 'open' } }, null]);
    expect((await importTasks(admin, { type: 'existing', checklistId }, chosen(again), newer)).json()).toEqual({ checklistId, created: 1, alreadyImported: [FIRST] });
    const { items } = await checklist(manager, checklistId);
    expect(items.map((i) => [i.title, i.sourceUrl])).toEqual([
      ['Require two-step sign-in for remote access', RISK_URL],
      ['Write down who may open the server room', null],
      ['Write down who may open the server room', null],
    ]);
    const nothing = await importTasks(manager, newChecklist(), chosen(p));
    expect([nothing.statusCode, nothing.json()]).toEqual([200, { checklistId: null, created: 0, alreadyImported: [FIRST, SECOND] }]);
    expect(count('checklists')).toBe(1);
  });

  it('shares a checklist with the tasks of a stock count', async () => {
    const { checklistId } = (await importTasks(manager, newChecklist(), chosen(await preview(manager)))).json() as { checklistId: number };
    const file = JSON.parse(STOCK_FIXTURE) as unknown;
    const stock = (await manager.post('/api/discrepancy-tasks/preview', { file })).json() as Preview;
    expect(stock.destinations.map((d) => d.id)).toEqual([checklistId]);
    const res = await manager.post('/api/discrepancy-tasks/import', { file, destination: { type: 'existing', checklistId }, tasks: chosen(stock) });
    expect(res.json()).toMatchObject({ checklistId, created: 2 });
    expect((await checklist(manager, checklistId)).items.map((i) => [i.sourceApp, i.sourceUrl])).toEqual([
      ['security-audit-toolkit', RISK_URL],
      ['security-audit-toolkit', null],
      ['stock-counter', null],
      ['stock-counter', null],
    ]);
  });

  it('shortens instructions that are too long for a task, never the facts after them', async () => {
    const p = await preview(manager, action({ instructions: 'ä'.repeat(8000) }));
    expect(p.tasks.map((x) => x.shortened)).toEqual([true, false]);
    expect(p.tasks[0]!.instructions).toHaveLength(4000);
    expect(p.tasks[0]!.instructions).toMatch(/ä…\n\nSeverity: critical\nRisk R-12: Remote access lacks two-step sign-in\nDue: 1 Feb 2027$/);
    expect((await importTasks(manager, newChecklist(), chosen(p))).json()).toMatchObject({ created: 2 });
  });

  it('needs a session, and gives an employee only their own checklists', async () => {
    for (const path of ['preview', 'import']) expect((await new Client(t.app).post(`/api/corrective-actions/${path}`, { file: example() })).statusCode).toBe(401);
    const p = await preview(employee);
    const shared = (await importTasks(manager, newChecklist(), chosen(p).slice(0, 1))).json() as { checklistId: number };
    expect((await preview(employee)).destinations).toEqual([]);
    expect((await importTasks(employee, { type: 'existing', checklistId: shared.checklistId }, chosen(p).slice(1))).statusCode).toBe(403);
    const own = (await importTasks(employee, newChecklist({ assigneeId: manager.userId }), chosen(p).slice(1))).json() as { checklistId: number };
    expect(await checklist(employee, own.checklistId)).toMatchObject({ assigneeId: employee.userId });
  });
});

describe('checking the file of corrective actions', () => {
  it('refuses what is not right, in the preview and in the import, and says why in both languages', async () => {
    const many = { ...example(), actions: Array.from({ length: 201 }, (_, i) => ({ ...example().actions[0], id: `a-${i}` })) };
    const url = 'Action 1: the address must begin with http:// or https:// and have at most 500 characters.';
    const risk = 'Action 1: the risk must have a whole number and a title of 1 to 300 characters.';
    const cases: [string, unknown, string, string][] = [
      ['nothing', null, 'unsupported_format', 'Not a business-suite/corrective-actions file of security-audit-toolkit'],
      ['a stock count', JSON.parse(STOCK_FIXTURE), 'unsupported_format', 'Not a business-suite/corrective-actions file of security-audit-toolkit'],
      ['another source', { ...example(), source: 'another-app' }, 'unsupported_format', 'Not a business-suite/corrective-actions file of security-audit-toolkit'],
      ['a newer version', { ...example(), version: 2 }, 'unsupported_version', 'This app reads version 1 of the file, not 2'],
      ['no version', { ...example(), version: '1' }, 'invalid_file', 'version: Expected a whole number'],
      ['no time', { ...example(), exportedAt: '1.1.2027' }, 'invalid_actions', 'The time of saving is missing or wrong.'],
      ['no list', { ...example(), actions: undefined }, 'invalid_actions', 'The list of actions is missing.'],
      ['no actions', { ...example(), actions: [] }, 'invalid_actions', 'There are no corrective actions in the file.'],
      ['too many actions', many, 'invalid_actions', 'There are more than 200 actions in the file, and at most 200 can be imported at a time.'],
      ['the same action twice', { ...example(), actions: [example().actions[0], example().actions[0]] }, 'invalid_actions', 'The same action is in the file twice.'],
      ['not an action', { ...example(), actions: [example().actions[0], 'text'] }, 'invalid_actions', 'Action 2: this is not a corrective action.'],
      ['no id', action({ id: '' }), 'invalid_actions', 'Action 1: the id must have 1 to 50 letters, digits or the marks . _ : -'],
      ['a too long id', action({ id: 'x'.repeat(51) }), 'invalid_actions', 'Action 1: the id must have 1 to 50 letters, digits or the marks . _ : -'],
      ['an empty title', action({ title: ' ' }), 'invalid_actions', 'Action 1: the title must have 1 to 300 characters and no control characters.'],
      ['a too long title', action({ title: 'x'.repeat(301) }), 'invalid_actions', 'Action 1: the title must have 1 to 300 characters and no control characters.'],
      ['too long instructions', action({ instructions: 'x'.repeat(8001) }), 'invalid_actions', 'Action 1: the instructions must be text of at most 8000 characters and no control characters.'],
      ['control characters', action({ instructions: 'a\u0000b' }), 'invalid_actions', 'Action 1: the instructions must be text of at most 8000 characters and no control characters.'],
      ['an impossible date', action({ dueOn: '2027-02-30' }), 'invalid_actions', 'Action 1: the due date must be a real date such as 2027-02-01.'],
      ['an unknown severity', action({ severity: 'toString' }), 'invalid_actions', 'Action 1: the severity must be critical, high, medium or low.'],
      ['no risk', action({ risk: null }), 'invalid_actions', risk],
      ['a risk number as text', action({ risk: { number: '12', title: 'Risk' } }), 'invalid_actions', risk],
      ['a script as the address', action({ url: 'javascript:alert(1)' }), 'invalid_actions', url],
      ['a file as the address', action({ url: 'file:///etc/passwd' }), 'invalid_actions', url],
      ['a too long address', action({ url: `https://audit.example.com/${'x'.repeat(500)}` }), 'invalid_actions', url],
    ];
    const tasks = [{ sourceId: FIRST, title: 'Task' }];
    for (const [what, file, error, message] of cases) {
      for (const res of [await manager.post('/api/corrective-actions/preview', { file, lang: 'en' }), await importTasks(manager, newChecklist(), tasks, file)]) {
        expect([res.statusCode, res.json()], what).toEqual([400, { error, message }]);
      }
      const fi = (await manager.post('/api/corrective-actions/preview', { file, lang: 'fi' })).json() as { error: string; message: string };
      expect(fi.error, what).toBe(error);
      if (error === 'invalid_actions') expect(fi.message, what).not.toBe(message);
    }
    expect((await manager.post('/api/corrective-actions/preview', { file: action({ url: 'ftp://audit.example.com' }), lang: 'fi' })).json().message).toBe(
      'Toimenpide 1: osoitteen alussa pitää olla http:// tai https://, ja siinä saa olla enintään 500 merkkiä.',
    );
    expect((await importTasks(manager, newChecklist(), [{ sourceId: `${FIRST}0`, title: 'Task' }])).json().error).toBe('unknown_task');
    expect(count('checklists')).toBe(0);
  });

  it('takes 200 actions and fields it does not know, and refuses a larger body', async () => {
    const big = { ...example(), appVersion: '9.9.9', actions: Array.from({ length: 200 }, (_, i) => ({ ...example().actions[0], id: `a-${i}`, assignee: 'secret' })) };
    const p = await preview(manager, big);
    expect(p.tasks).toHaveLength(200);
    expect(JSON.stringify(p)).not.toContain('secret');
    expect((await importTasks(manager, newChecklist(), chosen(p), big)).json()).toMatchObject({ created: 200 });
    expect((await manager.post('/api/corrective-actions/preview', { file: { ...example(), extra: 'x'.repeat(1024 * 1024 + 2048) } })).statusCode).toBe(413);
  });
});
