/**
 * Import review lists skipped rows with the reason, and never saves them.
 * Run: node scripts/import-skipped-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8988;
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

const csv = `Transaction Date,Post Date,Description,Category,Type,Amount,Status
10/05/2026,10/06/2026,FAKE GROCER,Groceries,Sale,-9.00,Posted
10/06/2026,,FAKE <b>GAS</b>,Gas,Sale,-30.00,Pending
10/04/2026,10/05/2026,FAKE NO AMOUNT,Shopping,Sale,n/a,Posted
`;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  await page.clock.setFixedTime(new Date(2026, 9, 16, 15));
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.click('[data-tab="settings"]');
  await page.locator('#importFileInput').setInputFiles({ name: 'card.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
  await page.waitForSelector('#importAccountModal.show');
  await page.click('[data-account-pick="acct-chase"]');
  await page.click('#importAccountContinueBtn');
  await page.waitForSelector('#importModal.show');
  assert.match(await page.innerText('[data-filter="all"]'), /All\s*1$/, 'All means the rows to import');
  assert.match(await page.innerText('[data-filter="skipped"]'), /Skipped\s*2$/);
  await page.click('[data-filter="skipped"]');
  const rows = await page.locator('.import-row').allInnerTexts();
  assert.strictEqual(rows.length, 2);
  assert.match(rows[0], /FAKE <b>GAS<\/b>[\s\S]*Pending \(not posted yet\)/);
  assert.match(rows[1], /FAKE NO AMOUNT[\s\S]*Missing amount/);
  assert.strictEqual(await page.locator('.import-row button').count(), 0, 'read-only');
  await page.click('#importConfirmBtn');
  await page.waitForFunction(() => !document.querySelector('#importModal.show'));
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('expenseLogger.entries.v1')).map((e) => e.amount));
  assert.deepStrictEqual(saved, [9]);
  console.log('import-skipped-test: PASS');
} finally {
  await browser.close();
  server.close();
}
