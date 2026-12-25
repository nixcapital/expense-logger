/**
 * Pop-up sheets: real switches, $ next to the amount, one header layout, one-line budgets,
 * and the "Remember" line follows the category you pick.
 * Run: node scripts/sheets-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8993;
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
  await page.addInitScript(() => {
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify([
      { id: 'a', amount: 64.22, categoryId: 'groceries', note: 'Fake Grocer', bankText: 'FAKE GROCER #12', ts: new Date(2026, 9, 16, 12).getTime() }
    ]));
  });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.waitForSelector('#app:not([hidden])');
  const box = (sel) => page.locator(sel).boundingBox();
  const right = async (sel) => { const b = await box(sel); return Math.round(b.x + b.width); };

  // Add sheet
  await page.click('.tab-btn-add');
  await page.waitForSelector('#addSheet.show');
  for (const value of ['', '7', '64.22', '12845.50']) {
    await page.fill('#amount', value);
    // One reading per frame: styles settle a frame after typing.
    await page.waitForFunction(() => {
      const el = document.getElementById('amount');
      const gap = el.getBoundingClientRect().left - document.querySelector('.add-amount-prefix').getBoundingClientRect().right;
      return gap >= 0 && gap < 12 && el.scrollWidth <= el.clientWidth;
    }, null, { timeout: 4000 }).catch(() => { throw new Error(`"${value}": the $ is not next to the amount, or the amount is cut off`); });
  }
  assert.ok((await box('#addCancelBtn')).x <= 24, 'Cancel sits at the left edge');
  assert.strictEqual(await page.locator('#addAccountRowIcon svg').count(), 1, 'Account has an icon before one is picked');
  await page.locator('#recurring').click({ trial: true });
  const sw = await box('#recurring');
  assert.deepStrictEqual([Math.round(sw.width), Math.round(sw.height)], [51, 31], 'switch size');
  const track = () => page.$eval('#recurring', (el) => getComputedStyle(el).backgroundColor);
  const off = await track();
  await page.click('#recurring');
  assert.strictEqual(await page.isChecked('#recurring'), true);
  await page.waitForFunction((was) => getComputedStyle(document.getElementById('recurring')).backgroundColor !== was, off, { timeout: 5000 });
  await page.click('#addCancelBtn');

  // Edit sheet
  await page.click('.recent-open');
  await page.waitForSelector('#receiptModal.show');
  assert.strictEqual(await page.isVisible('#editCategoryMeta'), true);
  assert.strictEqual(await page.textContent('#editCategoryMeta'), 'On your statement: FAKE GROCER #12');
  assert.match(await page.textContent('#editRememberSub'), /Fake Grocer.*imports as Groceries/);
  await page.click('#editCategoryGrid [data-id="dining"]');
  assert.match(await page.textContent('#editRememberSub'), /imports as Dining/, 'follows the picked category');
  await page.click('#editTypeSeg [data-edit-type="transfer"]');
  assert.match(await page.textContent('#editRememberSub'), /imports as Transfer/);
  await page.click('#receiptModalClose');

  // Budgets: name and amount on one line, Save at the right edge
  await page.click('#editBudgetsBtn');
  await page.waitForSelector('#budgetModal.show');
  await page.locator('#budgetSaveBtn').click({ trial: true }); // the sheet has stopped moving
  // Both at once: read one after the other, a sheet still settling puts them on different lines.
  const [label, input] = await page.evaluate(() => ['.budget-row-label', 'input'].map((s) => {
    const r = document.querySelector('#budgetEditList .budget-settings-field:first-child ' + s).getBoundingClientRect();
    return { x: r.x, y: r.y, width: r.width, height: r.height };
  }));
  assert.ok(Math.abs((label.y + label.height / 2) - (input.y + input.height / 2)) < 2, 'one line per budget');
  assert.ok(input.height >= 44, 'budget field is easy to tap');
  assert.ok(Math.abs(await right('#budgetSaveBtn') - await right('#budgetEditList')) <= 1, 'Save sits at the right edge');
  await page.fill('#budgetEditList [data-modal-budget="dining"]', '250');
  await page.click('#budgetSaveBtn');
  assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('expenseLogger.budgets.v1')).dining), 250);
  assert.deepStrictEqual(errors, []);
  console.log('sheets-test: all assertions passed');
} finally {
  await browser.close();
  server.close();
}
