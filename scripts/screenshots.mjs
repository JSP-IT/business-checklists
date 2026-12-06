// Captures README screenshots from a running instance with the sample data.
//   npm run seed && npm start   (or any URL with the sample data loaded)
//   node scripts/screenshots.mjs http://localhost:3000
// Uses an installed Chrome or Edge through playwright-core (set BROWSER_CHANNEL=chrome|msedge).
import { chromium } from 'playwright-core';
import { mkdirSync } from 'node:fs';

const base = process.argv[2] ?? 'http://localhost:3000';
const out = new URL('../docs/screenshots/', import.meta.url);
mkdirSync(out, { recursive: true });
// --lang sets the language of native date inputs, which ignore the context locale in some browsers.
const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge', args: ['--lang=en-GB'] });

async function session({ email, password, theme = 'light', width = 1440, height = 900, mobile = false, locale = 'en' }) {
  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
    colorScheme: theme,
    locale: locale === 'fi' ? 'fi-FI' : 'en-GB',
  });
  const page = await context.newPage();
  await page.goto(base);
  await page.evaluate(([t, l]) => {
    localStorage.setItem('bc.theme', t);
    localStorage.setItem('bc.locale', l);
  }, [theme, locale]);
  await page.reload();
  await page.getByLabel(/Email|Sähköposti/).fill(email);
  await page.getByLabel(/^(Password|Salasana)$/).fill(password);
  await page.getByRole('button', { name: /Sign in|Kirjaudu sisään/ }).click();
  await page.waitForSelector('#sidebar nav', { state: 'attached' });
  // Use the language of the screenshot regardless of the account's saved language.
  await page.evaluate(async (l) => {
    await fetch('/api/me', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'business-checklists' },
      body: JSON.stringify({ locale: l }),
    });
  }, locale);
  await page.reload();
  await page.waitForSelector('#sidebar nav', { state: 'attached' });
  return { context, page };
}

async function shot(page, name, path, { fullPage = false } = {}) {
  if (path) await page.goto(base + path);
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(300);
  await page.screenshot({ path: new URL(`${name}.png`, out).pathname.replace(/^\/([A-Za-z]:)/, '$1'), fullPage });
  console.log(`saved ${name}.png`);
}

const findChecklist = (page, query) =>
  page.evaluate(async (q) => {
    const r = await fetch(`/api/checklists?status=${q.status}&q=${encodeURIComponent(q.q)}`);
    return (await r.json()).items[0]?.id;
  }, query);

// Sign-in page
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', locale: 'en-GB' });
  const page = await context.newPage();
  await page.goto(base);
  await page.evaluate(() => localStorage.setItem('bc.locale', 'en'));
  await page.reload();
  await shot(page, 'sign-in', '/');
  await context.close();
}

// English, light theme: the employee's day
{
  const { context, page } = await session({ email: 'employee@example.com', password: 'employee-demo-2026' });
  await shot(page, 'dashboard', '/');
  const opening = await findChecklist(page, { status: 'active', q: 'Opening procedure' });
  await page.goto(`${base}/checklists/${opening}`);
  await page.waitForLoadState('networkidle');
  await page.locator('details.check-item__instructions summary').nth(1).click();
  await shot(page, 'checklist', null);
  await context.close();
}

// English, light theme: the manager's view
{
  const { context, page } = await session({ email: 'manager@example.com', password: 'manager-demo-2026' });
  await shot(page, 'checklists', '/checklists');
  await shot(page, 'history', '/history');
  await shot(page, 'templates', '/templates');
  const templates = await page.evaluate(async () => (await (await fetch('/api/templates?q=Opening')).json()).map((t) => t.id));
  await shot(page, 'template-editor', `/templates/${templates[0]}`);
  await page.locator('.schedule-row').getByRole('button', { name: 'Edit' }).first().click();
  await page.waitForTimeout(500);
  await page.locator('.schedule-form').scrollIntoViewIfNeeded();
  await shot(page, 'schedule-editor', null);
  await context.close();
}

// Finnish, dark theme (administrator)
{
  const { context, page } = await session({ email: 'admin@example.com', password: 'admin-demo-2026', theme: 'dark', locale: 'fi' });
  await shot(page, 'dashboard-dark-fi', '/');
  await shot(page, 'settings-dark-fi', '/settings');
  await context.close();
}

// Mobile: an employee ticking items off
{
  const { context, page } = await session({ email: 'employee@example.com', password: 'employee-demo-2026', width: 390, height: 844, mobile: true });
  await shot(page, 'mobile-dashboard', '/');
  const opening = await findChecklist(page, { status: 'active', q: 'Opening procedure' });
  await shot(page, 'mobile-checklist', `/checklists/${opening}`);
  await context.close();
}

await browser.close();
