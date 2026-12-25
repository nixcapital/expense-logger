/**
 * Reports list the month's income apart from spending.
 * Run: node scripts/report-income-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8989;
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
  { id: 'a', amount: 40, categoryId: 'groceries', note: 'Fake Grocer', ts: at(9, 5), accountId: 'acct-chase' },
  { id: 'b', amount: 2000, categoryId: 'income', note: 'Fake Payroll', ts: at(9, 2), isDeposit: true, accountId: 'acct-checking' },
  { id: 'c', amount: 12.5, categoryId: 'income', note: 'Fake Interest', ts: at(9, 9), isDeposit: true, accountId: 'acct-checking' },
  { id: 'd', amount: 25, categoryId: 'other', note: 'Fake Refund', ts: at(9, 6), isDeposit: true, accountId: 'acct-chase' },
  { id: 'e', amount: 300, categoryId: 'other', note: 'Fake Savings', ts: at(9, 7), isDeposit: true, isTransfer: true, accountId: 'acct-checking' },
  { id: 'f', amount: 999, categoryId: 'income', note: 'Fake Older', ts: at(8, 2), isDeposit: true, accountId: 'acct-checking' }
];
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  await page.clock.setFixedTime(new Date(2026, 9, 16, 15));
  await page.addInitScript((rows) => localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(rows)), entries);
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.click('[data-tab="report"]');
  const income = await page.innerText('#reportIncome');
  assert.ok(income.includes('Fake Payroll') && income.includes('Fake Interest') && income.includes('$2,012.50'), income);
  assert.ok(!/Refund|Savings|Older|Grocer/.test(income), 'no refunds, transfers, other months or spending');
  assert.strictEqual(await page.innerText('.report-total'), '$40.00', 'spending total is unchanged');
  await page.evaluate(() => {
    const m = document.getElementById('reportMonth');
    m.value = '2026-07';
    m.dispatchEvent(new Event('change', { bubbles: true }));
  });
  assert.strictEqual(await page.locator('#reportIncome').count(), 0, 'hidden with no income');
  console.log('report-income-test: PASS');
} finally {
  await browser.close();
  server.close();
}
