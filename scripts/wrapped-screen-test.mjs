/**
 * Wrapped as a carousel: one slide in front at full size, neighbours smaller and dimmer, moved by
 * swipe, tap or arrow keys. No repeated or filler text.
 * Run: node scripts/wrapped-screen-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 9002;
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
    page.setDefaultTimeout(6000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(`http://127.0.0.1:${PORT}/index.html`);
    await page.evaluate(() => {
      const now = new Date();
      const list = [];
      for (let i = 0; i < 12; i++) {
        list.push({ id: 'a' + i, amount: 10 + i, categoryId: i % 2 ? 'dining' : 'groceries', note: 'Fake ' + (i % 4), ts: new Date(now.getFullYear(), now.getMonth(), 1, 0, i).getTime() });
        list.push({ id: 'b' + i, amount: 20 + i, categoryId: 'dining', note: 'Fake ' + (i % 4), ts: new Date(now.getFullYear(), now.getMonth() - 1, 1 + i).getTime() });
      }
      localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(list));
    });
    await page.reload();
    await page.click('[data-tab="report"]');
    await page.click('#openWrappedBtn');
    await page.waitForSelector('#wrappedModal.show');
    await page.waitForFunction(() => !document.documentElement.classList.contains('m-expanding'));

    const front = (i) => page.waitForFunction((n) => {
      const s = document.querySelectorAll('.wrapped-slide');
      return s[n].style.getPropertyValue('--away') === '0.000' && document.querySelectorAll('.wrapped-progress-seg.is-on').length === n + 1;
    }, i);
    const count = await page.locator('.wrapped-slide').count();
    assert.ok(count >= 4, 'slides: ' + count);
    await front(0);
    const look = await page.evaluate(() => [...document.querySelectorAll('.wrapped-slide')].slice(0, 2).map((e) => {
      const r = e.getBoundingClientRect();
      return { left: r.left, right: r.right, w: r.width, h: r.height, o: +getComputedStyle(e).opacity };
    }));
    assert.strictEqual(Math.round(look[0].left), Math.round(428 - look[0].right), 'centred: no empty strip');
    assert.ok(look[1].left < 428, 'the next slide peeks in');
    assert.ok(look[1].h < look[0].h && look[1].o < 0.6 && look[0].o === 1, 'the neighbour is smaller and dimmer');

    // Tap right goes on, tap left goes back, a neighbour comes to the front, arrows work.
    await page.mouse.click(300, 400);
    await front(1);
    await page.mouse.click(60, 400);
    await front(0);
    await page.mouse.click(424, 400);
    await front(1);
    await page.keyboard.press('ArrowRight');
    await front(2);

    // Every slide: full width, its content inside it, and nothing that only decorates.
    await page.evaluate(() => { const e = document.getElementById('wrappedSlides'); e.scrollLeft = e.scrollWidth; });
    await front(count - 1);
    assert.ok(await page.locator('#wrappedShareBtn').isVisible());
    const text = await page.locator('#wrappedStories').innerText();
    assert.doesNotMatch(text, /wrapped|purchases logged|knows your order|are your day|took the lead|fun stat|undefined|NaN/i);
    assert.deepStrictEqual(await page.evaluate(() => [...document.querySelectorAll('.wrapped-slide *')].filter((e) => {
      const s = e.closest('.wrapped-slide').getBoundingClientRect();
      const r = e.getBoundingClientRect();
      return r.width && (r.right > s.right + 1 || r.left < s.left - 1);
    }).map((e) => e.className)), []);

    await page.keyboard.press('Escape');
    await page.waitForSelector('#wrappedModal:not(.show)');

    // An empty month says so instead of opening an empty screen.
    await page.evaluate(() => localStorage.setItem('expenseLogger.entries.v1', '[]'));
    await page.reload();
    await page.click('[data-tab="report"]');
    if (await page.locator('#openWrappedBtn').isVisible()) {
      await page.click('#openWrappedBtn');
      await page.waitForFunction(() => /^No spending in /.test(document.getElementById('toast').textContent));
      assert.strictEqual(await page.locator('#wrappedModal.show').count(), 0);
    }
    assert.deepStrictEqual(errors, []);
    await page.close();
  }
  console.log('wrapped-screen-test: all assertions passed');
} finally {
  await browser.close();
  server.close();
}
