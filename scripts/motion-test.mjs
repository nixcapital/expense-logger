/**
 * Motion helpers (motion.js): they decorate, so text and state are right on every frame, they
 * clean up after themselves, and Reduce Motion turns them off.
 * Run: node scripts/motion-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8999;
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
  for (const reduced of [false, true]) {
    const page = await browser.newPage({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block', reducedMotion: reduced ? 'reduce' : 'no-preference' });
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/index.html`);
    await page.evaluate(() => {
      const now = new Date();
      localStorage.setItem('expenseLogger.entries.v1', JSON.stringify([
        { id: 'a', amount: 12.34, categoryId: 'dining', note: 'Fake lunch', ts: now.getTime() },
        { id: 'b', amount: 20, categoryId: 'dining', note: 'Fake older', ts: new Date(now.getFullYear(), now.getMonth() - 1, 15).getTime() }
      ]));
      localStorage.setItem('expenseLogger.accounts.v1', JSON.stringify([{ id: 'acct-checking', name: 'Checking', type: 'bank', color: '#20C997', currentBalance: 1000, balanceAsOf: new Date().toISOString().slice(0, 10) }]));
    });
    await page.reload();
    await page.waitForSelector('#homeForecastCard:not([hidden])');
    await page.waitForFunction(() => document.getElementById('totalVal').innerHTML === '$12.34');

    // Rolling digits: the new number is the text from the first frame, and plain text is left behind.
    const roll = await page.evaluate(() => {
      document.getElementById('summaryMonthPrev').click();
      const el = document.getElementById('totalVal');
      return [el.textContent, el.querySelectorAll('.m-roll').length];
    });
    assert.strictEqual(roll[0], '$20.00');
    assert.strictEqual(roll[1] > 0, !reduced, 'digits roll only when motion is allowed');
    await page.waitForFunction(() => document.getElementById('totalVal').innerHTML === '$20.00');
    await page.evaluate(() => document.getElementById('summaryMonthNext').click());

    // The pill glides, then the real button has the look again.
    await page.click('[data-tab="history"]');
    const glide = await page.evaluate(async () => {
      document.querySelector('[data-activity-range="year"]').click();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      return document.querySelectorAll('.activity-range-chips .m-pill').length;
    });
    assert.strictEqual(glide, reduced ? 0 : 1);
    await page.waitForFunction(() => !document.querySelector('.m-pill, .m-gliding'));
    assert.strictEqual(await page.getAttribute('[data-activity-range="year"]', 'aria-pressed'), 'true');

    // A field that stops a save is marked until it changes.
    await page.locator('#entries .activity-row').first().click();
    await page.waitForSelector('#receiptModal.show');
    await page.fill('#editAmount', '0');
    await page.click('#editSaveBtn');
    assert.strictEqual(await page.getAttribute('#editAmount', 'aria-invalid'), 'true');
    assert.strictEqual(await page.locator('.m-shake').count(), reduced ? 0 : 1);
    await page.fill('#editAmount', '13');
    assert.strictEqual(await page.getAttribute('#editAmount', 'aria-invalid'), null);
    await page.click('#editSaveBtn');

    // Two messages: the newest is in front with its check, the older one waits behind, then both go.
    await page.waitForFunction(() => document.getElementById('toast').textContent === 'Changes saved');
    assert.strictEqual(await page.locator('#toast .m-check').count(), 1);
    assert.deepStrictEqual(await page.locator('.toast.is-behind').allTextContents(), ['Enter a valid amount']);
    await page.waitForFunction(() => !document.querySelector('.toast.is-behind') && !document.querySelector('.toast.show'));

    // Save is off until there is an amount and a category; tapping it shows which are missing.
    await page.click('.tab-btn-add');
    await page.waitForSelector('#addSheet.show');
    await page.waitForTimeout(300);
    const b = await page.locator('#saveBtn').boundingBox();
    await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    assert.strictEqual(await page.locator('#addAmountDisplay.m-shake, #cats.m-shake').count(), reduced ? 0 : 2);
    await page.click('#addCancelBtn');

    // The forecast card opens and closes the screen, with or without the transition.
    await page.click('[data-tab="summary"]');
    await page.click('#homeForecastCard');
    await page.waitForSelector('#tab-forecast:not([hidden])');
    await page.waitForFunction(() => !document.documentElement.classList.contains('m-expanding'));
    await page.click('#forecastBackBtn');
    await page.waitForSelector('#tab-summary:not([hidden])');
    await page.waitForFunction(() => !document.querySelector('[style*="view-transition-name: m"]'));

    // Copy turns into a check for a moment.
    await page.click('[data-tab="settings"]');
    await page.click('[data-settings-open="brief"]');
    await page.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: () => Promise.resolve() }, configurable: true }); });
    await page.click('#agentBriefCopyBtn');
    await page.waitForSelector('#agentBriefCopyBtn.is-done');
    assert.strictEqual((await page.innerText('#agentBriefCopyBtn')).trim(), 'Copy');
    await page.waitForSelector('#agentBriefCopyBtn:not(.is-done)');

    // The scramble is drawn over the text, never in it.
    const decoded = await page.evaluate(async () => {
      const el = document.getElementById('bankSyncStatus');
      window.Motion.decode(el, 'Paired with sync.example.test');
      const seen = new Set();
      for (let i = 0; i < 40; i++) { seen.add(el.textContent); await new Promise(requestAnimationFrame); }
      return [...seen, el.classList.contains('m-decode')];
    });
    assert.deepStrictEqual(decoded, ['Paired with sync.example.test', false]);
    assert.deepStrictEqual(errors, []);
    await page.close();
  }
  console.log('motion-test: all assertions passed');
} finally {
  await browser.close();
  server.close();
}
