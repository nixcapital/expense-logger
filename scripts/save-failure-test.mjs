/**
 * A failed save must change nothing: no half-added rows, no "saved" message, form still open (#102, #167).
 * Storage failures are simulated by making localStorage.setItem throw. Fake data only.
 * Run: node scripts/save-failure-test.mjs   (EL_ROOT to test another checkout)
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import assert from 'assert';

const PORT = 8961;
const ROOT = process.env.EL_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRIES = 'expenseLogger.entries.v1';
const RECURRING = 'expenseLogger.recurring.v1';
const ACCOUNTS = 'expenseLogger.accounts.v1';
const RULES = 'expenseLogger.importRules.v1';
const CATS = 'expenseLogger.categories.v1';
const BUDGETS = 'expenseLogger.budgets.v1';
const SETTINGS = 'expenseLogger.importSettings.v1';
const OVERRIDES = 'expenseLogger.forecastOverrides.v1';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const server = createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const file = join(ROOT, p);
  if (!existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
});

async function run() {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  await context.addInitScript(() => {
    const real = Storage.prototype.setItem;
    window.failKeys = [];
    Storage.prototype.setItem = function (k, v) {
      if (window.failKeys.indexOf(k) !== -1) throw new DOMException('full', 'QuotaExceededError');
      return real.call(this, k, v);
    };
  });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));

  const fail = (...keys) => page.evaluate((k) => { window.failKeys = k; }, keys);
  const stored = (key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || '[]'), key);
  const live = (what) => page.evaluate((w) => JSON.parse(JSON.stringify(window.ExpenseLoggerTest.getState()[w])), what);
  const open = (sel) => page.evaluate((s) => document.querySelector(s).classList.contains('show'), sel);
  const toastText = () => page.evaluate(() => document.getElementById('toast').textContent);
  const clearToast = () => page.evaluate(() => { document.getElementById('toast').textContent = ''; });
  const receiptKeys = () => page.evaluate(async () => {
    const names = (await indexedDB.databases()).map((d) => d.name);
    let keys = [];
    for (const name of names) {
      const db = await new Promise((r, j) => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result); q.onerror = j; });
      for (const s of db.objectStoreNames) {
        keys = keys.concat(await new Promise((r) => { const q = db.transaction(s).objectStore(s).getAllKeys(); q.onsuccess = () => r(q.result); }));
      }
      db.close();
    }
    return keys.filter((k) => String(k).indexOf('receipt:') === 0);
  });
  async function fresh(seed) {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'networkidle' });
    await page.evaluate((s) => {
      localStorage.clear();
      Object.keys(s).forEach((k) => localStorage.setItem(k, typeof s[k] === 'string' ? s[k] : JSON.stringify(s[k])));
    }, seed || {});
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForFunction(() => window.ExpenseLoggerTest);
  }
  async function fillAdd({ recurring, receipt } = {}) {
    await page.click('.tab-btn-add');
    await page.waitForSelector('#addSheet.show');
    await page.fill('#amount', '5');
    if (receipt) {
      await page.setInputFiles('#receiptInput', { name: 'r.png', mimeType: 'image/png', buffer: PNG });
      await page.waitForSelector('#receiptPreview:not([hidden])');
    }
    if (recurring) await page.check('#recurring');
    await page.click('#cats .cat-btn[data-id="bills"]');
  }
  const failures = [];
  async function check(name, fn) {
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failures.push(name); console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n')[0]); }
  }
  const seedEntry = { id: 'e1', amount: 10, categoryId: 'bills', note: 'Fake Bakery', ts: new Date(2026, 9, 5, 12).getTime() };
  const seedAccounts = [
    { id: 'acct-checking', name: 'Checking', type: 'bank', color: '#20C997', currentBalance: 100, balanceAsOf: '2026-10-01' },
    { id: 'acct-chase', name: 'Chase card', type: 'credit_card', color: '#748FFC', currentBalance: 50, balanceAsOf: '2026-10-01' }
  ];

  await check('add: two failed tries then a good one give one row', async () => {
    await fresh();
    await fillAdd({ recurring: true });
    await fail(ENTRIES);
    await page.click('#saveBtn');
    await page.click('#saveBtn');
    assert.strictEqual((await live('entries')).length, 0, 'nothing added while storage is full');
    assert.strictEqual((await stored(RECURRING)).length, 0, 'no recurring item left behind');
    assert.ok(await open('#addSheet'), 'sheet stays open');
    assert.strictEqual(await page.inputValue('#amount'), '5', 'amount still filled in');
    assert.match(await toastText(), /not save/i, 'says it did not save');
    await fail();
    await page.click('#saveBtn');
    await page.waitForFunction(() => !document.getElementById('addSheet').classList.contains('show'));
    const rows = await stored(ENTRIES);
    assert.strictEqual(rows.length, 1, 'exactly one row');
    const rec = await stored(RECURRING);
    assert.strictEqual(rec.length, 1, 'exactly one recurring item');
    assert.strictEqual(rows[0].recurringId, rec[0].id, 'row is linked to it');
  });

  await check('add: a recurring item that cannot be saved adds no entry', async () => {
    await fresh();
    await fillAdd({ recurring: true });
    await fail(RECURRING);
    await page.click('#saveBtn');
    assert.strictEqual((await live('entries')).length, 0, 'no entry in memory');
    assert.strictEqual((await stored(ENTRIES)).length, 0, 'no entry in storage');
    assert.ok(await open('#addSheet'), 'sheet stays open');
  });

  await check('add: a failed save keeps the photo in the form, not in storage', async () => {
    await fresh();
    await fillAdd({ receipt: true });
    await fail(ENTRIES);
    await clearToast();
    await page.click('#saveBtn');
    await page.waitForFunction(() => /not save/i.test(document.getElementById('toast').textContent), null, { timeout: 5000 });
    await page.waitForTimeout(200);
    assert.deepStrictEqual(await receiptKeys(), [], 'no orphan receipt');
    assert.ok(await page.isVisible('#receiptPreview'), 'photo still attached');
    await fail();
    await page.click('#saveBtn');
    await page.waitForFunction(() => !document.getElementById('addSheet').classList.contains('show'));
    const rows = await stored(ENTRIES);
    assert.strictEqual(rows.length, 1);
    assert.deepStrictEqual(await receiptKeys(), ['receipt:' + rows[0].id], 'receipt saved with the entry');
  });

  await check('add: unreadable saved data blocks the save and says so', async () => {
    await fresh({ [ENTRIES]: '{not:json' });
    await fillAdd();
    await clearToast();
    await page.click('#saveBtn');
    assert.match(await toastText(), /not save/i, 'says it did not save');
    assert.strictEqual((await live('entries')).length, 0);
    assert.strictEqual(await page.evaluate((k) => localStorage.getItem(k), ENTRIES), '{not:json', 'raw data untouched');
  });

  await check('edit: a failed save keeps the old entry and the editor open', async () => {
    await fresh({ [ENTRIES]: [seedEntry] });
    await page.evaluate(() => window.ExpenseLoggerTest.openEntryEditor('e1'));
    await page.fill('#editAmount', '20');
    await page.evaluate(() => { document.getElementById('editRememberImports').checked = true; });
    await fail(ENTRIES);
    await clearToast();
    await page.evaluate(() => window.ExpenseLoggerTest.saveEntryEdit());
    assert.strictEqual((await live('entries'))[0].amount, 10, 'old amount in memory');
    assert.strictEqual((await stored(ENTRIES))[0].amount, 10, 'old amount in storage');
    assert.ok(await open('#receiptModal'), 'editor stays open');
    assert.match(await toastText(), /not save/i);
    assert.strictEqual((await stored(RULES)).length, 0, 'no import rule remembered');
    await fail();
    await page.evaluate(() => window.ExpenseLoggerTest.saveEntryEdit());
    assert.strictEqual((await stored(ENTRIES))[0].amount, 20, 'retry saves');
    assert.strictEqual((await stored(RULES)).length, 1, 'rule remembered after the save');
    assert.strictEqual(await toastText(), 'Changes saved');
    assert.ok(!(await open('#receiptModal')));
  });

  await check('checking balance: a failed save keeps the old balance', async () => {
    await fresh({ [ACCOUNTS]: seedAccounts });
    await page.evaluate(() => window.ExpenseLoggerTest.openBalanceSheet('acct-checking'));
    await page.fill('#balanceAmountInput', '999');
    await fail(ACCOUNTS);
    await page.evaluate(() => window.ExpenseLoggerTest.saveBalanceSheet());
    assert.strictEqual((await live('accounts'))[0].currentBalance, 100);
    assert.ok(await open('#balanceSheet'), 'sheet stays open');
    assert.match(await page.textContent('#balanceAmountError'), /not save/i);
    await fail();
    await page.evaluate(() => window.ExpenseLoggerTest.saveBalanceSheet());
    const a = (await stored(ACCOUNTS))[0];
    assert.strictEqual(a.currentBalance, 999);
    assert.strictEqual(a.balanceHistory.amount, 100, 'history keeps the real previous balance');
  });

  await check('Chase balance: a failed save or bad autopay fields keep the old balance', async () => {
    await fresh({ [ACCOUNTS]: seedAccounts });
    await page.evaluate(() => window.ExpenseLoggerTest.openChaseBalanceSheet());
    await page.fill('#chaseBalanceAmountInput', '777');
    await page.fill('#chaseStatementAmountInput', '40');
    await page.evaluate(() => { document.getElementById('chaseStatementDueInput').value = ''; });
    await page.evaluate(() => window.ExpenseLoggerTest.saveChaseBalanceSheet());
    assert.strictEqual((await live('accounts'))[1].currentBalance, 50, 'autopay error changes nothing');
    await page.fill('#chaseStatementAmountInput', '');
    await fail(ACCOUNTS);
    await page.evaluate(() => window.ExpenseLoggerTest.saveChaseBalanceSheet());
    assert.strictEqual((await live('accounts'))[1].currentBalance, 50, 'failed save changes nothing');
    assert.ok(await open('#chaseBalanceSheet'), 'sheet stays open');
    assert.match(await page.textContent('#chaseBalanceAmountError'), /not save/i);
    await fail();
    await page.evaluate(() => window.ExpenseLoggerTest.saveChaseBalanceSheet());
    const c = (await stored(ACCOUNTS))[1];
    assert.strictEqual(c.currentBalance, 777);
    assert.strictEqual(c.balanceHistory.amount, 50, 'history keeps the real previous balance');
  });

  await check('recurring edit: a failed save keeps the old item', async () => {
    await fresh({ [RECURRING]: [{ id: 'r1', amount: 50, categoryId: 'bills', note: 'Gym', dayOfMonth: 15, paused: true }] });
    await page.evaluate(() => document.querySelector('[data-edit-rec="r1"], [data-rec-edit="r1"]').click());
    await page.fill('#recEditAmount', '55');
    await fail(RECURRING);
    await clearToast();
    await page.evaluate(() => document.getElementById('recEditSaveBtn').click());
    assert.ok(await page.evaluate(() => !!document.querySelector('#recEditAmount').closest('.show')), 'sheet stays open');
    assert.match(await toastText(), /not save/i);
    assert.strictEqual((await stored(RECURRING))[0].amount, 50);
    await fail();
    await page.evaluate(() => document.getElementById('recEditSaveBtn').click());
    assert.strictEqual((await stored(RECURRING))[0].amount, 55);
  });

  // The simpler actions share one rule: a failed save changes nothing and says so, and a retry works.
  const raw = (key) => page.evaluate((k) => localStorage.getItem(k), key);
  const click = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel);
  const setValue = (sel, v) => page.evaluate(([s, x]) => {
    const el = document.querySelector(s);
    if (el.type === 'checkbox') el.checked = x; else el.value = x;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, [sel, v]);
  async function failsThenSaves(keys, act, onFail) {
    const before = {};
    for (const k of keys) before[k] = await raw(k);
    for (const k of keys) {
      await fail(k);
      await clearToast();
      await act();
      assert.match(await toastText(), /not saved/i, 'says so when ' + k + ' fails');
      for (const j of keys) assert.strictEqual(await raw(j), before[j], j + ' unchanged when ' + k + ' fails');
      if (onFail) await onFail();
    }
    await fail();
    await clearToast();
    await act();
    assert.doesNotMatch(await toastText(), /not saved/i, 'retry works');
    for (const k of keys) assert.notStrictEqual(await raw(k), before[k], k + ' saved on retry');
  }
  const myCats = [
    { id: 'bills', name: 'Bills', icon: 'boxes', color: '#adb5bd' }, { id: 'pets', name: 'Pets', icon: 'boxes', color: '#adb5bd' },
    { id: 'other', name: 'Other', icon: 'boxes', color: '#adb5bd' }, { id: 'income', name: 'Income', icon: 'boxes', color: '#adb5bd' }
  ];

  await check('undo a delete: a failed save keeps Undo open, and trying again restores it', async () => {
    await fresh({ [ENTRIES]: [seedEntry] });
    await page.evaluate(() => window.ExpenseLoggerTest.openEntryEditor('e1'));
    await click('#editDeleteBtn');
    await page.waitForFunction(() => document.getElementById('undoToast').classList.contains('show')
      || document.getElementById('destructiveConfirmScrim').classList.contains('show'));
    if (await open('#destructiveConfirmScrim')) {
      await page.waitForFunction(() => !document.getElementById('destructiveConfirmConfirmBtn').disabled);
      await click('#destructiveConfirmConfirmBtn');
    }
    assert.strictEqual((await stored(ENTRIES)).length, 0);
    await failsThenSaves([ENTRIES], () => click('#undoBtn'), async () => assert.ok(await open('#undoToast'), 'Undo still there'));
    assert.strictEqual((await stored(ENTRIES))[0].id, 'e1');
  });

  await check('category: add, edit and delete', async () => {
    await fresh({ [CATS]: myCats, [BUDGETS]: { pets: 40 }, [ENTRIES]: [{ ...seedEntry, categoryId: 'pets' }],
      [RECURRING]: [{ id: 'r1', amount: 50, categoryId: 'pets', note: 'Fake Vet', dayOfMonth: 15, paused: true }] });
    await click('[data-edit="pets"]');
    await page.fill('#catNameInput', 'Animals');
    await failsThenSaves([CATS], () => click('#catSaveBtn'), async () => assert.ok(await open('#catModal'), 'sheet stays open'));
    await click('#addCategoryBtn');
    await page.fill('#catNameInput', 'Travel');
    await failsThenSaves([CATS], () => click('#catSaveBtn'));
    assert.strictEqual((await stored(CATS)).filter((c) => c.name === 'Travel').length, 1, 'added once');
    await failsThenSaves([ENTRIES, RECURRING, CATS, BUDGETS], async () => {
      await click('[data-del="pets"]');
      await page.waitForFunction(() => !document.getElementById('destructiveConfirmConfirmBtn').disabled);
      await click('#destructiveConfirmConfirmBtn');
    });
    assert.strictEqual((await stored(ENTRIES))[0].categoryId, 'other');
  });

  await check('budgets: in Settings and in the budget sheet', async () => {
    await fresh({ [CATS]: myCats, [BUDGETS]: { bills: 40 } });
    const shown = () => page.inputValue('[data-budget-cat="bills"]');
    await failsThenSaves([BUDGETS], () => setValue('[data-budget-cat="bills"]', '90'), async () => assert.strictEqual(await shown(), '40'));
    await click('#editBudgetsBtn');
    await setValue('[data-modal-budget="bills"]', '120');
    await failsThenSaves([BUDGETS], () => click('#budgetSaveBtn'), async () => assert.ok(await open('#budgetModal'), 'sheet stays open'));
    assert.strictEqual(JSON.parse(await raw(BUDGETS)).bills, 120);
  });

  await check('delete a recurring item or an import rule, and the card payments switch', async () => {
    await fresh({ [RECURRING]: [{ id: 'r1', amount: 50, categoryId: 'bills', note: 'Gym', dayOfMonth: 15, paused: true }],
      [RULES]: [{ id: 'rule1', pattern: 'fake mart', categoryId: 'bills' }] });
    await failsThenSaves([RECURRING], () => click('[data-del-rec="r1"]'));
    await failsThenSaves([RULES], () => click('[data-del-rule="rule1"]'));
    await failsThenSaves([SETTINGS], () => setValue('#countCardPayments', true),
      async () => assert.strictEqual(await page.isChecked('#countCardPayments'), false, 'switch goes back'));
  });

  await check('forecast: edit, skip and reset an item', async () => {
    await fresh({ [ACCOUNTS]: seedAccounts.map((a) => ({ ...a, currentBalance: 5000, balanceAsOf: new Date().toLocaleDateString('en-CA') })),
      [RECURRING]: [{ id: 'r1', amount: 50, categoryId: 'bills', note: 'Gym', dayOfMonth: 15, accountId: 'acct-checking' }] });
    const edit = async () => {
      await page.evaluate(() => window.ExpenseLoggerTest.openForecastScreen());
      await page.waitForSelector('#forecastUpcomingList [data-forecast-item]', { state: 'attached' });
      await click('#forecastUpcomingList [data-forecast-item]');
      assert.ok(await open('#forecastItemEditModal'));
    };
    const stays = async () => assert.ok(await open('#forecastItemEditModal'), 'sheet stays open');
    await edit();
    await page.fill('#forecastItemAmountInput', '75');
    await failsThenSaves([OVERRIDES], () => click('#forecastItemEditSaveBtn'), stays);
    await edit();
    await failsThenSaves([OVERRIDES], () => page.evaluate(() => window.ExpenseLoggerTest.skipForecastOccurrence()), stays);
    await edit();
    await failsThenSaves([OVERRIDES], () => page.evaluate(() => window.ExpenseLoggerTest.resetForecastItemOverride()), stays);
  });

  assert.deepStrictEqual(pageErrors, [], 'no page errors');
  await browser.close();
  server.close();
  if (failures.length) { console.error(`save-failure-test: ${failures.length} failed`); process.exit(1); }
  console.log('save-failure-test: PASS');
}

run().catch((e) => { console.error(e); process.exit(1); });
