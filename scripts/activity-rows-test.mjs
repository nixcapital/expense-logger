/**
 * Activity rows: account in the grey line (only when not filtered by account), honest income
 * labels, no $0.00 days, filters that fit, day headers that cover what scrolls under them.
 * Run: node scripts/activity-rows-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8996;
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

const at = (d) => new Date(2026, 9, d, 12).getTime();
const entries = [
  { id: 'a', amount: 64.22, categoryId: 'groceries', note: 'Fake Grocer', ts: at(16), accountId: 'acct-chase' },
  { id: 'b', amount: 2000, categoryId: 'income', note: 'FAKE PAYROLL', ts: at(15), isDeposit: true, accountId: 'acct-checking' },
  { id: 'c', amount: 1.25, categoryId: 'income', note: 'Fake Interest', ts: at(14), isDeposit: true, accountId: 'acct-checking' },
  { id: 'd', amount: 600, categoryId: 'other', note: 'Fake Savings', ts: at(13), isTransfer: true, transferKind: 'other', accountId: 'acct-checking' },
  { id: 'e', amount: 9, categoryId: 'dining', note: 'Fake Cafe', ts: at(12) }
];
const browser = await chromium.launch();
try {
  for (const width of [428, 375]) {
    const page = await browser.newPage({ viewport: { width, height: 926 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.clock.setFixedTime(new Date(2026, 9, 16, 15));
    await page.addInitScript((rows) => localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(rows)), entries);
    await page.goto(`http://127.0.0.1:${PORT}/index.html`);
    await page.waitForSelector('#app:not([hidden])');
    await page.click('[data-tab="history"]');
    const sub = (id) => page.locator(`#entries [data-id="${id}"] .row-sub`).innerText();
    assert.strictEqual(await sub('a'), 'Groceries \u00B7 Chase');
    assert.strictEqual(await sub('b'), 'Paycheck \u00B7 Checking');
    assert.strictEqual(await sub('c'), 'Income \u00B7 Checking', 'interest is not a paycheck');
    assert.strictEqual(await sub('e'), 'Dining');
    // The grey line has the full width beside the amount: nothing shares it. (Whether text fits
    // also depends on the font, so that is not checked.)
    const shared = await page.$$eval('#entries .activity-row:not(.is-transfer-row)', (rows) => rows.filter((r) =>
      r.querySelector('.row-main').clientWidth - r.querySelector('.row-sub-text').getBoundingClientRect().width > 1).length);
    assert.strictEqual(shared, 0, 'nothing takes space from the text');
    const totals = await page.locator('.activity-day-header .day-total').allInnerTexts();
    assert.deepStrictEqual(totals, ['$64.22', '', '', '', '$9.00'], 'only days with spending have a total');
    assert.strictEqual(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'nothing wider than the screen');
    // Every time filter can be reached, scrolling sideways when the font or phone needs it.
    await page.click('.activity-range-chip:last-child');
    const last = await page.locator('.activity-range-chip:last-child').boundingBox();
    assert.ok(last.x >= 0 && last.x + last.width <= width, 'last time filter is on the screen');
    await page.click('.activity-range-chip:first-child');
    assert.notStrictEqual(await page.$eval('.activity-day-header', (el) => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)');
    await page.click('#activityFilterBtn');
    await page.click('.activity-account-segment[data-account-id="acct-chase"]');
    await page.click('#activityFilterDoneBtn');
    await page.waitForFunction(() => getComputedStyle(document.getElementById('activityFilterModal')).visibility === 'hidden' || getComputedStyle(document.getElementById('activityFilterModal')).opacity === '0');
    assert.strictEqual((await page.innerText('#activityFilterChips')).replace(/\W+$/, ''), 'Chase card', 'the account in use shows as a chip');
    assert.strictEqual(await sub('a'), 'Groceries', 'no account when the list is filtered to it');
    assert.strictEqual(await page.locator('#entries .activity-row').count(), 1);
    assert.deepStrictEqual(errors, []);
    await page.close();
  }
  console.log('activity-rows-test: all assertions passed');
} finally {
  await browser.close();
  server.close();
}
