/**
 * Bank sync by itself: sure rows are added without a review, balances follow the bank, categories are
 * learned, a typed or recurring entry and its bank row become one, and only doubtful rows ask.
 * Mock Worker; fake data. Run: node scripts/sync-auto-test.mjs
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import assert from 'assert';

const PORT = 9005;
const ROOT = process.env.EL_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORKER = 'https://sync.example.test';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  const file = join(ROOT, req.url.split('?')[0]);
  if (!existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
});

const now = new Date();
const daysAgo = (n) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n, 12);
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const txn = (id, acct, amount, ago, name, pfc) => ({
  transaction_id: id, account_id: acct, amount, iso_currency_code: 'USD', date: iso(daysAgo(ago)), authorized_date: null, name, merchant_name: name,
  original_description: name.toUpperCase() + ' FAKE 0' + ago, pending: false, pending_transaction_id: null, personal_finance_category: pfc ? { primary: pfc, detailed: pfc } : null
});
let pull = {};
let pulls = 0;
const acks = [];

await new Promise((r) => server.listen(PORT, r));
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ serviceWorkers: 'block', viewport: { width: 428, height: 926 }, reducedMotion: 'reduce' });
  await context.route(WORKER + '/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const reply = (data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
    if (path === '/ack') { acks.push(JSON.parse(route.request().postData()).batchId); return reply({ ok: true }); }
    pulls++;
    return reply(Object.assign({ batchId: null, added: [], modified: [], removed: [], needsReconnect: [], errors: [], accounts: [
      { itemId: 'i1', account_id: 'plaid-chk', appAccountId: 'acct-checking', type: 'depository', current: 1500.25, available: 1500 },
      { itemId: 'i2', account_id: 'plaid-card', appAccountId: 'acct-chase', type: 'credit', current: 200, available: null, pendingTotal: 12.5 }] }, pull));
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const state = () => page.evaluate(() => window.ExpenseLoggerTest.getState());
  const byId = async (id) => (await state()).entries.find((e) => e.id === id);
  const byKey = async (id) => (await state()).entries.find((e) => e.importRowKey === 'plaid:' + id);
  const ready = async () => { await page.reload(); await page.waitForFunction(() => window.ExpenseLoggerTest && !document.querySelector('.splash-screen:not(.hide)')); };
  let batch = 0;
  const sync = async (rows) => {
    pull = Object.assign({ batchId: 'b' + (++batch) }, rows);
    await page.evaluate(() => document.getElementById('bankSyncNowBtn').click());
    await page.waitForFunction(() => !document.getElementById('bankSyncNowBtn').disabled);
    await page.waitForTimeout(250);
  };
  const reviewing = () => page.evaluate(() => document.getElementById('importModal').classList.contains('show'));

  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  const chk = { accountId: 'acct-checking', importSource: 'bank', isTransfer: false };
  const card = { accountId: 'acct-chase', importSource: 'card', isTransfer: false };
  const snap = (e) => Object.assign(e, { importDedupeSnapshot: { ts: e.ts, amount: e.amount, note: e.note, sign: 'out' } });
  await page.evaluate(({ entries, recurring, worker }) => {
    const set = (k, v) => localStorage.setItem('expenseLogger.' + k, JSON.stringify(v));
    set('entries.v1', entries);
    set('recurring.v1', recurring);
    set('meta.v1', { onboarded: true, lastBackupAt: new Date().toISOString() });
    set('sync.v1', { workerUrl: worker, deviceToken: 'ab'.repeat(32), pairedAt: new Date().toISOString(), lastAutoSyncAt: new Date().toISOString() });
  }, {
    worker: WORKER,
    recurring: [{ id: 'rec1', amount: 15, categoryId: 'fun', note: 'Netflix', dayOfMonth: 1, accountId: 'acct-chase', paused: true }],
    entries: [
      { id: 'old-chk', amount: 9, categoryId: 'fun', note: 'Fake Books', ts: +daysAgo(40), importRowKey: 'plaid:old-chk', ...chk,
        importDedupeSnapshot: { ts: +daysAgo(40), amount: 9, note: 'FAKE BOOKS FAKE 040', accountId: 'acct-checking', sign: 'out' } },
      snap({ id: 'old-card', amount: 8, categoryId: 'gas', note: 'Fake Fuel Stop', ts: +daysAgo(41), importRowKey: 'plaid:old-card', ...card }),
      { id: 'edited', amount: 77, categoryId: 'fun', note: 'Fake Gym', ts: +daysAgo(30), importRowKey: 'plaid:edited', importDedupeSnapshot: { ts: +daysAgo(30), amount: 70, note: 'Fake Gym' }, ...chk },
      { id: 'typed', amount: 24.5, categoryId: 'dining', note: 'Lunch with Sam', ts: +daysAgo(3), accountId: 'acct-chase' },
      { id: 'cash', amount: 6, categoryId: 'dining', note: 'Taco truck, cash', ts: +daysAgo(3) },
      { id: 'rec-row', amount: 15, categoryId: 'fun', note: 'Netflix', ts: +daysAgo(4), recurringId: 'rec1', accountId: 'acct-chase' }
    ]
  });
  await ready();
  const count = (await state()).entries.length;

  // One sync: new rows go in without a review, with learned categories; two rows join entries that were already here.
  await sync({ added: [
    txn('n1', 'plaid-chk', 11, 2, 'Fake Books'),                       // filed before as Fun
    txn('n2', 'plaid-card', 24.5, 2, 'Fake Bistro', 'FOOD_AND_DRINK'), // typed in as "Lunch with Sam"
    txn('n3', 'plaid-card', 17.99, 2, 'Netflix.com'),                  // recurring, price went up
    txn('n4', 'plaid-card', 6, 2, 'Fake Kiosk'),                       // same amount as a cash entry
    txn('n5', 'plaid-card', 40, 1, 'Mystery Vendor'),
    txn('n6', 'plaid-card', 41, 1, 'Mystery Vendor'),
    txn('n7', 'plaid-chk', 300, 1, 'Chase Credit Crd Autopay')
  ] });
  assert.strictEqual(await reviewing(), false, 'nothing to ask');
  assert.deepStrictEqual(acks, ['b1']);
  assert.strictEqual(await page.textContent('#toast'), 'Added 5 from your bank');
  assert.strictEqual((await state()).entries.length, count + 5, 'two of seven joined');
  assert.strictEqual((await byKey('n1')).categoryId, 'fun', 'learned');
  const typed = await byId('typed');
  assert.deepStrictEqual([typed.importRowKey, typed.note, typed.categoryId, typed.amount], ['plaid:n2', 'Lunch with Sam', 'dining', 24.5], 'keeps what was typed');
  const rec = await byId('rec-row');
  assert.deepStrictEqual([rec.importRowKey, rec.amount], ['plaid:n3', 17.99], 'the recurring bill takes the real amount');
  assert.strictEqual((await byId('cash')).importRowKey, undefined, 'a cash purchase is left alone');
  assert.ok((await byKey('n4')).needsCategory);
  assert.strictEqual((await byKey('n7')).isTransfer, true);

  // Balances came along, with pending charges on the card.
  const accts = Object.fromEntries((await state()).accounts.map((a) => [a.id, a]));
  assert.deepStrictEqual([accts['acct-checking'].currentBalance, accts['acct-checking'].balanceAsOf], [1500.25, iso(now)]);
  assert.strictEqual(accts['acct-chase'].currentBalance, 212.5);

  // The same rows again change nothing.
  const all = JSON.stringify((await state()).entries);
  await sync({ modified: [txn('n2', 'plaid-card', 24.5, 2, 'Fake Bistro'), txn('n3', 'plaid-card', 17.99, 2, 'Netflix.com')], added: [txn('n5', 'plaid-card', 40, 1, 'Mystery Vendor')] });
  assert.strictEqual(await reviewing(), false);
  assert.strictEqual(JSON.stringify((await state()).entries), all);

  // Sort: one tap files a merchant's purchases, and the next one files itself.
  await page.click('[data-tab="summary"]');
  assert.strictEqual(await page.innerText('#homeSortText'), 'Sort 3 new transactions');
  await page.click('#homeSortCard');
  assert.strictEqual(await page.locator('.sort-row').count(), 2, 'grouped by merchant');
  await page.click('.sort-row:has-text("Mystery Vendor") [data-sort-cat="bills"]');
  await page.click('.sort-row:has-text("Fake Kiosk") [data-sort-cat="other"]');
  await page.waitForFunction(() => !document.getElementById('sortSheet').classList.contains('show'));
  assert.strictEqual((await byKey('n6')).categoryId, 'bills');
  assert.strictEqual((await state()).entries.filter((e) => e.needsCategory).length, 0);
  assert.ok(await page.locator('#homeSortCard').isHidden());
  await sync({ added: [txn('n8', 'plaid-card', 42, 0, 'Mystery Vendor')] });
  assert.strictEqual((await byKey('n8')).categoryId, 'bills');

  // A corrected amount is applied; an edited entry, a removed row and a possible repeat ask first.
  await sync({ modified: [txn('n1', 'plaid-chk', 12, 2, 'Fake Books'), txn('edited', 'plaid-chk', 71, 30, 'Fake Gym')],
    added: [txn('n9', 'plaid-chk', 9, 40, 'Fake Books')], removed: [{ transaction_id: 'old-card', account_id: 'plaid-card' }] });
  assert.strictEqual((await byKey('n1')).amount, 12);
  assert.strictEqual((await byId('edited')).amount, 77);
  assert.strictEqual(await reviewing(), true);
  const asked = await page.evaluate(() => window.ExpenseLoggerTest.pendingImportRows().map((r) => r.status).sort());
  assert.deepStrictEqual(asked, ['changed', 'repeat'], 'only the doubtful ones');
  assert.ok(await byId('old-card'), 'nothing is deleted without asking');
  await page.click('#importConfirmBtn');
  await page.waitForFunction(() => { const r = window.ExpenseLoggerTest.pendingImportRows(); return r && r.length === 1 && r[0].status === 'removed'; });
  await page.click('#importConfirmBtn');
  await page.waitForFunction(() => !document.getElementById('importModal').classList.contains('show'));
  await page.waitForTimeout(300);
  assert.ok(await byId('old-card'));

  // The bank gave a purchase a new id: the entry takes it, with its edits.
  await sync({ removed: [{ transaction_id: 'n8', account_id: 'plaid-card' }], added: [txn('n8b', 'plaid-card', 42, 0, 'Mystery Vendor')] });
  assert.strictEqual(await reviewing(), false);
  assert.strictEqual(await byKey('n8'), undefined);
  assert.strictEqual((await state()).entries.filter((e) => e.amount === 42).length, 1);

  // A save that fails changes nothing and is not confirmed to the bank.
  const n = acks.length;
  const kept = JSON.stringify((await state()).entries);
  await page.evaluate(() => {
    const real = Storage.prototype.setItem;
    window.realSet = real;
    Storage.prototype.setItem = function (k, v) { if (k === 'expenseLogger.entries.v1') throw new DOMException('quota', 'QuotaExceededError'); return real.call(this, k, v); };
  });
  await sync({ added: [txn('f1', 'plaid-chk', 5, 0, 'Fake Books')] });
  await page.evaluate(() => { Storage.prototype.setItem = window.realSet; });
  assert.strictEqual(acks.length, n);
  assert.strictEqual(JSON.stringify((await state()).entries), kept);

  // Coming back to the app syncs when it has been a while, and not again right after.
  const back = () => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  pull = {};
  const was = pulls;
  await back();
  await page.waitForTimeout(150);
  assert.strictEqual(pulls, was, 'synced a moment ago');
  await page.evaluate(() => { const s = JSON.parse(localStorage.getItem('expenseLogger.sync.v1')); s.lastAutoSyncAt = new Date(Date.now() - 5 * 3600e3).toISOString(); localStorage.setItem('expenseLogger.sync.v1', JSON.stringify(s)); });
  await back();
  for (let i = 0; i < 40 && pulls === was; i++) await page.waitForTimeout(100);
  assert.strictEqual(pulls, was + 1);

  // An account whose bank rows were never accepted: its first rows and its balance ask first.
  await page.evaluate(() => {
    localStorage.setItem('expenseLogger.entries.v1', '[]');
    const k = 'expenseLogger.accounts.v1'; const l = JSON.parse(localStorage.getItem(k));
    l.forEach((a) => { a.currentBalance = 1; }); localStorage.setItem(k, JSON.stringify(l));
  });
  await ready();
  await sync({ added: [txn('t1', 'plaid-chk', 5, 1, 'Fake Books')] });
  assert.strictEqual(await reviewing(), true);
  assert.strictEqual((await state()).entries.length, 0);
  assert.deepStrictEqual((await state()).accounts.map((a) => a.currentBalance), [1, 1], 'balances wait too');
  assert.strictEqual(await page.locator('#importBalanceUseBtn').count(), 1, 'the balance is offered in the review');

  // The bank row was here before the recurring day: that is this month's bill.
  await page.evaluate(({ day, ts }) => {
    localStorage.setItem('expenseLogger.recurring.v1', JSON.stringify([{ id: 'rec2', amount: 50, categoryId: 'bills', note: 'City Water', dayOfMonth: day, accountId: 'acct-checking' }]));
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify([{ id: 'w', amount: 53.2, categoryId: 'bills', note: 'CITY WATER DEPT', ts, accountId: 'acct-checking', importRowKey: 'plaid:w', importSource: 'bank' }]));
  }, { day: now.getDate(), ts: +daysAgo(0) });
  await ready();
  const water = (await state()).entries;
  assert.strictEqual(water.length, 1, 'not posted a second time');
  assert.strictEqual(water[0].recurringId, 'rec2');

  assert.deepStrictEqual(errors, []);
  console.log('sync-auto-test: PASS');
} finally {
  await browser.close();
  server.close();
}
