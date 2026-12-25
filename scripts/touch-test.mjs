/**
 * Touch (touch.js): swipe a row to delete it, sheets that follow the finger. Real touch events.
 * Run: node scripts/touch-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 9001;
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
    const now = Date.now();
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(['a', 'b', 'c'].map((id, i) => (
      { id, amount: 10 + i, categoryId: 'dining', note: 'Fake ' + id, ts: now - i }))));
    localStorage.setItem('expenseLogger.importRules.v1', JSON.stringify([{ id: 'r1', pattern: 'FAKE SHOP', categoryId: 'dining' }]));
  });
  await page.reload();
  await page.waitForFunction(() => !document.querySelector('.splash-screen:not(.hide)'));
  await page.click('[data-tab="history"]');
  await page.waitForTimeout(500);
  const A = '#entries .activity-row[data-id="a"]';

  // A short swipe leaves Delete showing; tapping the row puts it back and opens nothing.
  let [x, y] = await mid(A);
  await drag([x, y], [x - 70, y], { wait: 40 });
  await page.waitForFunction((s) => new DOMMatrix(getComputedStyle(document.querySelector(s)).transform).e === -88, A);
  await page.touchscreen.tap(x - 60, y);
  await page.waitForFunction(() => !document.querySelector('.swipe-delete'));
  assert.strictEqual(await page.locator('.modal-overlay.show').count(), 0, 'the tap only closes the swipe');

  // The wrong way gives a little and springs back. Moving up or down is still scrolling.
  await drag([x, y], [x + 150, y], { hold: true });
  const right = (await shift(A)).e;
  assert.ok(right > 10 && right < 60, 'rubber band, got ' + right);
  await touch('touchEnd');
  await page.waitForFunction(() => !document.querySelector('.swipe-delete'));
  await drag([x, y], [x - 30, y - 60], { hold: true });
  assert.strictEqual(await page.locator('.swipe-delete').count(), 0);
  await touch('touchEnd');
  assert.strictEqual(await saved(), 'a,b,c');

  // A long swipe deletes it: saved at once, then the gap closes. Undo brings it back.
  await page.evaluate(() => window.scrollTo(0, 0));
  [x, y] = await mid(A);
  await drag([x + 150, y], [x - 160, y]);
  await page.waitForSelector('#undoToast.show');
  assert.strictEqual(await saved(), 'b,c');
  await page.waitForFunction((s) => !document.querySelector(s), A);
  assert.strictEqual(await page.locator('#entries .activity-row').count(), 2);
  await page.click('#undoBtn');
  await page.waitForSelector(A);
  assert.strictEqual(await saved(), 'a,b,c');

  // Same on Home, with the button.
  await page.click('[data-tab="summary"]');
  await page.waitForTimeout(500);
  await page.locator('#recentEntries').scrollIntoViewIfNeeded();
  const B = '#recentEntries .activity-row[data-id="b"]';
  [x, y] = await mid(B);
  await drag([x, y], [x - 70, y], { wait: 40 });
  await page.waitForTimeout(260);
  await page.click(B + ' .swipe-delete');
  await page.waitForFunction((s) => !document.querySelector(s), B);
  assert.strictEqual(await saved(), 'a,c');

  // A save that fails puts the row back.
  await page.evaluate(() => { window.__set = Storage.prototype.setItem; Storage.prototype.setItem = () => { throw new Error('full'); }; });
  const C = '#recentEntries .activity-row[data-id="c"]';
  [x, y] = await mid(C);
  await drag([x + 150, y], [x - 160, y]);
  await page.waitForFunction((s) => { const r = document.querySelector(s); return r && !r.style.transform && !r.querySelector('.swipe-delete'); }, C);
  await page.evaluate(() => { Storage.prototype.setItem = window.__set; });
  assert.strictEqual(await saved(), 'a,c');

  // Every sheet: follows the finger, springs back from a small pull, gives when pulled up, and
  // leaves with a longer one.
  const ids = await page.evaluate(() => [...document.querySelectorAll('.modal-overlay.sheet')].map((o) => o.id));
  assert.ok(ids.length > 15);
  for (const id of ids) {
    await page.evaluate((i) => { const o = document.getElementById(i); o.hidden = false; o.classList.add('show'); }, id);
    await page.waitForTimeout(280);
    const box = (await mid(`#${id} .modal`))[2];
    const grip = [box.x + box.width / 2, box.y + 16, box]; // the bar at the top of the sheet
    const modal = `#${id} .modal`;
    await drag(grip, [grip[0], grip[1] + 60], { steps: 6, wait: 45, hold: true });
    assert.ok((await shift(modal)).f > 25, id + ' follows the finger');
    await touch('touchEnd');
    await page.waitForFunction((s) => new DOMMatrix(getComputedStyle(document.querySelector(s)).transform).f === 0, modal);
    if (id === ids[0]) {
      await drag(grip, [grip[0], grip[1] - 120], { hold: true });
      const up = (await shift(modal)).f;
      assert.ok(up < -10 && up > -60, 'gives when pulled up, got ' + up);
      await touch('touchEnd');
    }
    await drag(grip, [grip[0], grip[1] + 220], { steps: 5 });
    await page.waitForFunction((i) => !document.getElementById(i).classList.contains('show'), id).catch(() => { throw new Error(id + ' did not close'); });
    await page.waitForFunction((s) => getComputedStyle(document.querySelector(s)).visibility === 'hidden' || !document.querySelector(s).offsetHeight, modal);
    assert.strictEqual(await page.evaluate((s) => document.querySelector(s).style.transform, modal), '');
  }

  // Import rules: the row leaves with the same collapse.
  await page.click('[data-tab="settings"]');
  await page.click('[data-settings-open="rules"]');
  await page.click('[data-del-rule="r1"]');
  await page.waitForSelector('#importRulesList .empty');
  assert.deepStrictEqual(errors, []);
  console.log('touch-test: all assertions passed');
} finally {
  await browser.close();
  server.close();
}
