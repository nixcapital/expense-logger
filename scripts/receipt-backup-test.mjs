/**
 * Receipt photos through delete, restore, undo and export (#143, #144). Fake data only.
 * Run: node scripts/receipt-backup-test.mjs   (EL_ROOT to test another checkout)
 */
import { chromium } from 'playwright';
import { createServer } from 'http';
import { readFileSync, existsSync } from 'fs';
import { join, extname, dirname, resolve } from 'path';
import { fileURLToPath } from 'url';
import assert from 'assert';

const PORT = 8979;
const ROOT = process.env.EL_ROOT || resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENTRIES = 'expenseLogger.entries.v1';
const CATS = 'expenseLogger.categories.v1';
const ACCOUNTS = 'expenseLogger.accounts.v1';
const META = 'expenseLogger.meta.v1';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };

const server = createServer((req, res) => {
  let p = req.url.split('?')[0];
  if (p === '/') p = '/index.html';
  const file = join(ROOT, p);
  if (!existsSync(file)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  res.end(readFileSync(file));
});

const cats = [
  { id: 'cat-pottery', name: 'Pottery', emoji: '🏺', color: '#4dabf7' },
  { id: 'other', name: 'Other', emoji: '📦', color: '#878e96' }
];
const entry = { id: 'e1', amount: 10, categoryId: 'cat-pottery', note: 'Fake clay', ts: new Date(2026, 9, 5, 12).getTime() };
const accounts = [
  { id: 'acct-checking', name: 'Checking', type: 'bank', color: '#20C997' },
  { id: 'acct-chase', name: 'Chase card', type: 'credit_card', color: '#748FFC' }
];

async function run() {
  await new Promise((r) => server.listen(PORT, r));
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 428, height: 926 }, serviceWorkers: 'block' });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(String(e)));
  const raw = (key) => page.evaluate((k) => localStorage.getItem(k), key);
  const toastText = () => page.evaluate(() => document.getElementById('toast').textContent);
  async function fresh(seed) {
    await page.goto(`http://127.0.0.1:${PORT}/index.html`, { waitUntil: 'load' });
    await page.evaluate((s) => {
      localStorage.clear();
      Object.keys(s).forEach((k) => localStorage.setItem(k, typeof s[k] === 'string' ? s[k] : JSON.stringify(s[k])));
    }, seed);
    await page.reload({ waitUntil: 'load' });
    await page.waitForFunction(() => window.ExpenseLoggerTest);
  }
  const setPhotos = (ids) => page.evaluate(async (list) => {
    const db = await new Promise((r) => { const q = indexedDB.open('expenseLogger', 1); q.onsuccess = () => r(q.result); });
    await new Promise((r) => {
      const tx = db.transaction('receipts', 'readwrite');
      tx.objectStore('receipts').clear();
      list.forEach((id) => tx.objectStore('receipts').put({ id: 'receipt:' + id, dataURL: 'data:image/png;base64,' + id, ts: 1 }));
      tx.oncomplete = r;
    });
    db.close();
  }, ids);
  const photos = () => page.evaluate(async () => {
    const db = await new Promise((r) => { const q = indexedDB.open('expenseLogger', 1); q.onsuccess = () => r(q.result); });
    const keys = await new Promise((r) => { const q = db.transaction('receipts').objectStore('receipts').getAllKeys(); q.onsuccess = () => r(q.result); });
    db.close();
    return keys.map((k) => k.slice(8));
  });
  async function deleteFromEditor(id) {
    await page.evaluate((i) => window.ExpenseLoggerTest.openEntryEditor(i), id);
    await page.evaluate(() => document.getElementById('editDeleteBtn').click());
    const confirm = page.locator('#destructiveConfirmConfirmBtn');
    if (await confirm.isVisible()) await confirm.click();
    await page.waitForFunction((i) => !window.ExpenseLoggerTest.getState().entries.some((e) => e.id === i), id, { timeout: 5000 });
  }
  /** Saves what the app hands to the share sheet; `outcome` is 'ok' or a DOMException name. */
  const fakeShare = (outcome) => page.evaluate((o) => {
    window.shared = [];
    window.downloads = 0;
    HTMLAnchorElement.prototype.click = function () { window.downloads++; };
    navigator.canShare = () => true;
    navigator.share = async (d) => {
      window.shared.push(JSON.parse(await d.files[0].text()));
      if (o !== 'ok') throw new DOMException('x', o);
    };
  }, outcome);
  const lastShared = async () => {
    await page.waitForFunction(() => window.shared.length > 0);
    return page.evaluate(() => window.shared[window.shared.length - 1]);
  };
  const failures = [];
  async function check(name, fn) {
    try { await fn(); console.log('ok   ' + name); }
    catch (e) { failures.push(name); console.log('FAIL ' + name + '\n     ' + String(e.message).split('\n')[0]); }
  }

  const second = { ...entry, id: 'e2', note: 'Fake glaze', hasReceipt: true };
  const seed = { [CATS]: cats, [ENTRIES]: [{ ...entry, hasReceipt: true }, second], [ACCOUNTS]: accounts };

  await check('Undo after a delete keeps the photo', async () => {
    await fresh(seed);
    await setPhotos(['e1', 'e2']);
    await deleteFromEditor('e1');
    assert.deepStrictEqual(await photos(), ['e1', 'e2'], 'still there while Undo shows');
    await page.evaluate(() => document.getElementById('undoBtn').click());
    await page.waitForTimeout(200);
    assert.deepStrictEqual(await photos(), ['e1', 'e2']);
    assert.strictEqual(JSON.parse(await raw(ENTRIES)).length, 2);
  });

  await check('a finished delete removes only its own photo', async () => {
    await fresh(seed);
    await setPhotos(['e1', 'e2']);
    await deleteFromEditor('e1');
    await deleteFromEditor('e2'); // a new delete ends the first one's Undo
    await page.waitForTimeout(200);
    assert.deepStrictEqual(await photos(), ['e2']);
  });

  await check('a delete that cannot be saved keeps the expense and photo', async () => {
    await fresh(seed);
    await setPhotos(['e1', 'e2']);
    await page.evaluate((k) => {
      const real = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, v) {
        if (key === k) throw new DOMException('full', 'QuotaExceededError');
        return real.call(this, key, v);
      };
    }, ENTRIES);
    await page.evaluate(() => window.ExpenseLoggerTest.openEntryEditor('e1'));
    await page.evaluate(() => document.getElementById('editDeleteBtn').click());
    const confirm = page.locator('#destructiveConfirmConfirmBtn');
    if (await confirm.isVisible()) await confirm.click();
    await page.waitForFunction(() => /not saved/i.test(document.getElementById('toast').textContent), null, { timeout: 5000 });
    assert.strictEqual(await page.evaluate(() => window.ExpenseLoggerTest.getState().entries.length), 2);
    assert.deepStrictEqual(await photos(), ['e1', 'e2']);
  });

  await check('Export JSON leaves out photos of expenses that are gone', async () => {
    await fresh(seed);
    await setPhotos(['e1', 'gone']);
    await fakeShare('ok');
    await page.evaluate(() => document.getElementById('exportJsonBtn').click());
    assert.deepStrictEqual(Object.keys((await lastShared()).receipts), ['e1']);
  });

  await check('an interrupted Undo of a restore keeps every photo', async () => {
    await fresh(seed);
    await setPhotos(['e1', 'e2']);
    await page.evaluate((d) => window.ExpenseLoggerBackup.commitBackupRestore(d), {
      backupFormat: 2, storage: { [ENTRIES]: JSON.stringify([entry]), [CATS]: JSON.stringify(cats) }
    });
    await page.evaluate(() => {
      const real = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (rec) {
        const q = real.call(this, rec);
        if (rec.id === 'receipt:e2') this.transaction.abort();
        return q;
      };
      document.getElementById('undoBtn').click();
    });
    await page.waitForTimeout(400);
    assert.deepStrictEqual(await photos(), ['e1', 'e2']);
    assert.strictEqual(JSON.parse(await raw(ENTRIES)).length, 2, 'ledger is back');
  });

  const tapBackup = () => page.evaluate(() => document.getElementById('backupDataBtn').click());
  const lastBackup = async () => JSON.parse((await raw(META)) || '{}').lastBackupAt;
  const restore = (doc) => page.evaluate((d) => window.ExpenseLoggerBackup.commitBackupRestore(d), doc);

  await check('a full backup restores the ledger and photos on another phone', async () => {
    await fresh(seed);
    await setPhotos(['e1', 'e2', 'gone']);
    await fakeShare('ok');
    await tapBackup();
    const doc = await lastShared();
    assert.strictEqual(doc.backupFormat, 3);
    assert.deepStrictEqual(Object.keys(doc.receipts), ['e1', 'e2']);
    assert.ok(!Object.keys(doc.storage).some((k) => /sync\.v1|household/i.test(k)), 'no pairing or household keys');
    await page.waitForFunction((k) => /lastBackupAt/.test(localStorage.getItem(k) || ''), META);

    await fresh({ [CATS]: cats, [ENTRIES]: [], [ACCOUNTS]: accounts });
    await setPhotos([]);
    // Picked through "Import expenses from JSON": still opens the restore sheet.
    await page.locator('#jsonFileInput').setInputFiles({ name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(doc)) });
    await page.waitForSelector('#backupRestoreModal.show');
    assert.match(await page.textContent('#backupRestoreModal'), /Receipt photos\s*2/);
    await page.evaluate(() => document.getElementById('backupRestoreConfirmBtn').click());
    await page.waitForFunction(() => window.ExpenseLoggerTest.getState().entries.length === 2);
    assert.deepStrictEqual(await photos(), ['e1', 'e2']);
    await page.evaluate(() => document.getElementById('undoBtn').click());
    await page.waitForTimeout(300);
    assert.deepStrictEqual(await photos(), [], 'undo takes the photos back out');
    assert.strictEqual(JSON.parse(await raw(ENTRIES)).length, 0);
  });

  await check('closing the share sheet is not a backup', async () => {
    await fresh(seed);
    await fakeShare('AbortError');
    await tapBackup();
    await lastShared();
    await page.waitForTimeout(200);
    assert.strictEqual(await lastBackup(), undefined);
    assert.strictEqual(await page.evaluate(() => window.downloads), 0, 'no surprise download');
  });

  await check('a share that fails downloads the file instead', async () => {
    await fresh(seed);
    await fakeShare('NotAllowedError');
    await tapBackup();
    await page.waitForFunction(() => window.downloads === 1);
    await page.waitForFunction((k) => /lastBackupAt/.test(localStorage.getItem(k) || ''), META);
  });

  await check('if the photos cannot be stored, the restore changes nothing', async () => {
    await fresh(seed);
    await setPhotos(['e1']);
    const before = await raw(ENTRIES);
    await page.evaluate(() => {
      const real = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (rec) { const q = real.call(this, rec); this.transaction.abort(); return q; };
    });
    const ok = await restore({ backupFormat: 3, receipts: { n1: 'data:image/png;base64,n1' },
      storage: { [ENTRIES]: JSON.stringify([{ ...entry, id: 'n1' }]), [CATS]: JSON.stringify(cats) } });
    assert.strictEqual(ok, false);
    assert.strictEqual(await raw(ENTRIES), before);
    assert.deepStrictEqual(await photos(), ['e1']);
    assert.match(await toastText(), /Restore failed/);
  });

  await check('the household copy has no photos', async () => {
    const d = await page.evaluate(() => window.ExpenseLoggerBackup.buildBackupDocument());
    assert.strictEqual(d.backupFormat, 2);
    assert.strictEqual(d.receipts, undefined);
  });

  assert.deepStrictEqual(pageErrors, [], 'no page errors');
  await browser.close();
  server.close();
  if (failures.length) { console.error(`receipt-backup-test: ${failures.length} failed`); process.exit(1); }
  console.log('receipt-backup-test: PASS');
}

run().catch((e) => { console.error(e); process.exit(1); });
