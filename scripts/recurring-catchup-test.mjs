/**
 * Month-end and missed recurring items, and Excel dates, in a US time zone.
 * Run: node scripts/recurring-catchup-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8983;
const ROOT = process.env.EL_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

const server = createServer((req, res) => {
  const path = req.url.split('?')[0];
  const file = join(ROOT, path === '/' ? '/index.html' : path);
  if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
});
await new Promise((r) => server.listen(PORT, r));

const at = (y, m, d) => new Date(y, m, d, 12).getTime();
const browser = await chromium.launch();
const TZ = 'America/New_York';

// Boots the app on each date in turn, keeping storage, and returns [entries, recurring items].
async function boot(recurring, entries, dates) {
  const context = await browser.newContext({ timezoneId: TZ, serviceWorkers: 'block' });
  const page = await context.newPage();
  await page.route('**/seed', (r) => r.fulfill({ contentType: 'text/html', body: '' }));
  await page.goto(`http://127.0.0.1:${PORT}/seed`);
  await page.evaluate(([r, e]) => {
    localStorage.setItem('expenseLogger.recurring.v1', JSON.stringify(r));
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(e));
  }, [recurring, entries]);
  const state = () => page.evaluate(() => {
    const day = (ts) => { const d = new Date(ts); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); };
    return {
      days: JSON.parse(localStorage.getItem('expenseLogger.entries.v1')).sort((a, b) => a.ts - b.ts).map((e) => day(e.ts)),
      recurring: JSON.parse(localStorage.getItem('expenseLogger.recurring.v1'))
    };
  });
  const out = [];
  for (const step of dates) {
    if (typeof step === 'function') { await page.evaluate(step); continue; }
    await page.clock.setFixedTime(new Date(step + 'T15:00:00-05:00'));
    await page.goto(`http://127.0.0.1:${PORT}/index.html`);
    await page.waitForSelector('#app:not([hidden])');
    out.push(await state());
  }
  const serial = await page.evaluate(() => {
    const d = new Date(window.ExpenseLoggerTest.excelSerialToTs(46310));
    return [d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()];
  });
  await context.close();
  return { out, serial };
}

const rent = (extra) => Object.assign({ id: 'rent', amount: 900, categoryId: 'bills', note: 'Fake Rent', dayOfMonth: 31 }, extra);
const posted = (y, m, d) => ({ id: 'e' + m, amount: 900, categoryId: 'bills', note: 'Fake Rent', ts: at(y, m, d), recurringId: 'rent' });

try {
  // 46310 is 2026-10-15 in Excel.
  let r = await boot([rent()], [posted(2026, 7, 31)], ['2026-09-29', '2026-09-30', '2026-09-30', '2026-12-05']);
  assert.deepStrictEqual(r.serial, [2026, 10, 15, 12], 'Excel date stays on its day');
  assert.deepStrictEqual(r.out[0].days, ['2026-8-31'], 'not due yet');
  assert.deepStrictEqual(r.out[1].days, ['2026-8-31', '2026-9-30'], 'day 31 posts on the 30th');
  assert.deepStrictEqual(r.out[2].days, r.out[1].days, 'opening again adds nothing');
  assert.deepStrictEqual(r.out[3].days, ['2026-8-31', '2026-9-30', '2026-10-31', '2026-11-30'], 'missed months are caught up once');
  assert.strictEqual(r.out[3].recurring[0].postedThrough, '2026-11');

  r = await boot([rent({ dayOfMonth: 5 })], [posted(2026, 7, 5)], ['2026-10-10',
    () => localStorage.setItem('expenseLogger.entries.v1', '[]'), '2026-10-11']);
  assert.deepStrictEqual(r.out[0].days, ['2026-8-5', '2026-10-5'], 'first run after the update: an old gap may be a deleted row, so it stays');
  assert.deepStrictEqual(r.out[1].days, [], 'deleted rows do not come back');

  r = await boot([rent({ dayOfMonth: 5, paused: true })], [posted(2026, 8, 5)], ['2026-12-10', () => {
    const items = JSON.parse(localStorage.getItem('expenseLogger.recurring.v1'));
    delete items[0].paused;
    localStorage.setItem('expenseLogger.recurring.v1', JSON.stringify(items));
  }, '2026-12-10']);
  assert.deepStrictEqual(r.out[0].days, ['2026-9-5'], 'paused: nothing posts');
  assert.deepStrictEqual(r.out[1].days, ['2026-9-5', '2026-12-5'], 'resumed: paused months stay empty');

  r = await boot([rent({ dayOfMonth: 5 })], [], ['2026-10-10']);
  assert.deepStrictEqual(r.out[0].days, ['2026-10-5'], 'never posted before: this month only');
  console.log('recurring-catchup-test: PASS');
} finally {
  await browser.close();
  server.close();
}
