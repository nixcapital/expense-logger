/**
 * Activity search: note, category, bank text, account and amount.
 * Run: node scripts/activity-search-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8985;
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

const at = (d) => new Date(2026, 9, d, 12).getTime();
const entries = [
  { id: 'a', amount: 12.5, categoryId: 'groceries', note: 'ACME', bankText: 'ACME PAYROLL 998877', accountId: 'acct-checking', ts: at(5) },
  { id: 'b', amount: 1250, categoryId: 'bills', note: 'Fake Rent', accountId: 'acct-chase', ts: at(6) },
  { id: 'c', amount: 77.25, categoryId: 'other', note: 'Move', isTransfer: true, accountId: 'acct-checking', ts: at(7) }
];
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  await page.clock.install({ time: new Date(2026, 9, 16, 15) });
  await page.addInitScript((rows) => localStorage.setItem('expenseLogger.entries.v1', JSON.stringify(rows)), entries);
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.click('[data-tab="history"]');
  const search = async (q) => {
    await page.fill('#searchInput', q);
    await page.clock.runFor(1000);
    return page.evaluate(() => {
      const text = document.getElementById('tab-history').innerText;
      return ['ACME', 'Fake Rent', 'Move'].filter((n) => text.includes(n)).join();
    });
  };
  const cases = {
    998877: 'ACME', acme: 'ACME', 'chase card': 'Fake Rent', '12.50': 'ACME', '$12.5': 'ACME', 12: 'ACME',
    '1,250': 'Fake Rent', '$1,250.00': 'Fake Rent', 25: '', zzz: '', '77.25': 'Move'
  };
  for (const [q, want] of Object.entries(cases)) assert.strictEqual(await search(q), want, 'search ' + q);
  await search('77.25');
  assert.strictEqual(await page.innerText('#activitySummaryTotal'), '$0.00', 'a transfer is found but not totalled');
  console.log('activity-search-test: PASS');
} finally {
  await browser.close();
  server.close();
}
