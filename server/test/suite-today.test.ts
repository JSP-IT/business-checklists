// The suite dashboard's Today shows the same as the app: the feed, the agenda with scope=all and the numbers of the
// summary follow one rule for every role (integration contract, "The same logic as in the app").
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ADMIN, makeApp, setupAdmin, userClient, type Client, type TestApp } from './helpers.ts';
import { person, startProvider, type FakeProvider } from './oidc-provider.ts';
import { loadConfig } from '../src/config.ts';

const CLIENT_ID = 'business-checklists';
const TODAY = '2026-06-10';
const RANGE = 'from=2026-03-18&to=2026-06-17&tz=Europe/Helsinki';
const ROLES = ['employee', 'manager', 'admin'] as const;
type Role = (typeof ROLES)[number];
type Item = { id: string; kind: string; time: string; title: string; detail?: string; tone: string; mine: boolean };

let provider: FakeProvider;
beforeAll(async () => {
  provider = await startProvider();
});
afterAll(async () => {
  await provider.close();
});

interface World {
  t: TestApp;
  admin: Client;
  /** The person whose Today is looked at, in the role of the test. */
  me: Client;
  get: <T>(path: string, lang?: string) => Promise<T>;
  /** Items of the agenda. */
  agenda: (query?: string, lang?: string) => Promise<Item[]>;
  numbers: () => Promise<Record<string, number>>;
  start: (title: string, dueDate: string, assigneeId: number | null) => Promise<number>;
  otherId: number;
}

async function world(role: Role): Promise<World> {
  const c = loadConfig({ NODE_ENV: 'test', OIDC_ISSUER: provider.issuer, OIDC_CLIENT_SECRET: 'test-secret', PUBLIC_URL: 'https://checklists.example.test' });
  const t = await makeApp(new Date(`${TODAY}T09:00:00`), { oidc: c.oidc, publicUrl: c.publicUrl });
  const admin = await setupAdmin(t.app);
  const me = role === 'admin' ? admin : await userClient(t.app, admin, role, 'me@example.com');
  if (role === 'admin') me.userId = (t.db.prepare('SELECT id FROM users').get() as { id: number }).id;
  // The same name as the person's: only the user tells whose a checklist is.
  const other = await userClient(t.app, admin, 'employee', 'other@example.com');
  t.db.prepare('UPDATE users SET name = (SELECT name FROM users WHERE id = ?) WHERE id = ?').run(me.userId, other.userId);
  const token = await provider.sign(person('sub-me', role === 'admin' ? ADMIN.email : 'me@example.com', CLIENT_ID, role));
  const get = async <T>(path: string, lang = 'en') => {
    const res = await t.app.inject({ method: 'GET', url: path, headers: { authorization: `Bearer ${token}`, 'accept-language': lang } });
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as T;
  };
  const template = (await admin.post('/api/templates', { title: 'Round', items: [{ title: 'Check', required: false }] })).json() as { id: number };
  return {
    t,
    admin,
    me,
    get,
    agenda: async (query = '&scope=all', lang) => (await get<{ items: Item[] }>(`/api/suite/agenda?${RANGE}${query}`, lang)).items,
    numbers: async () => Object.fromEntries((await get<{ items: { id: string; value: number }[] }>('/api/suite/summary')).items.map((i) => [i.id, i.value])),
    start: async (title, dueDate, assigneeId) => {
      const res = await admin.post('/api/checklists', { templateId: template.id, title, dueDate, assigneeId });
      expect(res.statusCode, res.body).toBe(201);
      return (res.json() as { id: number }).id;
    },
    otherId: other.userId,
  };
}

/** Own, shared and another person's checklists: late, due today and later. */
async function fill(w: World) {
  const ids: Record<string, number> = {};
  for (const [when, date] of [['late', '2026-06-08'], ['today', TODAY], ['later', '2026-06-15']] as const) {
    ids[`mine-${when}`] = await w.start(`Mine ${when}`, date, w.me.userId);
    ids[`shared-${when}`] = await w.start(`Shared ${when}`, date, null);
    ids[`other-${when}`] = await w.start(`Other ${when}`, date, w.otherId);
  }
  ids['mine-old'] = await w.start('Mine old', '2026-04-01', w.me.userId);
  return ids;
}

