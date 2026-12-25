/**
 * Getting around: Reports rows open things, tabs keep their place, the left edge swipes back,
 * sheet buttons stay put, and Settings shows a dot when something needs you.
 * Run: node scripts/navigation-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 9003;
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

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ viewport: { width: 428, height: 926 }, hasTouch: true, serviceWorkers: 'block' });
  const page = await context.newPage();
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const cdp = await context.newCDPSession(page);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  /** Drags from a to b in steps; `hold` leaves the finger down so the test can look. */
  async function drag(a, b, { steps = 8, wait = 16, hold = false } = {}) {
    await touch('touchStart', a[0], a[1]);
    for (let i = 1; i <= steps; i++) {
      await touch('touchMove', a[0] + (b[0] - a[0]) * i / steps, a[1] + (b[1] - a[1]) * i / steps);
      await page.waitForTimeout(wait);
    }
    if (!hold) await touch('touchEnd');
  }
  const mid = async (sel) => { const r = await page.locator(sel).first().boundingBox(); return [r.x + r.width / 2, r.y + r.height / 2, r]; };
  const shift = (sel) => page.evaluate((s) => new DOMMatrix(getComputedStyle(document.querySelector(s)).transform), sel);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('expenseLogger.entries.v1')).map((e) => e.id).sort().join());

  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.evaluate(() => {
    const at = (back, day) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() - back, day, 12).getTime(); };
    const set = (k, v) => localStorage.setItem('expenseLogger.' + k, JSON.stringify(v));
    const rows = [];
    for (let i = 0; i < 24; i++) rows.push({ id: 'm' + i, amount: 10, categoryId: i % 2 ? 'dining' : 'gas', note: 'Fake ' + i, ts: at(4, i + 1), accountId: 'legacy-checking-001' });
    rows.push({ id: 'split', amount: 50, categoryId: 'gas', note: 'Fake split', ts: at(4, 5), splits: [{ categoryId: 'dining', amount: 30 }] });
    rows.push({ id: 'now', amount: 7, categoryId: 'dining', note: 'Fake now', ts: Date.now() });
    set('entries.v1', rows);
    set('accounts.v1', [{ id: 'legacy-checking-001', name: 'Checking', type: 'bank', currentBalance: 900, balanceAsOf: '2026-01-01' }]);
    set('meta.v1', { onboarded: true, lastBackupAt: new Date().toISOString() });
  });
  const ready = async () => { await page.reload(); await page.waitForFunction(() => !document.querySelector('.splash-screen:not(.hide)')); await page.waitForTimeout(300); };
  await ready();
  const y = () => page.evaluate(() => Math.round(scrollY));
  const screen = () => page.evaluate(() => [...document.querySelectorAll('.screen')].filter((s) => !s.hidden).map((s) => s.id).join());
  const tab = async (name) => { await page.click(`[data-tab="${name}"]`); await page.waitForTimeout(350); };

  // Reports → a category → the same total in Activity, for that month.
  await tab('report');
  for (let i = 0; i < 4; i++) await page.click('#reportMonthPrev');
  const row = page.locator('[data-report-cat="dining"]');
  assert.match(await row.innerText(), /\$150\.00/, 'half of 24 rows plus the split part');
  await row.click();
  await page.waitForTimeout(500);
  assert.strictEqual(await screen(), 'tab-history');
  assert.strictEqual(await page.innerText('#activitySummaryTotal'), '$150.00', 'same total as Reports');
  assert.strictEqual(await page.locator('#entries .activity-row').count(), 13);
  assert.strictEqual(await page.locator('.activity-filter-chip').count(), 2, 'month and category');
  assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('expenseLogger.ui.v1')).activityRange), 'this-month', 'one month is not saved as a setting');

  // Leaving and coming back keeps the place; tapping the open tab goes to its top.
  await page.evaluate(() => scrollTo(0, 400));
  await page.waitForTimeout(100);
  const was = await y();
  assert.ok(was > 100);
  await tab('report');
  assert.strictEqual(await page.inputValue('#reportMonth'), await page.evaluate(() => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 4); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'); }), 'Reports is still on its month');
  await tab('history');
  assert.strictEqual(await y(), was, 'Activity is where it was left');
  assert.ok(await page.locator('#tab-history .screen-title-compact').isVisible(), 'with its small title');
  await tab('history');
  assert.strictEqual(await y(), 0);
  await page.click('[data-clear-filter="category"]');
  await page.click('[data-clear-filter="month"]');
  assert.strictEqual(await page.locator('#activityFilterChips').isHidden(), true);
  assert.strictEqual(await page.getAttribute('[data-activity-range="this-month"]', 'aria-pressed'), 'true');

  // A transaction on Reports opens its editor. Cancel and Save stay on screen when it scrolls.
  await tab('report');
  await page.click('[data-report-entry="m23"] .report-tx-date');
  await page.waitForSelector('#receiptModal.show');
  await page.waitForTimeout(350);
  const top = () => page.evaluate(() => document.getElementById('editSaveBtn').getBoundingClientRect().top);
  const before = await top();
  await page.evaluate(() => { document.querySelector('#receiptModal .modal').scrollTop = 9999; });
  await page.waitForTimeout(100);
  assert.ok(Math.abs(await top() - before) < 1, 'Save does not scroll away');
  await page.click('#receiptModalClose');
  await page.waitForTimeout(350);
  assert.strictEqual(await screen(), 'tab-report');

  // The left edge: a short pull stays, a long one goes back to where you were.
  await tab('settings');
  await page.evaluate(() => scrollTo(0, 60));
  await page.waitForTimeout(100);
  const settingsY = await y();
  await page.evaluate(() => document.querySelector('[data-settings-open="categories"]').click());
  await page.waitForTimeout(300);
  await drag([5, 400], [60, 400], { hold: true });
  assert.ok(await page.locator('#settingsMain').isVisible(), 'the screen below shows during the swipe');
  await page.waitForTimeout(150);
  for (let x = 60; x > 20; x -= 8) { await touch('touchMove', x, 400); await page.waitForTimeout(16); }
  await touch('touchEnd');
  await page.waitForTimeout(350);
  assert.ok(await page.locator('[data-settings-page="categories"]').isVisible(), 'a short swipe stays');
  assert.ok(await page.locator('#settingsMain').isHidden());
  await drag([5, 400], [330, 400]);
  await page.waitForTimeout(350);
  assert.ok(await page.locator('[data-settings-page="categories"]').isHidden(), 'a long swipe goes back');
  assert.strictEqual(await y(), settingsY);
  await page.click('[data-settings-open="recurring"]');
  await drag([200, 400], [420, 400]);
  await page.waitForTimeout(300);
  assert.ok(await page.locator('[data-settings-page="recurring"]').isVisible(), 'only from the edge');

  await tab('summary');
  await page.evaluate(() => document.getElementById('homeForecastCard').click());
  await page.waitForTimeout(500);
  await drag([5, 500], [330, 500]);
  await page.waitForTimeout(350);
  assert.strictEqual(await screen(), 'tab-summary', 'Forecast swipes back to Home');

  // The dot: only when something needs you.
  assert.ok(await page.locator('#settingsTabDot').isHidden());
  await page.evaluate(() => {
    localStorage.setItem('expenseLogger.sync.v1', JSON.stringify({ workerUrl: 'https://sync.example.test', deviceToken: 'ab'.repeat(32), needsReconnect: [{ itemId: 'x', label: 'Bank' }] }));
  });
  await page.route('https://sync.example.test/**', (r) => r.abort());
  await ready();
  assert.ok(await page.locator('#settingsTabDot').isVisible(), 'bank to reconnect');
  assert.deepStrictEqual(errors, []);
  console.log('navigation-test: PASS');
} finally {
  await browser.close();
  server.close();
}
