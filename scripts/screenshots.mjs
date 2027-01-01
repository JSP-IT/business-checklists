// Captures README screenshots from running instances with the sample data.
// The English set goes to docs/screenshots/, the Finnish set to docs/screenshots/fi/ with the same file names.
// Each language needs its own instance with that language's sample data:
//   npm run seed && npm start                      English sample data (http://localhost:3000)
//   npm run seed -- --lang fi                      Finnish sample data, in a second instance with its own
//                                                  DATABASE_PATH and PORT (for example 3001)
//   node scripts/screenshots.mjs http://localhost:3000 http://localhost:3001   both sets
//   node scripts/screenshots.mjs http://localhost:3000                         English set only
//   node scripts/screenshots.mjs --lang fi http://localhost:3001               Finnish set only
// Uses an installed Chrome or Edge through playwright-core (set BROWSER_CHANNEL=chrome|msedge).
// SCREENSHOT_NOW=2026-12-05T12:00 pins the browser's clock, to retake a set for the date the servers' sample data
// was loaded and served for.
import { chromium } from 'playwright-core';
import { mkdirSync, readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const langFlag = args.indexOf('--lang');
const only = langFlag >= 0 ? args.splice(langFlag, 2)[1] : null;
if (only && only !== 'en' && only !== 'fi') throw new Error('--lang must be "en" or "fi"');
const sets = only
  ? [{ lang: only, base: args[0] ?? 'http://localhost:3000' }]
  : [
      { lang: 'en', base: args[0] ?? 'http://localhost:3000' },
      ...(args[1] ? [{ lang: 'fi', base: args[1] }] : []),
    ];

// Texts the script looks for in the sample data and the interface, per language of the sample data.
const TEXT = {
  en: { opening: 'Opening procedure', templateQuery: 'Opening', edit: 'Edit', count: 'Stockroom, December 2026', products: ['Espresso beans 500 g', 'Spice mix 1 kg'], places: ['Shelf A', 'Cold room'], units: ['pcs', 'kg'] },
  fi: { opening: 'Aamun avausrutiini', templateQuery: 'Aamun avaus', edit: 'Muokkaa' },
};

/** The example file of docs/discrepancy-tasks.md, with English names for the English set. */
function taskFile(text) {
  const file = JSON.parse(readFileSync(new URL('../docs/examples/stock-counter-discrepancy-tasks.json', import.meta.url), 'utf8'));
  if (text.count) {
    file.count.name = text.count;
    file.tasks.forEach(({ product }, i) => Object.assign(product, { name: text.products[i], location: text.places[i], unit: text.units[i] }));
  }
  return { name: 'tasks.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) };
}

/** The example file of docs/corrective-actions.md, with Finnish texts for the Finnish set. */
function actionFile(lang) {
  const file = JSON.parse(readFileSync(new URL('../docs/examples/security-audit-toolkit-corrective-actions.json', import.meta.url), 'utf8'));
  if (lang === 'fi') {
    const [first, second] = file.actions;
    Object.assign(first, { title: 'Ota kaksivaiheinen kirjautuminen käyttöön etäyhteyksissä', instructions: 'Ota se käyttöön VPN-palvelussa jokaiselle tunnukselle.\nKokeile ensin yhdellä henkilöllä.' });
    first.risk.title = 'Etäyhteydestä puuttuu kaksivaiheinen kirjautuminen';
    second.title = 'Kirjaa ylös, kenellä on avain palvelinhuoneeseen';
    second.risk.title = 'Palvelinhuoneen avaimista ei ole luetteloa';
  }
  return { name: 'corrective-actions.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file)) };
}

for (const { lang, base } of sets) await takeSet(lang, base);

async function takeSet(lang, base) {
  const text = TEXT[lang];
  const root = new URL('../docs/screenshots/', import.meta.url);
  const out = lang === 'en' ? root : new URL(`${lang}/`, root);
  mkdirSync(out, { recursive: true });
  const browserLocale = lang === 'fi' ? 'fi-FI' : 'en-GB';
  // --lang sets the language of native date inputs, which ignore the context locale in some browsers.
  const browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL ?? 'msedge', args: [`--lang=${browserLocale}`] });
  const newContext = async (options) => {
    const context = await browser.newContext(options);
    if (process.env.SCREENSHOT_NOW) await context.clock.setFixedTime(new Date(process.env.SCREENSHOT_NOW));
    return context;
  };

  async function session({ email, password, theme = 'light', width = 1440, height = 900, mobile = false, locale = lang }) {
    const context = await newContext({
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

  async function shot(page, name, path, { fullPage = false, dir = out } = {}) {
    if (path) await page.goto(base + path);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(300);
    await page.screenshot({ path: new URL(`${name}.png`, dir).pathname.replace(/^\/([A-Za-z]:)/, '$1'), fullPage });
    console.log(`saved ${dir === root ? '' : `${lang}/`}${name}.png`);
  }

  const findChecklist = (page, query) =>
    page.evaluate(async (q) => {
      const r = await fetch(`/api/checklists?status=${q.status}&q=${encodeURIComponent(q.q)}`);
      return (await r.json()).items[0]?.id;
    }, query);

  // Sign-in page
  {
    const context = await newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light', locale: browserLocale });
    const page = await context.newPage();
    await page.goto(base);
    await page.evaluate((l) => localStorage.setItem('bc.locale', l), lang);
    await page.reload();
    await shot(page, 'sign-in', '/');
    await context.close();
  }

  // Light theme: the employee's day
  {
    const { context, page } = await session({ email: 'employee@example.com', password: 'employee-demo-2026' });
    await shot(page, 'dashboard', '/');
    const opening = await findChecklist(page, { status: 'active', q: text.opening });
    await page.goto(`${base}/checklists/${opening}`);
    await page.waitForLoadState('networkidle');
    await page.locator('details.check-item__instructions summary').nth(1).click();
    await shot(page, 'checklist', null);
    await context.close();
  }

  // Light theme: the manager's view
  {
    const { context, page } = await session({ email: 'manager@example.com', password: 'manager-demo-2026' });
    await shot(page, 'checklists', '/checklists');
    // A taller viewport, so that the whole form and the sidebar fit in the image.
    await page.setViewportSize({ width: 1440, height: 1840 });
    await page.goto(`${base}/checklists/import`);
    await page.locator('input[type=file]').setInputFiles(taskFile(text));
    await page.locator('.editor-item').first().waitFor();
    await shot(page, 'import-tasks', null);
    await page.goto(`${base}/checklists/import`);
    await page.locator('input[type=file]').setInputFiles(actionFile(lang));
    await page.locator('.editor-item').first().waitFor();
    await shot(page, 'import-corrective-actions', null);
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot(page, 'history', '/history');
    await shot(page, 'templates', '/templates');
    const templates = await page.evaluate(
      async (q) => (await (await fetch(`/api/templates?q=${encodeURIComponent(q)}`)).json()).map((t) => t.id),
      text.templateQuery,
    );
    await shot(page, 'template-editor', `/templates/${templates[0]}`);
    await page.locator('.schedule-row').getByRole('button', { name: text.edit }).first().click();
    await page.waitForTimeout(500);
    // The whole schedule editor, from its section heading to the buttons, in both languages: a taller viewport, and
    // the image starts just above the section headings ("Template", "Schedules"), so that none is cut in half.
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator('.run-grid').evaluate((grid) => {
      grid.style.scrollMarginTop = '24px';
      grid.scrollIntoView({ block: 'start' });
    });
    await shot(page, 'schedule-editor', null);
    await context.close();
  }

  // The README's Finnish images in the dark theme (administrator), from the Finnish sample data
  if (lang === 'fi') {
    const { context, page } = await session({ email: 'admin@example.com', password: 'admin-demo-2026', theme: 'dark' });
    await shot(page, 'dashboard-dark-fi', '/', { dir: root });
    await shot(page, 'settings-dark-fi', '/settings', { dir: root });
    await context.close();
  }

  // Mobile: an employee ticking items off
  {
    const { context, page } = await session({ email: 'employee@example.com', password: 'employee-demo-2026', width: 390, height: 844, mobile: true });
    await shot(page, 'mobile-dashboard', '/');
    const opening = await findChecklist(page, { status: 'active', q: text.opening });
    await shot(page, 'mobile-checklist', `/checklists/${opening}`);
    await context.close();
  }

  await browser.close();
}