const day = (i: Item) => i.time.slice(0, 10);
const ids = (items: Item[]) => items.map((i) => i.id).sort();

describe.each(ROLES)('Today for the role %s', (role) => {
  const seesOthers = role !== 'employee';

  it('the overdue and due today numbers are the items of scope=all, also in the app’s own lists', async () => {
    const w = await world(role);
    await fill(w);
    // A schedule's checklists: one due today, and one whose due date passed while nobody opened the app.
    const daily = (await w.admin.post('/api/templates', { title: 'Daily', items: [{ title: 'Check' }] })).json() as { id: number };
    expect((await w.admin.post(`/api/templates/${daily.id}/schedules`, { frequency: 'daily', startDate: TODAY, assigneeId: w.otherId })).statusCode).toBe(201);

    for (const now of [`${TODAY}T09:00:00`, '2026-06-12T00:30:00']) {
      w.t.clock.now = new Date(now);
      const today = now.slice(0, 10);
      const items = await w.agenda();
      const numbers = await w.numbers();
      const late = items.filter((i) => day(i) < today);
      const due = items.filter((i) => day(i) === today);
      expect(late.length, now).toBeGreaterThan(0);
      expect(late.length, now).toBe(numbers.overdue);
      expect(due.length, now).toBe(numbers.due_today);
      expect(late.every((i) => i.tone === 'danger')).toBe(true);
      expect(due.every((i) => i.tone === 'warning')).toBe(true);
      const list = async (status: string) => {
        const res = await w.me.get(`/api/checklists?status=${status}&pageSize=100`);
        expect(res.statusCode, res.body).toBe(200);
        return (res.json() as { total: number }).total;
      };
      expect(await list('overdue')).toBe(late.length);
      expect(await list('today')).toBe(due.length);
      // The feed of the day has the same items.
      const feed = await w.get<{ items: Item[] }>(`/api/suite/feed?date=${today}&tz=Europe/Helsinki`);
      expect(ids(feed.items.filter((i) => i.kind === 'agenda')), now).toEqual(ids(due));
    }
  });

  it('an open checklist stays on its day when the day has passed, and is gone when it is completed or cancelled', async () => {
    const w = await world(role);
    const { 'mine-late': late, 'mine-old': old } = await fill(w);
    const before = await w.agenda();
    expect(before.find((i) => i.id === `checklist:${late}:due`)).toMatchObject({ tone: 'danger', title: 'Checklist overdue: Mine late', time: '2026-06-08T00:00:00+03:00' });
    expect(before.find((i) => i.id === `checklist:${old}:due`)).toMatchObject({ tone: 'danger' });
    expect((await w.agenda('&scope=all', 'fi')).find((i) => i.id === `checklist:${late}:due`)!.title).toBe('Tarkistuslista myöhässä: Mine late');

    expect((await w.me.post(`/api/checklists/${late}/complete`, {})).statusCode).toBe(200);
    expect((await w.admin.post(`/api/checklists/${old}/cancel`, {})).statusCode).toBe(200);
    const after = await w.agenda();
    expect(ids(after)).toEqual(ids(before).filter((id) => id !== `checklist:${late}:due` && id !== `checklist:${old}:due`));
    expect((await w.numbers()).overdue).toBe(after.filter((i) => day(i) < TODAY).length);
  });

  it('tells the person’s own items from the shared ones and those of others', async () => {
    const w = await world(role);
    const made = await fill(w);
    const byId = new Map((await w.agenda()).map((i) => [i.id, i]));
    for (const when of ['late', 'today', 'later']) {
      expect(byId.get(`checklist:${made[`mine-${when}`]}:due`)).toMatchObject({ mine: true, detail: expect.stringContaining('Your checklist') });
      expect(byId.get(`checklist:${made[`shared-${when}`]}:due`)).toMatchObject({ mine: false, detail: expect.stringContaining('Shared with the team') });
      const others = byId.get(`checklist:${made[`other-${when}`]}:due`);
      if (seesOthers) expect(others).toMatchObject({ mine: false, detail: expect.stringContaining('Responsible: ') });
      else expect(others).toBeUndefined();
    }

    // What was completed today: a shared one by the person is theirs, by another person is not.
    const bins = await w.start('Bins', TODAY, null);
    const plants = await w.start('Plants', TODAY, null);
    expect((await w.me.post(`/api/checklists/${bins}/complete`, {})).statusCode).toBe(200);
    w.t.db.prepare("UPDATE checklists SET status = 'completed', completed_at = ?, completed_by = ?, completed_by_name = 'Me' WHERE id = ?").run(w.t.clock.now.toISOString(), w.otherId, plants);
    const feed = await w.get<{ items: Item[] }>(`/api/suite/feed?date=${TODAY}&tz=Europe/Helsinki`);
    expect(feed.items.every((i) => typeof i.mine === 'boolean')).toBe(true);
    expect(feed.items.find((i) => i.id === `checklist:${bins}:completed`)!.mine).toBe(true);
    expect(feed.items.find((i) => i.id === `checklist:${plants}:completed`)!.mine).toBe(false);
  });

  it('without scope, or with an unknown one, there is nothing of others', async () => {
    const w = await world(role);
    const made = await fill(w);
    const own = Object.entries(made).filter(([k]) => !k.startsWith('other-')).map(([, id]) => `checklist:${id}:due`).sort();
    for (const query of ['', '&scope=', '&scope=team', '&scope=ALL', '&scope=all&scope=all']) expect(ids(await w.agenda(query)), query).toEqual(own);
    // The titles in a calendar stay as they were.
    expect((await w.agenda('')).every((i) => i.title.startsWith('Checklist due: '))).toBe(true);
  });

  it('scope=all has nothing that the person cannot open in the app', async () => {
    const w = await world(role);
    const made = await fill(w);
    const theirs = (await w.admin.post('/api/templates', { title: 'Theirs', items: [{ title: 'Check' }] })).json() as { id: number };
    const schedule = (await w.admin.post(`/api/templates/${theirs.id}/schedules`, { frequency: 'weekly', weekdays: [1], startDate: TODAY, assigneeId: w.otherId })).json() as { id: number };
    const items = await w.agenda();
    for (const [key, id] of Object.entries(made)) {
      const opens = (await w.me.get(`/api/checklists/${id}`)).statusCode === 200;
      expect(items.some((i) => i.id === `checklist:${id}:due`), key).toBe(opens);
      expect(opens, key).toBe(seesOthers || !key.startsWith('other-'));
    }
    // Also not what a schedule will give another person.
    expect(items.some((i) => i.id === `schedule:${schedule.id}:2026-06-15`)).toBe(seesOthers);
    expect((await w.agenda('')).some((i) => i.id.startsWith(`schedule:${schedule.id}:`))).toBe(false);
  });
});

it('of more than 500 items scope=all keeps the nearest', async () => {
  const w = await world('manager');
  const first = await w.start('First', '2026-04-01', null);
  const copy = w.t.db.prepare(
    `INSERT INTO checklists (template_id, template_version, title, description, assignee_id, due_date, status, created_at, updated_at)
     SELECT template_id, template_version, 'Bulk', description, ?, ?, 'open', created_at, updated_at FROM checklists WHERE id = ?`,
  );
  for (let i = 0; i < 510; i += 1) copy.run(w.otherId, '2026-06-09', first);
  const today = await w.start('Today', TODAY, null);
  const items = await w.agenda();
  expect(items).toHaveLength(500);
  expect(items.at(-1)!.id).toBe(`checklist:${today}:due`);
  expect(items.some((i) => i.id === `checklist:${first}:due`)).toBe(false);
});
