// The JSP-IT Business Suite notifications endpoint: checklists given to the person by someone else, the person's own
// checklists due today or late, and comments by others on them. Signed bearer tokens from a fake provider; no network
// access.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, makeApp, setupAdmin, userClient, type Client, type TestApp } from './helpers.ts';
import { person, startProvider, type FakeProvider } from './oidc-provider.ts';
import { loadConfig, type Config } from '../src/config.ts';

const CLIENT_ID = 'business-checklists';
const PUBLIC_URL = 'https://checklists.example.test';
const ITEMS = [
  { title: 'Count the cash', instructions: '', required: true },
  { title: 'Lock the safe', instructions: '', required: true },
  { title: 'Switch off the lights', instructions: '', required: false },
];

let provider: FakeProvider;
beforeAll(async () => {
  provider = await startProvider();
});
afterAll(async () => {
  await provider.close();
});

function ssoConfig(): Partial<Config> {
  const c = loadConfig({ NODE_ENV: 'test', OIDC_ISSUER: provider.issuer, OIDC_CLIENT_SECRET: 'test-secret', PUBLIC_URL });
  return { oidc: c.oidc, publicUrl: c.publicUrl, localLogin: c.localLogin, suiteUrl: c.suiteUrl };
}

type Item = { id: string; kind: string; severity: string; title: string; detail?: string; time: string; url: string };
type Answer = { contract: number; app: string; kinds: { id: string; label: string }[]; items: Item[] };

const notifications = (t: TestApp, token?: string, query = '', lang?: string) =>
  t.app.inject({
    method: 'GET',
    url: `/api/suite/notifications${query}`,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(lang ? { 'accept-language': lang } : {}) },
  });

const employeeToken = () => provider.sign(person('sub-e', 'employee@example.com', CLIENT_ID, 'employee'));

async function template(c: Client): Promise<number> {
  const res = await c.post('/api/templates', { title: 'Closing routine', items: ITEMS });
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as { id: number }).id;
}

/** Starts a checklist at the clock time `at`; returns its id. */
async function start(t: TestApp, c: Client, at: string, body: Record<string, unknown>): Promise<number> {
  t.clock.now = new Date(at);
  const res = await c.post('/api/checklists', body);
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as { id: number }).id;
}

/** Comments on a checklist at the clock time `at`; returns the comment's id. */
async function comment(t: TestApp, c: Client, at: string, checklistId: number, body: string): Promise<number> {
  t.clock.now = new Date(at);
  const res = await c.post(`/api/checklists/${checklistId}/comments`, { body });
  expect(res.statusCode, res.body).toBe(201);
  return (res.json() as { id: number }).id;
}

