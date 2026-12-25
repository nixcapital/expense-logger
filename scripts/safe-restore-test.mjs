/**
 * Restore and JSON import never lose or repeat data (#142). Fake data only.
 * Run: node scripts/safe-restore-test.mjs   (EL_ROOT to test another checkout)
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import assert from 'assert';

const PORT = 8977;
const ROOT = process.env.EL_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRIES = 'expenseLogger.entries.v1';
const CATS = 'expenseLogger.categories.v1';
const ACCOUNTS = 'expenseLogger.accounts.v1';
const BUDGETS = 'expenseLogger.budgets.v1';
const RECURRING = 'expenseLogger.recurring.v1';
const META = 'expenseLogger.meta.v1';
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
  const validate = (doc) => page.evaluate((d) => window.ExpenseLoggerBackup.validateBackupDocument(d), doc);
  const restore = (doc) => page.evaluate((d) => window.ExpenseLoggerBackup.commitBackupRestore(d), doc);
  async function importJson(data) {
    await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
    await page.locator('#jsonFileInput').setInputFiles({ name: 'x.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) });
    await page.waitForFunction(() => document.getElementById('toast').textContent !== '');
    return toastText();
  }
  const failures = [];
  async function check(name, fn) {
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failures.push(name); console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n')[0]); }
  }

  const seed = { [CATS]: cats, [ENTRIES]: [entry], [ACCOUNTS]: accounts };
  const doc = (storage) => ({ backupFormat: 2, appVersion: '2.0.0', createdAt: '2026-10-01T00:00:00Z', storage });

  await check('a backup without a usable expenses list is refused', async () => {
    await fresh(seed);
    const ok = { [ENTRIES]: JSON.stringify([entry]), [CATS]: JSON.stringify(cats) };
    assert.strictEqual((await validate(doc({ 'expenseLogger.ui.v1': '{"tab":"summary"}' }))).ok, false, 'only display settings');
    assert.strictEqual((await validate(doc({ ...ok, [ENTRIES]: '[{"id":"x"}]' }))).ok, false, 'no readable expense');
    assert.strictEqual((await validate(doc({ ...ok, [ACCOUNTS]: '{bad' }))).ok, false, 'unreadable accounts');
    assert.strictEqual((await validate(doc({ ...ok, [BUDGETS]: '[]' }))).ok, false, 'budgets of the wrong kind');
    assert.strictEqual((await validate(doc({ ...ok, [ENTRIES]: '[]' }))).ok, true, 'explicitly empty is fine');
    assert.strictEqual((await validate({ ...doc(ok), backupFormat: 1 })).ok, true, 'format 1 is fine');
  });

  await check('restore keeps the forecast cushion', async () => {
    const ok = { [ENTRIES]: JSON.stringify([entry]), [CATS]: JSON.stringify(cats) };
    await fresh({ ...seed, [META]: { forecastCushion: 250, lastBackupAt: '2026-10-02T00:00:00Z' } });
    await restore(doc(ok));
    assert.deepStrictEqual(JSON.parse(await raw(META)), { forecastCushion: 250, lastBackupAt: '2026-10-02T00:00:00Z' }, 'backup without one');
    await restore(doc({ ...ok, [META]: '{"forecastCushion":900,"lastBackupAt":"2020-01-01T00:00:00Z"}' }));
    assert.deepStrictEqual(JSON.parse(await raw(META)), { forecastCushion: 900, lastBackupAt: '2026-10-02T00:00:00Z' }, 'backup with one');
  });

  const coffee = { amount: 5, categoryId: 'other', note: 'Fake coffee', ts: new Date(2026, 9, 6, 9).getTime() };
  const file = {
    categories: cats,
    entries: [{ ...coffee, id: 'c1' }, { ...coffee, id: 'c2' }, { ...coffee, amount: 7 }, { ...coffee, amount: 7 }],
    recurring: [{ id: 'r1', amount: 50, categoryId: 'other', note: 'Gym', dayOfMonth: 31, paused: true }]
  };
  await check('JSON import keeps identical purchases and adds nothing the second time', async () => {
    await fresh(seed);
    assert.match(await importJson(file), /^Imported 4 new, 0 already/);
    assert.match(await importJson(file), /^Imported 0 new, 4 already/);
    const rows = JSON.parse(await raw(ENTRIES));
    assert.strictEqual(rows.length, 5);
    assert.ok(rows.every((e) => e.id), 'every row has an id');
    assert.strictEqual(JSON.parse(await raw(RECURRING)).length, 1, 'recurring item added once');
  });

  await check('JSON import that cannot be saved changes nothing', async () => {
    await fresh(seed);
    const before = [await raw(ENTRIES), await raw(CATS), await raw(RECURRING)];
    await page.evaluate((k) => {
      const real = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, v) {
        if (key === k) throw new DOMException('full', 'QuotaExceededError');
        return real.call(this, key, v);
      };
    }, ENTRIES);
    assert.match(await importJson({ ...file, categories: [{ id: 'new', name: 'New', emoji: '📦', color: '#000' }] }), /not save/i);
    const after = [await raw(ENTRIES), await raw(CATS), await raw(RECURRING)];
    assert.strictEqual(after[0], before[0]);
    assert.deepStrictEqual(JSON.parse(after[1]), JSON.parse(before[1]));
    assert.strictEqual(JSON.parse(after[2] || '[]').length, 0);
    assert.strictEqual(await page.evaluate(() => window.ExpenseLoggerTest.getState().entries.length), 1);
  });

  assert.deepStrictEqual(pageErrors, [], 'no page errors');
  await browser.close();
  server.close();
  if (failures.length) { console.error(`safe-restore-test: ${failures.length} failed`); process.exit(1); }
  console.log('safe-restore-test: PASS');
}

run().catch((e) => { console.error(e); process.exit(1); });
