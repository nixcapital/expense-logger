/**
 * App update: a missing icon is fine, other apps' caches survive, the reload waits for unsaved work, and a server error
 * falls back to the saved app.
 * Run: node scripts/sw-safety-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8984;
const ROOT = process.env.EL_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json' };

let release = '';
let broken = false;
let missing = '';
const server = createServer((req, res) => {
  const path = req.url.split('?')[0];
  const file = join(ROOT, path === '/' ? '/index.html' : path);
  if (missing && path.endsWith(missing)) { res.writeHead(404); res.end(); return; }
  if (broken) { res.writeHead(503); res.end('down'); return; }
  if (!existsSync(file)) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  let body = readFileSync(file);
  // A new release: only the cache name has to change for the browser to install a new worker.
  if (path === '/sw.js' && release) body = String(body).replace(/(CACHE_VERSION = 'expense-logger-v[\d.]+)/, '$1-' + release);
  res.end(body);
});
await new Promise((r) => server.listen(PORT, r));

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 } });
  let loads = 0;
  page.on('load', () => { loads++; });
  const url = `http://127.0.0.1:${PORT}/index.html`;
  // An update may reload the page in the middle of a look at the caches: look again then.
  const cacheKeys = async () => {
    for (let i = 0; ; i++) {
      try { return await page.evaluate(() => caches.keys()); } catch (e) {
        if (i === 5 || !/context was destroyed|navigation/i.test(String(e))) throw e;
        await page.waitForLoadState('load');
      }
    }
  };
  const update = (name) => {
    release = name;
    return page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()).then(() => {}));
  };
  const active = async (name) => {
    for (let i = 0; i < 100; i++) {
      const keys = await cacheKeys();
      if (keys.some((k) => k.endsWith(name)) && !keys.some((k) => k.startsWith('expense-logger-') && !k.endsWith(name))) return keys;
      await page.waitForTimeout(100);
    }
    throw new Error('update ' + name + ' did not activate: ' + await cacheKeys());
  };

  await page.goto(url);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => caches.open('some-other-app-v1')).then(() => {}));
  await page.waitForTimeout(1500);
  await page.reload();
  await page.waitForFunction(() => window.__elBootCompleted && navigator.serviceWorker.controller);
  await page.evaluate(() => sessionStorage.removeItem('expenseLogger.swReloadGuard'));

  await page.click('.tab-btn-add');
  await page.waitForSelector('#addSheet.show');
  await page.fill('#amount', '42.50');
  let before = loads;
  await update('next');
  const keys = await active('-next');
  assert.ok(keys.includes('some-other-app-v1'), 'another app\'s cache is left alone: ' + keys);
  await page.waitForTimeout(2500);
  assert.strictEqual(loads, before, 'no reload while the add sheet is open');
  assert.strictEqual(await page.inputValue('#amount'), '42.50');

  await page.click('#addCancelBtn');
  for (let i = 0; i < 60 && loads === before; i++) await page.waitForTimeout(100);
  assert.strictEqual(loads, before + 1, 'reloads once the sheet is closed');
  await page.waitForFunction(() => window.__elBootCompleted);

  // A missing icon does not block an update; a missing app file does.
  await page.evaluate(() => sessionStorage.removeItem('expenseLogger.swReloadGuard'));
  missing = JSON.parse(readFileSync(join(ROOT, 'icons/icons.json')))[0] + '.svg';
  before = loads;
  await update('icon');
  await active('-icon');
  for (let i = 0; i < 60 && loads === before; i++) await page.waitForTimeout(100);
  assert.strictEqual(loads, before + 1, 'reloads into the update');
  await page.waitForFunction(() => window.__elBootCompleted);
  missing = '/forecast.js';
  await update('bad').catch(() => {});
  await page.waitForTimeout(1500);
  assert.ok(!await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => !!r.waiting)), 'the broken release did not install');
  assert.ok((await cacheKeys()).some((k) => k.endsWith('-icon')), 'the working release is still there');
  missing = '';
  release = 'icon';
  await page.waitForFunction(() => window.__elBootCompleted);

  broken = true;
  await page.reload();
  await page.waitForFunction(() => window.ExpenseLoggerTest, null, { timeout: 5000 });
  assert.ok(await page.locator('#tab-summary').isVisible(), 'a 503 from the server still opens the saved app');
  console.log('sw-safety-test: PASS');
} finally {
  await browser.close();
  server.close();
}
