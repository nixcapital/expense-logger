/**
 * UI polish standards that are easy to lose by accident: motion times, tabular digits, no colored
 * left borders, and the screen stepping back behind a sheet.
 * Run: node scripts/polish-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8990;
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

// ---------- The stylesheet ----------
const css = readFileSync(join(ROOT, 'styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
for (const m of css.matchAll(/border-left:\s*([\d.]+)px/g)) assert.ok(Number(m[1]) <= 1, 'no thick left border: ' + m[0]);
for (const m of css.matchAll(/transition:([^;}]+)/g)) {
  if (m[1].includes('--hold')) continue; // the hold-to-delete fill is slow on purpose
  for (const t of m[1].matchAll(/([\d.]+)(ms|s)\b/g)) {
    const ms = Number(t[1]) * (t[2] === 's' ? 1000 : 1);
    assert.ok(ms <= 250, 'transitions take 250ms at most: ' + m[0].trim());
  }
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(8000);
  const errors = [];
  await page.addInitScript(() => {
    window.shifts = [];
    new PerformanceObserver((l) => l.getEntries().forEach((e) => e.sources.forEach((s) => {
      if (Math.abs(s.previousRect.y - s.currentRect.y) > 2) window.shifts.push(`${s.node && (s.node.id || s.node.className)} ${s.previousRect.y} > ${s.currentRect.y}`);
    }))).observe({ type: 'layout-shift', buffered: true });
  });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.evaluate(() => localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(
    Array.from({ length: 30 }, (_, i) => ({ id: 'e' + i, amount: 5 + i, categoryId: 'dining', note: 'Fake ' + i, ts: Date.now() }))
  )));
  await page.reload();
  await page.waitForSelector('#app:not([hidden])');
  assert.strictEqual(await page.$eval('#heroTotal, #tab-summary', (el) => getComputedStyle(el).fontVariantNumeric), 'tabular-nums');
  assert.strictEqual(await page.$eval('#amount, input[type="number"]', (el) => getComputedStyle(el).fontVariantNumeric), 'tabular-nums', 'inputs too');

  // The whole Checking row opens its balance.
  await page.click('.tab-btn[data-tab="settings"]');
  const row = await page.locator('[data-balance-acct]').first().boundingBox();
  assert.ok(row.width > 380, 'row is full width: ' + row.width);
  await page.mouse.click(row.x + 200, row.y + row.height / 2);
  await page.waitForSelector('#balanceSheet.show');
  await page.waitForFunction(() => document.documentElement.classList.contains('sheet-open'));
  await page.evaluate(() => document.getElementById('balanceSheet').classList.remove('show'));
  await page.waitForFunction(() => !document.documentElement.classList.contains('sheet-open'));

  // Behind a sheet the screen shrinks toward the middle of what is showing, even far down a list.
  await page.click('.tab-btn[data-tab="history"]');
  await page.evaluate(() => window.scrollTo(0, 700));
  await page.evaluate(() => document.querySelector('#entries [data-id="e15"]').click());
  await page.waitForSelector('#receiptModal.show');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('tab-history')).transform === 'matrix(0.96, 0, 0, 0.96, 0, 0)');
  const origin = await page.$eval('#tab-history', (el) => parseFloat(getComputedStyle(el).transformOrigin.split(' ')[1]));
  const middle = await page.evaluate(() => window.scrollY + window.innerHeight / 2);
  assert.ok(middle > 1000 && Math.abs(origin - middle) < 12, `origin ${origin}, middle of the screen ${middle}`);
  await page.click('#receiptModalClose');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('tab-history')).transform === 'none');
  // Opening a screen never makes what is on it jump. (Entrance motion off: it moves cards on purpose.)
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.evaluate(() => {
    window.shifts.length = 0;
    localStorage.setItem('expenseLogger.accounts.v1', JSON.stringify([{ id: 'acct-checking', name: 'Checking', type: 'bank', color: '#20C997', currentBalance: 1000, balanceAsOf: new Date().toISOString().slice(0, 10) }]));
  });
  await page.reload();
  await page.waitForSelector('#app:not([hidden])');
  await page.click('[data-tab="summary"]');
  await page.waitForSelector('#homeForecastCard:not([hidden])');
  for (const open of ['[data-tab="report"]', '[data-tab="history"]', '[data-tab="settings"]', '[data-tab="summary"]', '#homeForecastCard']) {
    await page.evaluate(() => new Promise((r) => setTimeout(r, 300)));
    await page.evaluate(() => { window.shifts.length = 0; window.scrollTo(0, 0); });
    await page.locator(open).first().click();
    await page.evaluate(() => new Promise((r) => setTimeout(r, 700))); // the charts take 420ms to draw
    assert.deepStrictEqual(await page.evaluate(() => window.shifts), [], 'nothing jumps on ' + open);
  }
  assert.deepStrictEqual(errors, []);
  console.log('polish-test: all assertions passed');
} finally {
  await browser.close();
  server.close();
}
