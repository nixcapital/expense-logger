/**
 * Reports: total first, chart fills its card, one category list with budgets, ten rows then
 * "Show all", and printing still has every row.
 * Run: node scripts/reports-screen-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8994;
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

const at = (m, d) => new Date(2026, m, d, 12).getTime();
const entries = [];
for (let i = 1; i <= 14; i++) entries.push({ id: 'g' + i, amount: 10, categoryId: 'groceries', note: 'Fake Grocer ' + i, ts: at(9, i) });
entries.push({ id: 'big', amount: 12345.67, categoryId: 'bills', note: 'Fake Landlord', ts: at(9, 1) });
for (let m = 4; m <= 8; m++) entries.push({ id: 'm' + m, amount: 1000, categoryId: 'bills', note: 'Fake Bill', ts: at(m, 3) });

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ colorScheme: 'dark', viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date(2026, 9, 16, 15));
  await page.addInitScript((rows) => {
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(rows));
    localStorage.setItem('expenseLogger.budgets.v1', JSON.stringify({ groceries: 100, dining: 80 }));
  }, entries);
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.waitForSelector('#app:not([hidden])');
  await page.click('[data-tab="report"]');

  assert.strictEqual(await page.innerText('.report-label'), 'Spent in October 2026');
  assert.strictEqual(await page.innerText('.report-total'), '$12,485.67');
  assert.match(await page.innerText('.report-chart-compare'), /so far, vs all of September/, 'a month in progress says so');

  // The bars reach across the card, at 6 and at 12 months.
  const fill = () => page.evaluate(() => {
    const wrap = document.getElementById('reportChartSvgWrap').getBoundingClientRect();
    const bars = [...document.querySelectorAll('.report-bar-track')].map((b) => b.getBoundingClientRect());
    return { left: bars[0].left - wrap.left, right: wrap.right - bars[bars.length - 1].right, count: bars.length };
  });
  for (const months of ['6', '12']) {
    if (months === '12') await page.click('[data-report-range="12"]');
    await page.waitForFunction((n) => document.querySelectorAll('.report-bar-track').length >= n, months === '12' ? 7 : 6);
    const f = await fill();
    assert.ok(f.left < 8 && f.right >= 0 && f.right < 45, `${months} months: ${JSON.stringify(f)}`);
  }

  // One list: spending with budgets, plus budgets nothing was spent on.
  const cats = (await page.locator('.report-cat-row').allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim());
  assert.strictEqual(cats.length, 3, cats.join(' | '));
  assert.ok(cats[0].startsWith('Bills'), cats[0]);
  assert.ok(cats[1].includes('$140.00 of $100.00'), cats[1]);
  assert.ok(cats[2].includes('Dining') && cats[2].includes('$0.00 of $80.00'), cats[2]);
  assert.strictEqual(await page.locator('.report-cat-row .amt.over').count(), 1, 'over budget is marked');

  // Ten rows, then all; amounts stay inside the table; a new month starts at ten again.
  const visible = () => page.locator('#reportTransactions tbody tr:visible').count();
  assert.strictEqual(await visible(), 10);
  await page.emulateMedia({ media: 'print' });
  assert.strictEqual(await visible(), 15, 'printing has every row');
  assert.strictEqual(await page.$eval('#reportTransactions', (c) => getComputedStyle(c).backgroundColor), 'rgb(255, 255, 255)', 'prints on white in dark mode');
  assert.strictEqual(await page.locator('#openWrappedBtn').isVisible(), false, 'buttons do not print');
  await page.emulateMedia({ media: 'screen' });
  await page.click('[data-report-sort="largest"]');
  const spill = await page.evaluate(() => [...document.querySelectorAll('.report-tx-amt')].filter((c) => c.scrollWidth > c.clientWidth).length);
  assert.strictEqual(spill, 0, 'amounts fit their column');
  await page.click('#reportTxAllBtn');
  assert.strictEqual(await visible(), 15);
  assert.strictEqual(await page.locator('#reportTxAllBtn').count(), 0);
  await page.click('#reportMonthPrev');
  await page.click('#reportMonthNext');
  assert.strictEqual(await visible(), 10);
  await page.click('#openWrappedBtn');
  await page.waitForSelector('#wrappedModal.show');
  assert.deepStrictEqual(errors, []);
  console.log('reports-screen-test: all assertions passed');
} finally {
  await browser.close();
  server.close();
}
