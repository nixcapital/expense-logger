/**
 * Bank sync tells purchases apart by bank id, and names an account that failed (#161).
 * Mock Worker, fake data. Run: node scripts/sync-ids-test.mjs
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import assert from 'assert';

const PORT = 8992;
const ROOT = process.env.EL_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORKER = 'https://sync.example.test';
const TOKEN = '12'.repeat(32);
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const file = join(ROOT, p);
  if (!existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
});

const card = (id, amount, desc, pfc, extra) => Object.assign({
  transaction_id: id, account_id: 'plaid-card', amount, iso_currency_code: 'USD', date: '2026-10-04', authorized_date: '2026-10-03',
  name: desc, merchant_name: null, original_description: desc, pending: false, pending_transaction_id: null,
  personal_finance_category: pfc ? { primary: pfc[0], detailed: pfc[1] } : null
}, extra || {});
const ACCOUNTS = [
  { itemId: 'i1', account_id: 'plaid-chk', appAccountId: 'acct-checking' },
  { itemId: 'i2', account_id: 'plaid-card', appAccountId: 'acct-chase' }
];
const pull = (batchId, extra) => Object.assign({ batchId, added: [], modified: [], removed: [], accounts: ACCOUNTS, needsReconnect: [], errors: [] }, extra);
const coffee = (id, amount) => card(id, amount || 5, 'FAKE COFFEE 12', ['X', 'X_Y'], { merchant_name: 'Fake Coffee' });
let payload = null;
let acks = 0;
const cents = (v) => Math.round(v * 100);

async function run() {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch();
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 428, height: 926 } });
  await context.route(WORKER + '/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const reply = (status, data) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/pull') return reply(200, payload);
    if (path === '/ack') { acks++; return reply(200, { ok: true, deleted: true }); }
    return reply(404, {});
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const rows = () => page.evaluate(() => window.ExpenseLoggerTest.pendingImportRows());
  const ledger = () => page.evaluate(() => window.ExpenseLoggerTest.getState().entries);
  const toastMatches = (re) => page.waitForFunction((src) => new RegExp(src).test(document.getElementById('toast').textContent), re.source, { timeout: 5000 });
  async function fresh(entries) {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await page.evaluate(({ worker, token, list }) => {
      localStorage.clear();
      localStorage.setItem('expenseLogger.sync.v1', JSON.stringify({ workerUrl: worker, deviceToken: token, pairedAt: new Date().toISOString(), autoAdd: false,
        lastAutoSyncAt: new Date().toISOString() }));
      localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(list || []));
    }, { worker: WORKER, token: TOKEN, list: entries });
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.ExpenseLoggerTest);
    await page.click('.tab-btn[data-tab="settings"]');
  }
  async function sync(p) {
    payload = p;
    await page.evaluate(() => { document.getElementById('toast').textContent = ''; });
    await page.click('#bankSyncNowBtn');
  }
  const review = async (p) => { await sync(p); await page.waitForSelector('#importModal.show'); return rows(); };
  /** Saves the review and waits for the ack: the app starts no new sync before that. */
  const confirm = async () => {
    const before = acks;
    await page.click('#importConfirmBtn');
    for (let i = 0; i < 80 && acks === before; i++) await page.waitForTimeout(100);
    assert.strictEqual(acks, before + 1, 'acked once');
  };
  const byKey = (list, id) => list.find((r) => r.importRowKey === 'plaid:' + id);
  const failures = [];
  async function check(name, fn) {
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failures.push(name); console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n')[0]); }
  }

  await check('a second identical purchase is shown, and added only when tapped', async () => {
    await fresh();
    await review(pull('b1', { added: [coffee('c1')] }));
    await confirm();
    let r = await review(pull('b2', { added: [coffee('c2')] }));
    assert.strictEqual(byKey(r, 'c2').status, 'repeat');
    assert.match(await page.locator('#importRowList').innerText(), /Same as one already saved/);
    await confirm();
    assert.strictEqual((await ledger()).length, 1, 'not added without a tap');
    await review(pull('b3', { added: [coffee('c2')] }));
    await page.click('[data-bank-change]');
    assert.strictEqual(await page.locator('[data-bank-change]').innerText(), 'Will add');
    await confirm();
    const list = await ledger();
    assert.deepStrictEqual(list.map((e) => e.importRowKey).sort(), ['plaid:c1', 'plaid:c2']);
    assert.ok(list.every((e) => cents(e.amount) === 500 && e.categoryId && e.accountId === 'acct-chase'));
  });

  await check('when both ids are in the same sync, the new one just imports', async () => {
    await fresh();
    await review(pull('b1', { added: [coffee('c1')] }));
    await confirm();
    const r = await review(pull('b2', { added: [coffee('c1'), coffee('c2')] }));
    assert.strictEqual(byKey(r, 'c1').status, 'duplicate');
    assert.strictEqual(byKey(r, 'c2').status, 'import');
  });

  await check('a row that matches a typed-in or CSV entry is still a duplicate', async () => {
    await fresh();
    await review(pull('b1', { added: [coffee('c1')] }));
    await confirm();
    const [saved] = await ledger();
    await fresh([{ ...saved, importRowKey: 'r:from-csv' }]);
    await sync(pull('b2', { added: [coffee('c9')] }));
    await toastMatches(/Nothing new from the bank/);
    assert.strictEqual((await ledger()).length, 1);
  });

  await check('a row sent again with a new amount is shown as a change', async () => {
    await fresh();
    await review(pull('b1', { added: [coffee('c1')] }));
    await confirm();
    const r = await review(pull('b2', { added: [coffee('c1', 6.5)] }));
    assert.strictEqual(byKey(r, 'c1').status, 'changed');
    assert.strictEqual(cents(byKey(r, 'c1').amount), 650);
  });

  await check('an amount edited by hand is not flagged when the bank did not change it', async () => {
    await fresh();
    await review(pull('b1', { added: [coffee('c1')] }));
    await confirm();
    const [saved] = await ledger();
    await fresh([{ ...saved, amount: 4 }]);
    await sync(pull('b2', { added: [coffee('c1')] }));
    await toastMatches(/Nothing new from the bank/);
    assert.strictEqual(cents((await ledger())[0].amount), 400);
  });

  await check('an account that failed is named, in the message and in Settings', async () => {
    await fresh();
    await sync(pull(null, {}));
    await toastMatches(/Bank is up to date/);
    await sync(pull(null, { accounts: [ACCOUNTS[0]], errors: [{ itemId: 'i2', code: 'INTERNAL_SERVER_ERROR' }] }));
    await toastMatches(/Chase card could not sync/);
    assert.match(await page.textContent('#bankSyncStatus'), /Chase card could not sync last time/);
    await review(pull('b1', { added: [coffee('c1')], errors: [{ itemId: 'i1', code: 'x' }] }));
    await confirm();
    await toastMatches(/Bank sync done, but Checking could not sync/);
    await sync(pull(null, {}));
    await toastMatches(/Bank is up to date/);
    assert.doesNotMatch(await page.textContent('#bankSyncStatus'), /could not sync/);
  });

  assert.deepStrictEqual(errors, [], 'no page errors');
  await browser.close();
  server.close();
  if (failures.length) { console.error(`sync-ids-test: ${failures.length} failed`); process.exit(1); }
  console.log('sync-ids-test: PASS');
}

run().catch((e) => { console.error(e); process.exit(1); });