describe('suite notifications', () => {
  it('answers 404 without single sign-on', async () => {
    const plain = await makeApp();
    expect((await notifications(plain, 'x')).statusCode).toBe(404);
  });

  it('checks the bearer token, the role and since', async () => {
    const t = await makeApp(new Date('2026-06-10T09:00:00'), ssoConfig());
    const admin = await setupAdmin(t.app);
    const employee = await userClient(t.app, admin, 'employee', 'employee@example.com');

    const noToken = await notifications(t);
    expect(noToken.statusCode).toBe(401);
    expect(noToken.headers['www-authenticate']).toMatch(/^Bearer/);
    expect(noToken.headers['cache-control']).toBe('no-store');
    const invalid = await notifications(t, await provider.signWithUnknownKey(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin')));
    expect(invalid.statusCode).toBe(401);
    expect(invalid.headers['www-authenticate']).toMatch(/^Bearer error="invalid_token"/);
    expect((await notifications(t, await provider.sign(person('sub-x', 'x@example.com', CLIENT_ID)))).statusCode).toBe(403);
    const token = await employeeToken();
    expect((await notifications(t, token)).statusCode).toBe(200);
    await admin.patch(`/api/users/${employee.userId}`, { disabled: true });
    expect((await notifications(t, token)).statusCode).toBe(403);

    const adminToken = await provider.sign(person('sub-admin', ADMIN.email, CLIENT_ID, 'admin'));
    for (const since of ['yesterday', '2026-06-01', '2026-06-01T08:00:00', '2026-02-30T08:00:00Z', '2026-06-01T25:00:00Z', '2026-06-01T08:00:00+0200', '']) {
      const res = await notifications(t, adminToken, `?since=${encodeURIComponent(since)}`);
      expect(res.statusCode, since).toBe(400);
      expect(res.json().error, since).toBe('validation');
    }
    for (const since of ['2026-06-01T08:00:00Z', '2026-06-01t08:00:00.123z', '2026-06-01T08:00:00+02:00', '2026-06-01T08:00:00-05:30']) {
      expect((await notifications(t, adminToken, `?since=${encodeURIComponent(since)}`)).statusCode, since).toBe(200);
    }
    // A "+" that was not percent-encoded arrives as a space.
    expect((await notifications(t, adminToken, '?since=2026-06-01T08:00:00+02:00')).statusCode).toBe(200);
    const ok = await notifications(t, adminToken);
    expect(ok.headers['cache-control']).toBe('no-store');
    expect(ok.json()).toEqual({
      contract: 1,
      app: 'business-checklists',
      kinds: [
        { id: 'checklist_assigned', label: 'Checklists given to you by someone else' },
        { id: 'checklist_due_today', label: 'Your checklists due today' },
        { id: 'checklist_overdue', label: 'Your overdue checklists' },
        { id: 'comment_on_your_checklist', label: 'Comments by others on your checklists' },
      ],
      items: [],
    });
  });

  it('lists only the person’s own notifications, newest first, with stable ids, in both languages', async () => {
    const made = '2026-06-05T10:00:00';
    const t = await makeApp(new Date(made), ssoConfig());
    const admin = await setupAdmin(t.app);
    const manager = await userClient(t.app, admin, 'manager', 'manager@example.com');
    const employee = await userClient(t.app, admin, 'employee', 'employee@example.com');
    const templateId = await template(admin);
    const forEmployee = (title: string, dueDate: string) => ({ templateId, title, dueDate, assigneeId: employee.userId });

    const today = await start(t, admin, '2026-06-05T10:00:00', forEmployee('Close the till', '2026-06-10'));
    const late = await start(t, admin, '2026-06-05T10:01:00', forEmployee('Order supplies', '2026-06-07'));
    const later = await start(t, admin, '2026-06-05T10:02:00', forEmployee('Plan the inventory', '2026-06-20'));
    // The employee's own checklist: late, but not given by someone else.
    const own = await start(t, employee, '2026-06-05T11:00:00', { templateId, title: 'Own routine', dueDate: '2026-06-08' });
    // Someone else's, shared with the team, cancelled, and long ago: none of them.
    const managers = await start(t, admin, made, { templateId, title: 'Manager’s', dueDate: '2026-06-10', assigneeId: manager.userId });
    await start(t, admin, made, { templateId, title: 'Shared', dueDate: '2026-06-10', assigneeId: null });
    const cancelled = await start(t, admin, made, forEmployee('Cancelled', '2026-06-09'));
    expect((await admin.post(`/api/checklists/${cancelled}/cancel`, { note: '' })).statusCode).toBe(200);
    await start(t, admin, '2026-04-01T10:00:00', forEmployee('Long ago', '2026-04-02'));
    // Comments: by the admin on the employee's checklist (shown), by the employee themselves, and on another's.
    const note = await comment(t, admin, '2026-06-09T12:00:00', later, 'Please check\nthe   shelves');
    await comment(t, employee, '2026-06-09T13:00:00', later, 'Will do');
    await comment(t, admin, '2026-06-09T14:00:00', managers, 'Not for the employee');
    t.clock.now = new Date('2026-06-10T09:00:00');

    const token = await employeeToken();
    const res = await notifications(t, token, '', 'en');
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as Answer;
    const url = (id: number) => `${PUBLIC_URL}/checklists/${id}`;
    expect(body.items).toEqual([
      { id: `checklist_due_today:${today}`, kind: 'checklist_due_today', severity: 'warning', title: 'Checklist due today: Close the till', detail: '0 of 3 items done', time: '2026-06-10T00:00:00+03:00', url: url(today) },
      {
        id: `comment_on_your_checklist:${note}`,
        kind: 'comment_on_your_checklist',
        severity: 'info',
        title: 'New comment on your checklist: Plan the inventory',
        detail: 'Admin User: Please check the shelves',
        time: '2026-06-09T12:00:00+03:00',
        url: url(later),
      },
      { id: `checklist_overdue:${own}`, kind: 'checklist_overdue', severity: 'danger', title: 'Checklist overdue, was due 8 Jun 2026: Own routine', detail: '0 of 3 items done', time: '2026-06-09T00:00:00+03:00', url: url(own) },
      { id: `checklist_overdue:${late}`, kind: 'checklist_overdue', severity: 'danger', title: 'Checklist overdue, was due 7 Jun 2026: Order supplies', detail: '0 of 3 items done', time: '2026-06-08T00:00:00+03:00', url: url(late) },
      { id: `checklist_assigned:${later}`, kind: 'checklist_assigned', severity: 'info', title: 'Checklist given to you: Plan the inventory', detail: 'From Admin User, due 20 Jun 2026', time: '2026-06-05T10:02:00+03:00', url: url(later) },
      { id: `checklist_assigned:${late}`, kind: 'checklist_assigned', severity: 'info', title: 'Checklist given to you: Order supplies', detail: 'From Admin User, due 7 Jun 2026', time: '2026-06-05T10:01:00+03:00', url: url(late) },
      { id: `checklist_assigned:${today}`, kind: 'checklist_assigned', severity: 'info', title: 'Checklist given to you: Close the till', detail: 'From Admin User, due 10 Jun 2026', time: '2026-06-05T10:00:00+03:00', url: url(today) },
    ]);
    // Every kind of the items is listed, and nothing is before since or in the future.
    const kinds = new Set(body.kinds.map((k) => k.id));
    const now = t.clock.now.getTime();
    for (const i of body.items) {
      expect(kinds.has(i.kind)).toBe(true);
      expect(i.id).toMatch(/^[a-z0-9_.:-]{1,80}$/);
      expect(Date.parse(i.time)).toBeLessThanOrEqual(now);
      expect(Date.parse(i.time)).toBeGreaterThanOrEqual(now - 30 * 86_400_000);
    }

    // Finnish.
    const fi = (await notifications(t, token, '', 'fi')).json() as Answer;
    expect(fi.kinds.map((k) => k.label)).toEqual([
      'Muiden sinulle antamat tarkistuslistat',
      'Omat tänään erääntyvät tarkistuslistat',
      'Omat myöhässä olevat tarkistuslistat',
      'Muiden kommentit omiin tarkistuslistoihisi',
    ]);
    expect(fi.items.map((i) => [i.title, i.detail])).toEqual([
      ['Tarkistuslista erääntyy tänään: Close the till', '0/3 kohtaa tehty'],
      ['Uusi kommentti omaan tarkistuslistaasi: Plan the inventory', 'Admin User: Please check the shelves'],
      ['Tarkistuslista myöhässä, määräpäivä 8.6.2026: Own routine', '0/3 kohtaa tehty'],
      ['Tarkistuslista myöhässä, määräpäivä 7.6.2026: Order supplies', '0/3 kohtaa tehty'],
      ['Sinulle annettiin tarkistuslista: Plan the inventory', 'Antoi Admin User, määräpäivä 20.6.2026'],
      ['Sinulle annettiin tarkistuslista: Order supplies', 'Antoi Admin User, määräpäivä 7.6.2026'],
      ['Sinulle annettiin tarkistuslista: Close the till', 'Antoi Admin User, määräpäivä 10.6.2026'],
    ]);

    // since leaves out what arose before it.
    const recent = (await notifications(t, token, `?since=${encodeURIComponent('2026-06-09T12:00:00+03:00')}`)).json() as Answer;
    expect(recent.items.map((i) => i.id)).toEqual([`checklist_due_today:${today}`, `comment_on_your_checklist:${note}`]);
    expect(((await notifications(t, token, '?since=2026-07-01T00:00:00Z')).json() as Answer).items).toEqual([]);

    // The same answer again: the same ids and times.
    expect(((await notifications(t, token, '', 'en')).json() as Answer).items).toEqual(body.items);

    // Postponed by a day: not due today any more; on the new day it is due today again, with a later time.
    expect((await manager.patch(`/api/checklists/${today}`, { dueDate: '2026-06-11' })).statusCode).toBe(200);
    expect(((await notifications(t, token)).json() as Answer).items.some((i) => i.id === `checklist_due_today:${today}`)).toBe(false);
    t.clock.now = new Date('2026-06-11T09:00:00');
    expect(((await notifications(t, token)).json() as Answer).items.find((i) => i.id === `checklist_due_today:${today}`)).toMatchObject({ time: '2026-06-11T00:00:00+03:00' });
    // The day after, it is late: another notification with its own id and time.
    t.clock.now = new Date('2026-06-12T09:00:00');
    const after = ((await notifications(t, token)).json() as Answer).items;
    expect(after.some((i) => i.id === `checklist_due_today:${today}`)).toBe(false);
    expect(after.find((i) => i.id === `checklist_overdue:${today}`)).toMatchObject({ severity: 'danger', time: '2026-06-12T00:00:00+03:00' });
    // Cancelled: its due and given notifications are gone.
    expect((await admin.post(`/api/checklists/${late}/cancel`, { note: '' })).statusCode).toBe(200);
    expect(((await notifications(t, token)).json() as Answer).items.some((i) => i.id.endsWith(`:${late}`))).toBe(false);

    // The manager's own checklist is the manager's notification.
    t.clock.now = new Date('2026-06-10T09:00:00');
    const m = (await notifications(t, await provider.sign(person('sub-m', 'manager@example.com', CLIENT_ID, 'manager')))).json() as Answer;
    expect(m.items.map((i) => i.id)).toEqual([`checklist_due_today:${managers}`, `comment_on_your_checklist:${note + 2}`, `checklist_assigned:${managers}`]);
  });

  it('lists at most 100 items and shortens titles', async () => {
    const t = await makeApp(new Date('2026-06-01T10:00:00'), ssoConfig());
    const admin = await setupAdmin(t.app);
    const employee = await userClient(t.app, admin, 'employee', 'employee@example.com');
    const templateId = await template(admin);
    for (let i = 0; i < 105; i += 1) {
      await start(t, admin, '2026-06-01T10:00:00', { templateId, title: i === 104 ? 'y'.repeat(200) : `Late ${i}`, assigneeId: employee.userId, dueDate: `2026-06-0${1 + (i % 9)}` });
    }
    t.clock.now = new Date('2026-06-10T09:00:00');
    const body = (await notifications(t, await employeeToken())).json() as Answer;
    expect(body.items).toHaveLength(100);
    const times = body.items.map((i) => Date.parse(i.time));
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    for (const i of body.items) {
      expect(i.title.length).toBeLessThanOrEqual(160);
      expect((i.detail ?? '').length).toBeLessThanOrEqual(200);
    }
    expect(body.items.some((i) => i.title.endsWith('…'))).toBe(true);
  });
});
