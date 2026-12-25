/**
 * Things that fill themselves in: empty budgets, the category for a known note, and backups by the household copy.
 * Run: node scripts/less-typing-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 9006;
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
  const DAY = 86400000;
  await page.evaluate((DAY) => {
    const at = (back, day) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() - back, day, 12).getTime(); };
    const set = (k, v) => localStorage.setItem('expenseLogger.' + k, JSON.stringify(v));
    const rows = [];
    for (let b = 1; b <= 3; b++) rows.push({ id: 'd' + b, amount: 60 + b, categoryId: 'dining', note: 'Fake Diner', ts: at(b, 5) }, { id: 'g' + b, amount: 201, categoryId: 'groceries', note: 'Fake Mart', ts: at(b, 6) });
    rows.push({ id: 'today', amount: 3, categoryId: 'fun', note: 'Fake today', ts: Date.now() });
    for (let i = 0; i < 30; i++) rows.push({ id: 'x' + i, amount: 1, categoryId: 'fun', note: 'Fake ' + i, ts: at(6, 1) });
    set('entries.v1', rows);
    set('budgets.v1', { groceries: 150 });
    set('meta.v1', { onboarded: true, lastBackupAt: new Date(Date.now() - 90 * DAY).toISOString() });
  }, DAY);
  await ready();

  // Budgets: only the empty ones, and nothing is saved until Save.
  await page.click('#editBudgetsBtn');
  await page.click('#budgetFillBtn');
  const value = (id) => page.inputValue(`[data-modal-budget="${id}"]`);
  assert.deepStrictEqual([await value('dining'), await value('groceries'), await value('gas')], ['65', '150', ''], 'average 62 rounds up to 65');
  assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('expenseLogger.budgets.v1')).dining), undefined);
  await page.click('#budgetSaveBtn');
  assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('expenseLogger.budgets.v1')).dining), 65);
  await page.waitForTimeout(300);

  // A known note picks its category; the user's own pick stays.
  const picked = () => page.evaluate(() => (document.querySelector('#cats .selected') || { dataset: {} }).dataset.id);
  const type = (text) => page.evaluate((v) => { const n = document.getElementById('note'); n.value = v; n.dispatchEvent(new Event('input', { bubbles: true })); }, text);
  await page.click('[data-tab="add"]');
  await type('Fake Diner');
  assert.strictEqual(await picked(), 'dining');
  await type('Fake Mart');
  assert.strictEqual(await picked(), 'groceries');
  await page.click('#cats [data-id="gas"]');
  await type('Fake Diner');
  assert.strictEqual(await picked(), 'gas');
  await page.keyboard.press('Escape');

  // The household copy counts as a backup while it is up to date and no photo is waiting.
  const nudge = () => page.evaluate(() => !document.getElementById('homeBackupNudge').hidden);
  const household = async (h, photo) => {
    await page.evaluate(({ h, photo }) => {
      localStorage.setItem('expenseLogger.household.v1', JSON.stringify(h));
      const k = 'expenseLogger.entries.v1'; const l = JSON.parse(localStorage.getItem(k)); l[0].hasReceipt = photo; localStorage.setItem(k, JSON.stringify(l));
    }, { h, photo });
    await ready();
  };
  assert.strictEqual(await nudge(), true, 'last backup is 90 days old');
  const ago = (d) => new Date(Date.now() - d * DAY).toISOString();
  await household({ role: 'writer', copiedAt: ago(1) }, false);
  assert.strictEqual(await nudge(), false);
  await household({ role: 'writer', copiedAt: ago(1) }, true);
  assert.strictEqual(await nudge(), true, 'the copy has no photos');
  await household({ role: 'writer', copiedAt: ago(9), dirty: true }, false);
  assert.strictEqual(await nudge(), true, 'changes have waited too long');
  assert.deepStrictEqual(errors, []);
  console.log('less-typing-test: PASS');
} finally {
  await browser.close();
  server.close();
}
