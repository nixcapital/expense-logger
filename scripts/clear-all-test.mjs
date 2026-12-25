/**
 * Clear All Data clears everything it says, and joining sees forecast changes (#155). Fake data only.
 * Run: node scripts/clear-all-test.mjs   (EL_ROOT to test another checkout)
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import assert from 'assert';

const PORT = 8980;
const ROOT = process.env.EL_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRIES = 'expenseLogger.entries.v1';
const CATS = 'expenseLogger.categories.v1';
const ACCOUNTS = 'expenseLogger.accounts.v1';
const PAIRS = 'expenseLogger.transferPairs.v1';
const UNLINK = 'expenseLogger.transferUnlink.v1';
const HOUSE = 'expenseLogger.household.v1';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

const server = createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const file = join(ROOT, p);
  if (!existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
});

const cats = [
  { id: 'cat-pottery', name: 'Pottery', emoji: '🏺', color: '#4dabf7' },
  { id: 'other', name: 'Other', emoji: '📦', color: '#878e96' }
];
const entry = { id: 'e1', amount: 10, categoryId: 'cat-pottery', note: 'Fake clay', ts: new Date(2026, 9, 5, 12).getTime() };
const accounts = [
  { id: 'acct-checking', name: 'Checking', type: 'bank', color: '#20C997' },
  { id: 'acct-chase', name: 'Chase card', type: 'credit_card', color: '#748FFC' }
];

async function run() {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  const raw = (key) => page.evaluate((k) => localStorage.getItem(k), key);
  const toastText = () => page.evaluate(() => document.getElementById('toast').textContent);
  async function fresh(seed) {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await page.evaluate((s) => {
      localStorage.clear();
      Object.keys(s).forEach((k) => localStorage.setItem(k, typeof s[k] === 'string' ? s[k] : JSON.stringify(s[k])));
    }, seed);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.ExpenseLoggerTest);
  }
  async function clearAll() {
    await page.evaluate(() => document.getElementById('clearAllBtn').click());
    for (let i = 0; i < 2; i++) {
      await page.waitForFunction(() => !document.getElementById('destructiveConfirmConfirmBtn').disabled);
      await page.evaluate(() => document.getElementById('destructiveConfirmConfirmBtn').click());
    }
    await page.waitForFunction(() => /cleared/i.test(document.getElementById('toast').textContent));
  }
  const failures = [];
  async function check(name, fn) {
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failures.push(name); console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n')[0]); }
  }

  const seed = { [CATS]: cats, [ENTRIES]: [entry, { ...entry, id: 'e2' }], [ACCOUNTS]: accounts };

  await check('clears transfer links, ends Undo, and marks the household copy for upload', async () => {
    await fresh({ ...seed, [PAIRS]: [{ id: 'p1', entryIds: ['e1', 'e2'], unlinked: false }], [UNLINK]: ['e1|e2'], [HOUSE]: { role: 'writer', dirty: false } });
    await page.evaluate(() => window.ExpenseLoggerTest.openEntryEditor('e1'));
    await page.evaluate(() => document.getElementById('editDeleteBtn').click());
    const confirm = page.locator('#destructiveConfirmConfirmBtn');
    if (await confirm.isVisible()) await confirm.click();
    await page.waitForFunction(() => document.getElementById('undoToast').classList.contains('show'));
    await page.evaluate((k) => localStorage.setItem(k, '{"role":"writer","dirty":false}'), HOUSE);
    await clearAll();
    assert.strictEqual(JSON.parse((await raw(PAIRS)) || '[]').length, 0, 'transfer links');
    assert.strictEqual(JSON.parse((await raw(UNLINK)) || '[]').length, 0, 'unlinked pairs');
    const live = await page.evaluate(() => window.ExpenseLoggerTest.getState());
    assert.deepStrictEqual([live.entries, live.transferPairs, live.transferUnlinkKeys].map((x) => x.length), [0, 0, 0]);
    assert.strictEqual(JSON.parse(await raw(HOUSE)).dirty, true, 'household copy needs an upload');
    await page.evaluate(() => document.getElementById('undoBtn').click());
    assert.strictEqual(await page.evaluate(() => window.ExpenseLoggerTest.getState().entries.length), 0, 'old Undo brings nothing back');
  });

  await check('saving works again after clearing unreadable data', async () => {
    await fresh({ ...seed, [ENTRIES]: '{bad' });
    assert.strictEqual(await page.evaluate(() => window.ExpenseLoggerTest.trySaveEntries()), false);
    await clearAll();
    assert.strictEqual(await page.evaluate(() => window.ExpenseLoggerTest.trySaveEntries()), true);
  });

  await check('joining a household notices a phone with only forecast changes', async () => {
    const asks = () => page.evaluate(() => window.ExpenseLoggerTest.phoneHasLedgerDataForJoinReplace());
    await fresh({});
    assert.strictEqual(await asks(), false, 'a new phone');
    await fresh({ 'expenseLogger.forecastCountedOneOffs.v1': { 'one-1': true } });
    assert.strictEqual(await asks(), true, 'a counted one-off');
  });

  assert.deepStrictEqual(pageErrors, [], 'no page errors');
  await browser.close();
  server.close();
  if (failures.length) { console.error(`clear-all-test: ${failures.length} failed`); process.exit(1); }
  console.log('clear-all-test: PASS');
}

run().catch((e) => { console.error(e); process.exit(1); });
