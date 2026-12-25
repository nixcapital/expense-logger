/**
 * Deletes are press-and-hold inside their own sheet: no window.confirm (#95), no dialog on a sheet.
 * Run: node scripts/destructive-confirm-test.mjs
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import { hold } from './hold-helper.mjs';

const PORT = 8965;
const ROOT = process.env.EL_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SYNC_KEY = 'expenseLogger.sync.v1';
const MIME = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png'
};

const server = createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const file = join(ROOT, p);
  if (!existsSync(file)) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, {
    'Content-Type': MIME[extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-store'
  });
  res.end(readFileSync(file));
});

/** A tap, or letting go early, must do nothing. */
async function tapOnly(page, selector) {
  await page.click(selector);
  await page.hover(selector);
  await page.mouse.down();
  await page.waitForTimeout(300);
  await page.mouse.up();
  await page.waitForTimeout(1700);
}

async function expenseLoggerKeys(page) {
  return page.evaluate(() => {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('expenseLogger.')) keys.push(k);
    }
    return keys.sort();
  });
}

async function run() {
  assert.ok(!readFileSync(join(ROOT, 'app.js'), 'utf8').includes('window.confirm'), 'app.js must not call window.confirm');

  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 428, height: 926 } });
  const errors = [];
  const nativeDialogs = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('dialog', (dialog) => {
    nativeDialogs.push({ type: dialog.type(), message: dialog.message() });
    dialog.dismiss().catch(() => {});
  });

  await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle' });
  await page.waitForFunction(() => window.ExpenseLoggerTest && window.ExpenseLoggerTest.APP_VERSION === '2.22.0');

  const seedCats = [
    { id: 'groceries', name: 'Groceries', icon: 'shopping-cart', color: '#4dabf7' },
    { id: 'dining', name: 'Dining', icon: 'utensils', color: '#ff922b' },
    { id: 'other', name: 'Other', icon: 'boxes', color: '#878e96' }
  ];
  const seedEntries = [{ id: 'e8', amount: 8, categoryId: 'groceries', note: 'fake latte', ts: Date.UTC(2026, 10, 1) }];
  await page.evaluate(({ cats, ents }) => {
    localStorage.setItem('expenseLogger.categories.v1', JSON.stringify(cats));
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(ents));
    localStorage.setItem('expenseLogger.accounts.v1', JSON.stringify([
      { id: 'acct-checking', name: 'Checking', type: 'bank', color: '#20C997', currentBalance: 1000, balanceAsOf: '2026-11-01' }
    ]));
    localStorage.setItem('expenseLogger.sync.v1', JSON.stringify({
      workerUrl: 'https://sync.example.test',
      deviceToken: 'ab'.repeat(32),
      pairedAt: new Date().toISOString()
    }));
  }, { cats: seedCats, ents: seedEntries });
  await page.reload({ waitUntil: 'networkidle' });

  console.log('destructive-confirm-test: delete entry cancel');
  await page.evaluate(() => window.ExpenseLoggerTest.openEntryEditor('e8'));
  await page.waitForSelector('#receiptModal.show');
  await tapOnly(page, '#editDeleteBtn');
  const stillThere = await page.evaluate(() => {
    const raw = localStorage.getItem('expenseLogger.entries.v1');
    const list = JSON.parse(raw || '[]');
    return list.some((e) => e.id === 'e8' && e.amount === 8);
  });
  assert.strictEqual(stillThere, true, '$8 entry survives cancel');

  console.log('destructive-confirm-test: delete receipt cancel');
  await page.evaluate(async () => {
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('expenseLogger', 1);
      r.onupgradeneeded = () => {
        if (!r.result.objectStoreNames.contains('receipts')) {
          r.result.createObjectStore('receipts', { keyPath: 'id' });
        }
      };
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    await new Promise((res, rej) => {
      const tx = db.transaction('receipts', 'readwrite');
      tx.objectStore('receipts').put({
        id: 'receipt:rcp1',
        dataURL: 'data:image/png;base64,QUFBQQ==',
        ts: Date.now()
      });
      tx.oncomplete = res;
      tx.onerror = () => rej(tx.error);
    });
    const list = [{ id: 'rcp1', amount: 3.5, categoryId: 'dining', note: 'fake receipt meal', ts: Date.UTC(2026, 10, 3), hasReceipt: true }];
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(list));
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.evaluate(() => window.ExpenseLoggerTest.openEntryEditor('rcp1'));
  await page.waitForSelector('#receiptModal.show');
  await page.waitForSelector('#receiptModalDelete:not([hidden])');
  await tapOnly(page, '#receiptModalDelete');
  const receiptKept = await page.evaluate(async () => {
    const entry = JSON.parse(localStorage.getItem('expenseLogger.entries.v1') || '[]')[0];
    const db = await new Promise((res, rej) => {
      const r = indexedDB.open('expenseLogger', 1);
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    const rec = await new Promise((res) => {
      const tx = db.transaction('receipts', 'readonly');
      const g = tx.objectStore('receipts').get('receipt:rcp1');
      g.onsuccess = () => res(g.result);
      g.onerror = () => res(null);
    });
    return entry && entry.hasReceipt === true && rec && rec.dataURL;
  });
  assert.ok(receiptKept, 'receipt photo survives cancel');

  console.log('destructive-confirm-test: delete entry confirm');
  await hold(page, '#editDeleteBtn');
  await page.waitForFunction(() => !document.getElementById('receiptModal').classList.contains('show'));
  const gone = await page.evaluate(() => {
    const list = JSON.parse(localStorage.getItem('expenseLogger.entries.v1') || '[]');
    return list.every((e) => e.id !== 'e8');
  });
  assert.strictEqual(gone, true, 'entry removed after confirm');

  console.log('destructive-confirm-test: category delete moves all expenses');
  const many = [];
  for (let i = 0; i < 12; i++) {
    many.push({ id: 'g' + i, amount: 1 + i, categoryId: 'groceries', note: 'fake item', ts: Date.UTC(2026, 10, 2, i) });
  }
  await page.evaluate((rows) => {
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(rows));
    // Paused, so opening the app doesn't post a 13th entry.
    localStorage.setItem('expenseLogger.recurring.v1', JSON.stringify([
      { id: 'box', amount: 20, categoryId: 'groceries', note: 'fake box', dayOfMonth: 5, paused: true }
    ]));
  }, many);
  await page.reload({ waitUntil: 'networkidle' });
  await page.click('.tab-btn[data-tab="settings"]');
  await page.click('[data-settings-open="categories"]');
  await page.click('#categoryList [data-edit="groceries"]');
  const hint = await page.locator('#catDeleteHint').innerText();
  assert.match(hint, /12 expenses and 1 recurring item will move to Other/, hint);
  await hold(page, '#catDeleteBtn');
  const moved = await page.evaluate(() => {
    const list = JSON.parse(localStorage.getItem('expenseLogger.entries.v1') || '[]');
    const cats = JSON.parse(localStorage.getItem('expenseLogger.categories.v1') || '[]');
    return {
      count: list.length,
      allOther: list.every((e) => e.categoryId === 'other'),
      groceriesGone: !cats.some((c) => c.id === 'groceries')
    };
  });
  assert.strictEqual(moved.count, 12);
  assert.strictEqual(moved.allOther, true);
  assert.strictEqual(moved.groceriesGone, true);
  const box = await page.evaluate(() => JSON.parse(localStorage.getItem('expenseLogger.recurring.v1')));
  assert.deepStrictEqual(box.map((r) => [r.id, r.amount, r.categoryId]), [['box', 20, 'other']], 'the recurring item is kept');

  console.log('destructive-confirm-test: category delete empty hides move hint');
  assert.strictEqual(await page.locator('#catModal.show').count(), 0, 'the category sheet closes with its category');
  await page.click('#categoryList [data-edit="dining"]');
  assert.strictEqual(await page.isVisible('#catDeleteHint'), false, 'empty category shows no move hint');

  console.log('destructive-confirm-test: delete Other names first remaining category');
  await page.evaluate(() => {
    const rows = [
      { id: 'o1', amount: 2, categoryId: 'other', note: 'fake misc', ts: Date.UTC(2026, 10, 4) },
      { id: 'o2', amount: 4, categoryId: 'other', note: 'fake misc 2', ts: Date.UTC(2026, 10, 5) }
    ];
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(rows));
  });
  await page.reload({ waitUntil: 'networkidle' });
  await page.click('.tab-btn[data-tab="settings"]');
  await page.click('[data-settings-open="categories"]');
  await page.click('#categoryList [data-edit="other"]');
  const otherHint = await page.locator('#catDeleteHint').innerText();
  assert.match(otherHint, /2 expenses and 1 recurring item will move to Dining/, otherHint);
  await page.click('#catCancelBtn');
  await page.click('#addCategoryBtn');
  assert.strictEqual(await page.isVisible('#catDeleteBtn'), false, 'nothing to delete when adding');
  await page.click('#catCancelBtn');

  console.log('destructive-confirm-test: a recurring item asks before it is deleted');
  await page.click('.settings-page:not([hidden]) [data-settings-back]');
  await page.click('[data-settings-open="recurring"]');
  assert.match(await page.innerText('.recurring-row'), /fake box\s+Paused/);
  const recurring = () => page.evaluate(() => JSON.parse(localStorage.getItem('expenseLogger.recurring.v1')).length);
  await page.click('.recurring-row');
  await tapOnly(page, '#recEditDeleteBtn');
  assert.strictEqual(await recurring(), 1, 'still there until held');
  await hold(page, '#recEditDeleteBtn');
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('expenseLogger.recurring.v1')).length === 0);
  assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('expenseLogger.entries.v1')).length), 2, 'expenses stay');

  console.log('destructive-confirm-test: clear all needs a full hold');
  const keysBefore = await expenseLoggerKeys(page);
  await page.click('.settings-page:not([hidden]) [data-settings-back]');
  await page.click('[data-settings-open="data"]');
  const clearCopy = await page.innerText('[data-settings-page="data"]');
  assert.match(clearCopy, /expenses, categories, budgets, recurring/i);
  assert.match(clearCopy, /Keeps accounts, balances, bank sync/i);
  await tapOnly(page, '#clearAllBtn');
  assert.deepStrictEqual(await expenseLoggerKeys(page), keysBefore, 'a tap keeps keys');
  await page.evaluate(() => { const b = document.getElementById('clearAllBtn'); b.click(); b.click(); });
  assert.deepStrictEqual(await expenseLoggerKeys(page), keysBefore, 'an assistive double tap keeps keys');
  assert.match(await page.innerText('#clearAllBtn'), /Tap again/);

  console.log('destructive-confirm-test: clear all keeps accounts and sync');
  await hold(page, '#clearAllBtn');
  const afterClear = await page.evaluate((syncKey) => ({
    entries: localStorage.getItem('expenseLogger.entries.v1'),
    accounts: localStorage.getItem('expenseLogger.accounts.v1'),
    sync: localStorage.getItem(syncKey)
  }), SYNC_KEY);
  const entryLen = await page.evaluate(() => window.ExpenseLoggerTest.getState().entries.length);
  assert.strictEqual(entryLen, 0);
  assert.ok(afterClear.accounts && afterClear.accounts.includes('Checking'), 'accounts preserved');
  assert.ok(afterClear.sync, 'bank sync pairing preserved');

  console.log('destructive-confirm-test: a sheet opened from a sheet takes its place');
  const visible = () => page.evaluate(() => Array.from(document.querySelectorAll('.modal-overlay')).filter((o) => getComputedStyle(o).visibility === 'visible' && o.classList.contains('show')).map((o) => o.id));
  await page.evaluate(() => document.getElementById('importAccountModal').classList.add('show'));
  await page.evaluate(() => document.getElementById('addAccountModal').classList.add('show'));
  await page.waitForFunction(() => document.getElementById('importAccountModal').classList.contains('is-under'));
  assert.deepStrictEqual(await visible(), ['addAccountModal']);
  await page.evaluate(() => document.getElementById('addAccountModal').classList.remove('show'));
  await page.waitForFunction(() => !document.getElementById('importAccountModal').classList.contains('is-under'));
  assert.deepStrictEqual(await visible(), ['importAccountModal']);

  assert.deepStrictEqual(errors, [], 'no page errors');
  assert.deepStrictEqual(nativeDialogs, [], 'no native confirm/alert/prompt dialogs');
  await browser.close();
  server.close();
  console.log('destructive-confirm-test: all checks passed');
}

run().catch((e) => {
  console.error(e);
  server.close();
  process.exit(1);
});