/**
 * Household join is all or nothing, and uploads never forget a change (#156). Fake data only.
 * Run: node scripts/household-join-rollback-test.mjs   (EL_ROOT to test another checkout)
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import assert from 'assert';

const PORT = 8991;
const ROOT = process.env.EL_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRIES = 'expenseLogger.entries.v1';
const CATS = 'expenseLogger.categories.v1';
const ACCOUNTS = 'expenseLogger.accounts.v1';
const HOUSE = 'expenseLogger.household.v1';
const PASS = 'expenseLogger.householdPass.v1';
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
  const WORKER = 'https://household.example.test';
  let duringUpload = null;
  await context.route(WORKER + '/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/snapshot') { if (duringUpload) await duringUpload(); }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true}' });
  });
  /** Each key fails once: whatever was stored before the failure still fits when it is put back. */
  const failOnce = (keys) => page.evaluate((list) => {
    const real = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, v) {
      const i = list.indexOf(key);
      if (i !== -1 && list.splice(i, 1)) throw new DOMException('full', 'QuotaExceededError');
      return real.call(this, key, v);
    };
  }, keys);
  /** Encrypts a one-expense household copy with the app's own code, then joins with it. */
  const join_ = (blob) => page.evaluate(([w, b]) =>
    window.ExpenseLoggerTest.finishHouseholdJoin(w, 'fake-viewer-token', 'fake pass phrase', b, 7), [WORKER, blob]);
  const makeBlob = async () => {
    await fresh({ [CATS]: cats, [ENTRIES]: [{ ...entry, id: 'house' }], [ACCOUNTS]: accounts });
    return page.evaluate(async () => (await window.ExpenseLoggerTest.encryptHouseholdSnapshot('fake pass phrase', '')).blob);
  };
  const ids = async () => JSON.parse(await raw(ENTRIES)).map((e) => e.id);
  const failures = [];
  async function check(name, fn) {
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failures.push(name); console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n')[0]); }
  }

  const seed = { [CATS]: cats, [ENTRIES]: [entry], [ACCOUNTS]: accounts };

  await check('a join that works brings the copy and the pairing', async () => {
    const blob = await makeBlob();
    await fresh(seed);
    assert.strictEqual(await join_(blob), true);
    assert.deepStrictEqual(await ids(), ['house']);
    assert.strictEqual(JSON.parse(await raw(HOUSE)).role, 'viewer');
    assert.strictEqual(await raw(PASS), 'fake pass phrase');
  });

  for (const [name, keys] of [['passphrase', [PASS]], ['pairing', [HOUSE]], ['household copy', [ENTRIES]]]) {
    await check('if the ' + name + ' cannot be saved, the phone is unchanged', async () => {
      const blob = await makeBlob();
      await fresh(seed);
      await failOnce(keys);
      await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
      assert.strictEqual(await join_(blob), false);
      assert.deepStrictEqual(await ids(), ['e1'], 'own expenses kept');
      assert.strictEqual(await raw(PASS), null, 'no passphrase left behind');
      assert.strictEqual(JSON.parse((await raw(HOUSE)) || '{}').role, undefined, 'not a viewer');
      assert.notStrictEqual(await toastText(), '', 'says why');
    });
  }

  await check('a change made during an upload is uploaded next time', async () => {
    await fresh({ ...seed, [HOUSE]: { role: 'writer', dirty: true }, [PASS]: 'fake pass phrase',
      'expenseLogger.sync.v1': { workerUrl: WORKER, deviceToken: 'fake-device-token' } });
    duringUpload = () => page.evaluate(() => window.ExpenseLoggerTest.markHouseholdDirty());
    await page.evaluate(() => window.ExpenseLoggerTest.uploadHouseholdMirror());
    let h = JSON.parse(await raw(HOUSE));
    assert.strictEqual(h.dirty, true, 'still marked');
    assert.ok(h.saltB64, 'salt kept');
    duringUpload = null;
    await page.evaluate(() => window.ExpenseLoggerTest.uploadHouseholdMirror());
    h = JSON.parse(await raw(HOUSE));
    assert.strictEqual(h.dirty, false, 'clean after a quiet upload');
  });

  assert.deepStrictEqual(pageErrors, [], 'no page errors');
  await browser.close();
  server.close();
  if (failures.length) { console.error(`household-join-rollback-test: ${failures.length} failed`); process.exit(1); }
  console.log('household-join-rollback-test: PASS');
}

run().catch((e) => { console.error(e); process.exit(1); });
