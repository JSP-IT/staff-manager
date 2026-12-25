// Takes the README pictures in English (docs/screenshots) and in Finnish (docs/screenshots/fi, the same names).
// The sample data has a language too, so start the application with an empty database and SAMPLE_DATA=en for the first
// ones, and with another empty database and SAMPLE_DATA=fi for the second ones:
//   node scripts/screenshots.mjs http://localhost:3000 en
// Uses Google Chrome. For another browser, give its path in CHROME_PATH.
import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const [base, locale] = process.argv.slice(2);
if (!base || !['en', 'fi'].includes(locale)) throw new Error('Usage: node scripts/screenshots.mjs <address> en|fi');
const dir = locale === 'en' ? 'docs/screenshots' : 'docs/screenshots/fi';
const PICTURES = [
  ['people', 'aino', '/employees'],
  ['person', 'aino', '/employees/3', { viewport: { width: 1200, height: 860 } }],
  ['settings', 'aino', '/settings', { viewport: { width: 1200, height: 1440 } }],
  ['absences', 'eero', '/absences', { viewport: { width: 1200, height: 800 } }],
  ['approvals', 'eero', '/approvals'],
  ['home-dark', 'eero', '/', { colorScheme: 'dark' }],
  ['phone-home', 'sofia', '/', { viewport: { width: 390, height: 800 } }],
  ['phone-absences', 'sofia', '/absences', { viewport: { width: 390, height: 800 } }],
];

const executable = process.env.CHROME_PATH;
// Chrome takes the format of its date fields from the environment.
const env = { ...process.env, LANGUAGE: locale === 'fi' ? 'fi' : 'en_GB' };
const browser = await chromium.launch({ env, ...(executable ? { executablePath: executable } : { channel: 'chrome' }) });
try {
  mkdirSync(dir, { recursive: true });
  const sessions = new Map();
  for (const [name, person, path, options] of PICTURES) {
    const context = await browser.newContext({ viewport: { width: 1200, height: 720 }, colorScheme: 'light', storageState: sessions.get(person), ...options });
    if (!sessions.has(person)) {
      const signIn = await context.request.post(`${base}/api/auth/login`, {
        headers: { 'X-Requested-With': 'jsp-staffmanager' },
        data: { email: `${person}@example.com`, password: 'sample-password' },
      });
      if (!signIn.ok()) throw new Error(`Sign-in of ${person}: ${signIn.status()}`);
      sessions.set(person, await context.storageState());
    }
    const page = await context.newPage();
    await page.goto(base + path);
    await page.waitForLoadState('networkidle');
    if ((await page.locator('html').getAttribute('lang')) !== locale) throw new Error(`The sample data is not in ${locale}`);
    if (name === 'person') await page.locator('.balance summary').click();
    await page.screenshot({ path: `${dir}/${name}.png` });
    await context.close();
    console.log(`${dir}/${name}.png`);
  }
} finally {
  await browser.close();
}
