/**
 * Splitting one expense across categories: the math, the edit sheet, and everywhere it counts.
 * Run: node scripts/splits-test.mjs   (fake data only)
 */
import { createRequire } from 'node:module';
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8998;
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

const require = createRequire(import.meta.url);
const EW = require('../wrapped.js');
const EB = require('../brief.js');

// ---------- The math ----------
const parts = (e) => EW.entryParts(Object.assign({ categoryId: 'groceries', amount: 100 }, e)).map((p) => [p.categoryId, p.amount]);
const whole = [['groceries', 100]];
assert.deepStrictEqual(parts({}), whole);
assert.deepStrictEqual(parts({ splits: [{ categoryId: 'fun', amount: 30 }, { categoryId: 'gas', amount: 20.1 }] }), [['groceries', 49.9], ['fun', 30], ['gas', 20.1]]);
// Anything that does not make sense falls back to the whole amount in the main category.
for (const splits of [null, 'x', [], [null], [{ categoryId: 'fun' }], [{ categoryId: 'fun', amount: -5 }], [{ amount: 5 }],
  [{ categoryId: 'fun', amount: 100 }], [{ categoryId: 'fun', amount: 70 }, { categoryId: 'gas', amount: 40 }], [{ categoryId: 'fun', amount: Infinity }]]) {
  assert.deepStrictEqual(parts({ splits }), whole, JSON.stringify(splits));
}
assert.deepStrictEqual(parts({ isDeposit: true, splits: [{ categoryId: 'fun', amount: 30 }] }), whole, 'refunds are not split');

const at = (d) => new Date(2026, 9, d, 12).getTime();
const entries = [
  { id: 'a', amount: 100, categoryId: 'groceries', note: 'Fake Warehouse', ts: at(16), accountId: 'acct-chase' },
  { id: 'b', amount: 10, categoryId: 'fun', note: 'Fake Cinema', ts: at(15), accountId: 'acct-chase' }
];
const splitEntry = Object.assign({}, entries[0], { splits: [{ categoryId: 'fun', amount: 30 }] });
const cats = [{ id: 'groceries', name: 'Groceries' }, { id: 'fun', name: 'Fun' }];
const brief = JSON.stringify(EB.buildAgentBrief({
  entries: [splitEntry, entries[1]], categories: cats, accounts: [], recurring: [], budgets: {}, level: 'L1', nowMs: at(16)
}));
assert.match(brief, /"Fun":40/, 'the brief counts each part');
assert.match(brief, /"Groceries":70/);
assert.ok(!brief.includes('splits'), 'no row-level data in the brief');

// ---------- The app ----------
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date(2026, 9, 16, 15));
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.evaluate((rows) => localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(rows)), entries);
  await page.reload();
  await page.waitForSelector('#app:not([hidden])');
  const stored = () => page.evaluate(() => JSON.parse(localStorage.getItem('expenseLogger.entries.v1')).find((e) => e.id === 'a'));
  const openA = async () => {
    await page.click('[data-tab="history"]');
    await page.click('#entries [data-id="a"]');
    await page.waitForSelector('#receiptModal.show');
  };

  await openA();
  assert.strictEqual(await page.isVisible('#editReceiptField'), false, 'no empty Receipt section');
  await page.click('#editSplitAddBtn');
  await page.click('#editSaveBtn');
  assert.strictEqual(await page.locator('#receiptModal.show').count(), 1, 'an unfinished split is not saved');
  assert.strictEqual((await stored()).splits, undefined);
  await page.selectOption('.edit-split-row select', 'fun');
  await page.fill('.edit-split-row input', '100');
  assert.match(await page.innerText('#editSplitRest'), /less than the full amount/);
  await page.click('#editSaveBtn');
  assert.strictEqual((await stored()).splits, undefined, 'a split of the whole amount is not saved');
  await page.fill('.edit-split-row input', '30');
  assert.strictEqual(await page.innerText('#editSplitRest'), 'Groceries gets the rest: $70.00');
  await page.click('#editSaveBtn');
  assert.deepStrictEqual((await stored()).splits, [{ categoryId: 'fun', amount: 30 }]);
  assert.strictEqual((await stored()).amount, 100, 'the expense itself is unchanged');
  assert.strictEqual(await page.innerText('#entries [data-id="a"] .row-sub'), 'Groceries + Fun \u00B7 Chase');

  // Filter by Fun: only its part, so the total is the same as on Home.
  const filter = (v) => page.evaluate((x) => {
    const s = document.getElementById('filterCategory');
    s.value = x;
    s.dispatchEvent(new Event('change', { bubbles: true }));
  }, v);
  await filter('fun');
  await page.waitForFunction(() => document.querySelector('#entries [data-id="a"] .row-amt').textContent === '$30.00');
  assert.match(await page.innerText('#entries [data-id="a"] .row-sub'), /Fun \u00B7 Part of \$100\.00/);
  assert.strictEqual(await page.innerText('#activitySummaryTotal'), '$40.00');
  await page.click('#entries [data-id="a"]');
  assert.strictEqual(await page.inputValue('#editAmount'), '100', 'opens the whole expense');
  assert.strictEqual(await page.inputValue('.edit-split-row input'), '30');
  await page.click('#receiptModalClose');
  await filter('');
  await page.click('[data-tab="summary"]');
  const legend = (await page.innerText('#legend')).replace(/\s+/g, ' ');
  assert.match(legend, /Groceries \$70\.00/);
  assert.match(legend, /Fun \$40\.00/);

  // A new amount changes only the main category's part.
  await openA();
  await page.fill('#editAmount', '120');
  assert.strictEqual(await page.innerText('#editSplitRest'), 'Groceries gets the rest: $90.00');
  await page.click('#editSaveBtn');
  assert.deepStrictEqual((await stored()).splits, [{ categoryId: 'fun', amount: 30 }]);

  // Backup and restore keep it; deleting a category moves its part.
  const restored = await page.evaluate(() => {
    const doc = window.ExpenseLoggerBackup.buildBackupDocument();
    window.ExpenseLoggerBackup.commitBackupRestore(JSON.parse(JSON.stringify(doc)));
    return JSON.parse(localStorage.getItem('expenseLogger.entries.v1')).find((e) => e.id === 'a').splits;
  });
  assert.deepStrictEqual(restored, [{ categoryId: 'fun', amount: 30 }]);
  await page.click('.tab-btn[data-tab="settings"]');
  await page.click('[data-settings-open="categories"]');
  await page.click('#categoryList [data-edit="fun"]');
  await page.click('#catDeleteBtn');
  assert.match(await page.innerText('#destructiveConfirmHint'), /2 expenses/);
  await page.click('#destructiveConfirmConfirmBtn');
  await page.waitForFunction(() => !JSON.parse(localStorage.getItem('expenseLogger.categories.v1')).some((c) => c.id === 'fun'));
  assert.deepStrictEqual((await stored()).splits, [{ categoryId: 'other', amount: 30 }]);

  // Turning it into a transfer drops the split.
  await openA();
  await page.click('[data-edit-type="other"]');
  assert.strictEqual(await page.isVisible('#editSplitField'), false);
  await page.click('#editSaveBtn');
  assert.strictEqual((await stored()).splits, undefined);
  assert.deepStrictEqual(errors, []);
  console.log('splits-test: all assertions passed');
} finally {
  await browser.close();
  server.close();
}
