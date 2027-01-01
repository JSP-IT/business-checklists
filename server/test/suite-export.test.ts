import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, makeApp, setupAdmin, userClient, type TestApp } from './helpers.ts';
import { person, startProvider, type FakeProvider } from './oidc-provider.ts';
import { loadConfig, type Config } from '../src/config.ts';
import { hasPassword } from '../src/auth/password.ts';

const CLIENT_ID = 'business-checklists';
const { version: APP_VERSION } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version: string };
const TODAY = '2026-06-10';
const FORMAT = 'business-checklists-suite-export';

let provider: FakeProvider;
beforeAll(async () => {
  provider = await startProvider();
});
afterAll(async () => {
  await provider.close();
});

function ssoConfig(): Partial<Config> {
  const c = loadConfig({
    NODE_ENV: 'test',
    OIDC_ISSUER: provider.issuer,
    OIDC_CLIENT_SECRET: 'test-secret',
    PUBLIC_URL: 'https://checklists.example.test',
  });
  return { oidc: c.oidc, publicUrl: c.publicUrl, localLogin: c.localLogin };
}

const sso = () => makeApp(new Date(`${TODAY}T09:00:00`), ssoConfig());
const tokenOf = (sub: string, email: string, role: string) => provider.sign(person(sub, email, CLIENT_ID, role));
const adminToken = () => tokenOf('sub-admin', ADMIN.email, 'admin');

type Doc = {
  contract: number;
  app: string;
  format: string;
  formatVersion: number;
  appVersion: string;
  exportedAt: string;
  users: { ref: string; email: string; name: string; active: boolean; prefs: Record<string, unknown> }[];
  data: Record<string, unknown> & { settings: { organizationName: string } } & Record<string, Record<string, unknown>[]>;
  counts: Record<string, number>;
};

const call = (t: TestApp, method: 'GET' | 'POST', url: string, token?: string, body?: unknown) =>
  t.app.inject({
    method,
    url,
    headers: token ? { authorization: `Bearer ${token}` } : {},
    ...(body !== undefined ? { payload: body as object } : {}),
  });
const exportOf = async (t: TestApp) => {
  const res = await call(t, 'GET', '/api/suite/export', await adminToken());
  expect(res.statusCode, res.body).toBe(200);
  expect(res.headers['content-type']).toMatch(/^application\/json/);
  expect(res.headers['cache-control']).toBe('no-store');
  return res.json() as Doc;
};
const importInto = async (t: TestApp, document: unknown, extra: Record<string, unknown> = {}) =>
  call(t, 'POST', '/api/suite/import', await adminToken(), { contract: 1, exportId: '5b0c7c9e-2f4e-4a51-9d1c-7f0b8c4a2e11', document, ...extra });
const statusOf = async (t: TestApp) => (await call(t, 'GET', '/api/suite/import', await adminToken())).json() as Record<string, unknown>;
const n = (t: TestApp, sql: string) => (t.db.prepare(sql).get() as { n: number }).n;
const withoutTime = (d: Doc) => ({ ...d, exportedAt: undefined });

