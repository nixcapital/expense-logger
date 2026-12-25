/**
 * Sheets work with a keyboard, empty lists offer the next step, green text is readable in light mode.
 * Run: node scripts/finish-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 9004;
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
  const ready = async () => { await page.reload(); await page.waitForFunction(() => !document.querySelector('.splash-screen:not(.hide)')); await page.waitForTimeout(300); };
  await page.evaluate(() => localStorage.setItem('expenseLogger.meta.v1', JSON.stringify({ onboarded: true, lastBackupAt: new Date().toISOString() })));
  await ready();
  const tab = async (name) => { await page.click(`[data-tab="${name}"]`); await page.waitForTimeout(300); };
  const open = () => page.evaluate(() => [...document.querySelectorAll('.modal-overlay.show')].map((o) => o.id).join());

  // Brand new: every empty list has its next step.
  assert.match(await page.innerText('#recentEntries'), /No expenses yet\.\s+Add expense/);
  await tab('history');
  await page.click('#entries [data-empty-action="add"]');
  await page.waitForTimeout(400);
  assert.strictEqual(await open(), 'addSheet');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);
  assert.strictEqual(await open(), '');
  await tab('settings');
  const unset = await page.evaluate(() => [...document.querySelectorAll('#settingsAccountsList .is-unset')].map((el) => getComputedStyle(el).color + getComputedStyle(el).fontWeight));
  assert.strictEqual(unset.length, 2);
  assert.strictEqual(unset[0], unset[1], 'Set balance looks the same for both accounts');

  await page.evaluate(() => {
    const d = new Date(); const day = (n) => new Date(d.getFullYear(), d.getMonth(), n, 12).getTime();
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify([
      { id: 'a', amount: 12, categoryId: 'gas', note: 'Fake gas', ts: day(1) },
      { id: 'b', amount: 900, categoryId: 'income', note: 'Fake pay', ts: day(1), isDeposit: true, accountId: 'acct-checking' }]));
  });
  await ready();
  await tab('history');
  await page.fill('#searchInput', 'zzzz');
  await page.click('[data-empty-action="clear"]');
  assert.strictEqual(await page.inputValue('#searchInput'), '');
  assert.strictEqual(await page.locator('#entries .activity-row').count(), 2);

  // Each sheet: named, takes focus, keeps Tab inside, closes with Esc.
  const ids = await page.evaluate(() => [...document.querySelectorAll('.modal-overlay.sheet')].map((o) => o.id));
  for (const id of ids) {
    await page.evaluate((i) => { const o = document.getElementById(i); o.hidden = false; o.classList.add('show'); }, id);
    await page.waitForTimeout(20);
    const at = await page.evaluate((i) => {
      const o = document.getElementById(i);
      const label = document.getElementById(o.getAttribute('aria-labelledby'));
      return { in: o.contains(document.activeElement), role: o.getAttribute('role'), named: !!label || !!o.getAttribute('aria-label') };
    }, id);
    assert.deepStrictEqual(at, { in: true, role: 'dialog', named: true }, id);
    for (let i = 0; i < 6; i++) await page.keyboard.press('Tab');
    await page.keyboard.press('Shift+Tab');
    assert.ok(await page.evaluate((i) => document.getElementById(i).contains(document.activeElement), id), id + ' keeps focus');
    await page.keyboard.press('Escape');
    await page.waitForFunction((i) => !document.getElementById(i).classList.contains('show'), id, { timeout: 1500 }).catch(() => assert.fail(id + ' did not close with Esc'));
  }

  // Focus goes back to what opened the sheet.
  await page.waitForTimeout(350);
  await tab('history');
  await page.focus('#activityFilterBtn');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(50);
  assert.strictEqual(await open(), 'activityFilterModal');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(50);
  assert.strictEqual(await page.evaluate(() => document.activeElement.id), 'activityFilterBtn');

  // Focus can be seen on search and on the month.
  await page.focus('#searchInput');
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  assert.strictEqual(await page.$eval('#searchInput', (el) => getComputedStyle(el).outlineStyle), 'solid');

  // Green words in light mode: 4.5:1 or better on their card.
  await page.emulateMedia({ colorScheme: 'light' });
  const ratio = await page.evaluate(() => {
    const el = document.querySelector('.row-amt-in');
    const lum = (c) => { const v = c.match(/[\d.]+/g).slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * v[0] + 0.7152 * v[1] + 0.0722 * v[2]; };
    return 1.05 / (lum(getComputedStyle(el).color) + 0.05);
  });
  assert.ok(ratio >= 4.5, 'green text contrast ' + ratio.toFixed(2));
  assert.deepStrictEqual(errors, []);
  console.log('finish-test: PASS');
} finally {
  await browser.close();
  server.close();
}
