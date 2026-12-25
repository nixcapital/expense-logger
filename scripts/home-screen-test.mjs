/**
 * Home screen: donut and category rows, over-budget state, Recent rows, empty state.
 * Run: node scripts/home-screen-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8982;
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

const at = (m, d) => new Date(2026, m, d, 12).getTime();
const entries = [
  { id: 'a', amount: 150, categoryId: 'groceries', note: 'Fake Grocer', ts: at(9, 5) },
  { id: 'b', amount: 50, categoryId: 'dining', note: '', ts: at(9, 16), hasReceipt: true }
];

const errors = [];
const browser = await chromium.launch();
const open = async (rows) => {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date(2026, 9, 16, 15));
  await page.addInitScript((data) => {
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(data));
    localStorage.setItem('expenseLogger.budgets.v1', JSON.stringify({ groceries: 100, dining: 80, income: 9000 }));
  }, rows);
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.waitForSelector('#app:not([hidden])');
  return page;
};

try {
  const page = await open(entries);
  const center = async () => (await page.innerText('#donutCenterStack')).replace(/\s+/g, ' ').trim();
  const pressed = () => page.locator('.legend-row[aria-pressed="true"]').allInnerTexts();
  await page.waitForSelector('.donut-seg');
  assert.strictEqual(await page.locator('.donut-seg').count(), 2, 'one slice per category');
  assert.ok((await center()).startsWith('Total $200.00'), 'center: ' + await center());

  await page.locator('.legend-row').first().click();
  assert.strictEqual(await center(), 'Groceries $150.00 75% of spending', 'row tap selects its slice');
  await page.locator('.donut-seg[data-cat="dining"]').click();
  assert.strictEqual(await center(), 'Dining $50.00 25% of spending', 'slice tap selects its row');
  assert.ok((await pressed()).length === 1 && (await pressed())[0].includes('Dining'));
  await page.locator('.legend-row').nth(1).click();
  assert.ok((await center()).startsWith('Total'), 'second tap clears the selection');

  for (const [amount, text] of [[1117.11, '$1,167.11'], [11111.11, '$11,161.11']]) {
    const p = await open([{ ...entries[0], amount }, entries[1]]);
    await p.waitForFunction((s) => document.getElementById('donutCenterValue').textContent === s, text);
    const fits = await p.evaluate(() => {
      const v = document.getElementById('donutCenterValue');
      return v.scrollWidth <= v.clientWidth;
    });
    assert.ok(fits, text + ' fits inside the donut');
    await p.close();
  }

  assert.strictEqual(await page.locator('#legend .amt.over').innerText(), '$150.00 of $100.00');
  assert.strictEqual(await page.locator('#legend .legend-budget-fill.over').count(), 1, 'only the over-budget bar is red');

  const first = page.locator('.recent-row').first();
  assert.ok((await first.innerText()).startsWith('Dining'), 'no note: the category is the title');
  assert.strictEqual(await first.locator('.receipt-missing').innerText(), 'Photo missing');
  await page.locator('.recent-row').nth(1).scrollIntoViewIfNeeded();
  const box = await page.locator('.recent-row').nth(1).boundingBox();
  await page.mouse.click(box.x + box.width - 60, box.y + 6);
  await page.waitForSelector('#receiptModal.show');
  assert.strictEqual(await page.inputValue('#editAmount'), '150', 'the whole row opens the expense');
  await page.click('#receiptModalClose');

  assert.match(await page.innerText('#heroBudgetMeta'), /over \$180/, 'the Income budget is not part of the limit');
  await page.click('[data-tab="settings"]');
  assert.strictEqual(await page.locator('[data-budget-cat="income"]').count(), 0);
  await page.evaluate(() => {
    const input = document.querySelector('[data-budget-cat="groceries"]');
    input.value = '400';
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.click('[data-tab="summary"]');
  assert.strictEqual(await page.locator('#legend .amt').first().innerText(), '$150.00 of $400.00', 'budget edited in Settings shows on Home');
  assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('expenseLogger.budgets.v1')).income), 9000, 'saved value kept');
  assert.deepStrictEqual(errors, [], 'no page errors');

  const empty = await open([]);
  assert.ok(await empty.locator('#recentEntries').innerText().then((s) => s.includes('No expenses yet')));
  for (const id of ['#categoryCard', '#dailyCard', '#viewAllBtn']) {
    assert.ok(await empty.locator(id).isHidden(), id + ' is hidden with no expenses');
  }

  const low = await browser.newPage({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  await low.addInitScript((rows) => {
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(rows));
    localStorage.setItem('expenseLogger.accounts.v1', JSON.stringify([
      { id: 'acct-checking', name: 'Checking', type: 'bank', color: '#20C997', currentBalance: -50, balanceAsOf: '2026-10-16' }
    ]));
  }, [6, 7, 8, 9].map((m) => ({ id: 'rent' + m, amount: 900, categoryId: 'bills', note: 'Fake Rent', ts: at(m, 3), accountId: 'acct-checking' })));
  await low.clock.setFixedTime(new Date(2026, 9, 16, 15));
  await low.goto(`http://127.0.0.1:${PORT}/index.html`);
  await low.waitForSelector('#homeForecastCard:not([hidden])');
  assert.strictEqual(await low.innerText('#homeForecastDate'), 'Already below zero');
  assert.ok(await low.locator('#homeForecastKicker').isHidden(), 'no "Money lasts until" above it');
  await low.click('#homeForecastCard');
  await low.waitForSelector('#tab-forecast:not([hidden])');
  assert.ok((await low.innerText('#tab-forecast')).includes('Already below zero'));
  assert.ok(!/Stays positive|Drops below/.test(await low.innerText('#tab-forecast')));
  console.log('home-screen-test: PASS');
} finally {
  await browser.close();
  server.close();
}
