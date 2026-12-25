/**
 * Renaming an account changes its name only.
 * Run: node scripts/rename-account-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8986;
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
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.addInitScript(() => {
    if (localStorage.getItem('expenseLogger.accounts.v1')) return;
    const ts = Date.now() - 86400000;
    localStorage.setItem('expenseLogger.accounts.v1', JSON.stringify([
      { id: 'acct-checking', name: 'Checking', type: 'bank', color: '#20C997', currentBalance: 1234.56, balanceAsOf: '2026-01-05' },
      { id: 'acct-chase', name: 'Chase card', type: 'credit_card', color: '#748FFC', currentBalance: 300, balanceAsOf: '2026-01-05' }
    ]));
    localStorage.setItem('expenseLogger.entries.v1', JSON.stringify([
      { id: 'p1', amount: 200, categoryId: 'other', note: 'Fake payment', isTransfer: true, accountId: 'acct-checking', ts },
      { id: 'p2', amount: 200, categoryId: 'other', note: 'Fake payment', isTransfer: true, accountId: 'acct-chase', ts }
    ]));
    localStorage.setItem('expenseLogger.transferPairs.v1', JSON.stringify([{ id: 'pair1', entryIds: ['p1', 'p2'] }]));
  });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  await page.click('[data-tab="settings"]');
  const stored = (key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), 'expenseLogger.' + key);
  const pairs = await stored('transferPairs.v1');
  const before = await stored('accounts.v1');
  const owed = await page.innerText('.settings-account-owed-amt');

  await page.click('[data-open-chase-card]');
  const name = page.locator('#chaseCardSheet .account-name-field input');
  await name.fill('  <b>Freedom</b> ');
  await name.press('Enter');
  assert.strictEqual(await page.innerText('#chaseCardSheetTitle'), '<b>Freedom</b>', 'shown as text');
  await name.fill('Freedom');
  await name.press('Enter');
  await name.fill('   ');
  await name.press('Enter');
  assert.strictEqual(await name.inputValue(), 'Freedom', 'an empty name is rejected');
  await page.click('#chaseCardSheetClose');

  await page.click('[data-balance-acct="acct-checking"]');
  const bank = page.locator('#balanceSheetName input');
  await bank.scrollIntoViewIfNeeded();
  await bank.fill('Joint');
  await bank.press('Enter');
  assert.ok((await page.innerText('#balanceSheetAccount')).startsWith('Joint'));
  await page.click('#balanceSheetClose');

  assert.deepStrictEqual(await page.locator('#settingsAccountsList .settings-account-name').allInnerTexts(), ['Joint', 'Freedom']);
  assert.strictEqual(await page.innerText('.settings-account-owed-amt'), owed, 'balance owed is the same');
  const want = [{ ...before[0], name: 'Joint' }, { ...before[1], name: 'Freedom' }];
  assert.deepStrictEqual(await stored('accounts.v1'), want, 'only the names changed');
  assert.deepStrictEqual(await stored('transferPairs.v1'), pairs, 'the transfer is still paired');
  await page.reload();
  await page.click('[data-tab="settings"]');
  assert.deepStrictEqual(await page.locator('#settingsAccountsList .settings-account-name').allInnerTexts(), ['Joint', 'Freedom']);
  assert.deepStrictEqual(errors, []);
  console.log('rename-account-test: PASS');
} finally {
  await browser.close();
  server.close();
}
