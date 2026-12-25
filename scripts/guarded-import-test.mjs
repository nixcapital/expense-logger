/**
 * Unreadable saved data must survive startup and every kind of import (#120). Fake data only.
 * Run: node scripts/guarded-import-test.mjs   (EL_ROOT to test another checkout)
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import assert from 'assert';

const PORT = 8976;
const ROOT = process.env.EL_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRIES = 'expenseLogger.entries.v1';
const CATS = 'expenseLogger.categories.v1';
const ACCOUNTS = 'expenseLogger.accounts.v1';
const RULES = 'expenseLogger.importRules.v1';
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
  async function reviewCsv() {
    await page.click('button[data-tab="settings"]');
    await page.locator('#importFileInput').setInputFiles(join(ROOT, 'test/fixtures', 'single-expense-1999.csv'));
    await page.waitForSelector('#importAccountModal.show');
    const pick = page.locator('[data-account-pick="acct-checking"]');
    if (await pick.count()) await pick.click();
    await page.click('#importAccountContinueBtn');
    await page.waitForSelector('#importModal.show');
  }
  const failures = [];
  async function check(name, fn) {
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failures.push(name); console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n')[0]); }
  }

  await check('startup with unreadable categories re-files nothing', async () => {
    await fresh({ [CATS]: '{bad', [ENTRIES]: [entry], [ACCOUNTS]: accounts });
    assert.strictEqual(JSON.parse(await raw(ENTRIES))[0].categoryId, 'cat-pottery', 'stored entry keeps its category');
    const live = await page.evaluate(() => window.ExpenseLoggerTest.getState().entries[0].categoryId);
    assert.strictEqual(live, 'cat-pottery', 'entry in memory keeps its category');
    assert.strictEqual(await raw(CATS), '{bad');
  });

  await check('startup with readable categories still re-files unknown ones to Other', async () => {
    await fresh({ [CATS]: cats, [ENTRIES]: [{ ...entry, categoryId: 'cat-gone' }], [ACCOUNTS]: accounts });
    assert.strictEqual(JSON.parse(await raw(ENTRIES))[0].categoryId, 'other');
  });

  await check('CSV import is refused while entries are unreadable', async () => {
    await fresh({ [CATS]: cats, [ENTRIES]: '{not:json', [ACCOUNTS]: accounts });
    await reviewCsv();
    await page.evaluate(() => document.getElementById('importConfirmBtn').click());
    assert.match(await toastText(), /not imported/i);
    assert.strictEqual(await raw(ENTRIES), '{not:json', 'unreadable entries untouched');
    assert.ok(await page.evaluate(() => document.getElementById('importModal').classList.contains('show')), 'review stays open');
  });

  await check('JSON import is refused while entries are unreadable', async () => {
    await fresh({ [CATS]: cats, [ENTRIES]: '{not:json', [ACCOUNTS]: accounts });
    await page.locator('#jsonFileInput').setInputFiles({
      name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ entries: [entry], categories: cats }))
    });
    await page.waitForFunction(() => document.getElementById('toast').textContent !== '');
    assert.match(await toastText(), /not imported/i);
    assert.strictEqual(await raw(ENTRIES), '{not:json');
    assert.strictEqual(await page.evaluate(() => window.ExpenseLoggerTest.getState().entries.length), 0);
  });

  await check('a CSV import that fails partway puts everything back', async () => {
    await fresh({ [CATS]: cats, [ENTRIES]: [entry], [ACCOUNTS]: accounts, [RULES]: [] });
    const before = [await raw(ENTRIES), await raw(ACCOUNTS), await raw(RULES)];
    await reviewCsv();
    await page.evaluate((k) => {
      const real = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, v) {
        if (key === k) throw new DOMException('full', 'QuotaExceededError');
        return real.call(this, key, v);
      };
    }, ENTRIES);
    await page.evaluate(() => document.getElementById('importConfirmBtn').click());
    assert.match(await toastText(), /not saved/i);
    assert.deepStrictEqual([await raw(ENTRIES), await raw(ACCOUNTS), await raw(RULES)], before);
    assert.strictEqual(await page.evaluate(() => window.ExpenseLoggerTest.getState().entries.length), 1);
  });

  assert.deepStrictEqual(pageErrors, [], 'no page errors');
  await browser.close();
  server.close();
  if (failures.length) { console.error(`guarded-import-test: ${failures.length} failed`); process.exit(1); }
  console.log('guarded-import-test: PASS');
}

run().catch((e) => { console.error(e); process.exit(1); });