/** An app with varied own data of every kind, demo data, and real data that refers to demo data. */
async function filledApp() {
  const t = await sso();
  const admin = await setupAdmin(t.app);
  // The administrator works through the suite too: the token's name becomes the user's name.
  await call(t, 'GET', '/api/suite/demo', await adminToken());
  const manager = await userClient(t.app, admin, 'manager', 'manager@example.com');
  const employee = await userClient(t.app, admin, 'employee', 'employee@example.com');
  expect((await employee.request('PATCH', '/api/me', { locale: 'fi', name: 'Eeva Työntekijä' })).statusCode).toBe(200);
  const leaver = await userClient(t.app, admin, 'manager', 'leaver@example.com');

  const kitchen = (await admin.post('/api/categories', { name: 'Kitchen', color: 'orange' })).json() as { id: number };
  await admin.post('/api/categories', { name: 'Office', color: 'blue' });
  const opening = (await manager.post('/api/templates', {
    title: 'Opening',
    description: 'Every morning',
    categoryId: kitchen.id,
    items: [{ title: 'Unlock', instructions: 'Back door first' }, { title: 'Coffee', required: false }],
  })).json() as { id: number };
  // A second version.
  expect((await manager.put(`/api/templates/${opening.id}`, { title: 'Opening routine', categoryId: kitchen.id, items: [{ title: 'Unlock' }, { title: 'Coffee' }, { title: 'Lights' }] })).statusCode).toBe(200);
  const old = (await admin.post('/api/templates', { title: 'Old routine', items: [{ title: 'Something' }] })).json() as { id: number };
  expect((await admin.post(`/api/templates/${old.id}/archive`)).statusCode).toBe(200);
  expect((await admin.post(`/api/templates/${opening.id}/schedules`, { frequency: 'weekly', weekdays: [1, 3, 5], startDate: '2026-06-01', assigneeId: employee.userId })).statusCode).toBe(201);
  expect((await admin.post(`/api/templates/${opening.id}/schedules`, { frequency: 'monthly', interval: 2, monthDay: 31, startDate: '2026-01-31', endDate: '2027-12-31', dueOffsetDays: 3, active: false })).statusCode).toBe(201);

  const done = (await admin.post('/api/checklists', { templateId: opening.id, dueDate: '2026-06-09', assigneeId: employee.userId, title: 'Opening Tuesday' })).json() as { id: number };
  const detail = (await employee.get(`/api/checklists/${done.id}`)).json() as { items: { id: number }[] };
  for (const item of detail.items) expect((await employee.patch(`/api/checklists/${done.id}/items/${item.id}`, { done: true, note: 'ok' })).statusCode).toBe(200);
  expect((await employee.post(`/api/checklists/${done.id}/complete`, { note: 'All good' })).statusCode).toBe(200);
  expect((await employee.post(`/api/checklists/${done.id}/comments`, { body: 'Done early\nsee notes' })).statusCode).toBe(201);
  expect((await leaver.post(`/api/checklists/${done.id}/comments`, { body: 'Thanks' })).statusCode).toBe(201);
  // Then the person leaves.
  expect((await admin.patch(`/api/users/${leaver.userId}`, { disabled: true })).statusCode).toBe(200);
  const cancelled = (await admin.post('/api/checklists', { templateId: opening.id, dueDate: '2026-06-12', assigneeId: null })).json() as { id: number };
  expect((await admin.post(`/api/checklists/${cancelled.id}/cancel`, { note: 'Not needed' })).statusCode).toBe(200);
  // A task from Meeting Minutes, with its source and Idempotency-Key.
  const task = await t.app.inject({
    method: 'POST',
    url: '/api/suite/tasks',
    headers: { authorization: `Bearer ${await adminToken()}`, 'idempotency-key': 'meeting-minutes:action:7:business-checklists' },
    payload: { target: 'new', title: 'Order the list', due: '2026-06-15', assignee: 'employee@example.com', source: { app: 'meeting-minutes', title: 'Weekly https://meetings.old.example/x', url: 'https://meetings.old.example/meetings/12' } },
  });
  expect(task.statusCode, task.body).toBe(201);

  // Demo data, and real records that refer to it.
  expect((await call(t, 'POST', '/api/suite/demo', await adminToken())).statusCode).toBe(200);
  const maija = (t.db.prepare("SELECT id FROM users WHERE demo = 1 AND name = 'Maija Virtanen'").get() as { id: number }).id;
  const demoTemplate = (t.db.prepare('SELECT id, category_id FROM templates WHERE demo = 1 ORDER BY id LIMIT 1').get() as { id: number; category_id: number });
  const demoChecklist = (t.db.prepare('SELECT id FROM checklists WHERE demo = 1 ORDER BY id LIMIT 1').get() as { id: number }).id;
  const ofDemo = (await admin.post('/api/checklists', { templateId: demoTemplate.id, dueDate: '2026-06-20', assigneeId: maija })).json() as { id: number };
  expect((await admin.post(`/api/checklists/${demoChecklist}/comments`, { body: 'Real comment on a demo checklist' })).statusCode).toBe(201);
  return { t, admin, ofDemo: ofDemo.id, demoCategory: demoTemplate.category_id };
}

