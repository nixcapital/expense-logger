/**
 * Daily pace and Yearly summary count only spending, not deposits or transfers.
 * Run: node scripts/spending-totals-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8971;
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
  { id: 'a', amount: 100, categoryId: 'groceries', note: 'Fake Grocer', ts: at(9, 5) },
  { id: 'b', amount: 60, categoryId: 'dining', note: 'Fake Diner', ts: at(9, 16) },
  { id: 'c', amount: 40, categoryId: 'groceries', note: 'Fake Grocer', ts: at(8, 20) },
  { id: 'pay', amount: 3000, categoryId: 'income', note: 'Fake Payroll', ts: at(9, 1), isDeposit: true },
  { id: 'move', amount: 500, categoryId: 'other', note: 'Fake transfer', ts: at(9, 10), isTransfer: true }
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  await page.clock.setFixedTime(new Date(2026, 9, 16, 15));
  await page.addInitScript((rows) => localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(rows)), entries);
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.waitForFunction(() => /On pace for/.test(document.getElementById('dailySubtitle').textContent));

  // $160 spent over 16 of 31 days. With the paycheck and transfer it would be $7,091.25.
  const pace = await page.textContent('#dailySubtitle');
  assert.ok(/\$310\.00 by month end/.test(pace), 'Daily pace: ' + pace);

  await page.click('[data-tab="report"]');
  const yearly = await page.textContent('#yearlySummary');
  assert.ok(yearly.includes('Year total$200.00'), 'Year total: ' + yearly);
  assert.ok(yearly.includes('Monthly average$100.00'), 'Monthly average: ' + yearly);
  assert.ok(yearly.includes('Oct ($160.00)'), 'Highest month: ' + yearly);
  console.log('spending-totals-test: PASS');
} finally {
  await browser.close();
  server.close();
}
