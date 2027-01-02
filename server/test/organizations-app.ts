import type { OutgoingHttpHeaders } from 'node:http';

/** What organizations.test.ts needs to know of this application. The tests themselves are the same in every app. */
type Send = (method: string, path: string, options?: { body?: unknown; headers?: OutgoingHttpHeaders }) => Promise<{ status: number; body: string }>;

export const CLIENT_ID = 'business-checklists';
/** What the page that makes the first administrator sends, or null when the app has no passwords. */
export const SETUP: { name: string; email: string; password: string; organizationName: string } | null = { name: 'Admin User', email: 'admin@example.com', password: 'correct horse battery', organizationName: 'Test Oy' };
/** A file for Acme needs these too, and this is what comes of it. */
export const EXAMPLE = {
  file: {},
  settings: { DATABASE_PATH: '/srv/acme/business-checklists.db' },
  identity: '/srv/acme/business-checklists.db',
  database: 'business-checklists.db',
};

export async function addRecord(send: Send, cookie: string, name: string): Promise<void> {
  const answer = await send('POST', '/api/templates', { body: { title: name, description: '', items: [{ title: 'Open the door' }] }, headers: { cookie } });
  if (answer.status >= 300) throw new Error(`${answer.status} ${answer.body}`);
}

export const records = (send: Send, cookie: string) => send('GET', '/api/templates', { headers: { cookie } });