describe('suite export and import', () => {
  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    expect((await call(plain, 'GET', '/api/suite/export', 'x')).statusCode).toBe(404);
    expect((await call(plain, 'GET', '/api/suite/import', 'x')).statusCode).toBe(404);
    expect((await call(plain, 'POST', '/api/suite/import', 'x', {})).statusCode).toBe(404);
  });

  it('needs a valid token and the admin role', async () => {
    const t = await sso();
    for (const [method, url] of [['GET', '/api/suite/export'], ['GET', '/api/suite/import'], ['POST', '/api/suite/import']] as const) {
      const anon = await call(t, method, url, undefined, method === 'POST' ? {} : undefined);
      expect(anon.statusCode, url).toBe(401);
      expect(anon.headers['www-authenticate']).toMatch(/^Bearer/);
      for (const role of ['employee', 'manager']) {
        const res = await call(t, method, url, await tokenOf(`sub-${role}`, `${role}@example.com`, role), method === 'POST' ? {} : undefined);
        expect(res.statusCode, `${role} ${method} ${url}`).toBe(403);
        expect(res.headers['cache-control']).toBe('no-store');
      }
    }
    // A non-administrator's body is never read: even an oversized one gets 403, not 413.
    const big = await t.app.inject({
      method: 'POST',
      url: '/api/suite/import',
      headers: { authorization: `Bearer ${await tokenOf('sub-employee', 'employee@example.com', 'employee')}`, 'content-type': 'application/json' },
      payload: `{"x":"${'a'.repeat(2 * 1024 * 1024)}"}`,
    });
    expect(big.statusCode).toBe(403);
  });

  it('exports own data without demo data and imports it into an empty app, giving the same document again', async () => {
    const { t: source, ofDemo, demoCategory } = await filledApp();
    const doc = await exportOf(source);

    expect(doc).toMatchObject({ contract: 1, app: CLIENT_ID, format: FORMAT, formatVersion: 1, appVersion: APP_VERSION });
    expect(Date.parse(doc.exportedAt)).toBe(source.clock.now.getTime());
    expect(doc.counts).toEqual({ categories: 2, templates: 2, schedules: 2, checklists: 5, comments: 2 });
    expect(doc.data.settings).toEqual({ organizationName: ADMIN.organizationName });
    // Every non-demo user, by email address, with their own settings; never a password or a subject.
    expect(doc.users.map((u) => u.email)).toEqual(['admin@example.com', 'employee@example.com', 'leaver@example.com', 'manager@example.com']);
    expect(doc.users.map((u) => u.ref)).toEqual(['u1', 'u2', 'u3', 'u4']);
    expect(doc.users[1]).toEqual({ ref: 'u2', email: 'employee@example.com', name: 'Eeva Työntekijä', active: true, prefs: { locale: 'fi' } });
    expect(doc.users[2]!.active).toBe(false);
    const text = JSON.stringify(doc);
    expect(text).not.toMatch(/demo\.invalid|scrypt|"sub-admin"|password|Maija|Real comment on a demo checklist/);
    // References to demo data are left out.
    const checklists = doc.data.checklists as { id: number; templateId: number | null; assignee: string | null; categoryId: number | null; sourceUrl: string; suiteKey: string | null; createdBy: string | null }[];
    expect(checklists.find((c) => c.id === ofDemo)).toMatchObject({ templateId: null, assignee: null });
    expect(checklists.some((c) => c.categoryId === demoCategory)).toBe(false);
    expect(checklists.find((c) => c.suiteKey !== null)).toMatchObject({ sourceUrl: 'https://meetings.old.example/meetings/12', suiteKey: 'meeting-minutes:action:7:business-checklists', createdBy: 'u1', assignee: 'u2' });
    expect(doc.data.schedules).toEqual([
      expect.objectContaining({ frequency: 'weekly', weekdays: [1, 3, 5], assignee: 'u2', active: true }),
      expect.objectContaining({ frequency: 'monthly', interval: 2, monthDay: 31, weekdays: [], assignee: null, active: false, endDate: '2027-12-31' }),
    ]);
    expect((doc.data.comments as { user: string; authorName: string }[]).map((c) => c.user)).toEqual(['u2', 'u3']);
    expect(doc.data.templateVersions).toHaveLength(3);
    // Sorted by id, and the same document again apart from the time.
    for (const key of Object.keys(doc.data).filter((k) => k !== 'settings')) {
      const ids = doc.data[key]!.map((r) => r.id as number);
      expect(ids, key).toEqual([...ids].sort((a, b) => a - b));
    }
    source.clock.now = new Date(`${TODAY}T10:00:00`);
    expect(withoutTime(await exportOf(source))).toEqual(withoutTime(doc));
    // Exporting changes nothing: the demo data is still there.
    expect(n(source, 'SELECT COUNT(*) AS n FROM checklists WHERE demo = 1')).toBeGreaterThan(0);

    // A fresh installation with demo data; its administrator signs in through the suite.
    const target = await sso();
    expect((await call(target, 'POST', '/api/suite/demo', await adminToken())).statusCode).toBe(200);
    expect(await statusOf(target)).toEqual({
      contract: 1,
      app: CLIENT_ID,
      empty: true,
      blocking: {},
      demo: true,
      accepts: [{ format: FORMAT, formatVersions: [1] }],
      importedFrom: null,
    });
    const res = await importInto(target, doc);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toEqual({ contract: 1, app: CLIENT_ID, imported: doc.counts, users: { matched: 1, created: 3 } });
    expect(n(target, 'SELECT COUNT(*) AS n FROM users WHERE demo = 1') + n(target, 'SELECT COUNT(*) AS n FROM checklists WHERE demo = 1')).toBe(0);
    expect(target.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    // The round trip: the same document.
    const again = await exportOf(target);
    expect(withoutTime(again)).toEqual(withoutTime(doc));

    // The created users: no password or subject, the lowest role, active as exported.
    const created = target.db.prepare("SELECT email, role, locale, disabled, password_hash, oidc_subject FROM users WHERE email <> 'admin@example.com' ORDER BY email").all() as {
      email: string;
      role: string;
      locale: string;
      disabled: number;
      password_hash: string;
      oidc_subject: string | null;
    }[];
    expect(created.map((u) => [u.email, u.role, u.locale, u.disabled])).toEqual([
      ['employee@example.com', 'employee', 'fi', 0],
      ['leaver@example.com', 'employee', 'en', 1],
      ['manager@example.com', 'employee', 'en', 0],
    ]);
    for (const u of created) {
      expect(hasPassword(u.password_hash)).toBe(false);
      expect(u.oidc_subject).toBeNull();
    }
    // They are linked at their first single sign-on and get their role from it; a deactivated one stays out.
    const manager = await call(target, 'GET', '/api/suite/summary', await tokenOf('sub-manager', 'Manager@Example.com', 'manager'));
    expect(manager.statusCode).toBe(200);
    expect(target.db.prepare("SELECT role, oidc_subject FROM users WHERE email = 'manager@example.com'").get()).toEqual({ role: 'manager', oidc_subject: 'sub-manager' });
    expect((await call(target, 'GET', '/api/suite/summary', await tokenOf('sub-leaver', 'leaver@example.com', 'employee'))).statusCode).toBe(403);

    // The status tells what was imported; a second import is refused.
    expect(await statusOf(target)).toMatchObject({ empty: false, blocking: doc.counts, demo: false, importedFrom: '5b0c7c9e-2f4e-4a51-9d1c-7f0b8c4a2e11' });
    const twice = await importInto(target, doc);
    expect(twice.statusCode).toBe(409);
    expect(twice.json()).toEqual({ error: 'not_empty', blocking: doc.counts });

    // New records get ids after the imported ones.
    const maxId = Math.max(...checklists.map((c) => c.id));
    const sent = await target.app.inject({
      method: 'POST',
      url: '/api/suite/tasks',
      headers: { authorization: `Bearer ${await adminToken()}` },
      payload: { target: 'new', title: 'After the move' },
    });
    expect(sent.statusCode, sent.body).toBe(201);
    expect(Number((sent.json() as { task: { id: string } }).task.id.replace('checklist-', ''))).toBeGreaterThan(maxId);
  });

  it('keeps the source ids of imported tasks, so that a file is not imported again after a move', async () => {
    const { t: source, ofDemo } = await filledApp();
    const sourceId = 'stock-counter:discrepancy:3f2a9c0d5b7e4816a1c4d8e2f6079b35-12';
    source.db.prepare('UPDATE checklist_items SET source_id = ?, source_url = ? WHERE id = (SELECT MIN(id) FROM checklist_items WHERE checklist_id = ?)').run(sourceId, 'https://audit.old.example/risks/12', ofDemo);
    const doc = await exportOf(source);
    const items = doc.data.checklistItems as { sourceId?: string | null; sourceUrl?: string }[];
    expect(items.filter((i) => i.sourceId !== null || i.sourceUrl !== '').map((i) => [i.sourceId, i.sourceUrl])).toEqual([[sourceId, 'https://audit.old.example/risks/12']]);

    const target = await sso();
    // Two items with one id are refused; a document of an older version has no ids at all.
    const twice = structuredClone(doc);
    for (const i of twice.data.checklistItems as { sourceId?: string | null }[]) i.sourceId = sourceId;
    expect((await importInto(target, twice)).statusCode).toBe(400);
    const script = structuredClone(doc);
    (script.data.checklistItems as { sourceUrl?: string }[])[0]!.sourceUrl = 'javascript:alert(1)';
    expect((await importInto(target, script)).statusCode).toBe(400);
    expect((await importInto(target, doc, { urlRewrites: [{ from: 'https://audit.old.example/', to: 'https://audit.new.example/' }] })).statusCode).toBe(200);
    expect(target.db.prepare('SELECT source_url AS url FROM checklist_items WHERE source_id = ?').all(sourceId)).toEqual([{ url: 'https://audit.new.example/risks/12' }]);

    const older = structuredClone(doc);
    for (const i of older.data.checklistItems as { sourceId?: string | null; sourceUrl?: string }[]) {
      delete i.sourceId;
      delete i.sourceUrl;
    }
    const another = await sso();
    expect((await importInto(another, older)).statusCode).toBe(200);
    expect(n(another, 'SELECT COUNT(*) AS n FROM checklist_items WHERE source_id IS NOT NULL OR source_url <> \'\'')).toBe(0);
  });

  it('refuses an app with own records, with the counts that block it, and changes nothing', async () => {
    const { t: source } = await filledApp();
    const doc = await exportOf(source);
    const target = await sso();
    const admin = await setupAdmin(target.app);
    expect((await admin.post('/api/categories', { name: 'Mine', color: 'teal' })).statusCode).toBe(201);
    expect((await call(target, 'POST', '/api/suite/demo', await adminToken())).statusCode).toBe(200);
    const demoRows = n(target, 'SELECT COUNT(*) AS n FROM checklists WHERE demo = 1');
    expect(await statusOf(target)).toMatchObject({ empty: false, blocking: { categories: 1 }, demo: true });
    const res = await importInto(target, doc);
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'not_empty', blocking: { categories: 1 } });
    // The demo data, which the import would have removed first, is still there.
    expect(n(target, 'SELECT COUNT(*) AS n FROM checklists WHERE demo = 1')).toBe(demoRows);
    expect(n(target, 'SELECT COUNT(*) AS n FROM users')).toBe(1 + 4);
  });

  it('refuses unknown formats and invalid documents before writing anything', async () => {
    const { t: source } = await filledApp();
    const doc = await exportOf(source);
    const target = await sso();
    expect((await call(target, 'POST', '/api/suite/demo', await adminToken())).statusCode).toBe(200);
    const before = () => ({
      users: target.db.prepare('SELECT * FROM users ORDER BY id').all(),
      checklists: n(target, 'SELECT COUNT(*) AS n FROM checklists'),
      settings: target.db.prepare('SELECT * FROM settings ORDER BY key').all(),
    });
    const state = before();
    const copy = () => JSON.parse(JSON.stringify(doc)) as Doc;

    for (const document of [{ ...doc, formatVersion: 2 }, { ...doc, format: 'meeting-minutes-suite-export' }, { ...doc, formatVersion: '1' }]) {
      const res = await importInto(target, document);
      expect(res.statusCode).toBe(400);
      expect(res.json()).toEqual({ error: 'unsupported_format' });
    }
    const broken: [string, (d: Doc) => void, RegExp][] = [
      ['a missing category', (d) => ((d.data.checklists![0] as { categoryId: number }).categoryId = 999), /checklists\.0\.categoryId: No categories with id 999/],
      ['an unknown user', (d) => ((d.data.comments![0] as { user: string }).user = 'u99'), /comments\.0\.user: Unknown user u99/],
      ['a duplicate id', (d) => d.data.categories!.push({ ...d.data.categories![0]!, name: 'Other' }), /categories\.2\.id: Duplicate id/],
      ['a duplicate email', (d) => d.users.push({ ...d.users[0]!, ref: 'u9', email: 'ADMIN@example.com' }), /users\.4\.email: Duplicate email/],
      ['a wrong type', (d) => ((d.data.checklists![0] as { dueDate: unknown }).dueDate = 20260601), /checklists\.0\.dueDate/],
      ['an invalid status', (d) => ((d.data.checklists![0] as { status: string }).status = 'lost'), /checklists\.0\.status/],
      ['a too long title', (d) => ((d.data.templateVersions![0] as { title: string }).title = 'x'.repeat(201)), /templateVersions\.0\.title/],
      ['an invalid schedule', (d) => ((d.data.schedules![0] as { weekdays: number[] }).weekdays = []), /schedules\.0\.weekdays: Required/],
      ['a missing current version', (d) => ((d.data.templates![0] as { currentVersion: number }).currentVersion = 7), /templates\.0\.currentVersion/],
      ['a missing table', (d) => delete d.data.comments, /data\.comments/],
    ];
    for (const [what, change, detail] of broken) {
      const d = copy();
      change(d);
      const res = await importInto(target, d);
      expect(res.statusCode, what).toBe(400);
      expect(res.json(), what).toMatchObject({ error: 'invalid_document', detail: expect.stringMatching(detail) });
    }
    for (const extra of [{ exportId: '' }, { contract: 2 }, { urlRewrites: [{ from: 'ftp://x', to: 'https://y' }] }]) {
      const res = await importInto(target, doc, extra);
      expect(res.statusCode, JSON.stringify(extra)).toBe(400);
      expect(res.json().error).toBe('invalid_document');
    }
    expect(before()).toEqual(state);
    expect(await statusOf(target)).toMatchObject({ empty: true, demo: true, importedFrom: null });
  });

  it('matches users by email address without regard to case and rewrites suite addresses', async () => {
    const { t: source } = await filledApp();
    const doc = await exportOf(source);
    const target = await sso();
    // Someone who has signed in already, with the address in another case.
    expect((await call(target, 'GET', '/api/suite/demo', await tokenOf('sub-e', 'Employee@EXAMPLE.com', 'manager'))).statusCode).toBe(200);
    const employeeId = (target.db.prepare("SELECT id FROM users WHERE email = 'employee@example.com'").get() as { id: number }).id;
    target.db.prepare("UPDATE users SET email = 'Employee@EXAMPLE.com' WHERE id = ?").run(employeeId);
    doc.users.find((u) => u.email === 'manager@example.com')!.email = 'MANAGER@example.COM';
    const res = await importInto(target, doc, {
      urlRewrites: [
        { from: 'https://meetings.old.example', to: 'https://wrong.example' },
        { from: 'https://meetings.old.example/meetings/', to: 'https://meetings.new.example/m/' },
      ],
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json().users).toEqual({ matched: 2, created: 2 });
    expect((target.db.prepare('SELECT email FROM users ORDER BY email').all() as { email: string }[]).map((u) => u.email)).toEqual([
      'admin@example.com',
      'Employee@EXAMPLE.com',
      'leaver@example.com',
      'manager@example.com',
    ]);
    // The employee's records point to the existing user, who keeps their own name and address.
    const task = target.db.prepare('SELECT assignee_id, source_url, source_title FROM checklists WHERE suite_key IS NOT NULL').get() as { assignee_id: number; source_url: string; source_title: string };
    expect(task).toEqual({ assignee_id: employeeId, source_url: 'https://meetings.new.example/m/12', source_title: 'Weekly https://meetings.old.example/x' });
    expect(target.db.prepare('SELECT email, role FROM users WHERE id = ?').get(employeeId)).toEqual({ email: 'Employee@EXAMPLE.com', role: 'manager' });
  });

  it('leaves out a company name that the demo filled in', async () => {
    const t = await sso();
    expect((await call(t, 'POST', '/api/suite/demo', await adminToken())).statusCode).toBe(200);
    expect(n(t, "SELECT COUNT(*) AS n FROM settings WHERE key = 'organizationName' AND demo = 1")).toBe(1);
    const doc = await exportOf(t);
    expect(doc.data.settings).toEqual({ organizationName: '' });
    expect(doc.counts).toEqual({ categories: 0, templates: 0, schedules: 0, checklists: 0, comments: 0 });
    expect(doc.users.map((u) => u.email)).toEqual([ADMIN.email]);

    // Importing replaces the settings and clears the demo's mark.
    const target = await sso();
    expect((await call(target, 'POST', '/api/suite/demo', await adminToken())).statusCode).toBe(200);
    const d = { ...doc, data: { ...doc.data, settings: { organizationName: 'Moved Oy' } } };
    expect((await importInto(target, d)).statusCode).toBe(200);
    expect(target.db.prepare("SELECT value, demo FROM settings WHERE key = 'organizationName'").get()).toEqual({ value: 'Moved Oy', demo: 0 });
  });
});
