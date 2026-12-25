/**
 * Forecast and card sheet screens: both range switches match the days shown, upcoming rows have
 * no empty strip, and the card sheet lists exactly the purchases its total counts.
 * Run: node scripts/forecast-card-screen-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8997;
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
const entries = [];
for (const m of [6, 7, 8, 9]) {
  entries.push({ id: 'rent' + m, amount: 900, categoryId: 'bills', note: 'FAKE RENT CO', ts: at(2026, m, 5), accountId: 'acct-checking' });
  entries.push({ id: 'pay' + m, amount: 2000, categoryId: 'income', note: 'FAKE PAYROLL', ts: at(2026, m, 1), isDeposit: true, accountId: 'acct-checking' });
}
entries.push({ id: 'same-day', amount: 11, categoryId: 'dining', note: 'Fake Same Day', ts: at(2026, 9, 14), accountId: 'acct-chase' });
entries.push({ id: 'after-1', amount: 20, categoryId: 'dining', note: 'Fake After One', ts: at(2026, 9, 15), accountId: 'acct-chase' });
entries.push({ id: 'after-2', amount: 5.5, categoryId: 'gas', note: 'Fake After Two', ts: at(2026, 9, 16), accountId: 'acct-chase' });

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date(2026, 9, 16, 15));
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.evaluate((rows) => {
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(rows));
    localStorage.setItem('expenseLogger.accounts.v1', JSON.stringify([
      { id: 'acct-checking', name: 'Checking', type: 'bank', currentBalance: 3000, balanceAsOf: '2026-10-16' },
      { id: 'acct-chase', name: 'Chase card', type: 'credit_card', currentBalance: 100, balanceAsOf: '2026-10-14' }
    ]));
  }, entries);
  await page.reload();
  await page.waitForSelector('#app:not([hidden])');

  // The sheet's list adds up to its total: the day the balance was set is already in the balance.
  await page.evaluate(() => window.ExpenseLoggerTest.openChaseCardSheet());
  await page.waitForSelector('#chaseCardSheet.show [data-chase-entry]');
  const ids = await page.$$eval('[data-chase-entry]', (els) => els.map((e) => e.dataset.chaseEntry));
  assert.deepStrictEqual(ids, ['after-2', 'after-1']);
  const math = await page.locator('.chase-card-math-row').allInnerTexts();
  assert.match(math[1], /\+\$25\.50/);
  assert.match(math[2], /\s\$0\.00$/, 'nothing paid is plain $0.00');
  assert.match(await page.innerText('.chase-card-hero-amt'), /\$125\.50/);
  await page.waitForFunction(() => {
    const close = document.getElementById('chaseCardSheetClose').getBoundingClientRect();
    return close.bottom <= document.querySelector('.chase-card-hero').getBoundingClientRect().top;
  });
  await page.click('#chaseCardSheetClose');

  // Both range switches agree with what is shown, at the start and after a tap.
  await page.click('.tab-btn[data-tab="summary"]');
  await page.click('#homeForecastCard');
  await page.waitForSelector('#forecastUpcomingList .forecast-up-row');
  const pressed = () => page.$$eval('.forecast-range-btn[aria-pressed="true"]', (els) => els.map((e) => e.dataset.forecastDays));
  assert.deepStrictEqual(await pressed(), ['30', '30']);
  assert.strictEqual(await page.innerText('#forecastUpcomingWindow'), 'Next 30 days');
  const strip = await page.$$eval('#forecastUpcomingList .forecast-up-row', (rows) => rows.map((r) => {
    const last = r.children[1].lastElementChild.getBoundingClientRect();
    return r.getBoundingClientRect().bottom - Math.max(last.bottom, r.children[2].getBoundingClientRect().bottom);
  }));
  assert.ok(Math.max(...strip) <= 16, 'no empty strip under rows: ' + strip);
  await page.locator('.forecast-range-btn[data-forecast-days="60"]').first().click();
  assert.deepStrictEqual(await pressed(), ['60', '60']);
  assert.strictEqual(await page.innerText('#forecastUpcomingWindow'), 'Next 60 days');
  assert.deepStrictEqual(errors, []);
  console.log('forecast-card-screen-test: all assertions passed');
} finally {
  await browser.close();
  server.close();
}
