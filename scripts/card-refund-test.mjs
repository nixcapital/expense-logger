/**
 * Card refunds lower what you owe, once, and are never spending or income.
 * Run: node scripts/card-refund-test.mjs   (fake data only)
 */
import assert from 'assert';
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';

const PORT = 8987;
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

const csv = `Transaction Date,Post Date,Description,Category,Type,Amount,Memo
10/05/2026,10/06/2026,FAKE STORE,Shopping,Return,25.00,
10/05/2026,10/06/2026,FAKE GROCER,Groceries,Sale,-40.00,
`;
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.clock.setFixedTime(new Date(2026, 9, 16, 15));
  await page.addInitScript(() => {
    if (localStorage.getItem('expenseLogger.accounts.v1')) return;
    localStorage.setItem('expenseLogger.accounts.v1', JSON.stringify([
      { id: 'acct-checking', name: 'Checking', type: 'bank', color: '#20C997', currentBalance: 500, balanceAsOf: '2026-10-01' },
      { id: 'acct-chase', name: 'Chase card', type: 'credit_card', color: '#748FFC', currentBalance: 100, balanceAsOf: '2026-10-01' }
    ]));
  });
  await page.goto(`http://127.0.0.1:${PORT}/index.html`);
  const review = async () => {
    await page.click('[data-tab="settings"]');
    await page.locator('#importFileInput').setInputFiles({ name: 'card.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) });
    await page.waitForSelector('#importAccountModal.show');
    await page.click('[data-account-pick="acct-chase"]');
    await page.click('#importAccountContinueBtn');
    await page.waitForSelector('#importModal.show');
  };
  const entries = () => page.evaluate(() => JSON.parse(localStorage.getItem('expenseLogger.entries.v1') || '[]'));
  const refund = async () => (await entries()).find((e) => e.note.toUpperCase().includes('STORE'));

  await review();
  await page.click('[data-filter="income"]');
  assert.match(await page.innerText('[data-filter="income"]'), /Refunds\s*1/);
  const row = page.locator('.import-row');
  assert.match(await row.innerText(), /Refund[\s\S]*\+\$25\.00/);
  await page.click('#importConfirmBtn');
  await page.waitForFunction(() => !document.querySelector('#importModal.show'));
  assert.deepStrictEqual((await entries()).map((e) => [e.amount, !!e.isDeposit, e.accountId]).sort(), [[25, true, 'acct-chase'], [40, false, 'acct-chase']]);
  assert.strictEqual(await page.innerText('.settings-account-owed-amt'), '$115.00', '100 + 40 bought - 25 returned');
  await page.click('[data-tab="summary"]');
  assert.ok((await page.innerText('#donutCenterStack')).includes('$40.00'), 'the refund is not in spending');

  await review();
  assert.match(await page.innerText('#importSummary'), /^0\s+to import\s+2\s+duplicates/);
  await page.click('#importConfirmBtn');
  await page.waitForFunction(() => !document.querySelector('#importModal.show'));
  assert.strictEqual((await entries()).length, 2, 'the same file again adds nothing');

  await page.click('[data-tab="history"]');
  await page.click(`.activity-row[data-id="${(await refund()).id}"] .row-title`);
  await page.waitForSelector('#receiptModal.show');
  assert.strictEqual(await page.innerText('[data-edit-type="income"]'), 'Refund');
  await page.fill('#editNote', 'Fake store, returned');
  await page.click('#editSaveBtn');
  await page.waitForFunction(() => !document.querySelector('#receiptModal.show'));
  const saved = await refund();
  assert.ok(saved.isDeposit && saved.categoryId !== 'income' && saved.note === 'Fake store, returned');
  assert.deepStrictEqual(errors, []);
  console.log('card-refund-test: PASS');
} finally {
  await browser.close();
  server.close();
}
