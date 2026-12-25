/**
 * Settings: a short main page whose rows open their own pages, show their state, and come back
 * to the same place. View mode keeps the phone-owner rows hidden.
 * Run: node scripts/settings-pages-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8995;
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
  const page = await browser.newPage({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date(2026, 9, 16, 15));
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.evaluate(() => {
    const put = (k, v) => localStorage.setItem('expenseLogger.' + k + '.v1', JSON.stringify(v));
    put('entries', [{ id: 'a', amount: 5, categoryId: 'dining', note: 'Fake', ts: Date.now() }]);
    put('meta', { lastBackupAt: new Date(2026, 9, 1, 12).toISOString() });
    put('recurring', [
      { id: 'r1', amount: 10, categoryId: 'bills', note: 'Fake One', dayOfMonth: 28 },
      { id: 'r2', amount: 20, categoryId: 'bills', note: 'Fake Two', dayOfMonth: 28, paused: true }
    ]);
  });
  await page.reload();
  await page.waitForSelector('#app:not([hidden])');
  await page.click('.tab-btn[data-tab="settings"]');

  // The main page is about one screen, and rows say what state things are in.
  const height = await page.$eval('#settingsMain', (el) => el.getBoundingClientRect().height);
  assert.ok(height < 926, 'main page height: ' + height);
  const value = (id) => page.innerText('#' + id);
  assert.strictEqual(await value('settingsLinkRecurringValue'), '1 of 2 on');
  assert.strictEqual(await value('settingsLinkRulesValue'), 'None');
  assert.strictEqual(await value('settingsLinkBankValue'), 'Off');
  assert.strictEqual(await value('lastBackupLine'), 'Last Oct 1');
  assert.strictEqual(await page.isVisible('#bankSyncNowBtn'), false, 'no Sync button before pairing');

  // Every row opens exactly its page, and Back returns to where you were.
  const open = await page.$$eval('[data-settings-open]', (els) => els.map((e) => e.dataset.settingsOpen));
  assert.deepStrictEqual(open.slice().sort(), ['bank', 'brief', 'categories', 'data', 'household', 'recurring', 'rules']);
  for (const name of open) {
    await page.click(`[data-settings-open="${name}"]`);
    const shown = await page.$$eval('.settings-page:not([hidden])', (els) => els.map((e) => e.dataset.settingsPage));
    assert.deepStrictEqual(shown, [name]);
    assert.strictEqual(await page.isVisible('#settingsMain'), false);
    assert.ok((await page.locator('.settings-page:not([hidden]) .forecast-nav-title').innerText()).length > 0);
    await page.click('.settings-page:not([hidden]) [data-settings-back]');
    assert.strictEqual(await page.isVisible('#settingsMain'), true, name + ' goes back');
  }
  // In a short window, so there is plenty to scroll whatever the font.
  await page.setViewportSize({ width: 428, height: 560 });
  await page.evaluate(() => window.scrollTo(0, 120));
  const before = await page.evaluate(() => window.scrollY);
  await page.evaluate(() => document.querySelector('[data-settings-open="brief"]').click());
  await page.click('.settings-page:not([hidden]) [data-settings-back]');
  assert.strictEqual(await page.evaluate(() => window.scrollY), before, 'back keeps the scroll position');
  assert.strictEqual(before, 120);
  await page.setViewportSize({ width: 428, height: 926 });

  // The tab itself always starts at the main page.
  await page.click('[data-settings-open="data"]');
  assert.strictEqual(await page.isVisible('#clearAllBtn'), true);
  await page.click('.tab-btn[data-tab="history"]');
  await page.click('.tab-btn[data-tab="settings"]');
  assert.strictEqual(await page.isVisible('#settingsMain'), true);
  assert.strictEqual(await page.isVisible('#clearAllBtn'), false);

  // Paired, with a bank to reconnect: both show on the main page.
  await page.evaluate(() => localStorage.setItem('expenseLogger.sync.v1', JSON.stringify({
    workerUrl: 'https://sync.example.test', deviceToken: 'ab'.repeat(32), pairedAt: new Date().toISOString(),
    lastAutoSyncAt: new Date().toISOString(), needsReconnect: [{ itemId: 'i1', label: 'Fake bank' }]
  })));
  await page.reload();
  await page.waitForSelector('#app:not([hidden])');
  await page.click('.tab-btn[data-tab="settings"]');
  assert.strictEqual(await value('settingsLinkBankValue'), 'Reconnect');
  assert.strictEqual(await page.isVisible('#bankSyncNowBtn'), true);
  assert.strictEqual(await page.isVisible('#bankSyncReconnect a'), true);

  // View mode: no bank, data or household setup.
  await page.evaluate(() => {
    localStorage.setItem('expenseLogger.household.v1', JSON.stringify({ role: 'viewer', workerUrl: 'https://sync.example.test', token: 'cd'.repeat(32) }));
  });
  await page.route('https://sync.example.test/**', (r) => r.abort());
  await page.reload();
  await page.waitForSelector('#app:not([hidden])');
  await page.click('.tab-btn[data-tab="settings"]');
  for (const id of ['settingsSyncGroup', 'settingsDataGroup', 'settingsLinkBank', 'settingsLinkHousehold']) {
    assert.strictEqual(await page.isVisible('#' + id), false, id + ' is hidden in view mode');
  }
  assert.strictEqual(await page.isVisible('#householdViewerRefreshBtn'), true);
  assert.deepStrictEqual(errors, []);
  console.log('settings-pages-test: all assertions passed');
} finally {
  await browser.close();
  server.close();
}
