/* ============================================================
   Expense Logger — app logic
   No libraries, no modules, ES5-friendly where it matters.
   ============================================================ */
(function () {
  'use strict';

  // ---------- Splash dismiss (visual layer only until boot completes) ----------
  function splashEl() {
    try { return document.getElementById('splashScreen'); } catch (e) { return null; }
  }
  function hideSplashVisualOnly() {
    try {
      var splash = splashEl();
      if (!splash || splash.classList.contains('hide')) return;
      splash.style.pointerEvents = 'none';
      splash.classList.add('hide');
      setTimeout(function () {
        try { splash.style.display = 'none'; } catch (e2) {}
      }, 350);
    } catch (e) {}
  }
  function markBootCompleted() {
    window.__elBootCompleted = true;
    if (typeof window.__elFlushPendingSkipWaiting === 'function') {
      window.__elFlushPendingSkipWaiting();
    }
  }
  function armSplashDismissTimers() {
    if (window.__elSplashDismissArmed) return;
    window.__elSplashDismissArmed = true;
    setTimeout(hideSplashVisualOnly, 450);
    setTimeout(hideSplashVisualOnly, 1800);
    setTimeout(hideSplashVisualOnly, 4500);
  }
  armSplashDismissTimers();
  window.__elHideSplashVisualOnly = hideSplashVisualOnly;

  // ---------- Storage keys (DO NOT RENAME) ----------
  var STORAGE_KEY   = 'expenseLogger.entries.v1';
  var CATS_KEY      = 'expenseLogger.categories.v1';
  var BUDGETS_KEY   = 'expenseLogger.budgets.v1';
  var RECURRING_KEY = 'expenseLogger.recurring.v1';
  var UI_KEY        = 'expenseLogger.ui.v1';
  var PIN_KEY       = 'expenseLogger.pin.v1';
  var IMPORT_RULES_KEY    = 'expenseLogger.importRules.v1';
  var IMPORT_SETTINGS_KEY = 'expenseLogger.importSettings.v1';
  var META_KEY            = 'expenseLogger.meta.v1';
  var ACCOUNTS_KEY        = 'expenseLogger.accounts.v1';
  var TRANSFER_PAIRS_KEY  = 'expenseLogger.transferPairs.v1';
  var TRANSFER_UNLINK_KEY = 'expenseLogger.transferUnlink.v1';
  var IMPORT_ACCOUNT_PREFS_KEY = 'expenseLogger.importAccountPrefs.v1';
  var TRANSFER_PATTERNS_KEY = 'expenseLogger.transferPatterns.v1';
  var FORECAST_OVERRIDES_KEY = 'expenseLogger.forecastOverrides.v1';
  var FORECAST_ONEOFFS_KEY = 'expenseLogger.forecastCountedOneOffs.v1';
  // Device token for the bank sync Worker. Device-only: never in a backup or export, and a
  // restore or undo leaves it in place (pair again only after Disconnect; Clear All Data keeps it too).
  var SYNC_KEY = 'expenseLogger.sync.v1';
  var SYNC_CUTOVER_KEY = 'expenseLogger.syncCutover.v1'; // { accountId: 'YYYY-MM-DD' }; bank rows before it are dropped
  // Household mirror (plan #66): config and passphrase stay on-device only — never in backups or snapshots.
  var HOUSEHOLD_KEY = 'expenseLogger.household.v1';
  var HOUSEHOLD_PASS_KEY = 'expenseLogger.householdPass.v1';
  var APP_VERSION = '2.27.0';
  var BACKUP_FORMAT = 2;
  var BACKUP_FORMAT_LEGACY = 1;
  var BACKUP_FORMAT_FULL = 3; // format 2 plus receipt photos
  var DEFAULT_ACCOUNT_CHECKING = 'acct-checking';
  var DEFAULT_ACCOUNT_CHASE = 'acct-chase';
  var MS_DAY = 86400000;
  var BACKUP_NUDGE_AFTER_DAYS = 30;
  var BACKUP_NUDGE_MIN_ENTRIES = 50;
  var BACKUP_NUDGE_HIDE_DAYS = 14;
  var EI = window.ExpenseIcons;

  function loadHouseholdConfigRaw() {
    try {
      var h = JSON.parse(localStorage.getItem(HOUSEHOLD_KEY) || 'null');
      if (h && typeof h === 'object') return h;
    } catch (e) {}
    return null;
  }

  function isViewMode() {
    var h = loadHouseholdConfigRaw();
    return !!(h && h.role === 'viewer');
  }

  var viewModeNativeSetItem = null;
  var viewModeNativeRemoveItem = null;
  var VIEWER_LAST_SNAP_KEY = 'el.viewerLastSnapshotId.v1';

  (function installViewModeWriteBlock() {
    if (!isViewMode()) return;
    viewModeNativeSetItem = Storage.prototype.setItem;
    viewModeNativeRemoveItem = Storage.prototype.removeItem;
    Storage.prototype.setItem = function (k, v) {
      if (typeof k === 'string' && k.indexOf('expenseLogger.') === 0) return;
      return viewModeNativeSetItem.call(this, k, v);
    };
    Storage.prototype.removeItem = function (k) {
      if (typeof k === 'string' && k.indexOf('expenseLogger.') === 0) return;
      return viewModeNativeRemoveItem.call(this, k);
    };
  })();

  function ledgerStorageSetItem(key, val) {
    if (viewModeNativeSetItem && typeof key === 'string' && key.indexOf('expenseLogger.') === 0) {
      return viewModeNativeSetItem.call(localStorage, key, val);
    }
    return localStorage.setItem(key, val);
  }

  function ledgerStorageRemoveItem(key) {
    if (viewModeNativeRemoveItem && typeof key === 'string' && key.indexOf('expenseLogger.') === 0) {
      return viewModeNativeRemoveItem.call(localStorage, key);
    }
    return localStorage.removeItem(key);
  }

  function markHouseholdDirty() {
    if (isViewMode()) return;
    try {
      var h = loadHouseholdConfigRaw() || {};
      if (h.role !== 'writer') return;
      h.dirty = true;
      h.rev = (h.rev || 0) + 1; // lets an upload see that the ledger changed while it ran
      localStorage.setItem(HOUSEHOLD_KEY, JSON.stringify(h));
    } catch (e) {}
  }

  function setLedgerItem(key, value) {
    var json = typeof value === 'string' ? value : JSON.stringify(value);
    if (localStorage.getItem(key) === json) return;
    localStorage.setItem(key, json);
    markHouseholdDirty();
  }

  function iconBadge(cat, size) {
    return EI ? EI.badgeHTML(cat, { size: size || 'md' }) : '';
  }
  function uiIcon(id, size) {
    return EI ? EI.uiIconHTML(id, { size: size || 'md' }) : '';
  }
  function escHtml(s) {
    if (EI) return EI.escHtml(s);
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function safeColor(c, fallback) {
    if (EI && EI.safeColor) return EI.safeColor(c, fallback);
    return (typeof c === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(c)) ? c : (fallback || '#adb5bd');
  }
  var lastSavedEntryId = null;
  function playCatIcon(node) {
    if (EI && EI.playIconAnimation) EI.playIconAnimation(node);
  }
  function refreshIconObservers(root) {
    if (EI && EI.scanBadgesForReveal) EI.scanBadgesForReveal(root || document);
  }

  // ---------- IndexedDB for receipts ----------
  var DB_NAME = 'expenseLogger';
  var DB_VERSION = 1;
  var STORE = 'receipts';
  var _dbPromise = null;

  function openDB() {
    if (_dbPromise) return _dbPromise;
    _dbPromise = new Promise(function (resolve, reject) {
      if (!('indexedDB' in window)) { reject(new Error('no-idb')); return; }
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) {
          db.createObjectStore(STORE, { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
    return _dbPromise;
  }

  function idbPut(record) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(record);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function idbGet(id) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readonly');
        var r = tx.objectStore(STORE).get(id);
        r.onsuccess = function () { resolve(r.result || null); };
        r.onerror = function () { reject(r.error); };
      });
    });
  }
  function idbDelete(id) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).delete(id);
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }
  function idbAll() {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readonly');
        var r = tx.objectStore(STORE).getAll();
        r.onsuccess = function () { resolve(r.result || []); };
        r.onerror = function () { reject(r.error); };
      });
    });
  }
  function isDataURL(v) {
    return typeof v === 'string' && v.indexOf('data:') === 0;
  }
  // Swap every stored photo in one transaction: all of it happens, or none.
  function idbReplaceAll(records) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.oncomplete = function () { resolve(); };
        tx.onerror = tx.onabort = function () { reject(tx.error); };
        var store = tx.objectStore(STORE);
        store.clear();
        records.forEach(function (rec) { if (rec && rec.id) store.put(rec); });
      });
    });
  }
  function idbClear() {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).clear();
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  // ---------- Defaults ----------
  var DEFAULT_CATEGORIES = [
    { id: 'groceries', name: 'Groceries', emoji: '🛒', icon: 'shopping-cart', color: '#4dabf7' },
    { id: 'dining',    name: 'Dining',    emoji: '🍽️', icon: 'utensils', color: '#ff922b' },
    { id: 'gas',       name: 'Gas',       emoji: '⛽', icon: 'fuel', color: '#51cf66' },
    { id: 'bills',     name: 'Bills',     emoji: '📄', icon: 'receipt', color: '#cc5de8' },
    { id: 'fun',       name: 'Fun',       emoji: '🎉', icon: 'ticket', color: '#f783ac' },
    { id: 'other',     name: 'Other',     emoji: '📦', icon: 'boxes', color: '#878e96' },
    { id: 'income',    name: 'Income',    emoji: '💵', icon: 'circle-dot', color: '#34C77B' }
  ];

  var INCOME_CATEGORY_ID = 'income';

  // ---------- State ----------
  var entries = [];
  var categories = [];
  var budgets = {};
  var recurringItems = [];
  var selectedCat = null;
  var currentTab = 'summary';
  var tabBeforeAdd = 'summary';
  var addEntryDate = null;
  var pendingDelete = null;
  var pendingRestoreUndo = null;
  var pendingBackupRestore = null;
  var undoTimer = null;
  var storagePersistStatus = 'unknown';
  var editingCategoryId = null;
  var selectedIconId = 'boxes';
  var selectedColor = '#adb5bd';
  var pendingReceiptBlob = null; // { id, blob } not yet attached
  var editingEntryId = null;     // id of entry being edited (modal)
  var importRules = [];
  var importSettings = { countCardPayments: false };
  var pendingImport = null;      // { batchId, rows, fileName, accountId, layout, balanceOffer?, useBalanceOffer? }
  var pendingImportAccount = null; // pre-review: { batchId, rows, fileName, layout, rowCount, balanceOffer? }
  var importReviewFilter = 'review';
  var importReviewExpandedIdx = null;
  var importCatShowAllIdx = null;
  var importApplyPrompt = null;
  var pendingBulkRecategorize = null;
  var editSelectedCatId = null;
  var editEntryTypeMode = 'expense';
  var editEntrySnapshot = null;
  var forecastEditScope = 'once';
  var forecastEditDetected = null;
  var accounts = [];
  var transferPairs = [];
  var transferUnlinkKeys = [];
  var importAccountPrefs = {};
  var selectedAddAccountId = '';
  var newAccountType = 'bank';
  var importAccountPickId = null;
  var viewingTransferPairId = null;
  var transferPatterns = [];
  var forecastChartDays = 30;
  var lastForecastSim = null;
  var lastForecastBreakdown = null;
  var lastForecastHeadline = null;
  var forecastScreenOpen = false;
  var balanceSheetAccountId = null;
  var chaseBalanceDraftInitial = null;
  var viewingOtherTransferEntryId = null;
  var forecastOverrides = {};
  var forecastCountedOneOffs = {};
  var lastForecastSchedules = [];
  var editingForecastItemKey = null;
  var editingForecastItemMeta = null;
  var editingForecastOccurrenceTs = null;
  var FC = window.ExpenseForecast;

  // ---------- DOM ----------
  var $ = function (id) { return document.getElementById(id); };

  var $app = $('app');

  var $amount = $('amount');
  var $note = $('note');
  var $recurring = $('recurring');
  var $cats = $('cats');
  var $saveBtn = $('saveBtn');
  var $receiptBtn = $('receiptBtn');
  var $receiptInput = $('receiptInput');
  var $receiptPreview = $('receiptPreview');
  var $receiptClearBtn = $('receiptClearBtn');

  var $totalVal = $('totalVal');
  var $entriesCt = $('entriesCount');
  var $entriesEl = $('entries');
  var $recentEl = $('recentEntries');
  var $donutChart = $('donutChart');
  var $donutCenterLabel = $('donutCenterLabel');
  var $donutCenterValue = $('donutCenterValue');
  var $donutCenterSub = $('donutCenterSub');
  var $legendEl = $('legend');
  var $dailyChart = $('dailyChart');
  var $dailySubtitle = $('dailySubtitle');
  var $dailyLegend = $('dailyLegend');
  var $exportBtn = $('exportBtn');
  var $toast = $('toast');
  var $undoToast = $('undoToast');
  var $undoText = $('undoText');
  var $undoBtn = $('undoBtn');

  var $budgetEditList = $('budgetEditList');
  var $categoryList = $('categoryList');
  var $recurringList = $('recurringList');
  var $yearlySummary = $('yearlySummary');
  var $yearSelect = $('yearSelect');
  var $summaryMonth = $('summaryMonth');

  var $reportMonth = $('reportMonth');
  var $reportBody = $('reportBody');
  var $reportExportPdfBtn = $('reportExportPdfBtn');

  var $searchInput = $('searchInput');
  var $filterCategory = $('filterCategory');
  var $filterType = $('filterType');
  var $filterSort = $('filterSort');
  var $activityFilterBtn = $('activityFilterBtn');
  var $activityFilterModal = $('activityFilterModal');
  var $activityFilterDoneBtn = $('activityFilterDoneBtn');
  var $activitySummaryRange = $('activitySummaryRange');
  var $activitySummaryTotal = $('activitySummaryTotal');
  var $activitySummaryCount = $('activitySummaryCount');
  var $activityAccountSegments = $('activityAccountSegments');
  var $importAccountModal = $('importAccountModal');
  var $importAccountList = $('importAccountList');
  var $importAccountFileMeta = $('importAccountFileMeta');
  var $importAccountHint = $('importAccountHint');
  var $importAccountContinueBtn = $('importAccountContinueBtn');
  var $addAccountModal = $('addAccountModal');
  var $newAccountName = $('newAccountName');
  var $addAccountCancelBtn = $('addAccountCancelBtn');
  var $addAccountSaveBtn = $('addAccountSaveBtn');
  var $addAccountRow = $('addAccountRow');
  var $addAccountPreview = $('addAccountPreview');
  var $addAccountRowIcon = $('addAccountRowIcon');
  var $addAccountSelect = $('addAccountSelect');
  var $editAccount = $('editAccount');
  var $transferDetailView = $('transferDetailView');
  var $transferDetailBody = $('transferDetailBody');
  var $transferDetailBackBtn = $('transferDetailBackBtn');

  var ACTIVITY_RANGE_IDS = ['this-month', 'last-month', '3-months', 'year', 'all'];

  var $tabBar = $('tabBar');
  var $budgetModal = $('budgetModal');
  var $catModal = $('catModal');
  var $catModalTitle = $('catModalTitle');
  var $catNameInput = $('catNameInput');
  var $catNamePreview = $('catNamePreview');
  var $catNameCount = $('catNameCount');
  var $iconPicker = $('iconPicker');
  var $colorSwatches = $('colorSwatches');

  var $receiptModal = $('receiptModal');
  var $receiptModalImg = $('receiptModalImg');
  var $receiptModalClose = $('receiptModalClose');
  var $receiptModalDelete = $('receiptModalDelete');
  var $editAmount = $('editAmount');
  var $editCategory = $('editCategory');
  var $editDate = $('editDate');
  var $editNote = $('editNote');
  var $editSaveBtn = $('editSaveBtn');
  var $editDeleteBtn = $('editDeleteBtn');


  var $versionLine = $('versionLine');
  var $agentBriefPreview = $('agentBriefPreview');
  var $agentBriefL0 = $('agentBriefL0');
  var $agentBriefL1 = $('agentBriefL1');
  var $agentBriefCopyBtn = $('agentBriefCopyBtn');
  var $agentBriefSaveBtn = $('agentBriefSaveBtn');
  var $storageStatusLine = $('storageStatusLine');
  var $lastBackupLine = $('lastBackupLine');
  var $backupReminderLine = $('backupReminderLine');
  var $homeBackupNudge = $('homeBackupNudge');
  var $backupRestoreModal = $('backupRestoreModal');
  var $backupRestoreSummary = $('backupRestoreSummary');
  var $backupRestoreCancelBtn = $('backupRestoreCancelBtn');
  var $backupRestoreConfirmBtn = $('backupRestoreConfirmBtn');
  var $importFileInput = $('importFileInput');
  var $importModal = $('importModal');
  var $importReviewDiscardScrim = $('importReviewDiscardScrim');
  var $importDiscardKeepBtn = $('importDiscardKeepBtn');
  var $importDiscardConfirmBtn = $('importDiscardConfirmBtn');
  var $importSummary = $('importSummary');
  var $importReviewToolbar = $('importReviewToolbar');
  var $importRowList = $('importRowList');
  var $editCategoryGrid = $('editCategoryGrid');
  var $editCategoryMeta = $('editCategoryMeta');
  var $editSheetTitle = $('editSheetTitle');
  var $editTransferInfo = $('editTransferInfo');
  var $editRememberRow = $('editRememberRow');
  var $editRememberSub = $('editRememberSub');
  var $editRememberImports = $('editRememberImports');
  var $importConfirmBtn = $('importConfirmBtn');
  var $importCancelBtn = $('importCancelBtn');
  var $importRulesList = $('importRulesList');

  var $splashScreen = $('splashScreen');
  var $addSheet = $('addSheet');
  var $addCancelBtn = $('addCancelBtn');
  var $addDate = $('addDate');
  var $addDatePreview = $('addDatePreview');
  var $addNoteRow = $('addNoteRow');
  var $addNotePreview = $('addNotePreview');
  var $addDateRow = $('addDateRow');
  var $heroBudgetWrap = $('heroBudgetWrap');
  var $heroBudgetFill = $('heroBudgetFill');
  var $heroBudgetMeta = $('heroBudgetMeta');
  var $heroBudgetPace = $('heroBudgetPace');
  var $summaryMonthPillLabel = $('summaryMonthPillLabel');
  var $reportMonthPillLabel = $('reportMonthPillLabel');
  var $homeRecapCard = $('homeRecapCard');
  var $homeRecapText = $('homeRecapText');
  var $wrappedModal = $('wrappedModal');
  var $wrappedStories = $('wrappedStories');
  var $wrappedCloseBtn = $('wrappedCloseBtn');
  var $wrappedSlides = $('wrappedSlides');
  var $wrappedProgress = $('wrappedProgress');
  var $wrappedTopTitle = $('wrappedTopTitle');
  var EW = window.ExpenseWrapped;
  var $openWrappedBtn = $('openWrappedBtn');

  // ---------- Utilities ----------
  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
  // Raw 2-decimal string (for math / CSV)
  function fmtMoney(n) {
    return (Math.round(n * 100) / 100).toFixed(2);
  }
  // Display with thousands separators + $
  var _usdFmt = null;
  function fmtMoneyDisplay(n) {
    if (n == null || isNaN(n)) n = 0;
    try {
      if (!_usdFmt) {
        _usdFmt = new Intl.NumberFormat('en-US', {
          style: 'currency', currency: 'USD',
          minimumFractionDigits: 2, maximumFractionDigits: 2
        });
      }
      return _usdFmt.format(n);
    } catch (e) {
      return '$' + fmtMoney(n);
    }
  }
  function fmtMoneySigned(n) {
    if (n == null || isNaN(n)) return fmtMoneyDisplay(0);
    if (n < 0) return '\u2212' + fmtMoneyDisplay(Math.abs(n));
    if (n > 0) return '+' + fmtMoneyDisplay(n);
    return fmtMoneyDisplay(0);
  }
  function pad2(n) { return n < 10 ? '0' + n : '' + n; }
  function localDateStamp() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function daysInMonth(y, m) { return new Date(y, m + 1, 0).getDate(); }
  function monthName(d) { return d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }); }
  function monthShort(d) { return d.toLocaleDateString(undefined, { month: 'short' }); }
  function isSameMonth(ts, y, m) {
    var d = new Date(ts);
    return d.getFullYear() === y && d.getMonth() === m;
  }
  function csvField(s) {
    s = String(s == null ? '' : s);
    // Text cells only. A leading = + - @ tab or CR is a formula in Excel. Amount never comes through here.
    if (s && '=+-@\t\r'.indexOf(s.charAt(0)) !== -1) s = "'" + s;
    if (/[",\r\n]/.test(s) || s.charAt(0) === ' ' || s.charAt(s.length - 1) === ' ') {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }
  function getCat(id) {
    for (var i = 0; i < categories.length; i++) {
      if (categories[i].id === id) return categories[i];
    }
    return { id: id, name: id, emoji: '📦', color: '#adb5bd' };
  }
  // The screen behind an open sheet steps back (styles.css, .sheet-open), shrinking toward the
  // middle of what is on screen rather than the middle of a long page.
  function watchSheets() {
    var root = document.documentElement;
    var overlays = document.querySelectorAll('.modal-overlay');
    var stack = []; // open sheets, oldest first; only the last one is visible
    var update = function (records) {
      records.forEach(function (r) {
        var on = r.target.classList.contains('show');
        var at = stack.indexOf(r.target);
        if (on && at === -1) stack.push(r.target);
        else if (!on && at !== -1) stack.splice(at, 1);
      });
      Array.prototype.forEach.call(overlays, function (o) {
        var under = stack.indexOf(o) !== -1 && o !== stack[stack.length - 1];
        if (o.classList.contains('is-under') !== under) o.classList.toggle('is-under', under);
        o.classList.toggle('is-over', stack.length > 1 && o === stack[stack.length - 1]);
      });
      var open = stack.length > 0;
      if (open && !root.classList.contains('sheet-open')) {
        root.style.setProperty('--stage-y', (window.scrollY + window.innerHeight / 2) + 'px');
      }
      root.classList.toggle('sheet-open', open);
    };
    var observer = new MutationObserver(update);
    Array.prototype.forEach.call(overlays, function (o) { observer.observe(o, { attributes: true, attributeFilter: ['class'] }); });
    // iOS only shows :active styles once the page listens for touches.
    document.addEventListener('touchstart', function () {}, { passive: true });
  }
  watchSheets();

  /**
   * Press-and-hold for deletes: the button fills while held and drains when let go.
   * VoiceOver and other assistive taps can't hold, so for them it is two taps.
   */
  function holdToConfirm(btn, ms, onDone) {
    var label = btn.textContent.trim();
    var timer = null;
    var armedAt = 0;
    btn.classList.add('hold-btn');
    btn.style.setProperty('--hold', ms + 'ms');
    btn.innerHTML = '<span class="hold-label"></span>';
    var setLabel = function (t) { btn.firstChild.textContent = t; };
    setLabel(label);
    var stop = function () {
      clearTimeout(timer);
      timer = null;
      btn.classList.remove('is-holding');
    };
    var begin = function () {
      if (timer || btn.disabled) return;
      btn.classList.add('is-holding');
      timer = setTimeout(function () { stop(); onDone(); }, ms);
    };
    btn.addEventListener('pointerdown', function (e) { if (!e.button) begin(); });
    ['pointerup', 'pointerleave', 'pointercancel', 'blur'].forEach(function (type) { btn.addEventListener(type, stop); });
    btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    btn.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      e.preventDefault();
      if (!e.repeat) begin();
    });
    btn.addEventListener('keyup', stop);
    btn.addEventListener('click', function (e) {
      if (e.detail !== 0) return; // a finger or mouse: only holding counts
      var since = Date.now() - armedAt;
      if (since < 400) return; // a double tap is not two decisions
      if (since < 5000) { armedAt = 0; setLabel(label); onDone(); return; }
      armedAt = Date.now();
      setLabel('Tap again to confirm');
      setTimeout(function () { if (armedAt && Date.now() - armedAt >= 4900) { armedAt = 0; setLabel(label); } }, 5000);
    });
  }

  /**
   * One line of feedback. `done` draws a check: something was saved or finished.
   * A new message goes in front of the ones still showing (two at most) instead of replacing them.
   */
  function toast(msg, done) {
    var stack = $toast.parentNode;
    if ($toast.classList.contains('show') && $toast.textContent !== msg) {
      var older = $toast.cloneNode(true);
      older.removeAttribute('id');
      older.removeAttribute('role');
      older.classList.add('is-behind');
      stack.insertBefore(older, $toast);
      setTimeout(function () { older.remove(); placeOlderToasts(stack); }, 2000);
    }
    $toast.innerHTML = done ? '<svg class="m-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" pathLength="1"/></svg>' : '';
    $toast.appendChild(document.createTextNode(msg));
    placeOlderToasts(stack);
    $toast.classList.add('show');
    clearTimeout(toast._t);
    toast._t = setTimeout(function hide() {
      if (stack.matches('.has-older:hover')) { toast._t = setTimeout(hide, 1000); return; } // being read
      $toast.classList.remove('show');
    }, 2000);
  }
  function placeOlderToasts(stack) {
    var older = stack.querySelectorAll('.is-behind');
    for (var i = 0; i < older.length; i++) {
      var depth = older.length - i;
      if (depth > 2) older[i].remove();
      else older[i].style.setProperty('--depth', depth);
    }
    stack.classList.toggle('has-older', older.length > 0);
  }

  /** Points at the field that stopped a save: it shakes and stays marked until it is changed. */
  function invalid(msg, el) {
    toast(msg);
    if (!el) return;
    var field = el.closest('.amount-wrap, .add-amount-display, .edit-amount-wrap, .balance-input-wrap') || el;
    Motion.shake(field);
    el.setAttribute('aria-invalid', 'true');
    var clear = function () { el.removeAttribute('aria-invalid'); el.removeEventListener('input', clear); el.removeEventListener('click', clear); };
    el.addEventListener('input', clear);
    el.addEventListener('click', clear);
  }

  function hexToRgb(hex) {
    var h = hex.replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    return 'rgb(' + parseInt(h.slice(0,2),16) + ', ' + parseInt(h.slice(2,4),16) + ', ' + parseInt(h.slice(4,6),16) + ')';
  }
  function hexDarken(hex, amt) {
    var h = String(hex || '').replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    if (h.length !== 6) return hex;
    var r = parseInt(h.slice(0, 2), 16);
    var g = parseInt(h.slice(2, 4), 16);
    var b = parseInt(h.slice(4, 6), 16);
    if (isNaN(r) || isNaN(g) || isNaN(b)) return hex;
    return 'rgb(' + Math.round(r * (1 - amt)) + ',' + Math.round(g * (1 - amt)) + ',' + Math.round(b * (1 - amt)) + ')';
  }

  function donutSegmentColor(hex) {
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) {
      return hexDarken(hex, 0.28);
    }
    return hex;
  }

  function hexLighten(hex, amt) {
    var h = hex.replace('#', '');
    if (h.length === 3) h = h.split('').map(function (c) { return c + c; }).join('');
    var r = parseInt(h.slice(0, 2), 16);
    var g = parseInt(h.slice(2, 4), 16);
    var b = parseInt(h.slice(4, 6), 16);
    r = Math.min(255, Math.round(r + (255 - r) * amt));
    g = Math.min(255, Math.round(g + (255 - g) * amt));
    b = Math.min(255, Math.round(b + (255 - b) * amt));
    return 'rgb(' + r + ',' + g + ',' + b + ')';
  }
  function blobToDataURL(blob) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      r.onload = function () { resolve(r.result); };
      r.onerror = function () { reject(r.error); };
      r.readAsDataURL(blob);
    });
  }
  function dataURLToBlob(dataURL) {
    var parts = dataURL.split(',');
    var mime = parts[0].match(/:(.*?);/)[1];
    var bin = atob(parts[1]);
    var len = bin.length;
    var arr = new Uint8Array(len);
    for (var i = 0; i < len; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }
  // Normalize text for dedupe keys
  function normText(s) {
    return String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');
  }
  // Dedupe key: prefer id; else date+amount+cat+note
  function entryDedupeKey(e) {
    if (e && e.id) return 'id:' + e.id;
    if (!e) return '';
    var d = new Date(e.ts || 0);
    var dateStr = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    return 'k:' + dateStr + '|' + (Math.round((e.amount || 0) * 100) / 100) + '|' +
      (e.categoryId || '') + '|' + normText(e.note);
  }
  function fnv1a(str) {
    var h = 0x811c9dc5;
    var s = String(str);
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16);
  }
  function importBatchIdFromBytes(bufOrText) {
    return 'b:' + fnv1a(bufOrText);
  }
  function importRowKey(parts) {
    return 'r:' + fnv1a(parts.join('|'));
  }
  function dayKey(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function cleanImportNote(raw) {
    var s = String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim();
    s = s.replace(/\s+\d{8,}\s*$/g, '').trim();
    s = s.replace(/\s+WEB\s+\d+\s*$/i, '').trim();
    return s.slice(0, 80);
  }
  function descriptionMatchKey(note) {
    var s = normText(cleanImportNote(note));
    s = s.replace(/\b\d{6,}\b/g, '#');
    return s;
  }
  function pctLabel(amt, total) {
    if (total <= 0 || amt <= 0) return '0%';
    var p = (amt / total) * 100;
    if (p > 0 && p < 1) return '<1%';
    if (Math.abs(amt - total) < 0.001) return '100%';
    if (p > 99 && p < 100) return '>99%';
    return Math.round(p) + '%';
  }

  // ---------- Load / save (localStorage) ----------
  var storageGuard = { entries: false, categories: false, accounts: false };

  function resetStorageGuard() {
    storageGuard.entries = false;
    storageGuard.categories = false;
    storageGuard.accounts = false;
  }

  function storageKeyHasData(key) {
    try {
      var raw = localStorage.getItem(key);
      return typeof raw === 'string' && raw.length > 0;
    } catch (e) { return false; }
  }

  function markStorageCorrupt(kind) {
    if (kind === 'entries' || kind === 'categories' || kind === 'accounts') {
      storageGuard[kind] = true;
    }
  }

  function storageGuardBlocksSave(key) {
    if (key === STORAGE_KEY) return storageGuard.entries;
    if (key === CATS_KEY) return storageGuard.categories;
    if (key === ACCOUNTS_KEY) return storageGuard.accounts;
    return false;
  }

  function showStorageGuardBootError() {
    if (!storageGuard.entries && !storageGuard.categories && !storageGuard.accounts) return;
    showHomeBootError('Some saved data on this device could not be read and was not changed. Try restoring from a backup.');
  }

  function loadCategories() {
    try {
      var raw = localStorage.getItem(CATS_KEY);
      if (!raw) return DEFAULT_CATEGORIES.slice();
      var parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (parseErr) {
        markStorageCorrupt('categories');
        return DEFAULT_CATEGORIES.slice();
      }
      if (!Array.isArray(parsed)) {
        markStorageCorrupt('categories');
        return DEFAULT_CATEGORIES.slice();
      }
      if (parsed.length > 0) {
        var valid = parsed.filter(function (c) {
          return c && typeof c.id === 'string' && typeof c.name === 'string';
        });
        if (valid.length > 0) return valid;
        markStorageCorrupt('categories');
        return DEFAULT_CATEGORIES.slice();
      }
      return DEFAULT_CATEGORIES.slice();
    } catch (e) {
      if (storageKeyHasData(CATS_KEY)) markStorageCorrupt('categories');
      return DEFAULT_CATEGORIES.slice();
    }
  }
  function saveCategories() {
    if (storageGuardBlocksSave(CATS_KEY)) return false;
    try {
      setLedgerItem(CATS_KEY, categories);
      return true;
    } catch (e) {
      toast('Could not save categories');
      return false;
    }
  }
  function loadBudgets() {
    try {
      var raw = localStorage.getItem(BUDGETS_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (p && typeof p === 'object') return p;
      }
    } catch (e) {}
    return {};
  }
  function saveBudgets() {
    try { setLedgerItem(BUDGETS_KEY, budgets); return true; } catch (e) { return false; }
  }
  function loadRecurring() {
    try {
      var raw = localStorage.getItem(RECURRING_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (Array.isArray(p)) return p;
      }
    } catch (e) {}
    return [];
  }
  function saveRecurring() {
    try { setLedgerItem(RECURRING_KEY, recurringItems); return true; } catch (e) { return false; }
  }
  function loadImportRules() {
    try {
      var raw = localStorage.getItem(IMPORT_RULES_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (Array.isArray(p)) {
          return p.filter(function (r) {
            return r && r.id && r.pattern;
          });
        }
      }
    } catch (e) {}
    return [];
  }
  function saveImportRules() {
    try { setLedgerItem(IMPORT_RULES_KEY, importRules); } catch (e) {}
  }
  function loadImportSettings() {
    try {
      var raw = localStorage.getItem(IMPORT_SETTINGS_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (p && typeof p === 'object') return { countCardPayments: !!p.countCardPayments };
      }
    } catch (e) {}
    return { countCardPayments: false };
  }
  function saveImportSettings() {
    try { setLedgerItem(IMPORT_SETTINGS_KEY, importSettings); } catch (e) {}
  }
  function loadEntries() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      var p;
      try {
        p = JSON.parse(raw);
      } catch (parseErr) {
        markStorageCorrupt('entries');
        return [];
      }
      if (!Array.isArray(p)) {
        markStorageCorrupt('entries');
        return [];
      }
      return p.filter(function (e) { return e && typeof e.amount === 'number' && e.categoryId; });
    } catch (e) {
      if (storageKeyHasData(STORAGE_KEY)) markStorageCorrupt('entries');
      return [];
    }
  }
  function saveEntries() {
    if (storageGuardBlocksSave(STORAGE_KEY)) return false;
    try {
      setLedgerItem(STORAGE_KEY, entries);
      return true;
    }
    catch (e) { toast('Could not save — storage full or blocked'); return false; }
  }
  function saveUI() {
    try {
      localStorage.setItem(UI_KEY, JSON.stringify({
        tab: currentTab === 'add' ? tabBeforeAdd : currentTab,
        dismissedWrapped: uiState.dismissedWrapped || {},
        reportChartMonths: uiState.reportChartMonths === 12 ? 12 : 6,
        reportTxSort: uiState.reportTxSort || 'latest',
        activityRange: savedActivityRange(),
        activityAccountId: uiState.activityAccountId || ''
      }));
    } catch (e) {}
  }
  var uiState = { dismissedWrapped: {}, reportChartMonths: 6, reportTxSort: 'latest', activityRange: 'this-month', activityAccountId: '' };
  function normalizeActivityRangeId(id) {
    if (ACTIVITY_RANGE_IDS.indexOf(id) !== -1 || /^month-\d{4}-(0[1-9]|1[0-2])$/.test(id)) return id;
    return 'this-month';
  }
  /** One month opened from Reports is a look, not a setting: it is not saved. */
  function savedActivityRange() {
    var id = normalizeActivityRangeId(uiState.activityRange);
    return /^month-/.test(id) ? 'this-month' : id;
  }
  function loadUI() {
    try {
      var raw = localStorage.getItem(UI_KEY);
      if (raw) {
        var p = JSON.parse(raw) || {};
        if (p.dismissedWrapped) uiState.dismissedWrapped = p.dismissedWrapped;
        if (p.reportChartMonths === 12) uiState.reportChartMonths = 12;
        else if (p.reportChartMonths === 6) uiState.reportChartMonths = 6;
        if (p.reportTxSort === 'latest' || p.reportTxSort === 'largest' || p.reportTxSort === 'recurring') {
          uiState.reportTxSort = p.reportTxSort;
        }
        uiState.activityRange = normalizeActivityRangeId(p.activityRange);
        if (typeof p.activityAccountId === 'string') uiState.activityAccountId = p.activityAccountId;
        return p;
      }
    } catch (e) {}
    return {};
  }

  function loadMetaObj() {
    try {
      var raw = localStorage.getItem(META_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (p && typeof p === 'object') return p;
      }
    } catch (e) {}
    return {};
  }
  function saveMetaObj(obj) {
    try { localStorage.setItem(META_KEY, JSON.stringify(obj || {})); } catch (e) {}
  }

  var DEFAULT_ACCOUNTS = [
    { id: DEFAULT_ACCOUNT_CHECKING, name: 'Checking', type: 'bank', color: '#20C997' },
    { id: DEFAULT_ACCOUNT_CHASE, name: 'Chase card', type: 'credit_card', color: '#748FFC' }
  ];

  function ensureDefaultAccounts() {
    if (accounts.length > 0) return;
    if (storageGuard.accounts) return;
    accounts = DEFAULT_ACCOUNTS.slice();
    saveAccounts();
  }

  function ensureIncomeCategory() {
    var found = false;
    for (var i = 0; i < categories.length; i++) {
      if (categories[i].id === INCOME_CATEGORY_ID) { found = true; break; }
    }
    if (!found) {
      categories.push(DEFAULT_CATEGORIES.filter(function (c) { return c.id === INCOME_CATEGORY_ID; })[0]);
      saveCategories();
    }
  }

  function isPaycheckDeposit(note) {
    var n = normText(note || '');
    return /\bpayroll\b/.test(n) || /\bdirect\s*dep/.test(n) || /\bsalary\b/.test(n) || /\bpaycheck\b/.test(n);
  }

  function incomeCategoryIdForDeposit(note) {
    return isPaycheckDeposit(note) ? INCOME_CATEGORY_ID : null;
  }

  // Money into a card is a refund: it lowers what you owe and is never income.
  function isCardAccount(id) {
    var acct = getAccount(id);
    return !!acct && acct.type === 'credit_card';
  }

  function loadAccounts() {
    try {
      var raw = localStorage.getItem(ACCOUNTS_KEY);
      if (!raw) return [];
      var p;
      try {
        p = JSON.parse(raw);
      } catch (parseErr) {
        markStorageCorrupt('accounts');
        return [];
      }
      if (!Array.isArray(p)) {
        markStorageCorrupt('accounts');
        return [];
      }
      if (p.length > 0) {
        var valid = p.filter(function (a) {
          return a && a.id && a.name && (a.type === 'bank' || a.type === 'credit_card');
        });
        if (valid.length > 0) return valid;
        markStorageCorrupt('accounts');
        return [];
      }
      return [];
    } catch (e) {
      if (storageKeyHasData(ACCOUNTS_KEY)) markStorageCorrupt('accounts');
      return [];
    }
  }

  function saveAccounts() {
    if (storageGuardBlocksSave(ACCOUNTS_KEY)) return false;
    try {
      setLedgerItem(ACCOUNTS_KEY, accounts);
      return true;
    } catch (e) { return false; }
  }

  // True (with a message) when saved data could not be read, so an import must not touch it.
  function importBlockedByGuard() {
    if (!storageGuard.entries && !storageGuard.categories && !storageGuard.accounts) return false;
    toast('Not imported. Existing data on this device could not be read.');
    return true;
  }

  function saveFailedMessage(key) {
    return storageGuardBlocksSave(key)
      ? 'Not saved. Existing data on this device could not be read.'
      : 'Not saved. Storage is full or blocked.';
  }

  // Swap in an edited copy of an account; put the old one back if the save fails.
  function commitAccount(acct, staged) {
    var prev = accounts;
    accounts = accounts.map(function (a) { return a === acct ? staged : a; });
    if (saveAccounts()) return true;
    accounts = prev;
    return false;
  }

  function loadTransferPatterns() {
    try {
      var raw = localStorage.getItem(TRANSFER_PATTERNS_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (Array.isArray(p)) {
          return p.filter(function (x) {
            return x && x.id && x.pattern && typeof x.pattern === 'string';
          });
        }
      }
    } catch (e) {}
    return [];
  }

  function saveTransferPatterns() {
    try { setLedgerItem(TRANSFER_PATTERNS_KEY, transferPatterns); } catch (e) {}
  }

  function loadForecastOverrides() {
    try {
      var raw = localStorage.getItem(FORECAST_OVERRIDES_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (p && typeof p === 'object' && !Array.isArray(p)) return p;
      }
    } catch (e) {}
    return {};
  }

  function saveForecastOverrides() {
    try { setLedgerItem(FORECAST_OVERRIDES_KEY, forecastOverrides); } catch (e) {}
  }

  function refreshForecastOverridesFromStorage() {
    var loaded = loadForecastOverrides();
    if (FC && FC.pruneForecastOverrides) {
      var pruned = FC.pruneForecastOverrides(loaded, Date.now());
      var changed = Object.keys(pruned).length !== Object.keys(loaded).length;
      forecastOverrides = pruned;
      if (changed) saveForecastOverrides();
      return;
    }
    forecastOverrides = loaded;
  }

  function loadForecastCountedOneOffs() {
    try {
      var raw = localStorage.getItem(FORECAST_ONEOFFS_KEY);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (e) { return {}; }
  }

  function saveForecastCountedOneOffs() {
    try { setLedgerItem(FORECAST_ONEOFFS_KEY, forecastCountedOneOffs); } catch (e) {}
  }

  function forecastCountedOneOffsList() {
    return Object.keys(forecastCountedOneOffs).map(function (k) { return forecastCountedOneOffs[k]; });
  }

  function normalizeTransferPattern(desc) {
    return FC ? FC.normalizeTransferPattern(desc) : String(desc || '').toLowerCase().trim();
  }

  function findTransferPatternForNote(note) {
    var n = note || '';
    for (var i = transferPatterns.length - 1; i >= 0; i--) {
      var pat = transferPatterns[i].pattern;
      if (FC && FC.patternMatches(n, pat)) return transferPatterns[i];
      if (!FC && n.toLowerCase().indexOf(pat.toLowerCase()) !== -1) return transferPatterns[i];
    }
    return null;
  }

  function isOtherAccountTransferEntry(e) {
    return !!(e && e.isTransfer && e.transferKind === 'other');
  }

  function isDepositEntry(e) {
    return !!(e && e.isDeposit);
  }

  function getForecastCushion() {
    var meta = loadMetaObj();
    var v = meta.forecastCushion;
    if (typeof v === 'number' && v >= 0) return v;
    return 600;
  }

  function setForecastCushion(val) {
    var meta = loadMetaObj();
    meta.forecastCushion = val;
    saveMetaObj(meta);
  }

  function safeParseDateMs(raw, fallbackMs) {
    if (raw == null || raw === '') return fallbackMs;
    if (typeof raw === 'number' && isFinite(raw)) return raw;
    var s = String(raw).trim();
    if (!s) return fallbackMs;
    if (/^\d{11,}$/.test(s)) {
      var n = parseInt(s, 10);
      return isFinite(n) ? n : fallbackMs;
    }
    var datePart = s.match(/^(\d{4}-\d{2}-\d{2})/);
    if (datePart) {
      var iso = datePart[1] + 'T12:00:00';
      var d1 = new Date(iso);
      var t1 = d1.getTime();
      if (!isNaN(t1)) return t1;
    }
    var normalized = s.indexOf('T') === -1 ? s.replace(' ', 'T') : s;
    var d2 = new Date(normalized);
    var t2 = d2.getTime();
    return isNaN(t2) ? fallbackMs : t2;
  }

  function accountBalanceAsOfMs(acct) {
    if (!acct || !acct.balanceAsOf) return null;
    var parts = String(acct.balanceAsOf).split('-');
    if (parts.length !== 3) return null;
    var y = parseInt(parts[0], 10);
    var m = parseInt(parts[1], 10) - 1;
    var d = parseInt(parts[2], 10);
    if (isNaN(y) || isNaN(m) || isNaN(d)) return null;
    var t = new Date(y, m, d).getTime();
    return isNaN(t) ? null : t;
  }

  function formatBalanceAsOfLabel(asOfStr) {
    if (!asOfStr) return 'today';
    var today = localDateStamp();
    if (asOfStr === today) {
      return 'Today, ' + new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    }
    return new Date(asOfStr + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  function parseMoneyInput(raw) {
    var s = String(raw || '').trim();
    if (!s) return NaN;
    var neg = false;
    if (/^\(.+\)$/.test(s)) {
      neg = true;
      s = s.slice(1, -1);
    }
    s = s.replace(/[$\s]/g, '').replace(/^\u2212/, '-');
    if (/^-/.test(s)) {
      neg = true;
      s = s.slice(1);
    }
    if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replace(/,/g, ''); // 1,250 or 1,250.50
    else if (/^\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.'); // 2378,42
    if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return NaN;
    var v = parseFloat(s);
    if (neg) v = -v;
    return Math.round(v * 100) / 100;
  }

  function normalizeBalanceAsOfDate(raw) {
    if (!raw) return localDateStamp();
    var s = String(raw).trim();
    var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return localDateStamp();
    return m[1] + '-' + m[2] + '-' + m[3];
  }

  function setBalanceAmountError(msg) {
    var el = $('balanceAmountError');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
    if (msg) Motion.shake($('balanceAmountInput').closest('.balance-input-wrap'));
  }

  var balanceSheetViewportBound = false;
  function resetBalanceSheetViewportPadding() {
    var sheet = $('balanceSheet');
    if (!sheet) return;
    var modal = sheet.querySelector('.modal');
    if (modal) modal.style.paddingBottom = '';
  }

  function bindBalanceSheetViewport() {
    if (balanceSheetViewportBound || !window.visualViewport) return;
    var vv = window.visualViewport;
    if (!vv || typeof vv.addEventListener !== 'function') return;
    balanceSheetViewportBound = true;
    var adjust = function () {
      try {
        var sheet = $('balanceSheet');
        if (!sheet || !sheet.classList.contains('show')) return;
        var modal = sheet.querySelector('.modal');
        if (!modal) return;
        var viewport = window.visualViewport;
        if (!viewport) return;
        var gap = Math.max(0, window.innerHeight - viewport.height - (viewport.offsetTop || 0));
        var kb = gap > 40 ? gap : 0;
        modal.style.paddingBottom = kb
          ? 'calc(var(--sp-4) + env(safe-area-inset-bottom, 0px) + ' + kb + 'px)'
          : '';
        var btn = $('balanceSaveBtn');
        if (btn && kb > 0 && btn.scrollIntoView) {
          try { btn.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch (e) {
            btn.scrollIntoView(false);
          }
        }
      } catch (err) {
        logBootSectionError('balance sheet viewport', err);
      }
    };
    try {
      vv.addEventListener('resize', adjust);
      vv.addEventListener('scroll', adjust);
    } catch (err) {
      balanceSheetViewportBound = false;
      logBootSectionError('balance sheet viewport bind', err);
    }
  }

  function loadTransferPairs() {
    try {
      var raw = localStorage.getItem(TRANSFER_PAIRS_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (Array.isArray(p)) {
          return p.filter(function (x) {
            return x && x.id && Array.isArray(x.entryIds) && x.entryIds.length === 2;
          });
        }
      }
    } catch (e) {}
    return [];
  }

  function saveTransferPairs() {
    try { setLedgerItem(TRANSFER_PAIRS_KEY, transferPairs); } catch (e) {}
  }

  function loadTransferUnlinkKeys() {
    try {
      var raw = localStorage.getItem(TRANSFER_UNLINK_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (Array.isArray(p)) return p.filter(function (k) { return typeof k === 'string' && k; });
      }
    } catch (e) {}
    return [];
  }

  function saveTransferUnlinkKeys() {
    try { setLedgerItem(TRANSFER_UNLINK_KEY, transferUnlinkKeys); } catch (e) {}
  }

  function loadImportAccountPrefs() {
    try {
      var raw = localStorage.getItem(IMPORT_ACCOUNT_PREFS_KEY);
      if (raw) {
        var p = JSON.parse(raw);
        if (p && typeof p === 'object') return p;
      }
    } catch (e) {}
    return {};
  }

  function saveImportAccountPrefs() {
    try { setLedgerItem(IMPORT_ACCOUNT_PREFS_KEY, importAccountPrefs); } catch (e) {}
  }

  function getAccount(id) {
    if (!id) return null;
    for (var i = 0; i < accounts.length; i++) {
      if (accounts[i].id === id) return accounts[i];
    }
    return null;
  }

  function accountShortName(acct) {
    if (!acct) return '';
    var n = String(acct.name || '').trim();
    if (/chase/i.test(n)) return 'Chase';
    if (acct.type === 'bank' && /checking/i.test(n)) return 'Checking';
    var parts = n.split(/\s+/);
    return parts[0] || n;
  }

  function accountIconSvg(type) {
    if (type === 'credit_card') {
      return '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><rect x="1.5" y="3.5" width="13" height="9" rx="1.5" stroke="currentColor" stroke-width="1.25"/><path d="M1.5 6.5h13" stroke="currentColor" stroke-width="1.25"/></svg>';
    }
    return '<svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2.5 6.5V12a1 1 0 001 1h9a1 1 0 001-1V6.5" stroke="currentColor" stroke-width="1.25"/><path d="M1.5 5.5h13v2H1.5v-2z" stroke="currentColor" stroke-width="1.25"/><path d="M5.5 10.5h5" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/></svg>';
  }

  function accountMiniIconHTML(acct) {
    if (!acct) return '';
    var col = safeColor(acct.color);
    return '<span class="account-mini-icon" style="background:' + col + '22;color:' + col + '">' + accountIconSvg(acct.type) + '</span>';
  }

  function transferPairBlockKey(idA, idB) {
    var ids = [idA, idB].sort();
    return ids[0] + '|' + ids[1];
  }

  function isTransferPairBlocked(idA, idB) {
    var k = transferPairBlockKey(idA, idB);
    return transferUnlinkKeys.indexOf(k) !== -1;
  }

  function getEntryById(id) {
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].id === id) return entries[i];
    }
    return null;
  }

  function getActivePairForEntry(entryId) {
    for (var i = 0; i < transferPairs.length; i++) {
      var p = transferPairs[i];
      if (p.unlinked) continue;
      if (p.entryIds[0] === entryId || p.entryIds[1] === entryId) return p;
    }
    return null;
  }

  function importRowSignFromEntry(e) {
    if (e && e.isTransfer) return 'xfer';
    if (e && e.isDeposit) return 'in';
    return 'out';
  }

  function importRowSignFromRow(r) {
    if (r && r.isTransfer) return 'xfer';
    if (r && r.isDeposit) return 'in';
    return 'out';
  }

  function importRowMatchKey(ts, amount, note, accountId, sign) {
    return (accountId || '') + '|' + (sign || 'out') + '|' + dayKey(ts) + '|' + fmtMoney(amount) + '|' + descriptionMatchKey(note);
  }

  function entryImportDedupeFields(e, layout, accountId) {
    if (e && e.importDedupeSnapshot && typeof e.importDedupeSnapshot === 'object') {
      return e.importDedupeSnapshot;
    }
    var acctForKey = layout === 'app-export' ? (e.accountId || '') : (accountId || e.accountId || '');
    return {
      ts: e.ts,
      amount: e.amount,
      note: e.note || '',
      categoryId: e.categoryId,
      accountId: acctForKey,
      sign: importRowSignFromEntry(e)
    };
  }

  function entryImportContentKey(e, layout, accountId) {
    var f = entryImportDedupeFields(e, layout, accountId);
    return importContentKey(layout, f.ts, f.amount, f.note, f.categoryId, f.accountId, f.sign);
  }

  function entryImportMatchKey(e, layout, accountId) {
    var f = entryImportDedupeFields(e, layout, accountId);
    return importRowMatchKey(f.ts, f.amount, f.note, f.accountId, f.sign);
  }

  function importEntryMatchesAccount(e, layout, accountId) {
    if (layout === 'app-export') return true;
    if (!accountId) return true;
    if (e.accountId && e.accountId !== accountId) return false;
    return true;
  }

  function buildExistingEntryByMatchKey(accountId, layout, only) {
    var map = {};
    entries.forEach(function (e) {
      if (only && !only(e)) return;
      if (!importEntryMatchesAccount(e, layout, accountId)) return;
      var k = entryImportMatchKey(e, layout, accountId);
      if (!map[k]) map[k] = e;
    });
    return map;
  }

  function suggestImportAccountId(layout) {
    ensureDefaultAccounts();
    if (layout === 'card') return importAccountPrefs.card || DEFAULT_ACCOUNT_CHASE;
    if (layout === 'bank') return importAccountPrefs.bank || DEFAULT_ACCOUNT_CHECKING;
    return importAccountPrefs[layout] || accounts[0].id;
  }

  function importAccountHintText(layout, suggestedId) {
    var acct = getAccount(suggestedId);
    if (layout === 'card' && acct && acct.type === 'credit_card') {
      return 'Suggested because the columns match a Chase credit card export. Every imported row will be tagged with this account.';
    }
    if (layout === 'bank') {
      return 'Suggested because the columns match your bank checking export. Every imported row will be tagged with this account.';
    }
    return 'Every imported row will be tagged with this account.';
  }

  function isCardPaymentCreditEntry(e) {
    if (!e || !e.isTransfer) return false;
    var acct = getAccount(e.accountId);
    if (!acct || acct.type !== 'credit_card') return false;
    var n = normText(e.note || '');
    if (CARD_PAYMENT_TYPES[normText(e.typeVal || '')]) return true;
    if (/\bpayment\b/.test(n) && (/\bthank\b/.test(n) || /\byou\b/.test(n))) return true;
    if (CARD_ISSUER_RE.test(n) && /\bpayment\b/.test(n)) return true;
    return false;
  }

  function isBankCardPaymentDebit(e) {
    if (!e || !e.isTransfer) return false;
    var acct = getAccount(e.accountId);
    if (!acct || acct.type !== 'bank') return false;
    return isCardBillAutopayTransfer(e.note || '');
  }

  function entryQualifiesForTransferPair(e) {
    if (!e || !e.isTransfer || !e.accountId) return false;
    if (isOtherAccountTransferEntry(e)) return false;
    var acct = getAccount(e.accountId);
    if (!acct) return false;
    if (acct.type === 'bank') return isBankCardPaymentDebit(e) || isCardBillAutopayTransfer(e.note || '');
    if (acct.type === 'credit_card') return true;
    return false;
  }

  function autoPairTransfers() {
    var used = {};
    transferPairs.forEach(function (p) {
      if (!p.unlinked) {
        used[p.entryIds[0]] = true;
        used[p.entryIds[1]] = true;
      }
    });
    var bank = [];
    var cards = [];
    entries.forEach(function (e) {
      if (used[e.id] || getActivePairForEntry(e.id)) return;
      if (!entryQualifiesForTransferPair(e)) return;
      var acct = getAccount(e.accountId);
      if (!acct) return;
      if (acct.type === 'bank') bank.push(e);
      else if (acct.type === 'credit_card') cards.push(e);
    });
    bank.forEach(function (b) {
      if (used[b.id]) return;
      var best = null;
      var bestGap = Infinity;
      cards.forEach(function (c) {
        if (used[c.id]) return;
        if (Math.abs(b.amount - c.amount) > 0.001) return;
        if (isTransferPairBlocked(b.id, c.id)) return;
        var gap = Math.abs(b.ts - c.ts);
        if (gap > MS_DAY * 5) return;
        if (!best || gap < bestGap) { best = c; bestGap = gap; }
      });
      if (!best) return;
      transferPairs.push({
        id: uid(),
        entryIds: [b.id, best.id],
        auto: true,
        unlinked: false,
        createdAt: Date.now()
      });
      used[b.id] = true;
      used[best.id] = true;
    });
    saveTransferPairs();
  }

  function unlinkTransferPair(pairId) {
    for (var i = 0; i < transferPairs.length; i++) {
      if (transferPairs[i].id !== pairId) continue;
      var p = transferPairs[i];
      p.unlinked = true;
      var block = transferPairBlockKey(p.entryIds[0], p.entryIds[1]);
      if (transferUnlinkKeys.indexOf(block) === -1) transferUnlinkKeys.push(block);
      saveTransferPairs();
      saveTransferUnlinkKeys();
      return true;
    }
    return false;
  }

  function pairedTransferTitle(creditAcct) {
    if (creditAcct && /chase/i.test(creditAcct.name)) return 'Chase card payment';
    if (creditAcct) return creditAcct.name + ' payment';
    return 'Card payment';
  }

  function collectExpenseLoggerKeys() {
    var out = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('expenseLogger.') === 0 && k !== PIN_KEY && k !== SYNC_KEY
            && k !== HOUSEHOLD_KEY && k !== HOUSEHOLD_PASS_KEY) out[k] = localStorage.getItem(k);
      }
    } catch (e) {}
    return out;
  }

  /** Resolved in-memory state merged into backups (defaults not yet written to localStorage). */
  function buildBackupStorageSnapshot() {
    var storage = collectExpenseLoggerKeys();
    storage[STORAGE_KEY] = JSON.stringify(entries);
    storage[CATS_KEY] = JSON.stringify(categories);
    storage[BUDGETS_KEY] = JSON.stringify(budgets);
    storage[RECURRING_KEY] = JSON.stringify(recurringItems);
    storage[IMPORT_RULES_KEY] = JSON.stringify(importRules);
    storage[IMPORT_SETTINGS_KEY] = JSON.stringify(importSettings);
    storage[ACCOUNTS_KEY] = JSON.stringify(accounts);
    storage[TRANSFER_PAIRS_KEY] = JSON.stringify(transferPairs);
    storage[TRANSFER_UNLINK_KEY] = JSON.stringify(transferUnlinkKeys);
    storage[IMPORT_ACCOUNT_PREFS_KEY] = JSON.stringify(importAccountPrefs);
    storage[TRANSFER_PATTERNS_KEY] = JSON.stringify(transferPatterns);
    storage[FORECAST_OVERRIDES_KEY] = JSON.stringify(forecastOverrides);
    storage[FORECAST_ONEOFFS_KEY] = JSON.stringify(forecastCountedOneOffs);
    var meta = loadMetaObj();
    if (meta && meta.forecastCushion != null) storage[META_KEY] = JSON.stringify(meta);
    storage[UI_KEY] = JSON.stringify({
      tab: currentTab === 'add' ? tabBeforeAdd : currentTab,
      dismissedWrapped: uiState.dismissedWrapped || {},
      reportChartMonths: uiState.reportChartMonths === 12 ? 12 : 6,
      reportTxSort: uiState.reportTxSort || 'latest',
      activityRange: savedActivityRange(),
      activityAccountId: uiState.activityAccountId || ''
    });
    return storage;
  }

  function buildBackupDocument() {
    return {
      backupFormat: BACKUP_FORMAT,
      appVersion: APP_VERSION,
      createdAt: new Date().toISOString(),
      storage: buildBackupStorageSnapshot()
    };
  }

  function pickDeviceBackupMeta(meta) {
    var out = {};
    if (meta && meta.lastBackupAt) out.lastBackupAt = meta.lastBackupAt;
    if (meta && meta.backupNudgeHiddenUntil) out.backupNudgeHiddenUntil = meta.backupNudgeHiddenUntil;
    if (meta && typeof meta.forecastCushion === 'number') out.forecastCushion = meta.forecastCushion;
    return out;
  }

  /** Meta for a restored data set: only the device-owned backup fields survive. */
  /** The full backup: everything in format 2 plus receipt photos. The household copy stays on format 2. */
  function buildFullBackupDocument() {
    return idbAll().then(function (receipts) {
      var doc = buildBackupDocument();
      doc.backupFormat = BACKUP_FORMAT_FULL;
      doc.receipts = receiptMapForEntries(receipts);
      return doc;
    });
  }

  // The backup's own cushion wins; older backups without one keep this device's.
  function cushionFromBackup(backupStorage) {
    try {
      var v = JSON.parse((backupStorage && backupStorage[META_KEY]) || '{}').forecastCushion;
      return typeof v === 'number' && v >= 0 ? v : null;
    } catch (e) { return null; }
  }

  function deviceBackupMetaJson(deviceFields, backupCushion) {
    var meta = {};
    var cushion = backupCushion != null ? backupCushion : (deviceFields && deviceFields.forecastCushion);
    if (cushion != null) meta.forecastCushion = cushion;
    if (deviceFields && deviceFields.lastBackupAt) meta.lastBackupAt = deviceFields.lastBackupAt;
    if (deviceFields && deviceFields.backupNudgeHiddenUntil) meta.backupNudgeHiddenUntil = deviceFields.backupNudgeHiddenUntil;
    return JSON.stringify(meta);
  }

  /** Returns true when the backup was applied; false leaves existing data untouched. */
  function applyBackupStorageReplacingAppData(backupStorage, deviceMetaKeep) {
    var filtered = {};
    Object.keys(backupStorage || {}).forEach(function (k) {
      if (k.indexOf('expenseLogger.') === 0 && k !== META_KEY && k !== PIN_KEY && k !== SYNC_KEY
          && k !== HOUSEHOLD_KEY && k !== HOUSEHOLD_PASS_KEY) {
        filtered[k] = backupStorage[k];
      }
    });
    filtered[META_KEY] = deviceBackupMetaJson(deviceMetaKeep, cushionFromBackup(backupStorage));
    return applyStorageSnapshot(filtered);
  }

  function summarizeBackupStorage(storage) {
    var entryCount = 0;
    var catCount = 0;
    var hasCategoriesInBackup = false;
    var minTs = null;
    var maxTs = null;
    try {
      var entriesRaw = storage[STORAGE_KEY];
      if (entriesRaw) {
        var list = JSON.parse(entriesRaw);
        if (Array.isArray(list)) {
          entryCount = list.length;
          list.forEach(function (e) {
            if (e && typeof e.ts === 'number') {
              if (minTs === null || e.ts < minTs) minTs = e.ts;
              if (maxTs === null || e.ts > maxTs) maxTs = e.ts;
            }
          });
        }
      }
      if (Object.prototype.hasOwnProperty.call(storage, CATS_KEY)) {
        hasCategoriesInBackup = true;
        var catsRaw = storage[CATS_KEY];
        if (catsRaw) {
          var cats = JSON.parse(catsRaw);
          if (Array.isArray(cats)) catCount = cats.length;
        }
      }
    } catch (e) {}
    return {
      entryCount: entryCount,
      catCount: catCount,
      hasCategoriesInBackup: hasCategoriesInBackup,
      minTs: minTs,
      maxTs: maxTs
    };
  }

  function formatCategorySummaryLabel(summary) {
    if (summary.hasCategoriesInBackup && summary.catCount > 0) {
      return String(summary.catCount);
    }
    return 'Default categories';
  }

  function validateBackupDocument(data) {
    if (!data || typeof data !== 'object') return { ok: false, error: 'Invalid backup format' };
    if ([BACKUP_FORMAT_LEGACY, BACKUP_FORMAT, BACKUP_FORMAT_FULL].indexOf(data.backupFormat) === -1) {
      return { ok: false, error: 'Unsupported backup version' };
    }
    if (!data.storage || typeof data.storage !== 'object') return { ok: false, error: 'Missing storage data' };
    var hasKey = false;
    Object.keys(data.storage).forEach(function (k) {
      if (k.indexOf('expenseLogger.') === 0) hasKey = true;
    });
    if (!hasKey) return { ok: false, error: 'No app data in backup' };
    // Every backup the app ever made has the expenses list, even when it is empty.
    // Without it a restore would wipe the ledger.
    if (data.storage[STORAGE_KEY] == null) return { ok: false, error: 'This backup has no expenses list' };
    var parts = [
      [STORAGE_KEY, 'entries', true, function (e) { return e && typeof e.amount === 'number' && e.categoryId; }],
      [CATS_KEY, 'categories', true, function (c) { return c && typeof c.id === 'string' && typeof c.name === 'string'; }],
      [ACCOUNTS_KEY, 'accounts', true, function (a) { return a && a.id && a.name; }],
      [RECURRING_KEY, 'recurring', true, null],
      [IMPORT_RULES_KEY, 'import rules', true, null],
      [TRANSFER_PAIRS_KEY, 'transfer', true, null],
      [BUDGETS_KEY, 'budgets', false, null]
    ];
    for (var i = 0; i < parts.length; i++) {
      var raw = data.storage[parts[i][0]];
      if (raw == null) continue;
      var bad = { ok: false, error: 'Corrupt ' + parts[i][1] + ' data' };
      var val;
      try { val = JSON.parse(raw); } catch (e) { return bad; }
      if (!val || typeof val !== 'object' || Array.isArray(val) !== parts[i][2]) return bad;
      // Rows that all fail to load would restore as an empty list.
      if (parts[i][3] && val.length && !val.some(parts[i][3])) return bad;
    }
    var summary = summarizeBackupStorage(data.storage);
    if (data.backupFormat === BACKUP_FORMAT_FULL) {
      var photos = data.receipts;
      var photosOk = photos && typeof photos === 'object' && !Array.isArray(photos)
        && Object.keys(photos).every(function (id) { return isDataURL(photos[id]); });
      if (!photosOk) return { ok: false, error: 'Corrupt receipt photos' };
      summary.photoCount = Object.keys(photos).length;
    }
    return { ok: true, summary: summary };
  }

  /**
   * Replaces every expenseLogger.* key with `storage`. All-or-nothing: if any write fails
   * (e.g. storage full) the previous values are put back and false is returned.
   */
  function applyStorageSnapshot(storage) {
    var old = {};
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.indexOf('expenseLogger.') === 0 && k !== SYNC_KEY
            && k !== HOUSEHOLD_KEY && k !== HOUSEHOLD_PASS_KEY) old[k] = localStorage.getItem(k);
      }
    } catch (e) { return false; }
    var next = [];
    Object.keys(storage).forEach(function (k) {
      if (k.indexOf('expenseLogger.') === 0 && k !== SYNC_KEY
          && k !== HOUSEHOLD_KEY && k !== HOUSEHOLD_PASS_KEY && storage[k] != null) next.push(k);
    });
    try {
      // Old keys go first so a restore never needs more room than the data it replaces.
      Object.keys(old).forEach(function (k) { ledgerStorageRemoveItem(k); });
      next.forEach(function (k) { ledgerStorageSetItem(k, storage[k]); });
      return true;
    } catch (e) {
      next.forEach(function (k) {
        try { ledgerStorageRemoveItem(k); } catch (e2) {}
      });
      Object.keys(old).forEach(function (k) {
        try { ledgerStorageSetItem(k, old[k]); } catch (e2) {}
      });
      return false;
    }
  }

  function reloadAllStateFromStorage() {
    resetStorageGuard();
    categories = loadCategories();
    budgets = loadBudgets();
    recurringItems = loadRecurring();
    importRules = loadImportRules();
    importSettings = loadImportSettings();
    accounts = loadAccounts();
    transferPairs = loadTransferPairs();
    transferUnlinkKeys = loadTransferUnlinkKeys();
    importAccountPrefs = loadImportAccountPrefs();
    transferPatterns = loadTransferPatterns();
    refreshForecastOverridesFromStorage();
    forecastCountedOneOffs = loadForecastCountedOneOffs();
    ensureDefaultAccounts();
    ensureIncomeCategory();
    entries = loadEntries();
    if ($countCardPayments) $countCardPayments.checked = importSettings.countCardPayments;
  }

  function storageStatusLabel() {
    if (storagePersistStatus === 'protected') return 'This phone keeps the app\u2019s data for you. A backup still protects you if the phone is lost.';
    return 'If the app goes unused for a while, the phone may clear its data. Keep a recent backup.';
  }

  function renderDataMetaLines() {
    if ($storageStatusLine) $storageStatusLine.textContent = storageStatusLabel();
    if (!$lastBackupLine) return;
    var meta = loadMetaObj();
    if (meta.lastBackupAt) {
      var d = new Date(meta.lastBackupAt);
      $lastBackupLine.textContent = 'Last ' + d.toLocaleDateString(undefined, d.getFullYear() === new Date().getFullYear()
        ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
    } else {
      $lastBackupLine.textContent = 'Never';
    }
  }

  function daysSinceBackup() {
    var meta = loadMetaObj();
    if (!meta.lastBackupAt) return null;
    var t = Date.parse(meta.lastBackupAt);
    if (isNaN(t)) return null;
    return Math.floor((Date.now() - t) / MS_DAY);
  }

  /** The encrypted household copy goes out by itself. It has everything but photos, so it counts while no photo is waiting. */
  function copiedByItself() {
    var h = loadHouseholdConfig();
    var at = Date.parse(h.copiedAt || '');
    if (h.role !== 'writer' || isNaN(at) || (h.dirty && Date.now() - at > 7 * MS_DAY)) return false;
    var backedUp = Date.parse(loadMetaObj().lastBackupAt || '') || 0;
    return !entries.some(function (e) { return e.hasReceipt && e.ts > backedUp; });
  }

  function shouldShowBackupNudge() {
    if (copiedByItself()) return false;
    var meta = loadMetaObj();
    if (meta.backupNudgeHiddenUntil && Date.now() < meta.backupNudgeHiddenUntil) return false;
    var days = daysSinceBackup();
    if (days !== null && days > BACKUP_NUDGE_AFTER_DAYS) return true;
    if (days === null && entries.length >= BACKUP_NUDGE_MIN_ENTRIES) return true;
    return false;
  }

  function backupNudgeMessage() {
    var days = daysSinceBackup();
    if (days !== null && days > BACKUP_NUDGE_AFTER_DAYS) {
      return 'Last backup ' + days + ' days ago';
    }
    return 'Consider backing up your data';
  }

  function renderBackupReminder() {
    var show = shouldShowBackupNudge();
    var msg = backupNudgeMessage();
    if ($backupReminderLine) {
      $backupReminderLine.hidden = !show;
      var textEl = $backupReminderLine.querySelector('[data-backup-nudge-text]');
      if (textEl) textEl.textContent = msg;
    }
    if ($homeBackupNudge) {
      $homeBackupNudge.hidden = !show;
      var homeText = $homeBackupNudge.querySelector('[data-backup-nudge-text]');
      if (homeText) homeText.textContent = msg;
    }
    renderSettingsDot();
  }

  /** Something in Settings needs you: a bank to reconnect or an overdue backup. */
  function renderSettingsDot() {
    var s = loadSyncState();
    var bank = !!s && !isViewMode() && (s.needsReconnect || []).length > 0;
    $('settingsTabDot').hidden = !bank && !shouldShowBackupNudge();
    $('settingsLinkBankValue').classList.toggle('needs-attention', bank);
  }

  function dismissBackupNudge() {
    var meta = loadMetaObj();
    meta.backupNudgeHiddenUntil = Date.now() + BACKUP_NUDGE_HIDE_DAYS * MS_DAY;
    saveMetaObj(meta);
    renderBackupReminder();
  }

  function recordBackupTime() {
    var meta = loadMetaObj();
    meta.lastBackupAt = new Date().toISOString();
    saveMetaObj(meta);
    renderDataMetaLines();
    renderBackupReminder();
  }

  function initPersistentStorage() {
    var storage = navigator.storage;
    if (!storage || typeof storage.persist !== 'function') {
      storagePersistStatus = 'unknown';
      renderDataMetaLines();
      return;
    }
    function afterPersist(granted) {
      storagePersistStatus = granted ? 'protected' : 'volatile';
      renderDataMetaLines();
    }
    if (typeof storage.persisted === 'function') {
      storage.persisted().then(function (already) {
        if (already) {
          storagePersistStatus = 'protected';
          renderDataMetaLines();
          return;
        }
        storage.persist().then(afterPersist).catch(function () {
          storagePersistStatus = 'volatile';
          renderDataMetaLines();
        });
      }).catch(function () {
        storagePersistStatus = 'volatile';
        renderDataMetaLines();
      });
      return;
    }
    storage.persist().then(afterPersist).catch(function () {
      storagePersistStatus = 'volatile';
      renderDataMetaLines();
    });
  }

  function runBackupExport() {
    var photosLeftOut = false;
    return buildFullBackupDocument().catch(function () {
      photosLeftOut = true;
      return buildBackupDocument();
    }).then(function (doc) {
      var blob = new Blob([JSON.stringify(doc)], { type: 'application/json' });
      return shareOrDownload(blob, 'expense-logger-backup-' + localDateStamp() + '.json', 'application/json');
    }).then(function (saved) {
      if (!saved) return false;
      recordBackupTime();
      if (photosLeftOut) toast('Backed up without receipt photos. They could not be read.');
      return true;
    });
  }

  function formatBackupDateRange(minTs, maxTs) {
    if (minTs === null || maxTs === null) return 'No dated entries';
    var a = new Date(minTs);
    var b = new Date(maxTs);
    var fmt = function (d) {
      return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
    };
    if (fmt(a) === fmt(b)) return fmt(a);
    return fmt(a) + ' – ' + fmt(b);
  }

  function showRestoreUndoToast() {
    if (undoTimer) clearTimeout(undoTimer);
    finishPendingDelete();
    $undoText.textContent = 'Restored from backup — Undo';
    $undoToast.classList.add('show');
    undoTimer = setTimeout(function () {
      $undoToast.classList.remove('show');
      pendingRestoreUndo = null;
    }, 12000);
  }

  /** Adds the backup's photos to the ones on this device. Backups without photos leave them alone. */
  function restoreBackupPhotos(doc, onDevice) {
    if (doc.backupFormat !== BACKUP_FORMAT_FULL || !doc.receipts) return Promise.resolve();
    var fromBackup = Object.keys(doc.receipts).map(function (id) {
      return { id: 'receipt:' + id, dataURL: doc.receipts[id], ts: Date.now() };
    });
    var kept = onDevice.filter(function (rec) {
      return rec && rec.id && !Object.prototype.hasOwnProperty.call(doc.receipts, rec.id.replace(/^receipt:/, ''));
    });
    return idbReplaceAll(kept.concat(fromBackup));
  }

  function commitBackupRestore(doc) {
    return idbAll().then(function (receipts) {
      var deviceMetaKeep = pickDeviceBackupMeta(loadMetaObj());
      var undoSnapshot = {
        storage: collectExpenseLoggerKeys(),
        receipts: receipts || []
      };
      if (!applyBackupStorageReplacingAppData(doc.storage, deviceMetaKeep)) {
        toast('Restore failed: storage is full. Your data is unchanged');
        return false;
      }
      return restoreBackupPhotos(doc, undoSnapshot.receipts).then(function () {
        return undoSnapshot;
      }, function () {
        applyStorageSnapshot(undoSnapshot.storage);
        toast('Restore failed: receipt photos could not be saved. Your data is unchanged');
        return false;
      });
    }).then(function (undoSnapshot) {
      if (!undoSnapshot) return false;
      pendingRestoreUndo = undoSnapshot;
      reloadAllStateFromStorage();
      buildCategoryButtons();
      rebuildFilterDropdowns();
      renderAll();
      renderCategoryList();
      renderRecurringList();
      renderImportRulesList();
      buildYearSelect(true);
      renderReport();
      renderDataMetaLines();
      renderBackupReminder();
      if ($backupRestoreModal) $backupRestoreModal.classList.remove('show');
      pendingBackupRestore = null;
      toast('Data restored from backup', true);
      showRestoreUndoToast();
      return true;
    }).catch(function () {
      toast('Could not finish restore');
      return false;
    });
  }

  // ---------- Recurring ----------
  // Months are counted as year * 12 + month. postedThrough ('YYYY-MM') is the last month an item
  // is done with, so a missed month is posted once and a deleted row does not come back.
  function monthLabel(i) { return Math.floor(i / 12) + '-' + pad2(i % 12 + 1); }

  // No postedThrough yet (item from an older version): an empty month could be one the user
  // deleted on purpose, so only the current month is looked at. Catch-up starts from here.
  function recurringPostedThrough(rec, current) {
    var parts = /^(\d{4})-(\d{2})$/.exec(rec.postedThrough || '');
    var last = parts ? +parts[1] * 12 + (+parts[2] - 1) : current - 1;
    return Math.max(last, current - 12);
  }

  function processRecurring() {
    if (recurringItems.length === 0) return;
    var now = new Date();
    var current = now.getFullYear() * 12 + now.getMonth();
    var rows = [];
    var marks = [];
    var tagged = [];

    recurringItems.forEach(function (rec) {
      var done = recurringPostedThrough(rec, current);
      for (var i = done + 1; i <= current; i++) {
        var y = Math.floor(i / 12);
        var m = i % 12;
        var day = Math.min(rec.dayOfMonth, daysInMonth(y, m));
        if (i === current && (rec.paused || now.getDate() < day)) break;
        done = i;
        if (rec.paused) continue; // months it was paused are not posted later
        var already = entries.some(function (e) { return e.recurringId === rec.id && isSameMonth(e.ts, y, m); });
        if (already) continue;
        var due = new Date(y, m, day, 12, 0, 0, 0).getTime();
        // The bank's row for this bill is already here: that is this month's.
        var paid = entries.filter(function (e) {
          return e.importRowKey && !e.recurringId && !e.isTransfer && !e.isDeposit && daysApart(e.ts, due) <= 4 && tagged.indexOf(e) === -1
            && (!rec.accountId || !e.accountId || e.accountId === rec.accountId) && closeAmounts(e.amount, rec.amount)
            && sameMerchant(rec.note || '', (e.note || '') + ' ' + (e.bankText || ''));
        })[0];
        if (paid) { paid.recurringId = rec.id; tagged.push(paid); continue; }
        var row = {
          id: uid(),
          amount: rec.amount,
          categoryId: rec.categoryId,
          note: rec.note || '',
          ts: due,
          recurringId: rec.id
        };
        if (rec.accountId) row.accountId = rec.accountId;
        rows.push(row);
      }
      if (rec.postedThrough !== monthLabel(done)) marks.push({ rec: rec, through: monthLabel(done) });
    });

    if (rows.length || tagged.length) {
      var prev = entries;
      entries = entries.concat(rows);
      if (!saveEntries()) { entries = prev; tagged.forEach(function (e) { delete e.recurringId; }); return; }
    }
    if (marks.length) {
      marks.forEach(function (k) { k.rec.postedThrough = k.through; });
      saveRecurring();
    }
  }

  // ---------- Migration ----------
  function migrate() {
    var catIds = {};
    categories.forEach(function (c) { catIds[c.id] = true; });
    var changed = false;
    // Unreadable categories fall back to defaults; re-filing entries against those would lose their real category.
    if (!storageGuard.categories) entries.forEach(function (e) {
      if (!catIds[e.categoryId]) {
        var fallback = null;
        for (var i = 0; i < categories.length; i++) {
          if (categories[i].id === 'other') { fallback = categories[i]; break; }
        }
        if (!fallback) fallback = categories[0];
        if (fallback) {
          e.categoryId = fallback.id;
          changed = true;
        }
      }
    });
    if (!storageGuard.categories) entries.forEach(function (e) {
      if (!Array.isArray(e.splits)) return;
      e.splits.forEach(function (p) {
        if (p && !catIds[p.categoryId]) { p.categoryId = catIds.other ? 'other' : categories[0].id; changed = true; }
      });
    });
    if (changed) { saveEntries(); saveCategories(); }
    categories.forEach(function (c) {
      if (c.id === 'other' && (c.color === '#adb5bd' || c.color === '#ADB5BD')) {
        c.color = '#878e96';
        changed = true;
      }
    });
    if (changed) saveCategories();
    ensureIncomeCategory();
    entries.forEach(function (e) {
      if (isDepositEntry(e) && isPaycheckDeposit(e.note) && e.categoryId !== INCOME_CATEGORY_ID) {
        e.categoryId = INCOME_CATEGORY_ID;
        changed = true;
      }
    });
    if (changed) saveEntries();
    ensureDefaultAccounts();
    accounts.forEach(function (a) {
      if (a && a.type === 'credit_card' && a.balanceAsOf && typeof a.currentBalance !== 'number') {
        delete a.balanceAsOf;
        if (a.balanceHistory) delete a.balanceHistory;
        changed = true;
      }
    });
    if (changed) saveAccounts();
    entries.forEach(function (e) {
      if (e.isTransfer && !e.accountId) {
        if (e.importSource === 'card') e.accountId = DEFAULT_ACCOUNT_CHASE;
        else if (e.importSource === 'bank') e.accountId = DEFAULT_ACCOUNT_CHECKING;
      }
    });
    autoPairTransfers();
    processRecurring();
  }

  // ---------- Category buttons ----------
  function buildCategoryButtons() {
    $cats.innerHTML = '';
    categories.forEach(function (c) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-btn';
      btn.dataset.id = c.id;
      btn.innerHTML = iconBadge(c, 'lg') + '<span></span>';
      btn.lastChild.textContent = c.name;
      btn.style.setProperty('--cat-ring', c.color);
      btn.addEventListener('click', function () {
        selectedCat = c.id;
        Array.prototype.forEach.call($cats.children, function (el) {
          el.classList.toggle('selected', el.dataset.id === c.id);
        });
        playCatIcon(btn.querySelector('.cat-badge'));
        updateSaveState();
      });
      $cats.appendChild(btn);
    });
    refreshIconObservers($cats);
    if (selectedCat && categories.some(function (c) { return c.id === selectedCat; })) {
      Array.prototype.forEach.call($cats.children, function (el) {
        el.classList.toggle('selected', el.dataset.id === selectedCat);
      });
    } else {
      selectedCat = null;
    }
  }

  function updateSaveState() {
    var v = parseFloat($amount.value);
    var hasAmount = !isNaN(v) && v > 0;
    var hasCat = selectedCat !== null;
    // Only as wide as what is typed, so the $ stays next to the number.
    var shown = $amount.value || '0.00';
    $amount.style.width = Math.min(10, shown.length + 0.3 - (shown.indexOf('.') === -1 ? 0 : 0.5)) + 'ch';
    var ok = hasAmount && hasCat;
    $saveBtn.disabled = !ok;
  }

  // ---------- Entry row rendering ----------
  function recentDateLabel(ts) {
    if (dayKey(ts) === dayKey(Date.now())) return 'Today';
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function createRecentRow(e) {
    var cat = getCat(e.categoryId);
    var note = String(e.note || '').trim();
    var row = document.createElement('div');
    row.className = 'activity-row recent-row';
    row.dataset.id = e.id;
    // The title button stretches over the row, so the whole row opens the editor.
    row.innerHTML = '<span class="cat-chip cat-chip--badge">' + iconBadge(cat, 'sm') + '</span>'
      + '<span class="row-main"><button type="button" class="row-title recent-open">' + escHtml(note || cat.name) + '</button>'
      + (note ? '<span class="row-sub">' + escHtml(cat.name) + '</span>' : '') + '</span>'
      + '<span class="recent-side"><span class="row-amt">' + fmtMoneyDisplay(e.amount) + '</span>'
      + '<span class="row-sub">' + escHtml(recentDateLabel(e.ts)) + '</span></span>'
      + '<span class="chevron" aria-hidden="true">›</span>';
    row.querySelector('.recent-open').addEventListener('click', function () { openEntryEditor(e.id); });

    if (e.hasReceipt) {
      var thumb = document.createElement('img');
      thumb.className = 'receipt-thumb is-loading';
      thumb.alt = '';
      row.insertBefore(thumb, row.querySelector('.recent-side'));
      idbGet('receipt:' + e.id).then(function (rec) {
        if (rec && rec.dataURL) {
          thumb.alt = 'Receipt';
          thumb.src = rec.dataURL;
          thumb.classList.remove('is-loading');
          return;
        }
        thumb.remove();
        // Flag kept on purpose: a restored entry should still say a receipt existed.
        var missing = document.createElement('span');
        missing.className = 'receipt-missing';
        missing.textContent = 'Photo missing';
        row.querySelector('.row-main').appendChild(missing);
      }).catch(function () {});
    }
    return row;
  }

  // ---------- Sort: bank rows the app could not file by itself ----------
  function unsortedGroups() {
    var groups = [];
    var byKey = {};
    entries.filter(function (e) { return e.needsCategory; }).sort(function (a, b) { return b.ts - a.ts; }).forEach(function (e) {
      var key = merchantMatchKey(e.note || e.bankText) || e.id;
      if (!byKey[key]) groups.push(byKey[key] = { key: key, list: [] });
      byKey[key].list.push(e);
    });
    return groups;
  }

  function renderSortCard() {
    var n = entries.filter(function (e) { return e.needsCategory; }).length;
    $('homeSortCard').hidden = !n || isViewMode();
    $('homeSortText').textContent = 'Sort ' + n + ' new transaction' + (n === 1 ? '' : 's');
  }

  function renderSortList() {
    var chips = categories.filter(function (c) { return c.id !== INCOME_CATEGORY_ID; }).map(function (c) {
      return '<button type="button" class="import-cat-chip" data-sort-cat="' + escHtml(c.id) + '">' + iconBadge(c, 'xs') + '<span>' + escHtml(c.name) + '</span></button>';
    }).join('') + '<button type="button" class="import-cat-chip" data-sort-cat="">Not spending</button>';
    $('sortList').innerHTML = unsortedGroups().map(function (g) {
      var e = g.list[0];
      var when = g.list.length > 1 ? g.list.length + ' purchases' : new Date(e.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      var total = g.list.reduce(function (s, x) { return s + x.amount; }, 0);
      return '<div class="sort-row" data-sort-key="' + escHtml(g.key) + '" role="group" aria-label="' + escHtml(e.note || 'Transaction') + '"><div class="sort-head"><span class="sort-name">' + escHtml(e.note || 'No description')
        + '</span><span class="sort-amt">' + fmtMoneyDisplay(total) + '</span></div><p class="sort-when">' + escHtml(when) + '</p><div class="import-cat-chips">' + chips + '</div></div>';
    }).join('');
    refreshIconObservers($('sortList'));
  }

  function fileUnsorted(row, catId) {
    var group = unsortedGroups().filter(function (g) { return g.key === row.dataset.sortKey; })[0];
    if (!group) return;
    var before = JSON.parse(JSON.stringify(entries));
    group.list.forEach(function (e) {
      delete e.needsCategory;
      if (catId) e.categoryId = catId;
      else e.isTransfer = true;
    });
    if (!saveEntries()) { entries = before; toast(saveFailedMessage(STORAGE_KEY)); return; }
    // The next one files itself.
    if (catId !== 'other') upsertImportRule(group.key, { categoryId: catId, isTransfer: !catId, countAsSpending: !!catId });
    renderAll();
    if (currentTab === 'report') renderReport();
    Motion.collapse(row, function () {
      renderSortList();
      if (unsortedGroups().length) return;
      $('sortSheet').classList.remove('show');
      toast('All sorted', true);
    });
  }

  $('homeSortCard').addEventListener('click', function () { renderSortList(); $('sortSheet').classList.add('show'); });
  $('sortDoneBtn').addEventListener('click', function () { $('sortSheet').classList.remove('show'); });
  $('sortSheet').addEventListener('click', function (e) {
    if (e.target === $('sortSheet')) { $('sortSheet').classList.remove('show'); return; }
    var chip = e.target.closest('[data-sort-cat]');
    if (chip) fileUnsorted(chip.closest('.sort-row'), chip.dataset.sortCat);
  });

  /** An empty list says so, with the one thing to do about it. */
  function emptyHTML(text, action, label) {
    return '<div class="empty">' + text + (action && !(isViewMode() && action !== 'clear')
      ? '<button type="button" class="btn-secondary" data-empty-action="' + action + '">' + label + '</button>' : '') + '</div>';
  }
  document.addEventListener('click', function (e) {
    var btn = e.target.closest && e.target.closest('[data-empty-action]');
    if (!btn) return;
    var action = btn.dataset.emptyAction;
    if (action === 'clear') {
      uiState.activityAccountId = '';
      if (/^month-/.test(uiState.activityRange)) uiState.activityRange = 'this-month';
      $searchInput.value = '';
      $filterCategory.value = '';
      $filterType.value = 'all';
      saveUI();
      renderEntries();
    } else if (action === 'all') setActivityRange('all');
    else {
      switchTab('add');
      if (action === 'recurring') $recurring.checked = true;
    }
  });

  function renderRecent() {
    renderSortCard();
    var recent = entries.filter(function (e) { return entryCountsAsSpending(e); })
      .sort(function (a, b) { return b.ts - a.ts; }).slice(0, 5);
    $('viewAllBtn').hidden = recent.length === 0;
    if (recent.length === 0) {
      $recentEl.innerHTML = emptyHTML('No expenses yet.', 'add', 'Add expense');
      return;
    }
    var frag = document.createDocumentFragment();
    recent.forEach(function (e) { frag.appendChild(createRecentRow(e)); });
    $recentEl.innerHTML = '';
    $recentEl.appendChild(frag);
    refreshIconObservers($recentEl);
  }

  function entryCountsAsSpending(e) {
    if (!e || typeof e.amount !== 'number') return false;
    if (isDepositEntry(e)) return false;
    if (e.isTransfer) return false;
    if (e.excluded) return false;
    if (e.countAsSpending === false) return false;
    return true;
  }

  function entrySpendingAmount(e) {
    return entryCountsAsSpending(e) ? e.amount : 0;
  }

  function endOfLocalDay(ts) {
    var d = new Date(ts);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).getTime();
  }

  function getActivityRangeBounds(rangeId, now) {
    now = now || new Date();
    var today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var y = today.getFullYear();
    var m = today.getMonth();
    var id = normalizeActivityRangeId(rangeId);

    if (id === 'all') {
      return {
        id: id,
        startMs: null,
        endMs: endOfLocalDay(today.getTime()),
        multiMonth: true,
        label: 'All time'
      };
    }
    if (id === 'this-month') {
      return {
        id: id,
        startMs: new Date(y, m, 1).getTime(),
        endMs: endOfLocalDay(today.getTime()),
        multiMonth: false,
        label: null
      };
    }
    if (id === 'last-month') {
      var lm = m - 1;
      var ly = y;
      if (lm < 0) { lm = 11; ly -= 1; }
      var lastDay = daysInMonth(ly, lm);
      return {
        id: id,
        startMs: new Date(ly, lm, 1).getTime(),
        endMs: endOfLocalDay(new Date(ly, lm, lastDay).getTime()),
        multiMonth: false,
        label: null
      };
    }
    if (/^month-/.test(id)) {
      var one = parseMonthGroupKey(id.slice(6));
      return {
        id: id,
        startMs: new Date(one.y, one.m, 1).getTime(),
        endMs: endOfLocalDay(new Date(one.y, one.m, daysInMonth(one.y, one.m)).getTime()),
        multiMonth: false,
        label: null
      };
    }
    if (id === '3-months') {
      var sm = m - 2;
      var sy = y;
      while (sm < 0) { sm += 12; sy -= 1; }
      return {
        id: id,
        startMs: new Date(sy, sm, 1).getTime(),
        endMs: endOfLocalDay(today.getTime()),
        multiMonth: true,
        label: null
      };
    }
    if (id === 'year') {
      return {
        id: id,
        startMs: new Date(y, 0, 1).getTime(),
        endMs: endOfLocalDay(today.getTime()),
        multiMonth: true,
        label: null
      };
    }
    return getActivityRangeBounds('this-month', now);
  }

  function entryInActivityRange(ts, bounds) {
    if (!bounds || bounds.id === 'all' || bounds.startMs == null) return true;
    return ts >= bounds.startMs && ts <= bounds.endMs;
  }

  function formatActivityRangePart(d) {
    return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function formatActivityRangeLabel(bounds) {
    if (!bounds) return '';
    if (bounds.label) return bounds.label;
    var start = new Date(bounds.startMs);
    var end = new Date(bounds.endMs);
    var startStr = formatActivityRangePart(start);
    var endStr = formatActivityRangePart(end);
    if (start.getFullYear() !== end.getFullYear()) {
      startStr += ', ' + start.getFullYear();
    }
    return startStr + ' \u2013 ' + endStr + ', ' + end.getFullYear();
  }

  function sumSpending(list) {
    return list.reduce(function (s, e) { return s + entrySpendingAmount(e); }, 0);
  }

  function buildActivityDisplayItems(list) {
    var hidden = {};
    var items = [];
    transferPairs.forEach(function (p) {
      if (p.unlinked) return;
      var a = null;
      var b = null;
      list.forEach(function (e) {
        if (e.id === p.entryIds[0]) a = e;
        if (e.id === p.entryIds[1]) b = e;
      });
      if (!a || !b) return;
      hidden[a.id] = true;
      hidden[b.id] = true;
      var acctA = getAccount(a.accountId);
      var acctB = getAccount(b.accountId);
      var bankE = acctA && acctA.type === 'bank' ? a : b;
      var cardE = acctA && acctA.type === 'credit_card' ? a : b;
      if (getAccount(bankE.accountId).type !== 'bank') {
        bankE = b;
        cardE = a;
      }
      var creditAcct = getAccount(cardE.accountId);
      items.push({
        kind: 'paired-transfer',
        pairId: p.id,
        pair: p,
        ts: Math.max(bankE.ts, cardE.ts),
        amount: bankE.amount,
        bankEntry: bankE,
        cardEntry: cardE,
        title: pairedTransferTitle(creditAcct),
        bankAcct: getAccount(bankE.accountId),
        cardAcct: creditAcct
      });
    });
    list.forEach(function (e) {
      if (hidden[e.id]) return;
      items.push({ kind: 'entry', entry: e, ts: e.ts });
    });
    return items;
  }

  function computeActivitySummary(displayItems, bounds) {
    var total = 0;
    var expenseCount = 0;
    var transferCount = 0;
    displayItems.forEach(function (it) {
      if (it.kind === 'paired-transfer') {
        transferCount++;
        return;
      }
      if (it.entry.isTransfer) transferCount++;
      else if (entryCountsAsSpending(it.entry)) {
        expenseCount++;
        total += it.entry.amount;
      }
    });
    return {
      total: total,
      expenseCount: expenseCount,
      transferCount: transferCount,
      count: expenseCount + transferCount,
      rangeLabel: formatActivityRangeLabel(bounds)
    };
  }

  function monthGroupKey(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1);
  }

  function parseMonthGroupKey(key) {
    var p = key.split('-');
    return { y: parseInt(p[0], 10), m: parseInt(p[1], 10) - 1 };
  }

  // "12.50" and "$12.5" find $12.50; "12" finds any amount from $12.00 to $12.99.
  function amountMatchesSearch(amount, q) {
    var typed = q.replace(/[$,\s]/g, '');
    if (!/^\d+(\.\d{0,2})?$/.test(typed)) return false;
    var text = Math.abs(amount).toFixed(2);
    return typed.indexOf('.') === -1 ? text.split('.')[0] === typed : text.indexOf(typed) === 0;
  }

  function getFilteredEntries() {
    var q = ($searchInput.value || '').toLowerCase().trim();
    var catFilter = $filterCategory.value;
    var typeFilter = $filterType.value;
    var sort = $filterSort.value;
    var bounds = getActivityRangeBounds(uiState.activityRange);

    var list = entries.slice();

    list = list.filter(function (e) { return entryInActivityRange(e.ts, bounds); });

    if (q) {
      list = list.filter(function (e) {
        var acct = getAccount(e.accountId);
        var catNames = entryParts(e).map(function (p) { return getCat(p.categoryId).name; });
        return [e.note, e.bankText, acct && acct.name].concat(catNames).some(function (text) {
          return text && String(text).toLowerCase().indexOf(q) !== -1;
        }) || amountMatchesSearch(e.amount, q);
      });
    }
    // One category: a split expense shows with only that category's part, so the total matches Home.
    if (catFilter) list = list.filter(function (e) { return entryAmountIn(e, catFilter) > 0; }).map(function (e) {
      return entryParts(e).length < 2 ? e
        : Object.assign({}, e, { categoryId: catFilter, amount: entryAmountIn(e, catFilter), splits: null, splitTotal: e.amount });
    });
    if (uiState.activityAccountId) {
      var acctId = uiState.activityAccountId;
      list = list.filter(function (e) {
        if (e.accountId === acctId) return true;
        var pair = getActivePairForEntry(e.id);
        if (!pair) return false;
        var otherId = pair.entryIds[0] === e.id ? pair.entryIds[1] : pair.entryIds[0];
        var other = getEntryById(otherId);
        return other && other.accountId === acctId;
      });
    }
    if (typeFilter === 'recurring') list = list.filter(function (e) { return !!e.recurringId; });
    else if (typeFilter === 'one-time') list = list.filter(function (e) { return !e.recurringId; });
    else if (typeFilter === 'with-receipt') list = list.filter(function (e) { return !!e.hasReceipt; });

    return sortEntriesList(list, sort);
  }

  function dayGroupTitle(ts) {
    var d = new Date(ts);
    var today = new Date();
    var yest = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
    if (d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate()) {
      return 'Today';
    }
    if (d.getFullYear() === yest.getFullYear() && d.getMonth() === yest.getMonth() && d.getDate() === yest.getDate()) {
      return 'Yesterday';
    }
    return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  function startOfDay(ts) {
    var d = new Date(ts);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }

  function parseActivityNoteForRow(noteRaw, catName) {
    var note = String(noteRaw || '').trim();
    if (!note) return { title: catName, noteTag: null };
    var parts = note.split(/\s*\u00B7\s*|\s*\u2022\s*/);
    if (parts.length >= 2) {
      return {
        title: parts[0].trim(),
        noteTag: parts.slice(1).join(' \u00B7 ').trim()
      };
    }
    return { title: note, noteTag: note };
  }

  function activitySubtitleLine(catName, titleText, noteTag) {
    catName = String(catName || '').trim();
    titleText = String(titleText || '').trim();
    var tag = noteTag != null ? String(noteTag).trim() : '';
    if (!tag) return catName;
    if (tag.toLowerCase() === titleText.toLowerCase()) return catName;
    return catName + ' \u00B7 ' + tag;
  }

  function createActivityRow(e) {
    var cat = getCat(e.categoryId);
    var row = document.createElement('div');
    row.className = 'activity-row';
    row.dataset.id = e.id;
    row.addEventListener('click', function (ev) {
      if (ev.target.closest && ev.target.closest('button')) return;
      if (isOtherAccountTransferEntry(e)) openOtherTransferSheet(e.id);
      else openEntryEditor(e.id);
    });
    if (e.isTransfer) row.classList.add('is-transfer-row');
    var chip = document.createElement('span');
    chip.className = 'cat-chip cat-chip--badge' + (e.isTransfer ? ' transfer-chip' : '');
    chip.innerHTML = e.isTransfer
      ? '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 7h9.5M13.5 7L11 4.5M13.5 7L11 9.5M16 13H6.5M6.5 13L9 10.5M6.5 13L9 15.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>'
      : iconBadge(cat, 'sm');
    var main = document.createElement('div');
    main.className = 'row-main';
    var title = document.createElement('div');
    title.className = 'row-title';
    var noteRaw = String(e.note || '').trim();
    var hasNote = !!noteRaw;
    var subBits = [];
    if (isOtherAccountTransferEntry(e)) {
      title.textContent = noteRaw || 'Transfer';
      subBits.push('Transfer \u00B7 Other account');
    } else if (isDepositEntry(e) && (e.categoryId === INCOME_CATEGORY_ID || isPaycheckDeposit(noteRaw))) {
      title.textContent = noteRaw || 'Paycheck';
      subBits.push(isPaycheckDeposit(noteRaw) || !noteRaw ? 'Paycheck' : 'Income');
    } else if (hasNote) {
      var parsed = parseActivityNoteForRow(noteRaw, cat.name);
      title.textContent = parsed.title;
      subBits.push(escHtml(activitySubtitleLine(entryCategoryNames(e), parsed.title, parsed.noteTag)));
    } else {
      title.textContent = entryCategoryNames(e);
    }
    if (e.splitTotal) subBits.push('Part of ' + fmtMoneyDisplay(e.splitTotal));
    if (e.recurringId) subBits.push('Recurring');
    if (e.hasReceipt) subBits.push(uiIcon('ui-camera', 'xs'));
    main.appendChild(title);
    // Which account, unless the list is already filtered to one.
    var acct = e.accountId && !e.isTransfer && !uiState.activityAccountId ? getAccount(e.accountId) : null;
    if (acct) subBits.push(escHtml(accountShortName(acct)));
    if (subBits.length) {
      var sub = document.createElement('div');
      sub.className = 'row-sub';
      var textSpan = document.createElement('span');
      textSpan.className = 'row-sub-text';
      textSpan.innerHTML = subBits.join(' · ');
      sub.appendChild(textSpan);
      main.appendChild(sub);
    }
    var amt = document.createElement('span');
    amt.className = 'row-amt' + (isDepositEntry(e) ? ' row-amt-in' : '');
    if (isOtherAccountTransferEntry(e) && !isDepositEntry(e)) {
      amt.textContent = fmtMoneyDisplay(e.amount);
    } else if (isDepositEntry(e)) {
      amt.textContent = '+' + fmtMoneyDisplay(e.amount);
    } else {
      amt.textContent = fmtMoneyDisplay(e.amount);
    }
    row.appendChild(chip);
    row.appendChild(main);
    row.appendChild(amt);
    return row;
  }

  function createPairedTransferActivityRow(item) {
    var row = document.createElement('div');
    row.className = 'activity-row is-transfer-row';
    row.dataset.pairId = item.pairId;
    row.addEventListener('click', function (ev) {
      if (ev.target.closest && ev.target.closest('button')) return;
      openTransferDetail(item.pairId);
    });
    var chip = document.createElement('span');
    chip.className = 'cat-chip transfer-chip';
    chip.innerHTML = '<svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 7h9.5M13.5 7L11 4.5M13.5 7L11 9.5M16 13H6.5M6.5 13L9 10.5M6.5 13L9 15.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    var main = document.createElement('div');
    main.className = 'row-main';
    var title = document.createElement('div');
    title.className = 'row-title';
    title.textContent = item.title;
    var sub = document.createElement('div');
    sub.className = 'row-sub';
    var fromName = item.bankAcct ? item.bankAcct.name : 'Bank';
    var toName = item.cardAcct ? item.cardAcct.name : 'Card';
    var fromShort = item.bankAcct ? accountShortName(item.bankAcct) : 'Bank';
    var toShort = item.cardAcct ? accountShortName(item.cardAcct) : 'Card';
    sub.textContent = 'Transfer \u00B7 ' + fromShort + ' \u2192 ' + toShort;
    main.appendChild(title);
    main.appendChild(sub);
    var right = document.createElement('div');
    right.className = 'row-amt-wrap';
    var amt = document.createElement('span');
    amt.className = 'row-amt';
    amt.textContent = fmtMoneyDisplay(item.amount);
    var linked = document.createElement('span');
    linked.className = 'row-linked';
    linked.innerHTML = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true" style="vertical-align:-1px;margin-right:4px"><path d="M4.5 6.5l1 1 3-3M5 2.5h-.5A2.5 2.5 0 002 5v.5M7 9.5h.5A2.5 2.5 0 0010 7V6.5" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>Linked';
    right.appendChild(amt);
    right.appendChild(linked);
    row.appendChild(chip);
    row.appendChild(main);
    row.appendChild(right);
    return row;
  }

  function appendActivityDisplayRow(parent, item) {
    if (item.kind === 'paired-transfer') parent.appendChild(createPairedTransferActivityRow(item));
    else parent.appendChild(createActivityRow(item.entry));
  }

  function sortEntriesList(list, sort) {
    var out = list.slice();
    if (sort === 'newest') {
      out.sort(function (a, b) { return b.ts - a.ts; });
    } else if (sort === 'oldest') {
      out.sort(function (a, b) { return a.ts - b.ts; });
    } else if (sort === 'highest') {
      out.sort(function (a, b) {
        if (b.amount !== a.amount) return b.amount - a.amount;
        return b.ts - a.ts;
      });
    } else if (sort === 'lowest') {
      out.sort(function (a, b) {
        if (a.amount !== b.amount) return a.amount - b.amount;
        return b.ts - a.ts;
      });
    }
    return out;
  }

  function syncActivityRangeChips() {
    var id = normalizeActivityRangeId(uiState.activityRange);
    Array.prototype.forEach.call(document.querySelectorAll('.activity-range-chip'), function (btn) {
      var on = btn.dataset.activityRange === id;
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
  }

  function activityIsNarrowed() {
    return !!($searchInput.value.trim() || getAccount(uiState.activityAccountId) || $filterCategory.value
      || $filterType.value !== 'all' || /^month-/.test(uiState.activityRange));
  }

  function updateActivityFilterBtnState() {
    if (!$activityFilterBtn) return;
    var active = !!getAccount(uiState.activityAccountId) || !!($filterCategory && $filterCategory.value)
      || ($filterType && $filterType.value !== 'all')
      || ($filterSort && $filterSort.value !== 'newest');
    $activityFilterBtn.classList.toggle('is-active', active);
  }

  function renderActivitySummary(displayItems) {
    if (!$activitySummaryRange) return;
    var bounds = getActivityRangeBounds(uiState.activityRange);
    var summary = computeActivitySummary(displayItems, bounds);
    $activitySummaryRange.textContent = summary.rangeLabel;
    Motion.roll($activitySummaryTotal, fmtMoneyDisplay(summary.total));
    if (summary.transferCount > 0) {
      $activitySummaryCount.textContent = summary.expenseCount + ' expense' + (summary.expenseCount === 1 ? '' : 's')
        + ' \u00B7 ' + summary.transferCount + ' transfer' + (summary.transferCount === 1 ? '' : 's');
    } else {
      $activitySummaryCount.textContent = summary.expenseCount + ' transaction' + (summary.expenseCount === 1 ? '' : 's');
    }
  }

  function renderActivityAccountSegments() {
    if (!$activityAccountSegments) return;
    ensureDefaultAccounts();
    var selected = uiState.activityAccountId || '';
    var html = '<button type="button" class="activity-account-segment" data-account-id="" aria-pressed="' + (selected ? 'false' : 'true') + '">All</button>';
    accounts.forEach(function (a) {
      var on = selected === a.id;
      html += '<button type="button" class="activity-account-segment" data-account-id="' + escHtml(a.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">'
        + accountMiniIconHTML(a) + escHtml(a.name) + '</button>';
    });
    $activityAccountSegments.innerHTML = html;
    Array.prototype.forEach.call($activityAccountSegments.querySelectorAll('.activity-account-segment'), function (btn) {
      btn.addEventListener('click', function () {
        var next = btn.dataset.accountId || '';
        if (uiState.activityAccountId === next) return;
        uiState.activityAccountId = next;
        saveUI();
        renderActivityAccountSegments();
        renderEntries();
      });
    });
  }

  function appendActivityDayGroup(parent, dayKey, dayItems) {
    var dayTotal = dayItems.reduce(function (s, it) {
      if (it.kind === 'paired-transfer') return s;
      return s + entrySpendingAmount(it.entry);
    }, 0);
    var block = document.createElement('div');
    block.className = 'activity-day-block';
    var hdr = document.createElement('div');
    hdr.className = 'activity-day-header';
    hdr.innerHTML = '<span>' + dayGroupTitle(dayKey) + '</span><span class="day-total">' + (dayTotal ? fmtMoneyDisplay(dayTotal) : '') + '</span>';
    block.appendChild(hdr);
    var group = document.createElement('div');
    group.className = 'activity-group';
    var rowsWrap = document.createElement('div');
    rowsWrap.className = 'activity-day-rows';
    dayItems.forEach(function (it) { appendActivityDisplayRow(rowsWrap, it); });
    group.appendChild(rowsWrap);
    block.appendChild(group);
    parent.appendChild(block);
  }

  function sortDisplayItems(items, sort) {
    var out = items.slice();
    if (sort === 'newest') {
      out.sort(function (a, b) { return b.ts - a.ts; });
    } else if (sort === 'oldest') {
      out.sort(function (a, b) { return a.ts - b.ts; });
    } else if (sort === 'highest') {
      out.sort(function (a, b) {
        var aa = a.kind === 'paired-transfer' ? a.amount : a.entry.amount;
        var bb = b.kind === 'paired-transfer' ? b.amount : b.entry.amount;
        if (bb !== aa) return bb - aa;
        return b.ts - a.ts;
      });
    } else if (sort === 'lowest') {
      out.sort(function (a, b) {
        var aa = a.kind === 'paired-transfer' ? a.amount : a.entry.amount;
        var bb = b.kind === 'paired-transfer' ? b.amount : b.entry.amount;
        if (aa !== bb) return aa - bb;
        return b.ts - a.ts;
      });
    }
    return out;
  }

  function renderEntries() {
    syncActivityRangeChips();
    renderActivityAccountSegments();
    renderActivityFilterChips();
    updateActivityFilterBtnState();
    var sort = $filterSort ? $filterSort.value : 'newest';
    var list = getFilteredEntries();
    var displayItems = sortDisplayItems(buildActivityDisplayItems(list), sort);
    var bounds = getActivityRangeBounds(uiState.activityRange);
    renderActivitySummary(displayItems);
    if ($entriesCt) $entriesCt.textContent = list.length === 1 ? '1 item' : list.length + ' items';
    if (displayItems.length === 0) {
      $entriesEl.innerHTML = !entries.length ? emptyHTML('No expenses yet.', 'add', 'Add expense')
        : activityIsNarrowed() ? emptyHTML('Nothing matches.', 'clear', 'Clear filters')
        : emptyHTML('Nothing in this time yet.', 'all', 'Show all');
      return;
    }
    var frag = document.createDocumentFragment();
    var useDayGroups = sort === 'newest' || sort === 'oldest';

    if (!useDayGroups) {
      var flat = document.createElement('div');
      flat.className = 'activity-group activity-flat';
      var flatRows = document.createElement('div');
      flatRows.className = 'activity-day-rows';
      displayItems.forEach(function (it) { appendActivityDisplayRow(flatRows, it); });
      flat.appendChild(flatRows);
      frag.appendChild(flat);
      $entriesEl.innerHTML = '';
      $entriesEl.appendChild(frag);
      if (lastSavedEntryId) {
        var savedRow = $entriesEl.querySelector('.activity-row[data-id="' + lastSavedEntryId + '"]');
        if (savedRow) playCatIcon(savedRow.querySelector('.cat-badge'));
        lastSavedEntryId = null;
      }
      refreshIconObservers($entriesEl);
      return;
    }

    if (bounds.multiMonth) {
      var monthMap = {};
      var monthOrder = [];
      displayItems.forEach(function (it) {
        var mk = monthGroupKey(it.ts);
        if (!monthMap[mk]) { monthMap[mk] = []; monthOrder.push(mk); }
        monthMap[mk].push(it);
      });
      if (sort === 'oldest') monthOrder.reverse();
      monthOrder.forEach(function (mk) {
        var monthItems = monthMap[mk];
        var mp = parseMonthGroupKey(mk);
        var block = document.createElement('div');
        block.className = 'activity-month-block';
        var monthHdr = document.createElement('div');
        monthHdr.className = 'activity-month-header';
        var monthTotal = monthItems.reduce(function (s, it) {
          if (it.kind === 'paired-transfer') return s;
          return s + entrySpendingAmount(it.entry);
        }, 0);
        monthHdr.innerHTML = '<div class="activity-month-left"><div class="activity-month-title">'
          + escHtml(monthName(new Date(mp.y, mp.m, 1)))
          + '</div><div class="activity-month-meta">'
          + monthItems.length + ' transaction' + (monthItems.length === 1 ? '' : 's')
          + '</div></div><div class="activity-month-total">' + fmtMoneyDisplay(monthTotal) + '</div>';
        block.appendChild(monthHdr);

        var dayGroups = {};
        var dayOrder = [];
        monthItems.forEach(function (it) {
          var dk = startOfDay(it.ts);
          if (!dayGroups[dk]) { dayGroups[dk] = []; dayOrder.push(dk); }
          dayGroups[dk].push(it);
        });
        if (sort === 'oldest') dayOrder.reverse();
        dayOrder.forEach(function (dk) {
          appendActivityDayGroup(block, dk, dayGroups[dk]);
        });
        frag.appendChild(block);
      });
    } else {
      var groups = {};
      var order = [];
      displayItems.forEach(function (it) {
        var k = startOfDay(it.ts);
        if (!groups[k]) { groups[k] = []; order.push(k); }
        groups[k].push(it);
      });
      order.forEach(function (k) {
        appendActivityDayGroup(frag, k, groups[k]);
      });
    }

    $entriesEl.innerHTML = '';
    $entriesEl.appendChild(frag);
    if (lastSavedEntryId) {
      var savedRow2 = $entriesEl.querySelector('.activity-row[data-id="' + lastSavedEntryId + '"]');
      if (savedRow2) playCatIcon(savedRow2.querySelector('.cat-badge'));
      lastSavedEntryId = null;
    }
    renderBulkRecategorizePrompt();
    refreshIconObservers($entriesEl);
  }

  function renderBulkRecategorizePrompt() {
    if (!pendingBulkRecategorize || !$entriesEl) return;
    var existing = $entriesEl.querySelector('.bulk-recat-prompt');
    if (existing) existing.remove();
    var anchor = $entriesEl.querySelector('.activity-row[data-id="' + pendingBulkRecategorize.anchorEntryId + '"]');
    if (!anchor) return;
    var p = pendingBulkRecategorize;
    var cat = getCat(p.categoryId);
    var card = document.createElement('div');
    card.className = 'bulk-recat-prompt';
    card.innerHTML = '<div class="bulk-recat-head"><div class="bulk-recat-icon" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="M4 6h12M4 10h8M4 14h10" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><path d="M14.5 13.5l2 2-3 3-2-2" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg></div>'
      + '<div class="bulk-recat-copy"><p class="bulk-recat-title">Also change ' + p.count + ' other ' + escHtml(p.merchantLabel) + ' to ' + escHtml(cat.name) + '?</p>'
      + '<p class="hint">And remember it for future imports. Matches any \u201c' + escHtml((p.merchantLabel || '').toUpperCase()) + ' STORE\u201d number.</p></div></div>'
      + '<div class="bulk-recat-actions"><button type="button" class="btn-secondary" data-bulk-dismiss>Not now</button>'
      + '<button type="button" class="save-btn" data-bulk-apply>Change all</button></div>';
    anchor.insertAdjacentElement('afterend', card);
    card.querySelector('[data-bulk-dismiss]').addEventListener('click', function () {
      pendingBulkRecategorize = null;
      card.remove();
    });
    card.querySelector('[data-bulk-apply]').addEventListener('click', function () {
      entries.forEach(function (e) {
        if (merchantMatchKey(e.note || e.bankText) !== p.merchantKey) return;
        e.categoryId = p.categoryId;
        delete e.needsCategory;
      });
      upsertImportRule(p.merchantKey, { categoryId: p.categoryId, isTransfer: false, countAsSpending: true });
      pendingBulkRecategorize = null;
      saveEntries();
      renderAll();
      toast('Updated matching entries', true);
    });
  }

  var transferFromY = 0;
  function closeTransferDetail() {
    if (!viewingTransferPairId) return;
    viewingTransferPairId = null;
    if ($transferDetailView) $transferDetailView.hidden = true;
    if ($entriesEl) $entriesEl.hidden = false;
    var card = $('activitySummaryCard');
    if (card) card.hidden = false;
    if ($activityAccountSegments) $activityAccountSegments.hidden = false;
    var chips = document.querySelector('.activity-range-chips');
    if (chips) chips.hidden = false;
    renderActivityFilterChips();
    window.scrollTo(0, transferFromY);
    syncScreenTitle($('tab-history'));
  }

  function openTransferDetail(pairId) {
    var pair = null;
    for (var i = 0; i < transferPairs.length; i++) {
      if (transferPairs[i].id === pairId) { pair = transferPairs[i]; break; }
    }
    if (!pair || pair.unlinked) return;
    if (!viewingTransferPairId) transferFromY = window.scrollY;
    viewingTransferPairId = pairId;
    renderTransferDetail(pair);
    if ($entriesEl) $entriesEl.hidden = true;
    var card = $('activitySummaryCard');
    if (card) card.hidden = true;
    if ($activityAccountSegments) $activityAccountSegments.hidden = true;
    var chips = document.querySelector('.activity-range-chips');
    if (chips) chips.hidden = true;
    $('activityFilterChips').hidden = true;
    if ($transferDetailView) $transferDetailView.hidden = false;
  }

  function renderTransferDetail(pair) {
    if (!$transferDetailBody || !pair) return;
    var a = getEntryById(pair.entryIds[0]);
    var b = getEntryById(pair.entryIds[1]);
    if (!a || !b) return;
    var acctA = getAccount(a.accountId);
    var acctB = getAccount(b.accountId);
    var bankE = acctA && acctA.type === 'bank' ? a : b;
    var cardE = acctA && acctA.type === 'credit_card' ? a : b;
    if (getAccount(bankE.accountId).type !== 'bank') {
      bankE = b;
      cardE = a;
    }
    var bankAcct = getAccount(bankE.accountId);
    var cardAcct = getAccount(cardE.accountId);
    var title = pairedTransferTitle(cardAcct);
    var html = '';
    html += '<div class="transfer-detail-hero">';
    html += '<div class="transfer-detail-icon"><svg width="28" height="28" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M4 7h9.5M13.5 7L11 4.5M13.5 7L11 9.5M16 13H6.5M6.5 13L9 10.5M6.5 13L9 15.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg></div>';
    html += '<div class="transfer-detail-title">' + escHtml(title) + '</div>';
    html += '<div class="transfer-detail-amount">' + fmtMoneyDisplay(bankE.amount) + '</div>';
    html += '<div class="transfer-detail-direction">' + escHtml(bankAcct ? bankAcct.name : 'Bank') + ' \u2192 ' + escHtml(cardAcct ? cardAcct.name : 'Card') + '</div>';
    html += '<div class="transfer-not-spending"><svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true"><path d="M3.5 7.2l2.2 2.2 5-5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>Not counted as spending</div>';
    html += '</div>';
    html += '<div class="transfer-section-label"><span>Matched pair</span><span style="color:var(--accent);font-size:13px;text-transform:none;letter-spacing:0;font-weight:600"><svg width="12" height="12" viewBox="0 0 12 12" fill="none" style="vertical-align:-1px;margin-right:4px"><path d="M4.5 6.5l1 1 3-3M5 2.5h-.5A2.5 2.5 0 002 5v.5M7 9.5h.5A2.5 2.5 0 0010 7V6.5" stroke="currentColor" stroke-width="1.1" stroke-linecap="round"/></svg>Linked</span></div>';
    html += '<div class="transfer-pair-card">';
    html += '<div class="transfer-pair-row">' + accountMiniIconHTML(bankAcct) + '<div class="transfer-pair-row-main"><div class="transfer-pair-row-title">' + escHtml(bankAcct ? bankAcct.name : 'Bank') + '</div><div class="transfer-pair-row-sub">Debit \u00B7 ' + escHtml(bankE.note || 'Payment') + '</div></div><div><div class="transfer-pair-row-amt">-' + fmtMoneyDisplay(bankE.amount) + '</div><div class="transfer-pair-row-date">' + new Date(bankE.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + '</div></div></div>';
    html += '<div class="transfer-pair-row">' + accountMiniIconHTML(cardAcct) + '<div class="transfer-pair-row-main"><div class="transfer-pair-row-title">' + escHtml(cardAcct ? cardAcct.name : 'Card') + '</div><div class="transfer-pair-row-sub">Payment credit \u00B7 ' + escHtml(cardE.note || 'Thank you') + '</div></div><div><div class="transfer-pair-row-amt">+' + fmtMoneyDisplay(cardE.amount) + '</div><div class="transfer-pair-row-date">' + new Date(cardE.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + '</div></div></div>';
    html += '</div>';
    if (pair.auto) {
      html += '<p class="transfer-auto-note"><span aria-hidden="true"><svg width="16" height="16" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6.25" stroke="currentColor"/><path d="M8 7v4M8 5.2h.01" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/></svg></span><span>Matched automatically: same amount, '
        + Math.max(1, Math.round(Math.abs(bankE.ts - cardE.ts) / MS_DAY)) + ' day' + (Math.abs(bankE.ts - cardE.ts) >= MS_DAY * 2 ? 's' : '') + ' apart, from your '
        + escHtml(bankAcct ? bankAcct.name : 'bank') + ' export and ' + escHtml(cardAcct ? cardAcct.name : 'card') + ' CSV.</span></p>';
    }
    html += '<div class="transfer-section-label">Details</div>';
    html += '<div class="transfer-details-card">';
    html += '<div class="transfer-details-row"><span>Type</span><span>Transfer</span></div>';
    html += '<div class="transfer-details-row"><span>Date</span><span>' + new Date(Math.min(bankE.ts, cardE.ts)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      + ' \u2013 ' + new Date(Math.max(bankE.ts, cardE.ts)).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) + '</span></div>';
    html += '<div class="transfer-details-row"><span>Sources</span><span>2 imports</span></div>';
    html += '</div>';
    html += '<button type="button" class="transfer-unlink-btn" id="transferUnlinkBtn">Unlink pair</button>';
    $transferDetailBody.innerHTML = html;
    var unlinkBtn = document.getElementById('transferUnlinkBtn');
    if (unlinkBtn) {
      unlinkBtn.addEventListener('click', function () {
        if (unlinkTransferPair(pair.id)) {
          saveEntries();
          closeTransferDetail();
          renderAll();
          toast('Transfer unlinked', true);
        }
      });
    }
  }

  function rebuildEditAccountSelect(selectedId) {
    if (!$editAccount) return;
    ensureDefaultAccounts();
    var html = '<option value="">None</option>';
    accounts.forEach(function (a) {
      html += '<option value="' + escHtml(a.id) + '"' + (selectedId === a.id ? ' selected' : '') + '>' + escHtml(a.name) + '</option>';
    });
    $editAccount.innerHTML = html;
  }

  function rebuildAddAccountSelect() {
    if (!$addAccountSelect) return;
    ensureDefaultAccounts();
    var html = '<option value="">None</option>';
    accounts.forEach(function (a) {
      html += '<option value="' + escHtml(a.id) + '">' + escHtml(a.name) + '</option>';
    });
    $addAccountSelect.innerHTML = html;
    $addAccountSelect.value = selectedAddAccountId || '';
  }

  function updateAddAccountPreview() {
    if (!$addAccountPreview) return;
    if (!selectedAddAccountId) {
      $addAccountPreview.textContent = 'None';
      if ($addAccountRowIcon) $addAccountRowIcon.innerHTML = accountIconSvg('bank');
      return;
    }
    var acct = getAccount(selectedAddAccountId);
    if (!acct) {
      $addAccountPreview.textContent = 'None';
      return;
    }
    $addAccountPreview.textContent = acct.name;
    if ($addAccountRowIcon) $addAccountRowIcon.innerHTML = accountMiniIconHTML(acct);
  }

  function createAccountRecord(name, type) {
    var id = 'acct-' + uid().slice(0, 8);
    var color = type === 'credit_card' ? '#748FFC' : '#20C997';
    accounts.push({ id: id, name: name, type: type, color: color });
    saveAccounts();
    return id;
  }

  // ---------- Undo ----------
  /** The row of an expense on the open screen, or its whole day when nothing else is in it. */
  function entryRow(id) {
    var el = document.querySelector('.screen:not([hidden]) .activity-row[data-id="' + id + '"]');
    var day = el && el.closest('.activity-day-block');
    return day && day.querySelectorAll('.activity-row').length === 1 ? day : el;
  }
  function softDeleteEntry(id) {
    var idx = -1;
    for (var i = 0; i < entries.length; i++) if (entries[i].id === id) { idx = i; break; }
    if (idx === -1) return;
    var entry = entries[idx];
    var prevEntries = entries;
    entries = entries.filter(function (e) { return e !== entry; });
    if (!saveEntries()) {
      entries = prevEntries;
      toast(saveFailedMessage(STORAGE_KEY));
      return false;
    }
    Motion.collapse(entryRow(id), renderAll);

    finishPendingDelete();
    pendingDelete = entry;
    pendingRestoreUndo = null;
    if (undoTimer) clearTimeout(undoTimer);
    $undoText.textContent = 'Deleted ' + fmtMoneyDisplay(entry.amount) + ' — ' + getCat(entry.categoryId).name;
    updateActivityStickyTop();
    $undoToast.classList.add('show');
    undoTimer = setTimeout(function () {
      $undoToast.classList.remove('show');
      finishPendingDelete();
    }, 9000);
  }
  // Undo is over: drop the deleted expense's photo, unless the expense is back.
  function finishPendingDelete() {
    var gone = pendingDelete;
    pendingDelete = null;
    if (!gone || !gone.hasReceipt || entries.some(function (e) { return e.id === gone.id; })) return;
    idbDelete('receipt:' + gone.id).catch(function () {});
  }
  function hideUndo() {
    $undoToast.classList.remove('show');
    if (undoTimer) clearTimeout(undoTimer);
    finishPendingDelete();
    pendingRestoreUndo = null;
  }
  if ($undoBtn) $undoBtn.addEventListener('click', function () {
    if (pendingRestoreUndo) {
      if (!applyStorageSnapshot(pendingRestoreUndo.storage)) {
        toast('Undo failed: storage is full. Restored data kept');
        return;
      }
      reloadAllStateFromStorage();
      idbReplaceAll(pendingRestoreUndo.receipts || []).then(function () {
        buildCategoryButtons();
        rebuildFilterDropdowns();
        renderAll();
        renderCategoryList();
        renderRecurringList();
        renderImportRulesList();
        buildYearSelect(true);
        renderReport();
        renderDataMetaLines();
        renderBackupReminder();
        toast('Previous data restored', true);
      }).catch(function () {
        toast('Undo brought back your data, but not every receipt photo');
      });
      pendingRestoreUndo = null;
      hideUndo();
      return;
    }
    if (pendingDelete) {
      entries.push(pendingDelete);
      saveEntries();
      renderAll();
      Motion.reveal(entryRow(pendingDelete.id));
      toast('Restored', true);
    }
    hideUndo();
  });

  // ---------- Summary / chart ----------
  function entryParts(e) { return window.ExpenseWrapped.entryParts(e); }

  /** "Groceries + Fun" for a split expense, else the one category's name. */
  function entryCategoryNames(e) {
    var names = [];
    entryParts(e).forEach(function (p) {
      var name = getCat(p.categoryId).name;
      if (names.indexOf(name) === -1) names.push(name);
    });
    return names.length > 2 ? names[0] + ' + ' + (names.length - 1) + ' more' : names.join(' + ');
  }

  /** How much of an expense belongs to one category (0 when none of it does). */
  function entryAmountIn(e, catId) {
    return Math.round(entryParts(e).reduce(function (s, p) { return p.categoryId === catId ? s + p.amount : s; }, 0) * 100) / 100;
  }

  function getSummaryData(y, m) {
    var monthEntries = entries.filter(function (e) {
      return isSameMonth(e.ts, y, m) && entryCountsAsSpending(e);
    });
    var total = 0;
    var byCat = {};
    categories.forEach(function (c) { byCat[c.id] = 0; });
    monthEntries.forEach(function (e) {
      total += e.amount;
      entryParts(e).forEach(function (p) { byCat[p.categoryId] = (byCat[p.categoryId] || 0) + p.amount; });
    });
    return { entries: monthEntries, total: total, byCat: byCat };
  }

  function getMonthTotal(y, m) {
    return entries
      .filter(function (e) { return isSameMonth(e.ts, y, m) && entryCountsAsSpending(e); })
      .reduce(function (s, e) { return s + e.amount; }, 0);
  }

  function reportMonthKey(y, m) {
    return y + '-' + pad2(m + 1);
  }

  function ymToIndex(y, m) {
    return y * 12 + m;
  }

  function indexToYm(idx) {
    var y = Math.floor(idx / 12);
    var m = idx - y * 12;
    if (m < 0) { m += 12; y -= 1; }
    return { y: y, m: m };
  }

  function addMonthsYM(y, m, delta) {
    return indexToYm(ymToIndex(y, m) + delta);
  }

  function compareYM(y1, m1, y2, m2) {
    return ymToIndex(y1, m1) - ymToIndex(y2, m2);
  }

  function earliestMonthWithData() {
    var minIdx = null;
    entries.forEach(function (e) {
      var d = new Date(e.ts);
      var idx = ymToIndex(d.getFullYear(), d.getMonth());
      if (minIdx === null || idx < minIdx) minIdx = idx;
    });
    return minIdx === null ? null : indexToYm(minIdx);
  }

  function computeReportChartWindow(selY, selM, count, now) {
    var curY = now.getFullYear();
    var curM = now.getMonth();
    if (compareYM(selY, selM, curY, curM) > 0) {
      selY = curY;
      selM = curM;
    }
    var before = count === 6 ? 3 : 6;
    var after = count === 6 ? 2 : 5;
    var selIdx = ymToIndex(selY, selM);
    var curIdx = ymToIndex(curY, curM);
    var monthsAfterSel = curIdx - selIdx;
    var startIdx;
    var endIdx;

    if (monthsAfterSel <= after) {
      endIdx = curIdx;
      startIdx = endIdx - (count - 1);
    } else {
      startIdx = selIdx - before;
      endIdx = selIdx + after;
      if (endIdx > curIdx) {
        endIdx = curIdx;
        startIdx = endIdx - (count - 1);
      }
    }

    var earliest = earliestMonthWithData();
    if (earliest) {
      var minStart = ymToIndex(earliest.y, earliest.m) - 2;
      if (startIdx < minStart) startIdx = minStart;
      endIdx = startIdx + (count - 1);
      if (endIdx > curIdx) {
        endIdx = curIdx;
        startIdx = endIdx - (count - 1);
      }
    }

    var slots = [];
    for (var i = 0; i < count; i++) {
      var ym = indexToYm(startIdx + i);
      slots.push({ y: ym.y, m: ym.m });
    }
    return slots;
  }

  function buildReportMonthSeries(selY, selM, count, now) {
    return computeReportChartWindow(selY, selM, count, now).map(function (slot) {
      var data = getSummaryData(slot.y, slot.m);
      return {
        y: slot.y,
        m: slot.m,
        key: reportMonthKey(slot.y, slot.m),
        total: data.total,
        byCat: data.byCat,
        entries: data.entries
      };
    });
  }

  function reportStackSegments(byCat) {
    var segs = categories.map(function (c) {
      return { cat: c, amt: byCat[c.id] || 0 };
    }).filter(function (s) { return s.amt > 0; });
    segs.sort(function (a, b) { return a.amt - b.amt; });
    return segs;
  }

  function reportChartCompareText(months, selY, selM) {
    if (!months.length) return '';
    var idx = -1;
    for (var i = 0; i < months.length; i++) {
      if (months[i].y === selY && months[i].m === selM) { idx = i; break; }
    }
    if (idx < 0) idx = months.length - 1;
    var cur = months[idx];
    var label = monthName(new Date(cur.y, cur.m, 1));
    var parts = [];
    if (idx > 0) {
      var prev = months[idx - 1].total;
      var diff = cur.total - prev;
      if (cur.total === 0 && prev === 0) {
        parts.push('No spending in ' + label + ' or the month before.');
      } else {
        var pct = prev > 0 ? Math.round((diff / prev) * 100) : (cur.total > 0 ? 100 : 0);
        var arrow = diff > 0 ? '↑' : diff < 0 ? '↓' : '→';
        var tone = diff > 0 ? 'up' : diff < 0 ? 'down' : 'flat';
        parts.push('<span class="trend-pill ' + tone + '">' + arrow + ' ' + fmtMoneyDisplay(Math.abs(diff))
          + (prev > 0 ? ' (' + (diff >= 0 ? '+' : '') + pct + '%)' : '')
          + '</span> <span class="trend-words">' + (isSameMonth(Date.now(), cur.y, cur.m) ? 'so far, vs all of ' : 'vs ')
          + new Date(months[idx - 1].y, months[idx - 1].m, 1).toLocaleDateString(undefined, { month: 'long' }) + '</span>');
      }
    } else if (months.length === 1) {
      parts.push(cur.total > 0
        ? 'First month in view — ' + fmtMoneyDisplay(cur.total) + ' total.'
        : 'No spending in ' + label + ' yet.');
    }
    return parts.join('');
  }

  var reportChartAnimGen = 0;
  var lastReportChartWindowStart = null;
  var reportChartPickLockUntil = 0;
  var reportChartLastPickAt = 0;
  var reportChartLastPickKey = '';
  var reportChartBlockClickUntil = 0;

  function reportChartLayout(monthCount, containerW) {
    var padL = 1;
    var padR = 30; // room for the "Avg" label
    var padT = 10;
    var padB = 28;
    var chartH = 196;
    var barGap = monthCount > 6 ? 4 : 6;
    var cw = Math.max(260, containerW || 300);
    var barW = Math.floor((cw - padL - padR - barGap * (monthCount - 1)) / monthCount);
    barW = Math.max(22, barW);
    if (monthCount <= 6) barW = Math.min(44, barW);
    // Spread the bars over the whole width instead of leaving the right side empty.
    if (monthCount > 1) barGap = Math.max(barGap, (cw - padL - padR - monthCount * barW) / (monthCount - 1));
    var chartW = padL + padR + monthCount * barW + barGap * (monthCount - 1);
    var fits = chartW <= cw + 1;
    if (fits && chartW < cw) chartW = cw;
    return { padL: padL, padR: padR, padT: padT, padB: padB, chartH: chartH, barGap: barGap, barW: barW, chartW: chartW, fits: fits };
  }

  function buildReportChartSvg(months, selY, selM, progress, layout) {
    var n = months.length;
    if (!n || !layout) return '';
    var chartW = layout.chartW;
    var chartH = layout.chartH;
    var padT = layout.padT;
    var padB = layout.padB;
    var padL = layout.padL;
    var padR = layout.padR;
    var plotH = chartH - padT - padB;
    var max = Math.max.apply(null, months.map(function (mo) { return mo.total; }));
    if (!max || max <= 0) max = 1;
    var withSpend = months.filter(function (mo) { return mo.total > 0; });
    var avg = withSpend.length
      ? withSpend.reduce(function (s, mo) { return s + mo.total; }, 0) / withSpend.length
      : 0;
    var barGap = layout.barGap;
    var barW = layout.barW;
    var p = Math.max(0, Math.min(1, progress));
    var svgClass = 'report-chart-svg' + (layout.fits ? ' report-chart-svg--fit' : '');
    var svg = '<svg class="' + svgClass + '" viewBox="0 0 ' + chartW + ' ' + chartH
      + '" role="img" aria-label="Monthly spending by category" preserveAspectRatio="xMinYMid meet">';
    if (avg > 0) {
      var avgY = padT + plotH - (avg / max) * plotH;
      svg += '<line class="report-avg-line" x1="' + padL + '" y1="' + avgY + '" x2="' + (chartW - padR)
        + '" y2="' + avgY + '" stroke-dasharray="4 4" />';
      svg += '<text class="report-avg-label" x="' + (chartW - 1) + '" y="' + (avgY + 4) + '" text-anchor="end">Avg</text>';
    }
    months.forEach(function (mo, i) {
      var x = padL + i * (barW + barGap);
      var baseY = padT + plotH;
      var isSel = mo.y === selY && mo.m === selM;
      svg += '<rect class="report-bar-track" x="' + x + '" y="' + padT + '" width="' + barW + '" height="' + plotH + '" rx="4" />';
      var yTop = baseY;
      reportStackSegments(mo.byCat).forEach(function (seg) {
        var h = (seg.amt / max) * plotH * p;
        if (h < 0.5) return;
        yTop -= h;
        svg += '<rect class="report-bar-seg" fill="' + safeColor(seg.cat.color) + '" x="' + x + '" y="' + yTop
          + '" width="' + barW + '" height="' + h + '" rx="2" />';
      });
      svg += '<rect class="report-bar-hit" tabindex="0" role="button" aria-label="' + escHtml(monthName(new Date(mo.y, mo.m, 1)))
        + '" data-report-month="' + mo.key + '" x="' + x + '" y="' + padT + '" width="' + barW + '" height="' + plotH + '" fill="transparent" />';
      if (isSel) {
        svg += '<rect class="report-bar-outline" x="' + (x - 1) + '" y="' + (padT - 1) + '" width="' + (barW + 2)
          + '" height="' + (plotH + 2) + '" rx="5" fill="none" />';
      }
      svg += '<text class="report-bar-label' + (isSel ? ' is-sel' : '') + '" x="' + (x + barW / 2) + '" y="' + (padT + plotH + 16)
        + '" text-anchor="middle">' + escHtml(monthShort(new Date(mo.y, mo.m, 1))) + '</text>';
    });
    svg += '</svg>';
    return svg;
  }

  function runReportChartWindowAnim(wrap, dir) {
    if (!wrap || !dir || prefersReducedMotion()) return;
    wrap.classList.remove('report-chart-window-anim', 'report-chart-window-left', 'report-chart-window-right');
    wrap.classList.add('report-chart-window-anim', dir > 0 ? 'report-chart-window-right' : 'report-chart-window-left');
    window.setTimeout(function () {
      wrap.classList.remove('report-chart-window-anim', 'report-chart-window-left', 'report-chart-window-right');
    }, 180);
  }

  function animateReportChart(months, selY, selM, scrollEl, windowAnimDir) {
    var wrap = document.getElementById('reportChartSvgWrap');
    if (!wrap) return;
    var containerW = wrap.clientWidth || 300;
    var layout = reportChartLayout(months.length, containerW);
    reportChartAnimGen += 1;
    var gen = reportChartAnimGen;
    runReportChartWindowAnim(wrap, windowAnimDir);
    function afterDraw() {
      if (scrollEl) scrollEl.scrollLeft = 0;
    }
    runChartAnim(250, function (t) {
      if (gen !== reportChartAnimGen) return;
      wrap.innerHTML = buildReportChartSvg(months, selY, selM, t, layout);
    }, afterDraw);
  }

  function selectReportMonthFromChart(monthKey) {
    var now = Date.now();
    if (now < reportChartPickLockUntil) return;
    if (monthKey === reportChartLastPickKey && now - reportChartLastPickAt < 450) return;
    if ($reportMonth.value === monthKey) return;
    reportChartPickLockUntil = now + 450;
    reportChartBlockClickUntil = now + 650;
    reportChartLastPickKey = monthKey;
    reportChartLastPickAt = now;
    $reportMonth.value = monthKey;
    updateMonthPillLabels();
    renderReport();
  }

  function sortReportTransactions(list, sort) {
    var out = list.slice();
    if (sort === 'largest') {
      out.sort(function (a, b) {
        if (b.amount !== a.amount) return b.amount - a.amount;
        return b.ts - a.ts;
      });
    } else if (sort === 'latest') {
      out.sort(function (a, b) { return b.ts - a.ts; });
    } else {
      out.sort(function (a, b) { return b.ts - a.ts; });
    }
    return out;
  }

  function recurringGroupLabel(g) {
    var best = null;
    Object.keys(g.labels).forEach(function (k) {
      if (!best || g.labels[k] > best.count) best = { text: k, count: g.labels[k] };
    });
    if (best) return best.text;
    return g.entries.length ? (g.entries[0].note || '').trim() : 'Purchase';
  }

  function groupRecurringEntries(list) {
    var groups = {};
    var order = [];
    list.forEach(function (e) {
      var key = descriptionMatchKey(e.note || '');
      if (!key) key = '__solo:' + (e.id || e.ts);
      if (!groups[key]) {
        groups[key] = { key: key, labels: {}, entries: [], total: 0 };
        order.push(key);
      }
      var raw = (e.note || '').trim();
      if (raw) groups[key].labels[raw] = (groups[key].labels[raw] || 0) + 1;
      groups[key].entries.push(e);
      groups[key].total += e.amount;
    });
    return order.map(function (k) {
      var g = groups[k];
      g.count = g.entries.length;
      g.label = recurringGroupLabel(g);
      g.entries.sort(function (a, b) { return b.ts - a.ts; });
      return g;
    }).sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count;
      return b.total - a.total;
    });
  }

  function splitRecurringGroups(groups) {
    var multi = [];
    var oneTime = [];
    groups.forEach(function (g) {
      if (g.count >= 2) multi.push(g);
      else oneTime.push(g);
    });
    return { multi: multi, oneTime: oneTime };
  }

  function renderReportTxRow(e, extra) {
    var d = new Date(e.ts);
    var cat = getCat(e.categoryId);
    var day = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    var note = String(e.note || '').trim();
    var text = note ? escHtml(note) + '<span class="report-tx-cat">' + escHtml(entryCategoryNames(e)) + '</span>' : escHtml(entryCategoryNames(e));
    return '<tr' + (extra ? ' class="report-tx-extra"' : '') + ' data-report-entry="' + escHtml(e.id) + '"><td class="report-tx-date">' + day + '</td><td class="report-cat-cell">'
      + '<span class="report-tx-label">' + iconBadge(cat, 'xs')
      + '<button type="button" class="report-tx-label-text">' + text + '</button></span></td>'
      + '<td class="report-tx-amt">' + fmtMoneyDisplay(e.amount) + '</td></tr>';
  }

  function renderRecurringGroupsHtml(groups) {
    var split = splitRecurringGroups(groups);
    var html = '<div class="report-recur-list">';
    split.multi.forEach(function (g) {
      html += '<details class="report-recur-group">';
      html += '<summary class="report-recur-summary">';
      html += '<span class="report-recur-title">' + escHtml(g.label) + '</span>';
      html += '<span class="report-recur-meta">';
      html += '<span class="report-recur-count">' + g.count + '×</span>';
      html += '<span class="report-recur-total">' + fmtMoneyDisplay(g.total) + '</span>';
      html += '</span></summary>';
      html += '<table class="report-table report-tx-table report-recur-table"><tbody>';
      g.entries.forEach(function (e) { html += renderReportTxRow(e); });
      html += '</tbody></table></details>';
    });
    if (split.oneTime.length) {
      var otEntries = [];
      var otTotal = 0;
      split.oneTime.forEach(function (g) {
        g.entries.forEach(function (e) {
          otEntries.push(e);
          otTotal += e.amount;
        });
      });
      otEntries.sort(function (a, b) { return b.ts - a.ts; });
      html += '<details class="report-recur-onetime">';
      html += '<summary class="report-recur-onetime-summary">';
      html += '<span class="report-recur-onetime-label">One-time</span>';
      html += '<span class="report-recur-meta report-recur-onetime-meta">';
      html += otEntries.length + ' charge' + (otEntries.length === 1 ? '' : 's');
      html += ' · ' + fmtMoneyDisplay(otTotal);
      html += '</span></summary>';
      html += '<table class="report-table report-tx-table report-recur-table"><tbody>';
      otEntries.forEach(function (e) { html += renderReportTxRow(e); });
      html += '</tbody></table></details>';
    }
    html += '</div>';
    return html;
  }

  function segButton(dataAttr, value, label, active) {
    return '<button type="button" class="seg-btn' + (active ? ' is-active' : '') + '" ' + dataAttr + '="' + value + '">' + label + '</button>';
  }

  var REPORT_TX_FIRST = 10;
  var reportTxShowAll = false;
  var lastReportTxMonth = '';
  var reportBodyWired = false;
  function wireReportBody() {
    if (reportBodyWired || !$reportBody) return;
    reportBodyWired = true;
    $reportBody.addEventListener('pointerup', function (e) {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      var monthHit = e.target.closest('[data-report-month]');
      if (!monthHit || !monthHit.dataset.reportMonth) return;
      e.preventDefault();
      e.stopPropagation();
      selectReportMonthFromChart(monthHit.dataset.reportMonth);
    }, true);
    $reportBody.addEventListener('click', function (e) {
      if (Date.now() < reportChartBlockClickUntil && e.target.closest('[data-report-month]')) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      var rangeBtn = e.target.closest('[data-report-range]');
      if (rangeBtn) {
        var n = parseInt(rangeBtn.dataset.reportRange, 10);
        if (n === 6 || n === 12) {
          uiState.reportChartMonths = n;
          saveUI();
          renderReport();
        }
        return;
      }
      var catBtn = e.target.closest('[data-report-cat]');
      if (catBtn) { openReportCategory(catBtn.dataset.reportCat); return; }
      var txRow = e.target.closest('[data-report-entry]');
      if (txRow) { openEntryEditor(txRow.dataset.reportEntry); return; }
      if (e.target.closest('#reportTxAllBtn')) {
        reportTxShowAll = true;
        renderReport();
        return;
      }
      var sortBtn = e.target.closest('[data-report-sort]');
      if (sortBtn) {
        var s = sortBtn.dataset.reportSort;
        if (s === 'latest' || s === 'largest' || s === 'recurring') {
          uiState.reportTxSort = s;
          saveUI();
          renderReport();
        }
      }
    });
  }

  // Income isn't spending, so a limit saved on it is kept but never used.
  function budgetFor(catId) {
    return catId !== 'income' && budgets[catId] > 0 ? budgets[catId] : 0;
  }

  function budgetCategories() {
    return categories.filter(function (c) { return c.id !== 'income'; });
  }

  function getTotalBudgetLimit() {
    return categories.reduce(function (sum, c) { return sum + budgetFor(c.id); }, 0);
  }

  function cssVar(name, fallback) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(name);
    return (v && v.trim()) ? v.trim() : fallback;
  }

  function prefersReducedMotion() {
    return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function prefersLightScheme() {
    return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches);
  }

  function easeOutCubic(t) { return 1 - Math.pow(1 - t, 3); }

  var summaryAnimId = null;
  var summaryAnimGen = 0;
  var selectedLegendCatId = null;
  var lastDonutData = null;
  var homeDonutIntroDone = false;

  function cancelSummaryAnim() {
    if (summaryAnimId) {
      cancelAnimationFrame(summaryAnimId);
      summaryAnimId = null;
    }
  }

  function runChartAnim(duration, onFrame, onDone) {
    cancelSummaryAnim();
    var gen = ++summaryAnimGen;
    if (prefersReducedMotion()) {
      onFrame(1);
      if (onDone) onDone();
      return;
    }
    var start = null;
    function frame(ts) {
      if (gen !== summaryAnimGen) return;
      if (!start) start = ts;
      var p = Math.min(1, (ts - start) / duration);
      onFrame(easeOutCubic(p));
      if (p < 1) summaryAnimId = requestAnimationFrame(frame);
      else {
        summaryAnimId = null;
        if (onDone) onDone();
      }
    }
    summaryAnimId = requestAnimationFrame(frame);
  }

  var DONUT_VIEW = 220;
  var DONUT_R_OUTER = 92;
  var DONUT_R_INNER = 58;
  var donutMeasureCanvas = null;
  var donutMeasureCtx = null;

  function measureDonutTextWidth(text, fontSizePx, fontWeight) {
    if (!donutMeasureCanvas) {
      donutMeasureCanvas = document.createElement('canvas');
      donutMeasureCtx = donutMeasureCanvas.getContext('2d');
    }
    if (!donutMeasureCtx) return String(text || '').length * fontSizePx * 0.56;
    donutMeasureCtx.font = (fontWeight || 400) + ' ' + fontSizePx
      + 'px -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif';
    return donutMeasureCtx.measureText(String(text || '')).width;
  }

  function layoutDonutCenter() {
    var wrap = $('donutWrap');
    if (!wrap || !$donutCenterValue || !$donutCenterLabel || !$donutCenterSub) return;
    var wrapW = wrap.getBoundingClientRect().width;
    if (wrapW < 8) return;

    var innerD = wrapW * ((DONUT_R_INNER * 2) / DONUT_VIEW);
    var box = innerD * 0.76;
    wrap.style.setProperty('--donut-inner-box', Math.round(box) + 'px');

    // The value uses tabular digits, so measure every digit as wide as a 0.
    var valueText = ($donutCenterValue.textContent || '').trim().replace(/\d/g, '0');
    var minVal = 11;
    var maxVal = 22;
    var valueSize = maxVal;
    var fitWidth = box * 0.96;

    while (valueSize > minVal && measureDonutTextWidth(valueText, valueSize, 700) > fitWidth) {
      valueSize -= 0.5;
    }

    var labelSize = Math.min(13, Math.max(10, Math.round(valueSize * 0.59)));
    var subSize = Math.min(12, Math.max(9, Math.round(valueSize * 0.55)));
    wrap.style.setProperty('--donut-center-value-size', valueSize.toFixed(2) + 'px');
    wrap.style.setProperty('--donut-center-label-size', labelSize + 'px');
    wrap.style.setProperty('--donut-center-sub-size', subSize + 'px');

    var labelWrap = $donutCenterLabel.querySelector('.donut-center-label-wrap');
    var nameSpan = $donutCenterLabel.querySelector('.donut-center-cat-name');
    if (nameSpan) nameSpan.style.maxWidth = '';

    if (nameSpan && labelWrap) {
      var catName = (nameSpan.textContent || '').trim();
      var minLabel = 9;
      var ls = labelSize;
      while (ls > minLabel && measureDonutTextWidth(catName, ls, 600) > fitWidth) {
        ls -= 0.5;
      }
      labelSize = ls;
      wrap.style.setProperty('--donut-center-label-size', ls.toFixed(2) + 'px');
      var labelShrink = 0;
      while (labelShrink < 10 && labelWrap.scrollWidth > box + 1 && ls > minLabel) {
        ls = Math.max(minLabel, ls - 0.5);
        wrap.style.setProperty('--donut-center-label-size', ls.toFixed(2) + 'px');
        labelShrink += 1;
      }
    }

    var stack = $('donutCenterStack');
    var maxH = box * 1.02;
    var vert = 0;
    while (stack && stack.scrollHeight > maxH && valueSize > minVal && vert < 14) {
      valueSize = Math.max(minVal, valueSize - 0.75);
      labelSize = Math.min(13, Math.max(9, Math.round(valueSize * 0.59)));
      subSize = Math.min(12, Math.max(9, Math.round(valueSize * 0.55)));
      wrap.style.setProperty('--donut-center-value-size', valueSize.toFixed(2) + 'px');
      wrap.style.setProperty('--donut-center-label-size', labelSize + 'px');
      wrap.style.setProperty('--donut-center-sub-size', subSize + 'px');
      vert += 1;
    }
  }

  function updateDonutCenter(catId, total, byCat) {
    if (!$donutCenterLabel || !$donutCenterValue || !$donutCenterSub) return;
    if (catId && byCat[catId] > 0) {
      var c = getCat(catId);
      var amt = byCat[catId];
      var pct = total > 0 ? Math.round((amt / total) * 100) : 0;
      $donutCenterLabel.innerHTML = '<span class="donut-center-label-wrap donut-center-label-wrap--stacked">' + iconBadge(c, 'xs') + '<span class="donut-center-cat-name">' + escHtml(c.name) + '</span></span>';
      $donutCenterValue.textContent = fmtMoneyDisplay(amt);
      $donutCenterSub.textContent = pct + '% of spending';
    } else if (total === 0) {
      $donutCenterLabel.textContent = 'Total';
      $donutCenterValue.textContent = fmtMoneyDisplay(0);
      $donutCenterSub.textContent = 'No spending this month';
    } else {
      $donutCenterLabel.textContent = 'Total';
      $donutCenterValue.textContent = fmtMoneyDisplay(total);
      $donutCenterSub.textContent = '';
    }
    layoutDonutCenter();
  }

  function polarToCartesian(cx, cy, r, angleDeg) {
    var rad = (angleDeg - 90) * Math.PI / 180;
    return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
  }

  function describeDonutArc(cx, cy, rOuter, rInner, startAngle, endAngle) {
    if (endAngle - startAngle >= 359.99) endAngle = startAngle + 359.99;
    var startOuter = polarToCartesian(cx, cy, rOuter, endAngle);
    var endOuter = polarToCartesian(cx, cy, rOuter, startAngle);
    var startInner = polarToCartesian(cx, cy, rInner, endAngle);
    var endInner = polarToCartesian(cx, cy, rInner, startAngle);
    var large = endAngle - startAngle <= 180 ? '0' : '1';
    return [
      'M', startOuter.x, startOuter.y,
      'A', rOuter, rOuter, 0, large, 0, endOuter.x, endOuter.y,
      'L', endInner.x, endInner.y,
      'A', rInner, rInner, 0, large, 1, startInner.x, startInner.y,
      'Z'
    ].join(' ');
  }

  function drawDonutFrame(byCat, total, progress, highlightId) {
    if (!$donutChart) return;
    var cx = DONUT_VIEW / 2;
    var cy = DONUT_VIEW / 2;
    var rOuter = DONUT_R_OUTER;
    var rInner = DONUT_R_INNER;
    var rows = categories
      .map(function (c) { return { c: c, amt: byCat[c.id] || 0 }; })
      .filter(function (r) { return r.amt > 0; })
      .sort(function (a, b) { return b.amt - a.amt; });

    if (total === 0 || rows.length === 0) {
      if ($donutChart) {
        $donutChart.innerHTML = '<circle cx="' + cx + '" cy="' + cy + '" r="' + rOuter + '" fill="none" stroke="' + cssVar('--raised', '#1F222B') + '" stroke-width="' + (rOuter - rInner) + '"/>';
      }
      return;
    }

    var html = '';
    var angle = 0;
    var dimOpacity = highlightId ? 0.35 : 1;
    rows.forEach(function (r) {
      var slice = (r.amt / total) * 360 * progress;
      if (slice < 0.05) return;
      var end = angle + slice;
      var path = describeDonutArc(cx, cy, rOuter, rInner, angle, end);
      var opacity = highlightId && highlightId !== r.c.id ? dimOpacity : 1;
      var strokeW = highlightId === r.c.id ? 3 : (prefersLightScheme() ? 1.5 : 0);
      html += '<path class="donut-seg" data-cat="' + escHtml(r.c.id) + '" d="' + path + '" fill="' + donutSegmentColor(safeColor(r.c.color)) + '"'
        + ' opacity="' + opacity + '" stroke="' + cssVar('--bg', '#0B0C10') + '" stroke-width="' + strokeW + '"/>';
      angle = end;
    });
    $donutChart.innerHTML = html;
  }

  function playHomeDonutIntro() {
    var wrap = $('donutWrap');
    if (!wrap || homeDonutIntroDone) return;
    homeDonutIntroDone = true;
    if (prefersReducedMotion()) return;
    wrap.classList.add('donut-wrap--fade-in');
    function onEnd(ev) {
      if (ev.animationName !== 'donut-wrap-fade-in') return;
      wrap.classList.remove('donut-wrap--fade-in');
      wrap.removeEventListener('animationend', onEnd);
    }
    wrap.addEventListener('animationend', onEnd);
  }

  if ($donutChart) $donutChart.addEventListener('click', function (e) {
    var path = e.target.closest ? e.target.closest('.donut-seg') : null;
    if (!path || !lastDonutData) return;
    var id = path.getAttribute('data-cat');
    var byCat = lastDonutData.byCat;
    var total = lastDonutData.total;
    selectedLegendCatId = selectedLegendCatId === id ? null : id;
    renderLegendInteractive(byCat, total);
    drawDonutFrame(byCat, total, 1, selectedLegendCatId);
    updateDonutCenter(selectedLegendCatId, total, byCat);
  });

  var lastSummaryYm = '';

  function prepareDonutChart(byCat, total) {
    lastDonutData = { byCat: byCat, total: total };
    $('categoryCard').hidden = total === 0;
    updateDonutCenter(selectedLegendCatId, total, byCat);
  }

  function renderLegendInteractive(byCat, total) {
    if (!$legendEl) return;
    var rows = categories
      .map(function (c) { return { c: c, amt: byCat[c.id] || 0 }; })
      .filter(function (r) { return r.amt > 0; })
      .sort(function (a, b) { return b.amt - a.amt; });
    $legendEl.innerHTML = '';
    rows.forEach(function (r) {
      var row = document.createElement('button');
      row.type = 'button';
      row.className = 'legend-row legend-btn' + (selectedLegendCatId === r.c.id ? ' active' : '');
      row.setAttribute('aria-pressed', selectedLegendCatId === r.c.id ? 'true' : 'false');
      var budgetLimit = budgetFor(r.c.id);
      var over = budgetLimit > 0 && r.amt > budgetLimit;
      var limitText = '';
      var budgetBar = '';
      if (budgetLimit > 0) {
        limitText = '<span class="legend-limit"> of ' + fmtMoneyDisplay(budgetLimit) + '</span>';
        budgetBar = '<div class="legend-budget-bar"><div class="legend-budget-fill' + (over ? ' over' : '')
          + '" style="width:' + Math.min(100, (r.amt / budgetLimit) * 100) + '%"></div></div>';
      }
      row.innerHTML = '<span class="name">' + iconBadge(r.c, 'sm') + escHtml(r.c.name) + '</span>'
        + '<span class="amt' + (over ? ' over' : '') + '">' + fmtMoneyDisplay(r.amt) + limitText + '</span>' + budgetBar;
      row.addEventListener('click', function () {
        selectedLegendCatId = selectedLegendCatId === r.c.id ? null : r.c.id;
        renderLegendInteractive(byCat, total);
        var activeRow = $legendEl.querySelector('.legend-row.active');
        if (activeRow) playCatIcon(activeRow.querySelector('.cat-badge'));
        drawDonutFrame(byCat, total, 1, selectedLegendCatId);
        updateDonutCenter(selectedLegendCatId, total, byCat);
      });
      $legendEl.appendChild(row);
    });
    refreshIconObservers($legendEl);
  }

  var dailyCtx = null;
  var chartDpr = Math.min(window.devicePixelRatio || 1, 2);

  function getDailyCtx() {
    if (!$dailyChart) return null;
    if (!dailyCtx) dailyCtx = $dailyChart.getContext('2d');
    return dailyCtx;
  }

  function sizeChartCanvas(canvas, ctx, cssH) {
    if (!canvas || !ctx) return { W: 0, H: 0 };
    var cssW = canvas.clientWidth || canvas.parentNode.clientWidth || 320;
    canvas.style.height = cssH + 'px';
    canvas.width = Math.round(cssW * chartDpr);
    canvas.height = Math.round(cssH * chartDpr);
    ctx.setTransform(chartDpr, 0, 0, chartDpr, 0, 0);
    return { W: cssW, H: cssH };
  }

  function getDailyTotals(y, m) {
    var days = daysInMonth(y, m);
    var arr = [];
    for (var d = 1; d <= days; d++) arr.push(0);
    entries.forEach(function (e) {
      var dt = new Date(e.ts);
      if (dt.getFullYear() === y && dt.getMonth() === m) {
        arr[dt.getDate() - 1] += entrySpendingAmount(e);
      }
    });
    return arr;
  }

  function drawDailyFrame(daily, y, m, progress) {
    var dctx = getDailyCtx();
    if (!dctx || !$dailyChart) return;
    var total = daily.reduce(function (s, v) { return s + v; }, 0);
    $('dailyCard').hidden = total === 0;
    if (total === 0) return;
    var dim = sizeChartCanvas($dailyChart, dctx, 200);
    var W = dim.W, H = dim.H;
    dctx.clearRect(0, 0, W, H);
    var budget = getTotalBudgetLimit();
    var now = new Date();
    var isCurrentMonth = y === now.getFullYear() && m === now.getMonth();
    var dayOfMonth = isCurrentMonth ? now.getDate() : daysInMonth(y, m);

    var cum = [];
    var run = 0;
    daily.forEach(function (v) { run += v; cum.push(run); });
    var lastCumDayIdx = isCurrentMonth ? Math.max(0, dayOfMonth - 1) : daily.length - 1;
    var cumAtEnd = cum[lastCumDayIdx] || 0;
    var maxY = Math.max(cumAtEnd, budget || 0, total) * 1.08 || 1;

    if (isCurrentMonth && dayOfMonth > 0) {
      var pace = (total / dayOfMonth) * daysInMonth(y, m);
      $dailySubtitle.textContent = 'On pace for ' + fmtMoneyDisplay(pace) + ' by month end';
    }
    $dailySubtitle.hidden = !isCurrentMonth;

    var padR = 8, padT = 10, padB = 22;
    dctx.font = '10px -apple-system, sans-serif';
    var yAxisTop = fmtMoneyDisplay(maxY);
    var padL = Math.max(48, Math.ceil(dctx.measureText(yAxisTop).width) + 10);
    var chartW = W - padL - padR;
    var chartH = H - padT - padB;
    var n = daily.length;
    var gap = 2;
    var barW = Math.max(2, (chartW - gap * (n - 1)) / n);

    dctx.strokeStyle = cssVar('--border', '#2a2f3d');
    dctx.lineWidth = 1;
    dctx.beginPath();
    dctx.moveTo(padL, padT + chartH);
    dctx.lineTo(padL + chartW, padT + chartH);
    dctx.stroke();

    daily.forEach(function (v, i) {
      var x = padL + i * (barW + gap);
      var h = Math.max(0, (v / maxY) * chartH * progress);
      var yBar = padT + chartH - h;
      dctx.fillStyle = cssVar('--card-2', '#1f232e');
      dctx.fillRect(x, padT + chartH - 1, barW, 1);
      if (v > 0 && h >= 1) {
        dctx.fillStyle = cssVar('--accent', '#4dabf7');
        dctx.globalAlpha = 0.85;
        roundRect(dctx, x, yBar, barW, h, 2);
        dctx.fill();
        dctx.globalAlpha = 1;
      }
    });

    if (budget > 0) {
      dctx.setLineDash([4, 4]);
      dctx.strokeStyle = cssVar('--success', '#51cf66');
      dctx.lineWidth = 1.5;
      dctx.beginPath();
      for (var d = 1; d <= n; d++) {
        var bx = padL + (d - 0.5) * (barW + gap);
        var by = padT + chartH - (budget * (d / n) / maxY) * chartH;
        if (d === 1) dctx.moveTo(bx, by);
        else dctx.lineTo(bx, by);
      }
      dctx.stroke();
      dctx.setLineDash([]);
    }

    dctx.strokeStyle = cssVar('--text', '#e8ecf3');
    dctx.lineWidth = 2;
    dctx.lineJoin = 'round';
    dctx.beginPath();
    var lastX = 0, lastY = 0;
    cum.forEach(function (c, i) {
      if (i > lastCumDayIdx) return;
      var cx = padL + (i + 0.5) * (barW + gap);
      var cy = padT + chartH - (c / maxY) * chartH * progress;
      if (i === 0) dctx.moveTo(cx, cy);
      else dctx.lineTo(cx, cy);
      lastX = cx; lastY = cy;
    });
    dctx.stroke();
    if (progress > 0.9 && isCurrentMonth && lastCumDayIdx >= 0) {
      dctx.fillStyle = cssVar('--accent', '#4dabf7');
      dctx.beginPath();
      dctx.arc(lastX, lastY, 4, 0, Math.PI * 2);
      dctx.fill();
    }

    dctx.fillStyle = cssVar('--text-dim', '#8b93a7');
    dctx.font = '10px -apple-system, sans-serif';
    dctx.textAlign = 'left';
    dctx.textBaseline = 'middle';
    dctx.fillText(yAxisTop, 2, padT + 8);
    dctx.fillText(fmtMoneyDisplay(0), 2, padT + chartH);

    var leg = '';
    if (budget > 0) {
      leg += '<span class="mini-leg"><span class="swatch dash green"></span>Budget pace</span>';
    }
    leg += '<span class="mini-leg"><span class="swatch line"></span>Cumulative</span>';
    leg += '<span class="mini-leg"><span class="swatch bar"></span>Daily</span>';
    if ($dailyLegend) $dailyLegend.innerHTML = leg;
  }

  function prepareDailyChart(y, m) {
    return getDailyTotals(y, m);
  }

  function renderHeroBudget(y, m, total) {
    if (!$heroBudgetWrap) return;
    var budget = getTotalBudgetLimit();
    if (budget <= 0) {
      $heroBudgetWrap.hidden = true;
      return;
    }
    $heroBudgetWrap.hidden = false;
    var pct = Math.min(100, Math.round((total / budget) * 100));
    var left = Math.max(0, budget - total);
    var now = new Date();
    var isCurrent = y === now.getFullYear() && m === now.getMonth();
    var dim = daysInMonth(y, m);
    var daysLeft = isCurrent ? Math.max(0, dim - now.getDate()) : 0;
    var fillColor = pct >= 100 ? cssVar('--danger', '#FF5A5F') : pct >= 80 ? cssVar('--warn', '#F5A524') : cssVar('--accent', '#5B8CFF');
    $heroBudgetFill.style.width = pct + '%';
    $heroBudgetFill.style.background = fillColor;
    if ($heroBudgetMeta) {
      $heroBudgetMeta.textContent = total > budget
        ? fmtMoneyDisplay(total - budget) + ' over ' + fmtMoneyDisplay(budget)
        : fmtMoneyDisplay(left) + ' left of ' + fmtMoneyDisplay(budget);
    }
    var daysEl = $('heroBudgetDays');
    if (daysEl) daysEl.textContent = daysLeft > 0 ? daysLeft + (daysLeft === 1 ? ' day left' : ' days left') : '';
    if ($heroBudgetPace && isCurrent && dim > 0) {
      var expectedPct = Math.min(100, (now.getDate() / dim) * 100);
      $heroBudgetPace.hidden = false;
      $heroBudgetPace.style.left = expectedPct + '%';
    } else if ($heroBudgetPace) {
      $heroBudgetPace.hidden = true;
    }
  }

  function updateMonthPillLabels() {
    if ($summaryMonth && $summaryMonthPillLabel && $summaryMonth.value) {
      var p = $summaryMonth.value.split('-');
      $summaryMonthPillLabel.textContent = monthName(new Date(parseInt(p[0], 10), parseInt(p[1], 10) - 1, 1));
    }
    if ($reportMonth && $reportMonthPillLabel && $reportMonth.value) {
      var rp = $reportMonth.value.split('-');
      $reportMonthPillLabel.textContent = monthName(new Date(parseInt(rp[0], 10), parseInt(rp[1], 10) - 1, 1));
    }
  }

  function shiftMonthInput(input, delta) {
    if (!input || !input.value) return;
    var p = input.value.split('-');
    var y = parseInt(p[0], 10);
    var m = parseInt(p[1], 10) - 1 + delta;
    if (m < 0) { m = 11; y -= 1; }
    if (m > 11) { m = 0; y += 1; }
    input.value = y + '-' + pad2(m + 1);
    input.dispatchEvent(new Event('change'));
    updateMonthPillLabels();
  }

  function renderTotals() {
    var val = $summaryMonth.value;
    var y, m;
    if (val) {
      var p = val.split('-');
      y = parseInt(p[0], 10); m = parseInt(p[1], 10) - 1;
    } else {
      var now = new Date();
      y = now.getFullYear(); m = now.getMonth();
      $summaryMonth.value = y + '-' + pad2(m + 1);
    }
    var data = getSummaryData(y, m);
    var ymKey = y + '-' + m;
    if (ymKey !== lastSummaryYm) {
      selectedLegendCatId = null;
      lastSummaryYm = ymKey;
    }
    updateMonthPillLabels();
    renderHeroBudget(y, m, data.total);
    updateHomeRecapTeaser();
    Motion.roll($totalVal, fmtMoneyDisplay(data.total));
    prepareDonutChart(data.byCat, data.total);
    renderLegendInteractive(data.byCat, data.total);
    var dailyTotals = prepareDailyChart(y, m);
    renderHomeForecastCard();
    if ($donutChart) {
      drawDonutFrame(data.byCat, data.total, 1, selectedLegendCatId);
      playHomeDonutIntro();
    }
    if ($dailyChart) {
      runChartAnim(250, function (p) {
        drawDailyFrame(dailyTotals, y, m, p);
      }, function () {
        drawDailyFrame(dailyTotals, y, m, 1);
      });
    }
  }

  function roundRect(ctx, x, y, w, h, r) {
    if (w <= 0 || h <= 0) return;
    if (w < r * 2) r = w / 2;
    if (h < r * 2) r = h / 2;
    if (r <= 0) {
      ctx.rect(x, y, w, h);
      return;
    }
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  // ---------- Yearly summary (Reports) ----------
  function renderYearlySummary() {
    var year = parseInt($yearSelect.value, 10) || new Date().getFullYear();
    var months = [];
    for (var m = 0; m < 12; m++) {
      months.push({ month: m, total: getMonthTotal(year, m) });
    }
    var yearTotal = months.reduce(function (s, mo) { return s + mo.total; }, 0);
    var maxMonth = Math.max.apply(null, months.map(function (mo) { return mo.total; })) || 1;
    var active = months.filter(function (mo) { return mo.total > 0; });
    var avgMonth = active.length > 0 ? yearTotal / active.length : 0;
    var best = months.reduce(function (b, mo) { return mo.total > b.total ? mo : b; }, months[0]);

    var html = '';
    html += '<div class="summary-row total"><span class="label">Year total</span><span class="value">' + fmtMoneyDisplay(yearTotal) + '</span></div>';
    html += '<div class="summary-row"><span class="label">Monthly average</span><span class="value">' + fmtMoneyDisplay(avgMonth) + '</span></div>';
    if (best && best.total > 0) {
      html += '<div class="summary-row"><span class="label">Highest month</span><span class="value">' + monthShort(new Date(year, best.month, 1)) + ' (' + fmtMoneyDisplay(best.total) + ')</span></div>';
    }
    html += '<div style="margin-top:12px;">';
    months.forEach(function (mo) {
      if (mo.total === 0) return;
      var pct = (mo.total / maxMonth) * 100;
      html += '<div class="month-bar-row">'
        + '<span class="month-name">' + monthShort(new Date(year, mo.month, 1)) + '</span>'
        + '<div class="bar-wrap"><div class="bar-fill" style="width:' + pct + '%;"></div></div>'
        + '<span class="month-amt">' + fmtMoneyDisplay(mo.total) + '</span></div>';
    });
    html += '</div>';
    $yearlySummary.innerHTML = html;
  }

  function buildYearSelect(force) {
    var years = {};
    entries.forEach(function (e) { years[new Date(e.ts).getFullYear()] = true; });
    years[new Date().getFullYear()] = true;
    var sorted = Object.keys(years).map(Number).sort(function (a, b) { return b - a; });
    var current = sorted.join(',');
    if (!force && $yearSelect.dataset.years === current) return;
    $yearSelect.dataset.years = current;
    var prev = $yearSelect.value;
    var html = '';
    sorted.forEach(function (y) { html += '<option value="' + y + '">' + y + '</option>'; });
    $yearSelect.innerHTML = html;
    if (prev && sorted.indexOf(parseInt(prev, 10)) !== -1) $yearSelect.value = prev;
  }

  // ---------- Spending Wrapped (1.7 story slides) ----------
  function buildWrappedPayload(y, m) {
    if (!EW) return { y: y, m: m, empty: true, slides: [] };
    return EW.buildWrappedData({
      entries: entries,
      categories: categories,
      budgets: budgets,
      recurringItems: recurringItems,
      accounts: accounts,
      y: y,
      m: m
    });
  }

  function computeRecapData(y, m) {
    var data = getSummaryData(y, m);
    var wrapped = buildWrappedPayload(y, m);
    return {
      y: y,
      m: m,
      total: data.total,
      entryCount: data.entries.length,
      wrapped: wrapped
    };
  }

  var wrappedMonth = null;
  var wrappedPayload = null;
  var wrappedSlideIndex = 0;

  function monthLong(y, m) { return new Date(y, m, 1).toLocaleDateString(undefined, { month: 'long' }); }
  function wrappedMonthTitle(y, m) { return monthLong(y, m) + ' ' + y; }

  function renderWrappedSlideHtml(slideId, d, parts) {
    if (slideId === 'total') {
      var cmp = d.compare && d.vsLast;
      var cmpLine = '';
      if (cmp) {
        var less = d.vsLast.diff < 0;
        cmpLine = '<p class="wrapped-hero-sub">' + fmtMoneyDisplay(Math.abs(d.vsLast.diff)) + (less ? ' less' : ' more') + ' than '
          + escHtml(monthLong(d.bars[d.bars.length - 2].y, d.bars[d.bars.length - 2].m)) + '</p>';
      }
      var maxBar = 0;
      d.bars.forEach(function (b) { if (b.total > maxBar) maxBar = b.total; });
      var barsHtml = d.bars.map(function (b, i) {
        var h = maxBar > 0 ? Math.max(12, Math.round((b.total / maxBar) * 112)) : 12;
        var cls = b.isCurrent ? ' wrapped-bar-current' : '';
        return '<div class="wrapped-mini-bar' + cls + '">'
          + '<span class="wrapped-mini-bar-val">' + fmtMoneyDisplay(b.total) + '</span>'
          + '<span class="wrapped-mini-bar-fill" style="--h:' + h + 'px;--i:' + i + '"></span>'
          + '<span class="wrapped-mini-bar-label">' + escHtml(b.label) + '</span></div>';
      }).join('');
      var avg = d.vsAvg3 ? '<div class="wrapped-card wrapped-card--dim wrapped-purchase-row wrapped-purchase-row--plain"><div><strong>3-month average</strong>'
        + '<p class="wrapped-stat-sub">' + fmtMoneyDisplay(d.vsAvg3.avg) + '</p></div>'
        + '<span class="wrapped-cat-amt' + (d.vsAvg3.diff < 0 ? ' wrapped-good' : '') + '">' + fmtMoneySigned(d.vsAvg3.diff) + '</span></div>' : '';
      return '<div class="wrapped-slide" data-slide="total">'
        + '<div class="wrapped-hero">'
        + '<span class="wrapped-kicker">You spent</span>'
        + '<p class="wrapped-hero-num">' + fmtMoneyDisplay(d.total) + '</p>'
        + cmpLine
        + '<div class="wrapped-mini-bars">' + barsHtml + '</div></div>'
        + avg + '</div>';
    }
    if (slideId === 'topCategory') {
      var top = d.top;
      var stack = d.categories.map(function (row) {
        return '<span class="wrapped-stack-seg" style="width:' + row.sharePct + '%;background:' + safeColor(row.cat.color) + '"></span>';
      }).join('');
      var rows = d.categories.map(function (row) {
        return '<div class="wrapped-cat-row"><span class="wrapped-cat-icon">' + iconBadge(row.cat, 'sm') + '</span>'
          + '<span class="wrapped-cat-name">' + escHtml(row.cat.name) + '</span>'
          + '<span class="wrapped-cat-pct">' + row.sharePct + '%</span>'
          + '<span class="wrapped-cat-amt">' + fmtMoneyDisplay(row.amount) + '</span></div>';
      }).join('');
      var chLine = '';
      if (top.changeFromLast != null) {
        chLine = Math.abs(top.changeFromLast) < 0.005 ? 'Same as last month · ' + top.sharePct + '% of spending' : (top.changeFromLast >= 0 ? 'Up ' : 'Down ') + fmtMoneyDisplay(Math.abs(top.changeFromLast))
          + ' from last month · ' + top.sharePct + '% of spending';
      } else {
        chLine = top.sharePct + '% of spending';
      }
      return '<div class="wrapped-slide" data-slide="topCategory">'
        + '<div class="wrapped-hero">'
        + '<span class="wrapped-kicker">Top category</span>'
        + '<span class="wrapped-hero-icon">' + iconBadge(top.cat, 'md') + '</span>'
        + '<h2 class="wrapped-hero-title">' + escHtml(top.cat.name) + '</h2>'
        + '<p class="wrapped-hero-num">' + fmtMoneyDisplay(top.amount) + '</p>'
        + '<p class="wrapped-hero-sub">' + escHtml(chLine) + '</p></div>'
        + '<div class="wrapped-card wrapped-card--dim"><span class="wrapped-kicker">All categories</span>'
        + '<div class="wrapped-stack-bar">' + stack + '</div>'
        + '<div class="wrapped-cat-list">' + rows + '</div></div></div>';
    }
    if (slideId === 'regulars') {
      var hero = '';
      if (d.regular) {
        hero = '<div class="wrapped-hero">'
          + '<span class="wrapped-kicker">Most visited</span>'
          + '<h2 class="wrapped-hero-title">' + escHtml(d.regular.name) + '</h2>'
          + '<p class="wrapped-hero-num">' + d.regular.visits + ' visits</p>'
          + '<p class="wrapped-hero-sub">' + fmtMoneyDisplay(d.regular.total) + ' total · about '
          + fmtMoneyDisplay(d.regular.avg) + ' a visit</p></div>';
      }
      var fun = '';
      if (d.fun) {
        fun = '<div class="wrapped-card wrapped-card--dim wrapped-row-card">'
          + '<span class="wrapped-row-icon">' + uiIcon('coffee', 'sm') + '</span>'
          + '<div><strong>' + d.fun.count + ' ' + d.fun.label + '</strong>'
          + '<p class="wrapped-stat-sub">One every ' + (Math.round(d.fun.daysBetween * 10) / 10) + ' days · '
          + fmtMoneyDisplay(d.fun.total) + '</p></div></div>';
      }
      var chips = '';
      if (d.newPlaces && d.newPlaces.length) {
        var newCount = d.newPlaces.length + (d.newPlacesOverflow || 0);
        chips = '<div class="wrapped-card wrapped-card--dim"><span class="wrapped-kicker">' + newCount + (newCount === 1 ? ' new place</span>' : ' new places</span>')
          + '<div class="wrapped-chips">' + d.newPlaces.map(function (n) {
            return '<span class="wrapped-chip">' + escHtml(n) + '</span>';
          }).join('')
          + (d.newPlacesOverflow ? '<span class="wrapped-chip wrapped-chip--more">+' + d.newPlacesOverflow + ' more</span>' : '')
          + '</div></div>';
      }
      return '<div class="wrapped-slide" data-slide="regulars">' + hero + fun + chips + '</div>';
    }
    if (slideId === 'bigMoments') {
      var day = d.biggestDay;
      var dayLabel = new Date(day.ts).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
      var wk = d.weekday;
      var wkMax = 0;
      wk.totals.forEach(function (v) { if (v > wkMax) wkMax = v; });
      var wkBars = wk.totals.map(function (v, i) {
        var h = wkMax > 0 ? Math.max(6, Math.round((v / wkMax) * 64)) : 6;
        var cls = i === wk.topIndex ? ' wrapped-bar-current wrapped-bar-pink' : '';
        return '<span class="wrapped-wday-bar' + cls + '" style="--h:' + h + 'px;--i:' + i + '"></span>';
      }).join('');
      var wkLabels = wk.labels.map(function (l, i) {
        return '<span' + (i === wk.topIndex ? ' class="wrapped-wday-active"' : '') + '>' + l + '</span>';
      }).join('');
      var purchaseCard = '';
      if (d.biggestPurchase) {
        purchaseCard = '<div class="wrapped-card wrapped-card--dim"><span class="wrapped-kicker">Biggest purchase</span>'
          + '<div class="wrapped-purchase-row"><span class="wrapped-row-icon">' + iconBadge(d.biggestPurchase.cat, 'sm') + '</span>'
          + '<div><strong>' + escHtml(d.biggestPurchase.merchant) + '</strong>'
          + '<p class="wrapped-stat-sub">' + escHtml(d.biggestPurchase.cat.name) + ' · '
          + new Date(d.biggestPurchase.ts).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' }) + '</p></div>'
          + '<span class="wrapped-cat-amt">' + fmtMoneyDisplay(d.biggestPurchase.amount) + '</span></div></div>';
      }
      return '<div class="wrapped-slide" data-slide="bigMoments">'
        + '<div class="wrapped-hero">'
        + '<span class="wrapped-kicker">Biggest day</span>'
        + '<p class="wrapped-hero-num wrapped-hero-num--text">' + escHtml(dayLabel) + '</p>'
        + '<p class="wrapped-hero-sub">' + fmtMoneyDisplay(day.total) + ' at ' + day.stops + (day.stops === 1 ? ' place</p>' : ' places</p>')
        + '<p class="wrapped-hero-detail">' + escHtml(day.merchants.join(' · ')) + '</p></div>'
        + purchaseCard
        + '<div class="wrapped-card wrapped-card--dim"><span class="wrapped-kicker">By weekday</span>'
        + '<div class="wrapped-wday-chart">' + wkBars + '</div>'
        + '<div class="wrapped-wday-labels">' + wkLabels + '</div>'
        + '<p class="wrapped-stat-sub">' + wk.topSharePct + '% on ' + wk.topName + 's</p></div></div>';
    }
    if (slideId === 'recurring') {
      var worth = d.worthLook.map(function (w) {
        var sub = w.type === 'new'
          ? 'New · ' + new Date(w.item.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
          : (w.prevAmount ? 'Was ' + fmtMoneyDisplay(w.prevAmount) + ' last month' : escHtml(w.item.cat.name));
        return '<div class="wrapped-purchase-row"><span class="wrapped-row-icon">' + uiIcon('ticket', 'sm') + '</span>'
          + '<div><strong>' + escHtml(w.item.name) + '</strong><p class="wrapped-stat-sub">' + sub + '</p></div>'
          + '<span class="wrapped-cat-amt">' + fmtMoneyDisplay(w.item.amount) + '</span></div>';
      }).join('');
      var steadyNames = d.steady.names.join(', ');
      if (d.steady.count > d.steady.names.length) steadyNames += ' + ' + (d.steady.count - d.steady.names.length) + ' more';
      return '<div class="wrapped-slide" data-slide="recurring">'
        + '<div class="wrapped-hero">'
        + '<span class="wrapped-kicker">Recurring</span>'
        + '<p class="wrapped-hero-num">' + fmtMoneyDisplay(d.total) + '</p>'
        + '<p class="wrapped-hero-sub">' + d.count + ' charges · ' + d.sharePct + '% of spending</p></div>'
        + (worth ? '<div class="wrapped-card wrapped-card--dim"><span class="wrapped-kicker">Changed this month</span>' + worth + '</div>' : '')
        + '<div class="wrapped-card wrapped-card--dim wrapped-row-card">'
        + '<div><strong class="wrapped-steady-line">' + d.steady.count + ' unchanged</strong>'
        + '<p class="wrapped-stat-sub">' + escHtml(steadyNames) + '</p></div>'
        + '<span class="wrapped-cat-amt">' + fmtMoneyDisplay(d.steady.total) + '</span></div></div>';
    }
    if (slideId === 'budgets') {
      var rows = d.rows.map(function (r) {
        var status = r.over ? fmtMoneyDisplay(r.spent - r.limit) + ' over' : '';
        var cls = r.over ? 'wrapped-budget-over' : 'wrapped-budget-ok';
        return '<div class="wrapped-budget-row"><div class="wrapped-budget-head">'
          + '<span class="wrapped-cat-icon">' + iconBadge(r.cat, 'sm') + '</span>'
          + '<span class="wrapped-cat-name">' + escHtml(r.cat.name) + '</span>'
          + '<span class="wrapped-budget-ratio">' + fmtMoneyDisplay(r.spent) + ' of ' + fmtMoneyDisplay(r.limit) + '</span>'
          + (status ? '<span class="wrapped-budget-status ' + cls + '">' + status + '</span>' : '') + '</div>'
          + '<div class="wrapped-budget-track"><div class="wrapped-budget-fill ' + cls + '" style="width:' + r.pct + '%"></div></div></div>';
      }).join('');
      var under = d.totalDelta >= 0;
      return '<div class="wrapped-slide" data-slide="budgets">'
        + '<div class="wrapped-hero">'
        + '<span class="wrapped-kicker">Budgets</span>'
        + '<p class="wrapped-hero-num">' + d.onTrack + ' of ' + d.totalCategories + '</p>'
        + '<p class="wrapped-hero-sub">on budget · ' + fmtMoneyDisplay(Math.abs(d.totalDelta)) + (under ? ' under' : ' over') + ' in total</p></div>'
        + '<div class="wrapped-card wrapped-card--dim"><span class="wrapped-kicker">By category</span>' + rows + '</div></div>';
    }
    if (slideId === 'winsAccounts') {
      var winHero = '';
      if (d.win) {
        winHero = '<div class="wrapped-hero">'
          + '<span class="wrapped-kicker">Biggest drop</span>'
          + '<span class="wrapped-hero-icon">' + iconBadge(d.win.cat, 'md') + '</span>'
          + '<h2 class="wrapped-hero-title">' + escHtml(d.win.cat.name) + '</h2>'
          + '<p class="wrapped-hero-num" >−' + Math.abs(d.win.pct) + '%</p>'
          + '<p class="wrapped-hero-sub">' + fmtMoneyDisplay(d.win.prev) + ' to ' + fmtMoneyDisplay(d.win.cur) + '</p></div>';
      }
      var stack = d.accounts.map(function (a) {
        return '<span class="wrapped-stack-seg" style="width:' + a.sharePct + '%;background:' + safeColor(a.color) + '"></span>';
      }).join('');
      var acctRows = d.accounts.map(function (a) {
        return '<div class="wrapped-purchase-row"><span class="wrapped-dot" style="background:' + safeColor(a.color) + '"></span>'
          + '<div><strong>' + escHtml(a.name) + '</strong><p class="wrapped-stat-sub">' + a.sharePct + '%</p></div>'
          + '<span class="wrapped-cat-amt">' + fmtMoneyDisplay(a.amount) + '</span></div>';
      }).join('');
      return '<div class="wrapped-slide" data-slide="winsAccounts">' + winHero
        + '<div class="wrapped-card wrapped-card--dim"><span class="wrapped-kicker">How you paid</span>'
        + '<div class="wrapped-stack-bar">' + stack + '</div>' + acctRows + '</div></div>';
    }
    if (slideId === 'summary') {
      var tiles = d.tiles.map(function (t) {
        if (!t) return '';
        var title = t.titleMoney != null ? fmtMoneyDisplay(t.titleMoney) : escHtml(t.title || '');
        var sub = t.subMoney != null ? fmtMoneyDisplay(t.subMoney) + (t.subSuffix || '') : escHtml(t.sub || '');
        return '<div class="wrapped-summary-tile"><span class="wrapped-kicker">' + escHtml(t.label) + '</span>'
          + '<strong>' + title + '</strong><span class="wrapped-stat-sub">' + sub + '</span></div>';
      }).join('');
      var cmp = '';
      if (d.compare && d.vsLastPct != null) {
        cmp = '<p class="wrapped-summary-cmp">'
          + Math.abs(d.vsLastPct) + '% ' + (d.vsLastPct <= 0 ? 'less' : 'more') + ' than last month</p>';
      }
      return '<div class="wrapped-slide wrapped-slide--summary" data-slide="summary" id="wrappedSummaryCard">'
        + '<div class="wrapped-summary-card">'
        + '<p class="wrapped-kicker">You spent</p>'
        + '<p class="wrapped-summary-total">' + fmtMoneyDisplay(d.total) + '</p>'
        + cmp
        + '<div class="wrapped-summary-grid">' + tiles + '</div>'
        + '</div>'
        + '<button type="button" class="wrapped-share-btn" id="wrappedShareBtn">Share as image</button></div>';
    }
    return '';
  }

  function renderWrappedStories(payload) {
    wrappedPayload = payload;
    wrappedSlideIndex = 0;
    $wrappedTopTitle.textContent = wrappedMonthTitle(payload.y, payload.m);
    $wrappedProgress.innerHTML = payload.slides.map(function () { return '<span class="wrapped-progress-seg"></span>'; }).join('');
    $wrappedSlides.innerHTML = payload.slides.map(function (s) { return renderWrappedSlideHtml(s.id, s.data, payload); }).join('');
    Array.prototype.forEach.call($wrappedSlides.children, function (el, i) {
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', (i + 1) + ' of ' + payload.slides.length);
    });
    if (EI && EI.hydrateUiIcons) EI.hydrateUiIcons($wrappedSlides);
    refreshIconObservers($wrappedSlides);
  }

  /** Depth: the slide in the middle is full size, its neighbours are smaller and dimmer (--away 0 to 1). */
  function placeWrappedSlides() {
    var slides = $wrappedSlides.children;
    if (!slides.length) return;
    var middle = $wrappedSlides.scrollLeft + $wrappedSlides.clientWidth / 2;
    var best = 0;
    var nearest = Infinity;
    Array.prototype.forEach.call(slides, function (el, i) {
      var off = Math.abs(el.offsetLeft + el.offsetWidth / 2 - middle);
      el.style.setProperty('--away', Math.min(1, off / el.offsetWidth).toFixed(3));
      if (off < nearest) { nearest = off; best = i; }
    });
    wrappedSlideIndex = best;
    slides[best].classList.add('is-seen'); // its bars grow the first time it is in front
    Array.prototype.forEach.call($wrappedProgress.children, function (el, i) {
      el.classList.toggle('is-on', i <= best);
      el.classList.toggle('is-current', i === best);
    });
  }

  function wrappedGo(i) {
    var el = $wrappedSlides.children[i];
    if (!el) return;
    $wrappedSlides.scrollTo({
      left: el.offsetLeft + el.offsetWidth / 2 - $wrappedSlides.clientWidth / 2,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth'
    });
  }

  function openWrappedModal(y, m, from) {
    var payload = buildWrappedPayload(y, m);
    if (payload.empty) { toast('No spending in ' + monthLong(y, m)); return; }
    wrappedMonth = { y: y, m: m };
    renderWrappedStories(payload);
    Motion.expand(from, function () { return $wrappedStories; }, function () {
      $wrappedModal.classList.add('show');
      $wrappedModal.setAttribute('aria-hidden', 'false');
      $wrappedSlides.scrollLeft = 0;
      placeWrappedSlides();
    }, true);
  }

  function closeWrappedModal() {
    $wrappedModal.classList.remove('show');
    $wrappedModal.setAttribute('aria-hidden', 'true');
  }

  function drawWrappedToCanvas(payload, cb) {
    var summary = payload && payload.parts && payload.parts.summary;
    if (!summary) { cb(null); return; }
    var w = 390;
    var h = 680;
    var canvas = document.createElement('canvas');
    canvas.width = w * 2;
    canvas.height = h * 2;
    var ctx = canvas.getContext('2d');
    ctx.scale(2, 2);
    var g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#5B8CFF');
    g.addColorStop(1, '#9B6BFF');
    ctx.fillStyle = g;
    roundRect(ctx, 16, 16, w - 32, h - 32, 28);
    ctx.fill();

    ctx.fillStyle = '#fff';
    ctx.font = '600 15px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(wrappedMonthTitle(payload.y, payload.m), 36, 56);
    ctx.font = '700 44px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(fmtMoneyDisplay(summary.total), 36, 108);
    if (summary.compare && summary.vsLastPct != null) {
      ctx.font = '500 14px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.85)';
      ctx.fillText(Math.abs(summary.vsLastPct) + '% ' + (summary.vsLastPct <= 0 ? 'less' : 'more') + ' than last month', 36, 132);
    }

    var tiles = summary.tiles;
    var tx = 32;
    var tw = (w - 64 - 14) / 2;
    var th = 92;
    var rowGap = 14;
    var gridH = 3 * th + 2 * rowGap;
    var ty = 148 + Math.max(0, (h - 148 - 72 - gridH) / 2);
    tiles.forEach(function (t, i) {
      if (!t) return;
      var col = i % 2;
      var row = Math.floor(i / 2);
      var x = tx + col * (tw + 14);
      var y = ty + row * (th + rowGap);
      ctx.fillStyle = 'rgba(0,0,0,0.22)';
      roundRect(ctx, x, y, tw, th, 14);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.65)';
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(t.label.toUpperCase(), x + 14, y + 26);
      ctx.fillStyle = '#fff';
      ctx.font = '700 17px -apple-system, BlinkMacSystemFont, sans-serif';
      var tileTitle = t.titleMoney != null ? fmtMoneyDisplay(t.titleMoney) : (t.title || '');
      ctx.fillText(tileTitle, x + 14, y + 50);
      ctx.fillStyle = 'rgba(255,255,255,0.8)';
      ctx.font = '500 13px -apple-system, BlinkMacSystemFont, sans-serif';
      var tileSub = t.subMoney != null ? fmtMoneyDisplay(t.subMoney) + (t.subSuffix || '') : (t.sub || '');
      ctx.fillText(tileSub, x + 14, y + 72);
    });

    ctx.fillStyle = 'rgba(255,255,255,0.9)';
    ctx.font = '600 13px -apple-system, sans-serif';
    ctx.fillText('Expense Logger', 36, h - 48);

    canvas.toBlob(function (blob) { cb(blob); }, 'image/png');
  }

  function shareWrapped() {
    if (!wrappedMonth || !wrappedPayload) return;
    if (wrappedPayload.empty) { toast('Nothing to share'); return; }
    drawWrappedToCanvas(wrappedPayload, function (blob) {
      if (!blob) { toast('Could not create image'); return; }
      var file = new File([blob], 'expense-wrapped.png', { type: 'image/png' });
      if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: 'Spending Wrapped' }).catch(function () {});
      } else {
        var a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'expense-wrapped.png';
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); }, 500);
        toast('Image saved', true);
      }
    });
  }

  function updateHomeRecapTeaser() {
    if (!$homeRecapCard) return;
    var now = new Date();
    if (now.getDate() > 7) { $homeRecapCard.hidden = true; return; }
    var pm = now.getMonth() - 1, py = now.getFullYear();
    if (pm < 0) { pm = 11; py -= 1; }
    var key = py + '-' + pm;
    if (uiState.dismissedWrapped && uiState.dismissedWrapped[key]) {
      $homeRecapCard.hidden = true;
      return;
    }
    var recap = computeRecapData(py, pm);
    if (recap.entryCount === 0) { $homeRecapCard.hidden = true; return; }
    $homeRecapCard.hidden = false;
    if ($homeRecapText) {
      $homeRecapText.textContent = 'Spending Wrapped for ' + new Date(py, pm, 1).toLocaleDateString(undefined, { month: 'long' });
    }
  }

  function dismissSplash() {
    markBootCompleted();
    hideSplashVisualOnly();
    if (window.__elPendingSwReload && !swReloading) {
      window.__elPendingSwReload = false;
      try {
        if (sessionStorage.getItem(SW_RELOAD_GUARD) === '1') return;
      } catch (e) {}
      reloadForUpdate();
    }
  }

  function clearHomeForecastError() {
    var el = $('homeForecastError');
    if (el) el.hidden = true;
  }

  function showHomeForecastError(msg) {
    var card = $('homeForecastCard');
    if (card) card.hidden = true;
    var el = $('homeForecastError');
    var txt = $('homeForecastErrorText');
    if (txt && msg) txt.textContent = msg;
    if (el) el.hidden = false;
  }

  function showHomeBootError(msg) {
    var el = $('homeBootError');
    var txt = $('homeBootErrorText');
    if (txt && msg) txt.textContent = msg;
    if (el) el.hidden = false;
  }

  function logBootSectionError(section, err) {
    try {
      console.error('[ExpenseLogger] ' + section, err && err.message ? err.message : err);
    } catch (e) {}
  }

  function updateActivityStickyTop() {
    var wrap = document.querySelector('#tab-history:not([hidden]) .screen-header-wrap')
      || document.querySelector('.screen-header-wrap');
    if (wrap) {
      var h = wrap.getBoundingClientRect().height;
      document.documentElement.style.setProperty('--activity-day-sticky-top', Math.max(44, Math.round(h)) + 'px');
    }
    var tab = $('tabBar');
    if (tab) {
      var tabTop = tab.getBoundingClientRect().top;
      var offset = Math.max(56, Math.ceil(window.innerHeight - tabTop) + 8);
      document.documentElement.style.setProperty('--tab-bar-offset', offset + 'px');
    }
  }

  function initScreenTitleObservers() {
    Array.prototype.forEach.call(document.querySelectorAll('.screen-header-wrap'), function (wrap) {
      var sentinel = wrap.previousElementSibling;
      if (!sentinel || !sentinel.classList || !sentinel.classList.contains('title-sentinel')) return;
      if (!window.IntersectionObserver) return;
      new IntersectionObserver(function (entries) {
        entries.forEach(function (en) {
          // A hidden screen is not scrolled: its title must be full size when it opens.
          wrap.classList.toggle('compact', !en.isIntersecting && wrap.offsetHeight > 0);
          updateActivityStickyTop();
        });
      }, { root: null, threshold: 0, rootMargin: '-1px 0px 0px 0px' }).observe(sentinel);
    });
    updateActivityStickyTop();
    window.addEventListener('resize', function () {
      updateActivityStickyTop();
      layoutDonutCenter();
    });
  }

  /** A category on Reports opens its transactions for that month in Activity. */
  function openReportCategory(catId) {
    var month = $reportMonth.value || monthGroupKey(Date.now());
    var today = endOfLocalDay(Date.now());
    var ahead = entries.some(function (e) { return e.ts > today && monthGroupKey(e.ts) === month; });
    var prev = new Date();
    prev.setDate(0);
    uiState.activityRange = month === monthGroupKey(Date.now()) && !ahead ? 'this-month'
      : month === monthGroupKey(prev.getTime()) ? 'last-month' : 'month-' + month;
    uiState.activityAccountId = '';
    $searchInput.value = '';
    $filterCategory.value = catId;
    $filterType.value = 'all';
    $filterSort.value = 'newest';
    switchTab('history', true);
  }

  /** What Activity is narrowed to. Tapping one takes it away. */
  function renderActivityFilterChips() {
    var host = $('activityFilterChips');
    if (!host) return;
    var chips = [];
    if (/^month-/.test(uiState.activityRange)) {
      var p = parseMonthGroupKey(uiState.activityRange.slice(6));
      chips.push(['month', monthName(new Date(p.y, p.m, 1))]);
    }
    var acct = getAccount(uiState.activityAccountId);
    if (acct) chips.push(['account', acct.name]);
    if ($filterCategory.value) chips.push(['category', getCat($filterCategory.value).name]);
    if ($filterType.value !== 'all') chips.push(['type', $filterType.options[$filterType.selectedIndex].text]);
    host.hidden = !chips.length;
    host.innerHTML = chips.map(function (c) {
      return '<button type="button" class="activity-filter-chip" data-clear-filter="' + c[0] + '" aria-label="Remove filter: ' + escHtml(c[1]) + '">'
        + escHtml(c[1]) + '<span aria-hidden="true">\u00D7</span></button>';
    }).join('');
  }

  function clearActivityFilter(kind) {
    if (kind === 'month') uiState.activityRange = 'this-month';
    if (kind === 'account') uiState.activityAccountId = '';
    if (kind === 'category') $filterCategory.value = '';
    if (kind === 'type') $filterType.value = 'all';
    saveUI();
    renderEntries();
  }

  function setActivityRange(rangeId) {
    var next = normalizeActivityRangeId(rangeId);
    if (uiState.activityRange === next) return;
    uiState.activityRange = next;
    saveUI();
    renderEntries();
  }

  function wireActivityFilters() {
    $('activityFilterChips').addEventListener('click', function (e) {
      var chip = e.target.closest('[data-clear-filter]');
      if (chip) clearActivityFilter(chip.dataset.clearFilter);
    });
    Array.prototype.forEach.call(document.querySelectorAll('.activity-range-chip'), function (btn) {
      btn.addEventListener('click', function () {
        setActivityRange(btn.dataset.activityRange);
      });
    });
    if ($activityFilterBtn && $activityFilterModal) {
      $activityFilterBtn.addEventListener('click', function () {
        $activityFilterModal.classList.add('show');
      });
    }
    if ($activityFilterDoneBtn && $activityFilterModal) {
      $activityFilterDoneBtn.addEventListener('click', function () {
        $activityFilterModal.classList.remove('show');
      });
      $activityFilterModal.addEventListener('click', function (ev) {
        if (ev.target === $activityFilterModal) $activityFilterModal.classList.remove('show');
      });
    }
  }

  // ---------- Report view ----------
  // Money into bank accounts. Transfers and card refunds are not income.
  function reportIncomeHTML(y, m) {
    var list = entries.filter(function (e) {
      return isDepositEntry(e) && !e.isTransfer && !e.excluded && !isCardAccount(e.accountId) && isSameMonth(e.ts, y, m);
    }).sort(function (a, b) { return b.ts - a.ts; });
    if (!list.length) return '';
    var total = list.reduce(function (sum, e) { return sum + e.amount; }, 0);
    return '<div class="card" id="reportIncome"><div class="report-section-head"><h2 class="card-title">Income</h2>'
      + '<strong>' + fmtMoneyDisplay(total) + '</strong></div>'
      + '<table class="report-table report-tx-table"><thead><tr><th>Date</th><th>Note</th><th>Amount</th></tr></thead><tbody>'
      + list.map(function (e) { return renderReportTxRow(e); }).join('')
      + '</tbody></table></div>';
  }

  function renderReport() {
    wireReportBody();
    buildYearSelect();
    renderYearlySummary();
    var val = $reportMonth.value;
    var y, m;
    if (val) { var p = val.split('-'); y = parseInt(p[0], 10); m = parseInt(p[1], 10) - 1; }
    else { var now = new Date(); y = now.getFullYear(); m = now.getMonth(); }
    var data = getSummaryData(y, m);
    var rangeMonths = uiState.reportChartMonths === 12 ? 12 : 6;
    var nowDt = new Date();
    var series = buildReportMonthSeries(y, m, rangeMonths, nowDt);
    var txSort = uiState.reportTxSort || 'latest';
    var windowStartIdx = series.length ? ymToIndex(series[0].y, series[0].m) : null;
    var windowAnimDir = 0;
    if (lastReportChartWindowStart !== null && windowStartIdx !== null && lastReportChartWindowStart !== windowStartIdx) {
      windowAnimDir = windowStartIdx > lastReportChartWindowStart ? 1 : -1;
    }
    if (windowStartIdx !== null) lastReportChartWindowStart = windowStartIdx;

    var html = '';
    html += '<div class="card report-chart-card">';
    html += '<div class="report-chart-head">';
    html += '<div><div class="report-label">Spent<span class="print-only"> in ' + monthName(new Date(y, m, 1)) + '</span></div>';
    html += '<div class="report-total">' + fmtMoneyDisplay(data.total) + '</div></div>';
    html += '<div class="seg-control report-chart-toolbar no-print" role="group" aria-label="Chart range">';
    html += segButton('data-report-range', '6', '6 mo', rangeMonths === 6);
    html += segButton('data-report-range', '12', '12 mo', rangeMonths === 12);
    html += '</div></div>';
    html += '<p class="chart-subtitle report-chart-compare">' + reportChartCompareText(series, y, m) + '</p>';
    html += '<div class="report-chart-scroll" id="reportChartScroll">';
    html += '<div id="reportChartSvgWrap"></div>';
    html += '</div></div>';

    // One list for spending and budgets. A budget with nothing spent yet still shows, at the end.
    var rows = categories
      .map(function (c) { return { c: c, amt: data.byCat[c.id] || 0, limit: budgetFor(c.id) }; })
      .filter(function (r) { return r.amt > 0 || r.limit > 0; })
      .sort(function (a, b) { return b.amt - a.amt; });
    if (rows.length > 0) {
      html += '<div class="card" id="reportCategories"><h2 class="card-title">By category</h2>';
      rows.forEach(function (r) {
        var over = r.limit > 0 && r.amt > r.limit;
        html += '<button type="button" class="legend-row legend-btn report-cat-row" data-report-cat="' + escHtml(r.c.id) + '"><span class="name">' + iconBadge(r.c, 'sm') + '<span>' + escHtml(r.c.name)
          + (r.amt > 0 ? '<span class="report-share">' + pctLabel(r.amt, data.total) + '</span>' : '') + '</span></span>'
          + '<span class="amt' + (over ? ' over' : '') + '">' + fmtMoneyDisplay(r.amt)
          + (r.limit > 0 ? '<span class="legend-limit"> of ' + fmtMoneyDisplay(r.limit) + '</span>' : '')
          + '<span class="chevron no-print" aria-hidden="true">\u203A</span></span>'
          + (r.limit > 0 ? '<div class="legend-budget-bar"><div class="legend-budget-fill' + (over ? ' over' : '') + '" style="width:'
            + Math.min(100, (r.amt / r.limit) * 100) + '%"></div></div>' : '')
          + '</button>';
      });
      html += '</div>';
    }

    html += '<div class="card" id="reportTransactions">';
    html += '<div class="report-section-head">';
    html += '<h2 class="card-title">Transactions</h2>';
    html += '<div class="seg-control report-sort-seg no-print" role="group" aria-label="Sort transactions">';
    html += segButton('data-report-sort', 'latest', 'Latest', txSort === 'latest');
    html += segButton('data-report-sort', 'largest', 'Largest', txSort === 'largest');
    html += segButton('data-report-sort', 'recurring', 'Recurring', txSort === 'recurring');
    html += '</div></div>';

    var monthKey = y + '-' + m;
    if (monthKey !== lastReportTxMonth) reportTxShowAll = false;
    lastReportTxMonth = monthKey;
    if (data.entries.length > 0) {
      if (txSort === 'recurring') {
        html += renderRecurringGroupsHtml(groupRecurringEntries(data.entries));
      } else {
        var sortedEntries = sortReportTransactions(data.entries, txSort);
        html += '<table class="report-table report-tx-table"><thead><tr><th>Date</th><th>Note</th><th>Amount</th></tr></thead><tbody>';
        // Rows past the first ones are only hidden on screen, so printing still has the whole month.
        sortedEntries.forEach(function (e, i) { html += renderReportTxRow(e, !reportTxShowAll && i >= REPORT_TX_FIRST); });
        html += '</tbody></table>';
        if (!reportTxShowAll && sortedEntries.length > REPORT_TX_FIRST) {
          html += '<button type="button" class="link-btn report-tx-all no-print" id="reportTxAllBtn">Show all ' + sortedEntries.length + '</button>';
        }
      }
    } else {
      html += entries.length ? emptyHTML('No transactions this month.') : emptyHTML('No expenses yet.', 'add', 'Add expense');
    }
    html += '</div>';
    html += reportIncomeHTML(y, m);

    var shownTotal = $reportBody.querySelector('.report-total');
    shownTotal = shownTotal && shownTotal.textContent;
    $reportBody.innerHTML = html;
    if (shownTotal) {
      var totalEl = $reportBody.querySelector('.report-total');
      var newTotal = totalEl.textContent;
      totalEl.textContent = shownTotal;
      Motion.roll(totalEl, newTotal);
    }
    var scrollEl = document.getElementById('reportChartScroll');
    animateReportChart(series, y, m, scrollEl, windowAnimDir);
    refreshIconObservers($reportBody);
  }

  // ---------- Category management ----------
  var COLOR_OPTIONS = ['#4dabf7','#ff922b','#51cf66','#cc5de8','#f783ac','#adb5bd','#ff6b6b','#20c997','#fcc419','#845ef7','#339af0','#e599f7'];
  var COLOR_NAMES = {
    '#4dabf7': 'blue',
    '#ff922b': 'orange',
    '#51cf66': 'green',
    '#cc5de8': 'purple',
    '#f783ac': 'pink',
    '#adb5bd': 'gray',
    '#ff6b6b': 'coral',
    '#20c997': 'teal',
    '#fcc419': 'yellow',
    '#845ef7': 'indigo',
    '#339af0': 'sky blue',
    '#e599f7': 'lavender'
  };

  function pickerPreviewCat(iconId) {
    return {
      id: 'picker',
      name: ($catNameInput && $catNameInput.value.trim()) || 'Category',
      icon: iconId,
      color: selectedColor
    };
  }

  function categoryPickerInk(hex) {
    return donutSegmentColor(hex);
  }

  function applyCategoryPickerTheme() {
    if (!$iconPicker) return;
    var ink = categoryPickerInk(selectedColor);
    $iconPicker.style.setProperty('--picker-fg', ink);
    $iconPicker.style.setProperty('--picker-ring', ink);
    if ($catNamePreview) {
      $catNamePreview.style.setProperty('--picker-fg', ink);
    }
  }

  var catPickerSchemeDark = null;
  var catPickerSchemeFrame = 0;

  function refreshCategoryPickerForColorScheme() {
    if (!$catModal || !$catModal.classList.contains('show')) return;
    renderIconPicker();
    updateCatNameFieldUI(false);
  }

  function catPickerSchemeTick() {
    if (!$catModal || !$catModal.classList.contains('show')) {
      catPickerSchemeFrame = 0;
      catPickerSchemeDark = null;
      return;
    }
    var isDark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (catPickerSchemeDark !== null && catPickerSchemeDark !== isDark) {
      refreshCategoryPickerForColorScheme();
    }
    catPickerSchemeDark = isDark;
    catPickerSchemeFrame = requestAnimationFrame(catPickerSchemeTick);
  }

  function startCatPickerSchemeWatch() {
    catPickerSchemeDark = !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    if (!catPickerSchemeFrame) {
      catPickerSchemeFrame = requestAnimationFrame(catPickerSchemeTick);
    }
  }

  function stopCatPickerSchemeWatch() {
    if (catPickerSchemeFrame) {
      cancelAnimationFrame(catPickerSchemeFrame);
      catPickerSchemeFrame = 0;
    }
    catPickerSchemeDark = null;
  }

  function syncIconPickerAria() {
    if (!$iconPicker) return;
    Array.prototype.forEach.call($iconPicker.querySelectorAll('.icon-picker-option'), function (btn) {
      var on = btn.dataset.iconId === selectedIconId;
      btn.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  function syncColorSwatchAria() {
    if (!$colorSwatches) return;
    Array.prototype.forEach.call($colorSwatches.querySelectorAll('.color-swatch'), function (sw) {
      var on = sw.dataset.color === selectedColor;
      sw.setAttribute('aria-checked', on ? 'true' : 'false');
    });
  }

  function updateCatNameFieldUI(animatePreview) {
    if (!$catNameInput) return;
    var len = $catNameInput.value.length;
    if ($catNameCount) $catNameCount.textContent = len + '/20';
    if ($catNamePreview && EI && EI.pickerNamePreviewHTML) {
      $catNamePreview.innerHTML = EI.pickerNamePreviewHTML(pickerPreviewCat(selectedIconId));
      if (animatePreview) {
        playCatIcon($catNamePreview.querySelector('.cat-badge'));
      }
    }
    if (selectedIconId === EI.LETTER_ID && $iconPicker) {
      var letterBtn = $iconPicker.querySelector('.icon-picker-option[data-icon-id="' + EI.LETTER_ID + '"]');
      if (letterBtn && EI.pickerTileHTML) {
        letterBtn.innerHTML = EI.pickerTileHTML(pickerPreviewCat(EI.LETTER_ID));
      }
    }
  }

  function renderIconPicker() {
    if (!$iconPicker || !EI) return;
    $iconPicker.innerHTML = '';
    var ids = EI.PICKER_ICON_IDS.concat([EI.LETTER_ID]);
    ids.forEach(function (iconId) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'icon-picker-option' + (iconId === selectedIconId ? ' selected' : '');
      btn.dataset.iconId = iconId;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', iconId === selectedIconId ? 'true' : 'false');
      btn.setAttribute('aria-label', iconId === EI.LETTER_ID ? 'Letter icon' : iconId.replace(/-/g, ' '));
      btn.innerHTML = EI.pickerTileHTML(pickerPreviewCat(iconId));
      btn.addEventListener('click', function () {
        selectedIconId = iconId;
        Array.prototype.forEach.call($iconPicker.children, function (b) {
          b.classList.toggle('selected', b.dataset.iconId === iconId);
        });
        syncIconPickerAria();
        playCatIcon(btn.querySelector('.cat-badge'));
        updateCatNameFieldUI(true);
      });
      $iconPicker.appendChild(btn);
    });
    applyCategoryPickerTheme();
    syncIconPickerAria();
  }

  /** One row per category: the name opens it, the field at the right is its monthly budget. */
  function renderCategoryList() {
    var html = '';
    categories.forEach(function (c) {
      var id = escHtml(c.id);
      html += '<div class="budget-settings-field cat-settings-row">'
        + '<button type="button" class="budget-row-label cat-settings-name" data-edit="' + id + '" aria-label="Edit ' + escHtml(c.name) + '">'
        + iconBadge(c, 'sm') + '<span>' + escHtml(c.name) + '</span><span class="chevron" aria-hidden="true">\u203A</span></button>'
        + (c.id === INCOME_CATEGORY_ID ? '<span class="settings-value">Not spending</span>'
          : budgetFieldHTML(c, 'data-budget-cat') )
        + '</div>';
    });
    $categoryList.innerHTML = html;
    refreshIconObservers($categoryList);
    Array.prototype.forEach.call($categoryList.querySelectorAll('[data-edit]'), function (btn) {
      btn.addEventListener('click', function () { openCategoryModal(btn.dataset.edit); });
    });
    Array.prototype.forEach.call($categoryList.querySelectorAll('[data-budget-cat]'), function (input) {
      input.addEventListener('change', function () {
        var catId = input.dataset.budgetCat;
        var v = parseFloat(input.value);
        if (isNaN(v) || v <= 0) delete budgets[catId];
        else budgets[catId] = Math.round(v * 100) / 100;
        saveBudgets();
      });
    });
  }

  /** Where a deleted category's expenses go: Other, or the first category left. */
  function categoryFallback(id) {
    var left = categories.filter(function (c) { return c.id !== id; });
    return left.filter(function (c) { return c.id === 'other'; })[0] || left[0] || null;
  }

  function categoryDeleteHint(id) {
    var expenses = entries.filter(function (e) { return e.categoryId === id || entryAmountIn(e, id) > 0; }).length;
    var recurring = recurringItems.filter(function (r) { return r.categoryId === id; }).length;
    var moving = [];
    if (expenses) moving.push(expenses + ' expense' + (expenses === 1 ? '' : 's'));
    if (recurring) moving.push(recurring + ' recurring item' + (recurring === 1 ? '' : 's'));
    return moving.length ? moving.join(' and ') + ' will move to ' + categoryFallback(id).name : '';
  }

  function deleteCategory(id) {
    var fallback = categoryFallback(id);
    if (!fallback) return;
    var fallbackId = fallback.id;
    var move = function (x) {
      var next = x.categoryId === id ? Object.assign({}, x, { categoryId: fallbackId }) : x;
      if (!Array.isArray(x.splits) || !x.splits.some(function (p) { return p && p.categoryId === id; })) return next;
      return Object.assign({}, next, { splits: x.splits.map(move) });
    };
    var prevEntries = entries;
    var prevRecurring = recurringItems;
    entries = entries.map(move);
    recurringItems = recurringItems.map(move);
    if (!saveEntries() || !saveRecurring()) {
      entries = prevEntries;
      recurringItems = prevRecurring;
      saveEntries();
      toast(saveFailedMessage(STORAGE_KEY));
      return;
    }
    categories = categories.filter(function (c) { return c.id !== id; });
    delete budgets[id];
    saveCategories(); saveBudgets();
    closeCategoryModal();
    var nameBtn = $categoryList.querySelector('[data-edit="' + id + '"]');
    Motion.collapse(nameBtn && nameBtn.parentNode, function () {
      renderAll(); rebuildFilterDropdowns();
      renderCategoryList(); renderRecurringList();
    });
    toast('Category deleted', true);
  }

  function openCategoryModal(id) {
    editingCategoryId = id || null;
    $('catDeleteBtn').hidden = !id || categories.length <= 1;
    $('catDeleteHint').textContent = $('catDeleteBtn').hidden ? '' : categoryDeleteHint(id);
    $('catDeleteHint').hidden = !$('catDeleteHint').textContent;
    if (id) {
      var cat = getCat(id);
      $catModalTitle.textContent = 'Edit category';
      $catNameInput.value = cat.name;
      selectedIconId = cat.icon || (EI ? EI.resolveIconId(cat) : 'boxes');
      selectedColor = cat.color;
    } else {
      $catModalTitle.textContent = 'Add category';
      $catNameInput.value = '';
      selectedIconId = 'boxes';
      selectedColor = '#adb5bd';
    }
    renderIconPicker();
    $colorSwatches.innerHTML = '';
    COLOR_OPTIONS.forEach(function (col) {
      var sw = document.createElement('button');
      sw.type = 'button';
      sw.className = 'color-swatch' + (col === selectedColor ? ' selected' : '');
      sw.style.background = col;
      sw.dataset.color = col;
      sw.setAttribute('role', 'radio');
      sw.setAttribute('aria-checked', col === selectedColor ? 'true' : 'false');
      sw.setAttribute('aria-label', COLOR_NAMES[col] || col);
      sw.addEventListener('click', function () {
        selectedColor = col;
        Array.prototype.forEach.call($colorSwatches.children, function (s) {
          s.classList.toggle('selected', s.dataset.color === col);
        });
        syncColorSwatchAria();
        applyCategoryPickerTheme();
        updateCatNameFieldUI(false);
      });
      $colorSwatches.appendChild(sw);
    });
    updateCatNameFieldUI(false);
    var catSheet = $catModal.querySelector('.cat-sheet-modal');
    if (catSheet) catSheet.scrollTop = 0;
    $catModal.classList.add('show');
    startCatPickerSchemeWatch();
  }

  if ($catNameInput) {
    $catNameInput.addEventListener('input', function () {
      updateCatNameFieldUI(false);
    });
  }

  if (window.matchMedia) {
    var catPickerSchemeMq = window.matchMedia('(prefers-color-scheme: dark)');
    var onCatPickerSchemeChange = function () { refreshCategoryPickerForColorScheme(); };
    if (catPickerSchemeMq.addEventListener) catPickerSchemeMq.addEventListener('change', onCatPickerSchemeChange);
    else if (catPickerSchemeMq.addListener) catPickerSchemeMq.addListener(onCatPickerSchemeChange);
  }

  function closeCategoryModal() {
    stopCatPickerSchemeWatch();
    $catModal.classList.remove('show');
  }

  $('catCancelBtn').addEventListener('click', closeCategoryModal);
  holdToConfirm($('catDeleteBtn'), 1500, function () { if (editingCategoryId) deleteCategory(editingCategoryId); });
  $('catSaveBtn').addEventListener('click', function () {
    var name = $catNameInput.value.trim();
    if (!name) { invalid('Enter a category name', $catNameInput); return; }
    if (editingCategoryId) {
      var cat = null;
      for (var i = 0; i < categories.length; i++) if (categories[i].id === editingCategoryId) { cat = categories[i]; break; }
      if (cat) { cat.name = name; cat.icon = selectedIconId; cat.color = selectedColor; }
    } else {
      var newId = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || uid();
      if (categories.some(function (c) { return c.id === newId; })) newId = newId + '-' + uid().slice(0, 4);
      categories.push({ id: newId, name: name, emoji: '📦', icon: selectedIconId, color: selectedColor });
    }
    saveCategories();
    closeCategoryModal();
    buildCategoryButtons(); rebuildFilterDropdowns();
    renderCategoryList(); renderAll();
    toast(editingCategoryId ? 'Category updated' : 'Category added');
  });

  // ---------- Budgets ----------
  function budgetFieldHTML(cat, attr) {
    return '<div class="amount-wrap"><span class="dollar">$</span>'
      + '<input type="number" inputmode="decimal" step="0.01" min="0" placeholder="No budget" aria-label="' + escHtml(cat.name) + ' monthly budget" '
      + 'id="' + attr + '-' + escHtml(cat.id) + '" ' + attr + '="' + escHtml(cat.id) + '" value="' + (budgets[cat.id] || '') + '"></div>';
  }

  function budgetInputHTML(cat, attr) {
    return '<div class="field budget-settings-field">'
      + '<label class="budget-row-label" for="' + attr + '-' + escHtml(cat.id) + '">'
      + iconBadge(cat, 'sm') + '<span>' + escHtml(cat.name) + '</span></label>' + budgetFieldHTML(cat, attr) + '</div>';
  }

  /** What each category usually costs a month: the average of the last three full months, rounded up. */
  function usualSpending() {
    var sums = {};
    var months = 0;
    for (var back = 1; back <= 3; back++) {
      var d = new Date();
      d.setDate(1);
      d.setMonth(d.getMonth() - back);
      var data = getSummaryData(d.getFullYear(), d.getMonth());
      if (!data.total) continue;
      months++;
      Object.keys(data.byCat).forEach(function (id) { sums[id] = (sums[id] || 0) + data.byCat[id]; });
    }
    var out = {};
    Object.keys(sums).forEach(function (id) {
      var avg = sums[id] / months;
      var step = avg < 100 ? 5 : 10;
      if (avg > 0) out[id] = Math.ceil(avg / step) * step;
    });
    return out;
  }

  $('editBudgetsBtn').addEventListener('click', function () {
    var html = '';
    budgetCategories().forEach(function (c) { html += budgetInputHTML(c, 'data-modal-budget'); });
    var usual = usualSpending();
    var canFill = budgetCategories().some(function (c) { return usual[c.id] && !budgets[c.id]; });
    if (canFill) html = '<button type="button" class="btn-secondary budget-fill-btn" id="budgetFillBtn">Fill from my last 3 months</button>' + html;
    $budgetEditList.innerHTML = html;
    if (canFill) $('budgetFillBtn').addEventListener('click', function () {
      Array.prototype.forEach.call($budgetEditList.querySelectorAll('[data-modal-budget]'), function (input) {
        if (!input.value && usual[input.dataset.modalBudget]) input.value = usual[input.dataset.modalBudget];
      });
      $('budgetFillBtn').hidden = true;
    });
    $budgetModal.classList.add('show');
  });
  $('budgetCancelBtn').addEventListener('click', function () { $budgetModal.classList.remove('show'); });
  $('budgetSaveBtn').addEventListener('click', function () {
    Array.prototype.forEach.call($budgetEditList.querySelectorAll('[data-modal-budget]'), function (input) {
      var catId = input.dataset.modalBudget;
      var v = parseFloat(input.value);
      if (isNaN(v) || v <= 0) delete budgets[catId];
      else budgets[catId] = Math.round(v * 100) / 100;
    });
    saveBudgets();
    $budgetModal.classList.remove('show');
    renderAll(); renderCategoryList();
    toast('Budgets saved');
  });

  // ---------- Recurring list ----------
  function renderRecurringList() {
    var active = recurringItems.filter(function (r) { return !r.paused; });
    $('recurringTotal').hidden = !active.length;
    $('recurringTotal').innerHTML = '<span>Every month</span><span>'
      + fmtMoneyDisplay(active.reduce(function (sum, r) { return sum + r.amount; }, 0)) + '</span>';
    if (recurringItems.length === 0) {
      $recurringList.innerHTML = emptyHTML('Nothing recurring yet.', 'recurring', 'Add recurring expense');
      return;
    }
    var html = '';
    recurringItems.forEach(function (r) {
      var cat = getCat(r.categoryId);
      html += '<button type="button" class="settings-row-btn recurring-row' + (r.paused ? ' is-paused' : '') + '" data-edit-rec="' + escHtml(r.id) + '">'
        + iconBadge(cat, 'sm')
        + '<span class="recurring-main"><span class="recurring-name">' + escHtml(r.note || cat.name) + '</span>'
        + '<span class="recurring-sub">' + (r.paused ? 'Paused' : 'On the ' + r.dayOfMonth + ordinalSuffix(r.dayOfMonth)) + (r.note ? ' \u00B7 ' + escHtml(cat.name) : '') + '</span></span>'
        + '<span class="recurring-amt">' + fmtMoneyDisplay(r.amount) + '</span><span class="chevron" aria-hidden="true">\u203A</span></button>';
    });
    $recurringList.innerHTML = html;
    refreshIconObservers($recurringList);
    Array.prototype.forEach.call($recurringList.querySelectorAll('[data-edit-rec]'), function (btn) {
      btn.addEventListener('click', function () { openRecurringEdit(btn.dataset.editRec); });
    });
  }

  function deleteRecurringFromEditor() {
    var rec = null;
    recurringItems.forEach(function (r) { if (r.id === editingRecId) rec = r; });
    if (!rec) return;
    var prev = recurringItems;
    recurringItems = recurringItems.filter(function (r) { return r.id !== rec.id; });
    if (!saveRecurring()) {
      recurringItems = prev;
      toast(saveFailedMessage(RECURRING_KEY));
      return;
    }
    $recEditModal.classList.remove('show');
    Motion.collapse($recurringList.querySelector('[data-edit-rec="' + rec.id + '"]'), function () { renderAll(); renderRecurringList(); });
    toast('Recurring expense deleted', true);
  }

  // ---------- Edit recurring ----------
  var $recEditModal = $('recurringEditModal');
  var editingRecId = null;
  function openRecurringEdit(id) {
    var rec = null;
    recurringItems.forEach(function (r) { if (r.id === id) rec = r; });
    if (!rec) return;
    editingRecId = id;
    $('recEditAmount').value = rec.amount;
    $('recEditDay').value = rec.dayOfMonth;
    showRecDayHint();
    $('recEditNote').value = rec.note || '';
    var sel = $('recEditAccount');
    var html = '<option value="">None</option>';
    accounts.forEach(function (a) {
      html += '<option value="' + escHtml(a.id) + '">' + escHtml(a.name) + '</option>';
    });
    sel.innerHTML = html;
    sel.value = rec.accountId || '';
    $('recEditPaused').checked = !!rec.paused;
    $recEditModal.classList.add('show');
  }
  function saveRecurringEdit() {
    var rec = null;
    recurringItems.forEach(function (r) { if (r.id === editingRecId) rec = r; });
    if (!rec) { $recEditModal.classList.remove('show'); return; }
    var v = parseFloat($('recEditAmount').value);
    var day = parseInt($('recEditDay').value, 10);
    if (isNaN(v) || v <= 0) { invalid('Enter a valid amount', $('recEditAmount')); return; }
    if (isNaN(day) || day < 1 || day > 31) { invalid('Day must be 1 to 31', $('recEditDay')); return; }
    var staged = Object.assign({}, rec);
    staged.amount = Math.round(v * 100) / 100;
    staged.dayOfMonth = day;
    staged.note = $('recEditNote').value.trim();
    var acct = $('recEditAccount').value;
    if (acct) staged.accountId = acct; else delete staged.accountId;
    if ($('recEditPaused').checked) staged.paused = true; else delete staged.paused;
    var prevRecurring = recurringItems;
    recurringItems = recurringItems.map(function (r) { return r === rec ? staged : r; });
    if (!saveRecurring()) {
      recurringItems = prevRecurring;
      toast(saveFailedMessage(RECURRING_KEY));
      return;
    }
    $recEditModal.classList.remove('show');
    processRecurring();
    renderAll(); renderRecurringList();
    toast('Recurring expense updated', true);
  }
  $('recEditCancelBtn').addEventListener('click', function () { $recEditModal.classList.remove('show'); });
  $('recEditSaveBtn').addEventListener('click', saveRecurringEdit);
  function showRecDayHint() { $('recEditDayHint').hidden = !($('recEditDay').value > 28); }
  $('recEditDay').addEventListener('input', showRecDayHint);
  holdToConfirm($('recEditDeleteBtn'), 1500, deleteRecurringFromEditor);

  // ---------- Add entry ----------
  function addEntry() {
    var v = parseFloat($amount.value);
    if (isNaN(v) || v <= 0) { invalid('Enter a valid amount', $amount); return; }
    if (!selectedCat) { invalid('Pick a category', $cats); return; }

    var ts = Date.now();
    if ($addDate && $addDate.value) {
      var parts = $addDate.value.split('-');
      if (parts.length === 3) {
        var ny = parseInt(parts[0], 10), nm = parseInt(parts[1], 10) - 1, nd = parseInt(parts[2], 10);
        if (!isNaN(ny) && !isNaN(nm) && !isNaN(nd)) {
          var now = new Date();
          ts = new Date(ny, nm, nd, now.getHours(), now.getMinutes(), now.getSeconds(), 0).getTime();
        }
      }
    }
    var entry = {
      id: uid(),
      amount: Math.round(v * 100) / 100,
      categoryId: selectedCat,
      note: $note.value.trim(),
      ts: ts
    };
    if (selectedAddAccountId) entry.accountId = selectedAddAccountId;

    var rec = null;
    if ($recurring.checked) {
      rec = {
        id: uid(),
        amount: entry.amount,
        categoryId: entry.categoryId,
        note: entry.note,
        dayOfMonth: new Date(ts).getDate(),
        postedThrough: monthLabel(new Date().getFullYear() * 12 + new Date().getMonth() - 1)
      };
      entry.recurringId = rec.id;
    }

    // Save the entry and its recurring item together, or neither.
    var commit = function () {
      var prevEntries = entries;
      var prevRecurring = recurringItems;
      entries = entries.concat(entry);
      if (rec) recurringItems = recurringItems.concat(rec);
      if ((!rec || saveRecurring()) && saveEntries()) return true;
      entries = prevEntries;
      recurringItems = prevRecurring;
      if (rec) saveRecurring();
      toast(saveFailedMessage(STORAGE_KEY));
      return false;
    };
    var finish = function () {
      if (!commit()) return false;
      if (rec) renderRecurringList();
      clearReceiptPreview();
      lastSavedEntryId = entry.id;
      $amount.value = '';
      $note.value = '';
      $recurring.checked = false;
      selectedCat = null;
      Array.prototype.forEach.call($cats.children, function (el) { el.classList.remove('selected'); });
      updateSaveState();
      renderAll();
      closeAddSheet();
      switchTab(tabBeforeAdd || 'summary', true);
      toast('Saved ' + fmtMoneyDisplay(entry.amount), true);
      Motion.pulse(currentTab === 'summary' ? $totalVal.parentNode : currentTab === 'history' ? $activitySummaryTotal : document.querySelector('.report-total'));
      $amount.blur(); $note.blur();
      addEntryDate = localDateStamp();
      if ($addDate) $addDate.value = addEntryDate;
      return true;
    };

    if (pendingReceiptBlob && pendingReceiptBlob.blob) {
      var blob = pendingReceiptBlob.blob;
      blobToDataURL(blob).then(function (dataURL) {
        entry.hasReceipt = true;
        return idbPut({ id: 'receipt:' + entry.id, dataURL: dataURL, ts: Date.now() });
      }).then(function () {
        if (!finish()) return idbDelete('receipt:' + entry.id).catch(function () {});
      }, function () {
        entry.hasReceipt = false;
        if (finish()) toast('Receipt could not be saved');
      });
    } else {
      finish();
    }
  }

  // ---------- Entry editor (modal) ----------
  function toDateInputValue(ts) {
    var d = new Date(ts);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fromDateInputValue(v, originalTs) {
    // Preserve original time-of-day; only change Y/M/D
    var parts = (v || '').split('-');
    if (parts.length !== 3) return originalTs;
    var y = parseInt(parts[0], 10), m = parseInt(parts[1], 10) - 1, d = parseInt(parts[2], 10);
    if (isNaN(y) || isNaN(m) || isNaN(d)) return originalTs;
    var orig = new Date(originalTs);
    var out = new Date(y, m, d, orig.getHours(), orig.getMinutes(), orig.getSeconds(), 0);
    return out.getTime();
  }

  function merchantMatchKey(note) {
    var s = descriptionMatchKey(note || '');
    s = s.replace(/\b\d{4,}\b/g, '#');
    return s;
  }

  /** The category a merchant usually gets, from the last five times it was filed. Null when that is not clear. */
  function categoryLearner() {
    var seen = null;
    return function (text) {
      if (!seen) {
        seen = {};
        entries.slice().sort(function (a, b) { return b.ts - a.ts; }).forEach(function (e) {
          if (e.isTransfer || e.isDeposit || e.needsCategory || e.categoryId === 'other' || (e.splits || []).length) return;
          var keys = [merchantMatchKey(e.note), merchantMatchKey(e.bankText)];
          keys.forEach(function (k, i) {
            if (k.length < 3 || (i && k === keys[0])) return;
            var list = seen[k] || (seen[k] = []);
            if (list.length < 5) list.push(e.categoryId);
          });
        });
      }
      var list = seen[merchantMatchKey(text)] || [];
      var best = null;
      var count = {};
      list.forEach(function (id) { count[id] = (count[id] || 0) + 1; if (!best || count[id] > count[best]) best = id; });
      return best && count[best] >= list.length * 0.6 && categories.some(function (c) { return c.id === best; }) ? best : null;
    };
  }

  // Words that say nothing about who was paid.
  var PLAIN_WORDS = /^(the|and|for|com|www|inc|llc|store|shop|payment|purchase|debit|credit|card|online|web|ach|pos|autopay|bill|monthly|recurring|subscription)$/;
  function merchantWords(text) {
    return normText(text).split(/[^a-z0-9]+/).filter(function (w) { return w.length >= 3 && /[a-z]/.test(w) && !PLAIN_WORDS.test(w); });
  }
  /** "Netflix" and "NETFLIX.COM 866" are the same merchant; so are "Spotify" and "SPOTIFYUSA". */
  function sameMerchant(a, b) {
    var bw = merchantWords(b);
    return merchantWords(a).some(function (x) {
      return bw.some(function (y) { return x === y || (Math.min(x.length, y.length) >= 4 && (x.indexOf(y) === 0 || y.indexOf(x) === 0)); });
    });
  }
  function closeAmounts(a, b) { return Math.abs(a - b) <= Math.max(a, b) * 0.25; }
  function daysApart(a, b) { return Math.abs(startOfDay(a) - startOfDay(b)) / MS_DAY; }

  function countEntriesWithMerchantKey(key, excludeId, catId) {
    if (!key) return 0;
    var n = 0;
    entries.forEach(function (e) {
      if ((excludeId && e.id === excludeId) || (catId && e.categoryId === catId)) return;
      if (merchantMatchKey(e.note || e.bankText) !== key) return;
      n++;
    });
    return n;
  }

  function upsertImportRule(pattern, opts) {
    if (!pattern || pattern.length < 4) return;
    opts = opts || {};
    var existing = null;
    for (var i = 0; i < importRules.length; i++) {
      if (importRules[i].pattern === pattern) { existing = importRules[i]; break; }
    }
    var rule = existing || { id: uid(), pattern: pattern };
    if (opts.categoryId) rule.categoryId = opts.categoryId;
    if (opts.isTransfer != null) rule.isTransfer = !!opts.isTransfer;
    if (opts.countAsSpending != null) rule.countAsSpending = !!opts.countAsSpending;
    if (!existing) importRules.push(rule);
    saveImportRules();
    renderImportRulesList();
  }

  function entryEditXferMode(entry) {
    if (!entry) return 'expense';
    if (isDepositEntry(entry) && !entry.isTransfer) return 'income';
    if (!entry.isTransfer) return 'expense';
    if (entry.transferKind === 'other') return 'other';
    return 'transfer';
  }

  function setEditEntryTypeMode(mode) {
    editEntryTypeMode = mode || 'expense';
    var seg = $('editTypeSeg');
    if (seg) {
      Array.prototype.forEach.call(seg.querySelectorAll('.seg-btn'), function (btn) {
        btn.classList.toggle('is-active', btn.dataset.editType === editEntryTypeMode);
      });
    }
    var showXferInfo = editEntryTypeMode === 'transfer' || editEntryTypeMode === 'other';
    if ($editTransferInfo) $editTransferInfo.hidden = !showXferInfo;
    if ($editRememberRow) $editRememberRow.hidden = false;
    updateEditRememberSub();
    $('editSplitField').hidden = editEntryTypeMode !== 'expense';
    if ($editSheetTitle) {
      var refund = isCardAccount($editAccount && $editAccount.value);
      if (seg) seg.querySelector('[data-edit-type="income"]').textContent = refund ? 'Refund' : 'Income';
      var titles = { expense: 'Edit expense', income: refund ? 'Edit refund' : 'Edit income', transfer: 'Edit transfer', other: 'Edit transfer' };
      $editSheetTitle.textContent = titles[editEntryTypeMode] || 'Edit expense';
      $editDeleteBtn.textContent = $editSheetTitle.textContent.replace('Edit', 'Delete');
    }
  }

  /** A corrected category is remembered, unless this merchant is usually filed as it was: then this one is the exception. */
  var editRememberTouched = false;
  function rememberByDefault() {
    if (editRememberTouched || !editEntrySnapshot) return;
    var key = merchantMatchKey($editNote.value || editEntrySnapshot.bankText);
    var usual = entries.filter(function (e) {
      return e.id !== editingEntryId && !e.isTransfer && e.categoryId === editEntrySnapshot.categoryId && merchantMatchKey(e.note || e.bankText) === key;
    }).length;
    $editRememberImports.checked = editSelectedCatId !== editEntrySnapshot.categoryId && (usual < 3 || editEntrySnapshot.categoryId === 'other');
  }
  $editRememberImports.addEventListener('change', function () { editRememberTouched = true; });

  function updateEditRememberSub() {
    if (!$editRememberSub) return;
    var name = String(($editNote && $editNote.value) || editEntrySnapshot && editEntrySnapshot.bankText || '').trim() || 'this merchant';
    $editRememberSub.textContent = '\u201c' + name.slice(0, 42) + '\u201d imports as '
      + (editEntryTypeMode === 'transfer' || editEntryTypeMode === 'other' ? 'Transfer' : getCat(editSelectedCatId).name);
  }

  function buildEditCategoryGrid(selectedId) {
    editSelectedCatId = selectedId || null;
    if (!$editCategoryGrid) return;
    $editCategoryGrid.innerHTML = '';
    categories.forEach(function (c) {
      if (c.id === INCOME_CATEGORY_ID && editEntryTypeMode === 'expense') return;
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-btn' + (c.id === selectedId ? ' selected' : '');
      btn.dataset.id = c.id;
      btn.setAttribute('role', 'radio');
      btn.setAttribute('aria-checked', c.id === selectedId ? 'true' : 'false');
      btn.innerHTML = iconBadge(c, 'lg') + '<span></span>';
      btn.lastChild.textContent = c.name;
      btn.style.setProperty('--cat-ring', c.color);
      btn.addEventListener('click', function () {
        editSelectedCatId = c.id;
        if ($editCategory) $editCategory.value = c.id;
        rememberByDefault();
        Array.prototype.forEach.call($editCategoryGrid.children, function (el) {
          var on = el.dataset.id === c.id;
          el.classList.toggle('selected', on);
          el.setAttribute('aria-checked', on ? 'true' : 'false');
        });
        updateEditRememberSub();
        updateEditSplitRest();
      });
      $editCategoryGrid.appendChild(btn);
    });
    refreshIconObservers($editCategoryGrid);
    if ($editCategory) {
      var html = '';
      categories.forEach(function (c) {
        html += '<option value="' + escHtml(c.id) + '"' + (c.id === selectedId ? ' selected' : '') + '>' + escHtml(c.name) + '</option>';
      });
      $editCategory.innerHTML = html;
      $editCategory.value = selectedId || '';
    }
  }

  // Splits: each row takes an amount out of the main category, which keeps the rest.
  function renderEditSplits(parts) {
    $('editSplitRows').innerHTML = '';
    parts.forEach(addEditSplitRow);
    updateEditSplitRest();
  }

  function addEditSplitRow(part) {
    var row = document.createElement('div');
    row.className = 'edit-split-row';
    var options = '<option value="">Category</option>';
    categories.forEach(function (c) {
      if (c.id !== INCOME_CATEGORY_ID) options += '<option value="' + escHtml(c.id) + '">' + escHtml(c.name) + '</option>';
    });
    row.innerHTML = '<select aria-label="Split category">' + options + '</select>'
      + '<div class="amount-wrap"><span class="dollar">$</span><input type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00" aria-label="Split amount"></div>'
      + '<button type="button" class="edit-split-remove" aria-label="Remove split">\u2715</button>';
    row.querySelector('select').value = part.categoryId || '';
    row.querySelector('input').value = part.amount || '';
    row.addEventListener('input', updateEditSplitRest);
    row.querySelector('button').addEventListener('click', function () { row.remove(); updateEditSplitRest(); });
    $('editSplitRows').appendChild(row);
  }

  function readEditSplits() {
    return Array.prototype.map.call($('editSplitRows').children, function (row) {
      return { categoryId: row.querySelector('select').value, amount: Math.round((parseFloat(row.querySelector('input').value) || 0) * 100) / 100 };
    });
  }

  function editSplitRest() {
    return Math.round(((parseFloat($editAmount.value) || 0) - readEditSplits().reduce(function (s, p) { return s + p.amount; }, 0)) * 100) / 100;
  }

  function updateEditSplitRest() {
    var el = $('editSplitRest');
    var rest = editSplitRest();
    el.hidden = !$('editSplitRows').children.length;
    el.classList.toggle('is-over', rest <= 0);
    el.textContent = rest > 0
      ? getCat(editSelectedCatId).name + ' gets the rest: ' + fmtMoneyDisplay(rest)
      : 'The split has to be less than the full amount.';
    $('editSplitAddBtn').textContent = el.hidden ? 'Split with another category' : '+ Add another category';
  }

  function openEntryEditor(entryId) {
    if (isViewMode()) { toast('View only'); return; }
    var entry = null;
    for (var i = 0; i < entries.length; i++) if (entries[i].id === entryId) { entry = entries[i]; break; }
    if (!entry) return;
    editingEntryId = entryId;
    editEntrySnapshot = {
      categoryId: entry.categoryId,
      isTransfer: !!entry.isTransfer,
      transferKind: entry.transferKind || null,
      isDeposit: !!entry.isDeposit,
      bankText: entry.bankText || ''
    };

    $editAmount.value = (Math.round(entry.amount * 100) / 100).toString();
    $editNote.value = entry.note || '';
    $editDate.value = toDateInputValue(entry.ts);
    buildEditCategoryGrid(entry.categoryId);
    renderEditSplits(entryParts(entry).slice(1));
    rebuildEditAccountSelect(entry.accountId || '');
    setEditEntryTypeMode(entryEditXferMode(entry));
    if ($editCategoryMeta) {
      var bankTxt = String(entry.bankText || '').trim();
      $editCategoryMeta.hidden = !bankTxt || bankTxt === String(entry.note || '').trim();
      $editCategoryMeta.textContent = 'On your statement: ' + bankTxt;
    }
    editRememberTouched = false;
    $editRememberImports.checked = false;

    // Receipt preview
    $('editReceiptField').hidden = !entry.hasReceipt; // holds the photo's place while it loads
    $receiptModalImg.hidden = !entry.hasReceipt;
    $receiptModalImg.removeAttribute('src');
    $receiptModalImg.classList.add('is-loading');
    idbGet('receipt:' + entryId).then(function (rec) {
      if (rec && rec.dataURL) {
        $receiptModalImg.src = rec.dataURL;
        $receiptModalImg.classList.remove('is-loading');
        $receiptModalImg.hidden = false;
        $receiptModalDelete.hidden = false;
        $('editReceiptField').hidden = false;
      } else {
        $('editReceiptField').hidden = true;
        $receiptModalDelete.hidden = true;
      }
    }).catch(function () {
      $receiptModalImg.removeAttribute('src');
      $receiptModalImg.hidden = true;
      $receiptModalDelete.hidden = true;
    });

    $receiptModal.classList.add('show');
  }

  function applyEditTypeToEntry(entry, mode) {
    if (mode === 'income') {
      entry.isTransfer = false;
      delete entry.transferKind;
      entry.isDeposit = true;
      entry.categoryId = INCOME_CATEGORY_ID;
    } else if (mode === 'expense') {
      entry.isTransfer = false;
      delete entry.transferKind;
      delete entry.isDeposit;
    } else if (mode === 'other') {
      entry.isTransfer = true;
      entry.transferKind = 'other';
      delete entry.isDeposit;
    } else {
      entry.isTransfer = true;
      delete entry.transferKind;
      delete entry.isDeposit;
    }
  }

  function saveEntryEdit() {
    if (!editingEntryId) return;
    var entry = null;
    for (var i = 0; i < entries.length; i++) if (entries[i].id === editingEntryId) { entry = entries[i]; break; }
    if (!entry) { $receiptModal.classList.remove('show'); return; }

    var v = parseFloat($editAmount.value);
    if (isNaN(v) || v <= 0) { invalid('Enter a valid amount', $editAmount); return; }
    var catId = editSelectedCatId || ($editCategory && $editCategory.value);
    if (!catId && editEntryTypeMode === 'expense') { invalid('Pick a category', $('editCategoryGrid')); return; }

    var splits = editEntryTypeMode === 'expense' ? readEditSplits() : [];
    if (splits.some(function (p) { return !p.categoryId || p.amount <= 0; })) { invalid('Each split needs a category and an amount', $('editSplitRows')); return; }
    if (splits.length && editSplitRest() <= 0) { invalid('The split has to be less than the full amount', $('editSplitRows')); return; }

    var prevCat = editEntrySnapshot ? editEntrySnapshot.categoryId : entry.categoryId;
    var mKey = merchantMatchKey(entry.note || entry.bankText);

    var original = entry;
    entry = Object.assign({}, original);
    entry.amount = Math.round(v * 100) / 100;
    applyEditTypeToEntry(entry, editEntryTypeMode);
    var isRefund = editEntryTypeMode === 'income' && isCardAccount($editAccount ? $editAccount.value : entry.accountId);
    if (editEntryTypeMode === 'expense' || editEntryTypeMode === 'other' || isRefund) entry.categoryId = catId || original.categoryId;
    if (splits.length) entry.splits = splits;
    else delete entry.splits;
    delete entry.needsCategory;
    entry.note = $editNote.value.trim();
    entry.ts = fromDateInputValue($editDate.value, entry.ts);
    if ($editAccount) {
      var acctVal = $editAccount.value;
      if (acctVal) entry.accountId = acctVal;
      else delete entry.accountId;
    }

    var prevEntries = entries;
    entries = entries.map(function (e) { return e === original ? entry : e; });
    if (!saveEntries()) {
      entries = prevEntries;
      toast(saveFailedMessage(STORAGE_KEY));
      return;
    }

    if ($editRememberImports && $editRememberImports.checked && mKey) {
      upsertImportRule(mKey, {
        categoryId: entry.categoryId,
        isTransfer: !!entry.isTransfer,
        countAsSpending: entry.isTransfer ? false : true
      });
    }

    autoPairTransfers();
    renderAll();
    buildYearSelect(true);
    if (currentTab === 'report') renderReport();
    $receiptModal.classList.remove('show');
    var savedId = editingEntryId;
    editingEntryId = null;
    editEntrySnapshot = null;
    toast('Changes saved', true);

    if (editEntryTypeMode === 'expense' && catId && catId !== prevCat && mKey) {
      var others = countEntriesWithMerchantKey(mKey, savedId, catId);
      if (others > 0) {
        pendingBulkRecategorize = {
          anchorEntryId: savedId,
          merchantKey: mKey,
          categoryId: catId,
          count: others,
          merchantLabel: (entry.note || mKey).replace(/\s+#\s*$/,'').split(/\s+/).slice(0, 2).join(' ').toUpperCase()
        };
        if (currentTab !== 'history') switchTab('history');
        renderEntries();
      }
    }
  }

  function deleteEntryFromEditor() {
    if (!editingEntryId) return;
    var id = editingEntryId;
    $receiptModal.classList.remove('show');
    editingEntryId = null;
    softDeleteEntry(id);
    buildYearSelect(true);
    if (currentTab === 'report') renderReport();
  }

  // ---------- Receipt capture ----------
  $receiptBtn.addEventListener('click', function () { $receiptInput.click(); });
  $receiptInput.addEventListener('change', function (ev) {
    var f = ev.target.files && ev.target.files[0];
    if (!f) return;
    // Downscale via canvas to keep IndexedDB small
    var reader = new FileReader();
    reader.onload = function () {
      var img = new Image();
      img.onload = function () {
        var maxDim = 1280;
        var scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        var w = Math.round(img.width * scale);
        var h = Math.round(img.height * scale);
        var canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        var ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, w, h);
        canvas.toBlob(function (blob) {
          pendingReceiptBlob = { blob: blob };
          $receiptPreview.src = URL.createObjectURL(blob);
          $receiptPreview.hidden = false;
          $receiptClearBtn.hidden = false;
        }, 'image/jpeg', 0.75);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(f);
    ev.target.value = '';
  });
  $receiptClearBtn.addEventListener('click', clearReceiptPreview);
  function clearReceiptPreview() {
    if ($receiptPreview.src && $receiptPreview.src.indexOf('blob:') === 0) URL.revokeObjectURL($receiptPreview.src);
    $receiptPreview.hidden = true;
    $receiptPreview.removeAttribute('src');
    $receiptClearBtn.hidden = true;
    pendingReceiptBlob = null;
  }

  // ---------- Receipt viewer / editor modal ----------
  var currentReceiptEntryId = null;
  $receiptModalClose.addEventListener('click', function () {
    $receiptModal.classList.remove('show');
    editingEntryId = null;
  });
  holdToConfirm($receiptModalDelete, 1500, function () {
    if (!editingEntryId) return;
    var id = editingEntryId;
    idbDelete('receipt:' + id).then(function () {
      var e = null;
      for (var i = 0; i < entries.length; i++) if (entries[i].id === id) { e = entries[i]; break; }
      if (e) { delete e.hasReceipt; saveEntries(); }
      renderAll();
      $receiptModalImg.removeAttribute('src');
      $receiptModalImg.hidden = true;
      $receiptModalDelete.hidden = true;
      $('editReceiptField').hidden = true;
      toast('Receipt deleted', true);
    });
  });
  if ($editSaveBtn) $editSaveBtn.addEventListener('click', saveEntryEdit);
  $editDeleteBtn.addEventListener('click', deleteEntryFromEditor);
  if ($editAmount) $editAmount.addEventListener('input', updateEditSplitRest);
  $('editSplitAddBtn').addEventListener('click', function () { addEditSplitRow({}); updateEditSplitRest(); });
  var editTypeSeg = $('editTypeSeg');
  if (editTypeSeg) {
    if ($editAccount) $editAccount.addEventListener('change', function () { setEditEntryTypeMode(editEntryTypeMode); });
    Array.prototype.forEach.call(editTypeSeg.querySelectorAll('.seg-btn'), function (btn) {
      btn.addEventListener('click', function () {
        setEditEntryTypeMode(btn.dataset.editType);
        if (editEntryTypeMode === 'income') buildEditCategoryGrid(INCOME_CATEGORY_ID);
      });
    });
  }

  // ---------- Bank / card import (CSV + XLSX) ----------
  var CARD_ISSUER_RE = /(chase|amex|americanexpress|discover|capital\s*one|citi|citibank|barclays|wells\s*fargo|bank\s*of\s*america|usbank|synchrony|apple\s*card)/i;
  var LOAN_SPENDING_RE = /(mortgage|home\s*loan|heloc|student\s*loan|tuition|school\s*pay|nelnet|sallie|fedloan|loan\s*pymt|loan\s*payment|auto\s*loan|car\s*loan)/i;
  var CARD_PAYMENT_TYPES = { payment: true, 'online payment': true };
  var CARD_CREDIT_TYPES = { return: true, refund: true, 'credit': true };
  var CATEGORY_ALIASES = {
    'food & drink': 'dining', 'food and drink': 'dining', 'restaurants': 'dining',
    'dining': 'dining', 'groceries': 'groceries', 'grocery': 'groceries',
    'gas': 'gas', 'gasoline': 'gas', 'fuel': 'gas',
    'shopping': 'other', 'bills': 'bills', 'utilities': 'bills',
    'entertainment': 'fun', 'fun': 'fun'
  };

  function normHeader(h) {
    return String(h || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ');
  }
  function findCol(headers, names) {
    var norm = headers.map(normHeader);
    for (var n = 0; n < names.length; n++) {
      var want = normHeader(names[n]);
      for (var i = 0; i < norm.length; i++) {
        if (norm[i] === want) return i;
      }
    }
    for (var n2 = 0; n2 < names.length; n2++) {
      var w = normHeader(names[n2]);
      for (var j = 0; j < norm.length; j++) {
        if (norm[j].indexOf(w) !== -1 || w.indexOf(norm[j]) !== -1) return j;
      }
    }
    return -1;
  }
  function parseUsDate(str) {
    if (!str) return null;
    var s = String(str).trim();
    var m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) {
      var dt = new Date(parseInt(m[3], 10), parseInt(m[1], 10) - 1, parseInt(m[2], 10), 12, 0, 0, 0);
      return isNaN(dt.getTime()) ? null : dt.getTime();
    }
    var iso = new Date(s.indexOf('T') === -1 ? s + 'T12:00:00' : s);
    return isNaN(iso.getTime()) ? null : iso.getTime();
  }
  function excelSerialToTs(serial) {
    var n = parseFloat(serial);
    if (isNaN(n)) return null;
    // The serial is a calendar day, so read its UTC parts and rebuild that day at local noon.
    var d = new Date((n - 25569) * 86400000);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12).getTime();
  }
  function parseAmountCell(v) {
    if (v == null || v === '') return NaN;
    var s = String(v).replace(/[$,\s]/g, '');
    return parseFloat(s);
  }
  function isRowEmpty(cells) {
    if (!cells || !cells.length) return true;
    for (var i = 0; i < cells.length; i++) {
      if (String(cells[i] || '').trim()) return false;
    }
    return true;
  }

  function readU32(dv, off) { return dv.getUint32(off, true); }
  function readU16(dv, off) { return dv.getUint16(off, true); }

  function parseZipDirectory(buf) {
    var dv = new DataView(buf);
    var len = buf.byteLength;
    var eocd = -1;
    for (var i = len - 22; i >= 0; i--) {
      if (readU32(dv, i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Invalid XLSX (zip)');
    var cdCount = readU16(dv, eocd + 10);
    var cdOffset = readU32(dv, eocd + 16);
    var files = {};
    var pos = cdOffset;
    for (var c = 0; c < cdCount; c++) {
      if (readU32(dv, pos) !== 0x02014b50) break;
      var comp = readU16(dv, pos + 10);
      var compSize = readU32(dv, pos + 20);
      var uncompSize = readU32(dv, pos + 24);
      var nameLen = readU16(dv, pos + 28);
      var extraLen = readU16(dv, pos + 30);
      var commentLen = readU16(dv, pos + 32);
      var localOff = readU32(dv, pos + 42);
      var name = '';
      for (var ni = 0; ni < nameLen; ni++) name += String.fromCharCode(dv.getUint8(pos + 46 + ni));
      pos += 46 + nameLen + extraLen + commentLen;
      if (readU32(dv, localOff) !== 0x04034b50) continue;
      var locMethod = readU16(dv, localOff + 8);
      var locCompSize = readU32(dv, localOff + 18);
      var locNameLen = readU16(dv, localOff + 26);
      var locExtra = readU16(dv, localOff + 28);
      var dataStart = localOff + 30 + locNameLen + locExtra;
      var size = compSize > 0 ? compSize : locCompSize;
      if (dataStart + size > len) size = Math.max(0, len - dataStart);
      var payload = new Uint8Array(buf, dataStart, size);
      comp = locMethod || comp;
      var out;
      if (comp === 0) {
        out = payload;
      } else if (comp === 8) {
        out = null; // filled async
      } else {
        throw new Error('Unsupported zip compression in XLSX');
      }
      files[name] = { comp: comp, payload: payload, uncompSize: uncompSize };
    }
    return files;
  }

  function inflateRaw(deflated) {
    if (typeof DecompressionStream === 'undefined') {
      return Promise.reject(new Error('XLSX requires a browser with DecompressionStream (iOS 16.4+)'));
    }
    var input = deflated instanceof Uint8Array ? deflated : new Uint8Array(deflated);
    return new Promise(function (resolve, reject) {
      var ds = new DecompressionStream('deflate-raw');
      var reader = ds.readable.getReader();
      var chunks = [];
      function readPump() {
        reader.read().then(function (step) {
          if (step.done) {
            var total = 0;
            chunks.forEach(function (c) { total += c.length; });
            var out = new Uint8Array(total);
            var off = 0;
            chunks.forEach(function (c) { out.set(c, off); off += c.length; });
            resolve(out.buffer);
            return;
          }
          chunks.push(step.value);
          readPump();
        }).catch(reject);
      }
      readPump();
      var writer = ds.writable.getWriter();
      writer.write(input).then(function () { return writer.close(); }).catch(reject);
    });
  }

  function unzipXlsx(buf) {
    var meta = parseZipDirectory(buf);
    var names = Object.keys(meta);
    var promises = names.map(function (name) {
      var f = meta[name];
      if (f.comp === 0) return Promise.resolve({ name: name, data: f.payload });
      return inflateRaw(f.payload).then(function (ab) {
        return { name: name, data: new Uint8Array(ab) };
      });
    });
    return Promise.all(promises).then(function (parts) {
      var map = {};
      parts.forEach(function (p) { map[p.name] = p.data; });
      return map;
    });
  }

  function decodeXmlText(s) {
    return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').replace(/&quot;/g, '"');
  }
  function parseSharedStrings(xml) {
    var list = [];
    var re = /<si>([\s\S]*?)<\/si>/g;
    var m;
    while ((m = re.exec(xml))) {
      var chunk = m[1];
      var texts = chunk.match(/<t[^>]*>([\s\S]*?)<\/t>/g) || [];
      var combined = '';
      texts.forEach(function (t) {
        var inner = t.replace(/<t[^>]*>/, '').replace(/<\/t>$/, '');
        combined += decodeXmlText(inner);
      });
      list.push(combined);
    }
    return list;
  }
  function colLettersToIndex(letters) {
    var n = 0;
    for (var i = 0; i < letters.length; i++) n = n * 26 + (letters.charCodeAt(i) - 64);
    return n - 1;
  }
  function parseSheetXml(xml, shared) {
    var rows = [];
    var rowRe = /<row[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g;
    var rm;
    while ((rm = rowRe.exec(xml))) {
      var rowNum = parseInt(rm[1], 10);
      var rowBody = rm[2];
      var cells = {};
      var cellRe = /<c[^>]*r="([A-Z]+)(\d+)"([^>]*?)(\/>|>([\s\S]*?)<\/c>)/g;
      var cm;
      while ((cm = cellRe.exec(rowBody))) {
        var col = colLettersToIndex(cm[1]);
        var attrs = cm[3];
        var inner = cm[5] || '';
        var tAttr = (attrs.match(/\bt="([^"]+)"/) || [])[1];
        var vMatch = inner.match(/<v>([\s\S]*?)<\/v>/);
        var val = vMatch ? decodeXmlText(vMatch[1]) : '';
        if (tAttr === 's') val = shared[parseInt(val, 10)] || '';
        else if (tAttr === 'inlineStr') {
          var t = inner.match(/<t[^>]*>([\s\S]*?)<\/t>/);
          val = t ? decodeXmlText(t[1]) : '';
        }
        cells[col] = val;
      }
      var maxCol = -1;
      Object.keys(cells).forEach(function (k) { maxCol = Math.max(maxCol, parseInt(k, 10)); });
      var arr = [];
      for (var c = 0; c <= maxCol; c++) arr.push(cells[c] != null ? cells[c] : '');
      rows[rowNum - 1] = arr;
    }
    var dense = [];
    for (var r = 0; r < rows.length; r++) {
      if (rows[r]) dense.push(rows[r]);
      else if (r < rows.length) dense.push([]);
    }
    return dense.filter(function (row) { return !isRowEmpty(row); });
  }

  function parseXlsxBuffer(buf) {
    return unzipXlsx(buf).then(function (files) {
      var sheetPath = 'xl/worksheets/sheet1.xml';
      if (!files[sheetPath]) {
        var alt = Object.keys(files).filter(function (k) { return k.indexOf('xl/worksheets/') === 0 && k.endsWith('.xml'); })[0];
        if (!alt) throw new Error('No worksheet found in XLSX');
        sheetPath = alt;
      }
      var shared = [];
      if (files['xl/sharedStrings.xml']) {
        var xml = new TextDecoder().decode(files['xl/sharedStrings.xml']);
        shared = parseSharedStrings(xml);
      }
      var sheetXml = new TextDecoder().decode(files[sheetPath]);
      return parseSheetXml(sheetXml, shared);
    });
  }

  function detectImportLayout(headerRow) {
    var h = headerRow.map(normHeader);
    var hasDebit = findCol(headerRow, ['debit']) !== -1;
    var hasCredit = findCol(headerRow, ['credit']) !== -1;
    var hasType = findCol(headerRow, ['type']) !== -1;
    var hasAmt = findCol(headerRow, ['amount']) !== -1;
    var hasCat = findCol(headerRow, ['category']) !== -1;
    var hasTime = findCol(headerRow, ['time']) !== -1;
    if (hasDebit && hasCredit) return 'bank';
    if (hasType && hasAmt && findCol(headerRow, ['description']) !== -1) return 'card';
    if (hasAmt && hasCat && findCol(headerRow, ['date']) !== -1 && hasTime) return 'app-export';
    if (hasAmt && findCol(headerRow, ['date']) !== -1) return 'generic';
    return 'unknown';
  }

  function ensureCategoryId(id, name, emoji, color) {
    for (var i = 0; i < categories.length; i++) {
      if (categories[i].id === id) return id;
    }
    categories.push({ id: id, name: name, emoji: emoji || '📦', color: color || '#adb5bd' });
    return id;
  }
  function defaultImportCategoryId(layout) {
    ensureCategoryId('other', 'Other', '📦', '#adb5bd');
    return 'other';
  }
  function mapExternalCategory(extName, layout) {
    if (!extName) return defaultImportCategoryId(layout);
    var key = normText(extName);
    if (CATEGORY_ALIASES[key]) return CATEGORY_ALIASES[key];
    for (var i = 0; i < categories.length; i++) {
      if (normText(categories[i].name) === key) return categories[i].id;
    }
    for (var j = 0; j < categories.length; j++) {
      if (key.indexOf(normText(categories[j].name)) !== -1) return categories[j].id;
    }
    return defaultImportCategoryId(layout);
  }
  function mapAppExportCategoryName(catName) {
    if (!catName) return defaultImportCategoryId('app-export');
    var key = normText(catName);
    for (var i = 0; i < categories.length; i++) {
      if (normText(categories[i].name) === key) return categories[i].id;
    }
    return mapExternalCategory(catName, 'app-export');
  }
  function guessCategoryFromBankDescription(note) {
    var n = normText(note);
    var compact = n.replace(/\s+/g, '');
    if (/service\s*charge|overdraft|atm\s*fee|monthly\s*fee|maintenance\s*fee/.test(n)) return 'bills';
    if (LOAN_SPENDING_RE.test(n) || LOAN_SPENDING_RE.test(compact)) return 'bills';
    if (/mortgage|rent\b|hoa\b|property\s*tax/.test(n)) return 'bills';
    if (/tuition|university|college|school/.test(n)) return 'bills';
    if (/verizon|at&t|att|t-?mobile|comcast|xfinity|spectrum|utility|electric|water\s*bill|pg&e|coned/.test(n)) return 'bills';
    if (/payroll|direct\s*dep|salary|paycheck/.test(n)) return INCOME_CATEGORY_ID;
    return defaultImportCategoryId('bank');
  }
  function categoryForImportRow(layout, extCatName, note) {
    if (layout === 'bank') {
      var guess = guessCategoryFromBankDescription(note);
      if (guess !== defaultImportCategoryId('bank') || !extCatName) return guess;
      return defaultImportCategoryId('bank');
    }
    if (layout === 'card') return mapExternalCategory(extCatName, layout);
    return mapExternalCategory(extCatName, layout);
  }
  function compactTransferText(desc) {
    return normText(desc).replace(/\s+/g, '');
  }
  function isLoanOrMortgageSpending(desc) {
    var n = normText(desc);
    var c = compactTransferText(desc);
    if (LOAN_SPENDING_RE.test(n)) return true;
    if (/studentloan|mortgagepymt|homeloan|autoloan|carloan/.test(c)) return true;
    return false;
  }
  function isCardBillAutopayTransfer(desc) {
    if (!desc) return false;
    if (isLoanOrMortgageSpending(desc)) return false;
    var n = normText(desc);
    var c = compactTransferText(desc);
    if (/\bvenmo\b/.test(n)) return false;
    if (/e-?payment/.test(c) && (/web/.test(c) || /(crd|card|credit|autopay)/.test(c) || CARD_ISSUER_RE.test(n))) return true;
    if (/autopay/.test(c) && (/(crd|card|credit)/.test(c) || CARD_ISSUER_RE.test(n))) return true;
    if (/crdautopay|creditautopay|creditcrd|cardpymt|cardpayment|cardpmt|ccpayment|ccpmt|creditcardpymt/.test(c)) return true;
    if (/(crd|card).*(autopay|pymt|pmt|payment)/.test(c) || /(autopay|pymt|pmt).*(crd|card)/.test(c)) return true;
    if (CARD_ISSUER_RE.test(n) && /(autopay|epayment|e-?payment|crdpymt|crdpmt|creditcrd)/.test(c)) return true;
    if (/\bpayment\b/.test(n) && /\b(credit|crd|card)\b/.test(n) && CARD_ISSUER_RE.test(n)) return true;
    return false;
  }
  function importSourceKind(layout) {
    if (layout === 'card') return 'card';
    if (layout === 'bank') return 'bank';
    if (layout === 'app-export') return 'app';
    return layout || 'generic';
  }
  function importContentKey(layout, ts, amount, note, categoryId, accountId, sign) {
    if (layout === 'app-export') {
      return 'app|' + entryDedupeKey({ id: null, ts: ts, amount: amount, categoryId: categoryId, note: note || '' });
    }
    return importSourceKind(layout) + '|' + (accountId || '') + '|' + (sign || 'out') + '|' + dayKey(ts) + '|' +
      fmtMoney(amount) + '|' + descriptionMatchKey(note);
  }

  function findImportRule(note) {
    var key = descriptionMatchKey(note);
    for (var i = importRules.length - 1; i >= 0; i--) {
      var r = importRules[i];
      if (!r.pattern) continue;
      if (key.indexOf(r.pattern) !== -1 || r.pattern.indexOf(key) !== -1) return r;
    }
    return null;
  }

  function looksLikeOtherAccountTransfer(desc) {
    var note = normText(desc);
    if (!note) return false;
    if (/\bvenmo\b/.test(note)) return false;
    if (isCardBillAutopayTransfer(desc)) return false;
    if (/\btransfer\s*to\s*savings\b/.test(note)) return true;
    if (/\bonline\s*transfer\s*to\b/.test(note)) return true;
    if (/\btransfer\s*from\b/.test(note)) return true;
    if (/\bxfer\b/.test(note) && !/\b(card|credit|crd)\b/.test(note)) return true;
    return false;
  }

  function isBuiltInTransfer(desc, type, layout) {
    var t = normText(type);
    if (layout === 'card') {
      if (CARD_PAYMENT_TYPES[t] && !importSettings.countCardPayments) return true;
    }
    if (layout === 'bank' && isCardBillAutopayTransfer(desc)) return true;
    if (layout === 'bank' && looksLikeOtherAccountTransfer(desc)) return true;
    if (findTransferPatternForNote(desc)) return true;
    var note = normText(desc);
    if (!note) return false;
    if (/\bvenmo\b/.test(note)) return false;
    if (/\bonline\s*payment\b/.test(note) && /\b(credit|card|crd)\b/.test(note)) return true;
    if (/\bpayment\s*thank\s*you\b/.test(note)) return true;
    return false;
  }

  function importRowTransferKind(desc, layout, isTransfer) {
    if (!isTransfer) return null;
    if (layout === 'bank' && isCardBillAutopayTransfer(desc)) return null;
    if (layout === 'bank' && (looksLikeOtherAccountTransfer(desc) || findTransferPatternForNote(desc))) return 'other';
    return null;
  }

  function isPlaidEntry(e) {
    return typeof e.importRowKey === 'string' && e.importRowKey.indexOf('plaid:') === 0;
  }

  /** `only` optionally picks which entries count. */
  function buildExistingContentCounts(layout, accountId, only) {
    var counts = {};
    var srcWanted = importSourceKind(layout);
    entries.forEach(function (e) {
      if (only && !only(e)) return;
      if (layout !== 'app-export' && e.importSource && e.importSource !== srcWanted) return;
      if (!importEntryMatchesAccount(e, layout, accountId)) return;
      var ck = entryImportContentKey(e, layout, accountId);
      counts[ck] = (counts[ck] || 0) + 1;
    });
    return counts;
  }

  function importSignFromContentKey(contentKey) {
    if (!contentKey) return null;
    var parts = contentKey.split('|');
    if (parts.length >= 3 && (parts[2] === 'in' || parts[2] === 'out' || parts[2] === 'xfer')) return parts[2];
    return null;
  }

  function reapplyImportDedupe(rows, layout, accountId) {
    if (!rows || !rows.length) return rows;
    rows.forEach(function (r) {
      if (r.status !== 'duplicate') return;
      r.status = r.dedupeBaseStatus || (r.wasTransfer ? 'transfer' : 'import');
      r.include = true;
      delete r.existingEntryId;
      delete r.wasTransfer;
      if (r.dedupeBaseStatus === 'transfer' || r.dedupeBaseStatus === 'import') {
        r.reason = r.dedupeBaseStatus === 'transfer' ? 'Transfer between accounts' : '';
      }
    });
    var contentCounts = buildExistingContentCounts(layout, accountId);
    var existingByMatch = buildExistingEntryByMatchKey(accountId, layout);
    var fileRowCounts = {};
    rows.forEach(function (r) {
      if (r.status === 'pending' || r.status === 'unreadable' || r.status === 'credit') return;
      if (r.status !== 'import' && r.status !== 'transfer') return;
      var sign = importRowSignFromRow(r);
      if (sign === 'out' && importSignFromContentKey(r.contentKey) === 'in') {
        r.isDeposit = true;
        sign = 'in';
      }
      var catId = r.categoryId;
      var acctForKey = layout === 'app-export' ? '' : accountId;
      var contentKey = importContentKey(layout, r.ts, r.amount, r.note || '', catId, acctForKey, sign);
      r.contentKey = contentKey;
      var matchKey = importRowMatchKey(r.ts, r.amount, r.note || '', acctForKey, sign);
      var matchedEntry = existingByMatch[matchKey];
      if (r.status === 'transfer') {
        fileRowCounts[contentKey] = (fileRowCounts[contentKey] || 0) + 1;
        var occurrenceXfer = fileRowCounts[contentKey];
        var existingXfer = contentCounts[contentKey] || 0;
        if (occurrenceXfer <= existingXfer) {
          r.dedupeBaseStatus = 'transfer';
          r.status = 'duplicate';
          r.reason = occurrenceXfer > 1 ? 'Duplicate transfer in file' : 'Already in your log (overlapping statement)';
          r.existingEntryId = matchedEntry ? matchedEntry.id : null;
          r.wasTransfer = true;
        } else {
          contentCounts[contentKey] = existingXfer + 1;
        }
        return;
      }
      fileRowCounts[contentKey] = (fileRowCounts[contentKey] || 0) + 1;
      var occurrence = fileRowCounts[contentKey];
      var existingN = contentCounts[contentKey] || 0;
      if (occurrence <= existingN) {
        r.dedupeBaseStatus = 'import';
        r.status = 'duplicate';
        r.reason = 'Already in your log (overlapping statement)';
        r.existingEntryId = matchedEntry ? matchedEntry.id : null;
      } else {
        contentCounts[contentKey] = existingN + 1;
      }
    });
    return rows;
  }

  /** `dedupeAgainst` optionally limits which saved entries can make a row a duplicate. */
  function rowsFromTable(dataRows, headerRow, layout, batchId, accountId, dedupeAgainst) {
    accountId = accountId || '';
    var contentCounts = buildExistingContentCounts(layout, accountId, dedupeAgainst);
    var existingByMatch = buildExistingEntryByMatchKey(accountId, layout, dedupeAgainst);
    var fileRowCounts = {};
    var transferFileCounts = {};
    var learned = categoryLearner();
    var out = [];
    var acctForImportKey = layout === 'app-export' ? '' : accountId;
    var dateIdx = findCol(headerRow, ['transaction date', 'post date', 'date']);
    var postIdx = findCol(headerRow, ['post date']);
    var descIdx = findCol(headerRow, ['description', 'payee', 'merchant', 'note']);
    var amtIdx = findCol(headerRow, ['amount']);
    var typeIdx = findCol(headerRow, ['type']);
    var catIdx = findCol(headerRow, ['category']);
    var timeIdx = findCol(headerRow, ['time']);
    var debitIdx = findCol(headerRow, ['debit']);
    var creditIdx = findCol(headerRow, ['credit']);
    var statusIdx = findCol(headerRow, ['status']);

    for (var ri = 0; ri < dataRows.length; ri++) {
      var cols = dataRows[ri];
      if (isRowEmpty(cols)) continue;
      var first = normText(cols[0]);
      if (first === 'total' || first === 'subtotal') continue;

      var status = statusIdx !== -1 ? normText(cols[statusIdx]) : '';
      if (status === 'pending') {
        out.push({ status: 'pending', reason: 'Pending (not posted yet)', raw: cols });
        continue;
      }

      var desc = descIdx !== -1 ? cols[descIdx] : '';
      var descRaw = String(desc || '');
      var note = layout === 'app-export' ? descRaw.trim() : cleanImportNote(descRaw);
      var typeVal = typeIdx !== -1 ? cols[typeIdx] : '';
      var ts = null;
      var amount = NaN;
      var skipReason = null;
      var rowStatus = 'import';
      var rowIsDeposit = false;
      var bankPresetTransfer = null;

      if (layout === 'bank') {
        var dateCell = postIdx !== -1 ? cols[postIdx] : (dateIdx !== -1 ? cols[dateIdx] : '');
        ts = /^\d+(\.\d+)?$/.test(String(dateCell).trim()) ? excelSerialToTs(dateCell) : parseUsDate(dateCell);
        var debit = debitIdx !== -1 ? parseAmountCell(cols[debitIdx]) : NaN;
        var credit = creditIdx !== -1 ? parseAmountCell(cols[creditIdx]) : NaN;
        if (!isNaN(debit) && debit > 0) amount = debit;
        else if (!isNaN(credit) && credit > 0) {
          amount = credit;
          rowIsDeposit = true;
          var patHit = findTransferPatternForNote(note);
          var otherIn = patHit || looksLikeOtherAccountTransfer(descRaw);
          if (otherIn) {
            bankPresetTransfer = { transferKind: 'other', autoOtherAccount: !!patHit };
          }
        } else {
          out.push({ status: 'unreadable', reason: 'No debit or credit amount', raw: cols });
          continue;
        }
      } else if (layout === 'card') {
        var dcell = dateIdx !== -1 ? cols[dateIdx] : '';
        ts = parseUsDate(dcell);
        var rawAmt = amtIdx !== -1 ? parseAmountCell(cols[amtIdx]) : NaN;
        var tnorm = normText(typeVal);
        var cardPaymentRow = false;
        if (CARD_PAYMENT_TYPES[tnorm] && !importSettings.countCardPayments) {
          var payAmt = Math.abs(rawAmt);
          if (!isNaN(payAmt) && payAmt > 0) {
            amount = payAmt;
            cardPaymentRow = true;
          }
        }
        if (!cardPaymentRow) {
        if (tnorm === 'return' || tnorm === 'refund') rowIsDeposit = true;
        else if (!isNaN(rawAmt) && rawAmt > 0 && tnorm !== 'sale' && tnorm !== 'fee' && tnorm !== 'adjustment') {
          out.push({ status: 'credit', reason: 'Credit/adjustment on card', note: note, amount: rawAmt, ts: ts });
          continue;
        }
        if (isNaN(rawAmt)) {
          out.push({ status: 'unreadable', reason: 'Missing amount', raw: cols });
          continue;
        }
        amount = Math.abs(rawAmt);
        if (rawAmt > 0 && tnorm === 'sale') {
          out.push({ status: 'unreadable', reason: 'Unexpected positive sale amount', raw: cols });
          continue;
        }
        }
      } else {
        ts = dateIdx !== -1 ? parseUsDate(cols[dateIdx]) : null;
        if (dateIdx !== -1 && timeIdx !== -1 && cols[dateIdx] && cols[timeIdx]) {
          var dt = new Date(cols[dateIdx] + 'T' + cols[timeIdx] + ':00');
          if (!isNaN(dt.getTime())) ts = dt.getTime();
        }
        amount = amtIdx !== -1 ? parseAmountCell(cols[amtIdx]) : NaN;
        if (isNaN(amount) || amount <= 0) {
          out.push({ status: 'unreadable', reason: 'Invalid or non-positive amount', raw: cols });
          continue;
        }
      }

      var appExportCatId = null;
      if (layout === 'app-export' && catIdx !== -1) {
        appExportCatId = mapAppExportCategoryName((cols[catIdx] || '').trim());
      }

      if (!ts) {
        out.push({ status: 'unreadable', reason: 'Could not parse date', note: note });
        continue;
      }
      if (isNaN(amount) || amount <= 0) {
        out.push({ status: 'unreadable', reason: 'Invalid amount', note: note });
        continue;
      }
      amount = Math.round(amount * 100) / 100;

      var rule = findImportRule(note);
      var patRule = !isCardBillAutopayTransfer(descRaw) && findTransferPatternForNote(note);
      var isTransfer = (rule && rule.isTransfer) || !!patRule;
      if (rule && rule.countAsSpending) isTransfer = false;
      if (!rule && !patRule && isBuiltInTransfer(descRaw, typeVal, layout)) isTransfer = true;
      if (bankPresetTransfer) {
        isTransfer = true;
      }
      var transferKind = isTransfer ? importRowTransferKind(descRaw, layout, isTransfer) : null;
      if (bankPresetTransfer) {
        transferKind = bankPresetTransfer.transferKind;
      }
      if (rule && rule.categoryId && !rule.isTransfer) {
        // category from rule applied later
      }

      var postDate = postIdx !== -1 && postIdx !== dateIdx ? String(cols[postIdx] || '') : '';
      var rowKey = importRowKey([layout, dayKey(ts), fmtMoney(amount), descriptionMatchKey(note), normText(typeVal), postDate, String(ri)]);

      var catId = appExportCatId || categoryForImportRow(layout, catIdx !== -1 ? cols[catIdx] : '', note);
      if (rule && rule.categoryId && !rule.isTransfer) catId = rule.categoryId;
      else if (!isTransfer && !rowIsDeposit && layout !== 'app-export') catId = learned(note) || catId;
      if (rowIsDeposit && layout === 'bank' && !isTransfer) {
        var depCatId = incomeCategoryIdForDeposit(note);
        if (depCatId) catId = depCatId;
      }

      var rowSign = isTransfer ? 'xfer' : (rowIsDeposit ? 'in' : 'out');
      var contentKey = importContentKey(layout, ts, amount, note, catId, acctForImportKey, rowSign);

      var matchKey = importRowMatchKey(ts, amount, note, acctForImportKey, rowSign);
      var matchedEntry = existingByMatch[matchKey];

      if (isTransfer) {
        var xferKey = contentKey;
        transferFileCounts[xferKey] = (transferFileCounts[xferKey] || 0) + 1;
        var xferOccurrence = transferFileCounts[xferKey];
        var existingXfer = contentCounts[xferKey] || 0;
        if (xferOccurrence <= existingXfer) {
          out.push({
            status: 'duplicate',
            dedupeBaseStatus: 'transfer',
            reason: xferOccurrence > 1 ? 'Duplicate transfer in file' : 'Already in your log (overlapping statement)',
            note: note, amount: amount, ts: ts, contentKey: contentKey,
            existingEntryId: matchedEntry ? matchedEntry.id : null,
            wasTransfer: true
          });
          continue;
        }
        contentCounts[xferKey] = existingXfer + 1;
        var xferReason = transferKind === 'other' ? 'Transfer · Other account'
          : (layout === 'card' && CARD_PAYMENT_TYPES[normText(typeVal)] ? 'Card bill payment' : 'Transfer between accounts');
        out.push({
          status: 'transfer', reason: xferReason,
          note: note, amount: amount, ts: ts,
          categoryId: catId, importRowKey: rowKey, isTransfer: true, transferKind: transferKind, include: true,
          layout: layout, suggestedCategoryId: catId, initialCategoryId: catId,
          initialIsTransfer: true, initialTransferKind: transferKind, userSetCategory: false, userSetTransfer: false,
          typeVal: typeVal, bankText: descRaw,
          isDeposit: !!rowIsDeposit, initialIsDeposit: !!rowIsDeposit,
          autoOtherAccount: bankPresetTransfer ? bankPresetTransfer.autoOtherAccount : (transferKind === 'other' && !!patRule),
          dedupeBaseStatus: 'transfer', contentKey: contentKey
        });
        continue;
      }

      fileRowCounts[contentKey] = (fileRowCounts[contentKey] || 0) + 1;
      var occurrence = fileRowCounts[contentKey];
      var existingN = contentCounts[contentKey] || 0;
        if (occurrence <= existingN) {
        out.push({
          status: 'duplicate',
          dedupeBaseStatus: 'import',
          reason: 'Already in your log (overlapping statement)',
          note: note, amount: amount, ts: ts, contentKey: contentKey,
          existingEntryId: matchedEntry ? matchedEntry.id : null,
          isDeposit: rowIsDeposit, initialIsDeposit: rowIsDeposit
        });
        continue;
      }
      contentCounts[contentKey] = existingN + 1;

      var importReason = !rowIsDeposit ? '' : layout === 'card' ? 'Card refund' : 'Deposit / paycheck';
      out.push({
        status: 'import', reason: importReason, note: note, amount: amount, ts: ts, categoryId: catId,
        importRowKey: rowKey, isTransfer: false, include: true,
        typeVal: typeVal, layout: layout, contentKey: contentKey,
        suggestedCategoryId: catId, initialCategoryId: catId, initialIsTransfer: false,
        userSetCategory: false, userSetTransfer: false,
        isDeposit: rowIsDeposit, initialIsDeposit: rowIsDeposit,
        bankText: layout === 'bank' ? descRaw : undefined,
        dedupeBaseStatus: 'import'
      });
    }
    return out;
  }

  function summarizeImportRows(rows) {
    var counts = { import: 0, duplicate: 0, transfer: 0, credit: 0, pending: 0, unreadable: 0, changed: 0, removed: 0, repeat: 0 };
    rows.forEach(function (r) { if (counts[r.status] != null) counts[r.status]++; });
    return counts;
  }

  function importRowXferMode(row) {
    if (row.isDeposit && !row.isTransfer) return 'income';
    if (!row.isTransfer) return 'expense';
    if (row.transferKind === 'other') return 'other';
    return 'paired';
  }

  function setImportRowXferMode(row, mode) {
    if (mode === 'income') {
      row.isTransfer = false;
      row.transferKind = null;
      row.isDeposit = true;
      row.status = 'import';
      if (row.layout !== 'card') row.categoryId = INCOME_CATEGORY_ID;
    } else if (mode === 'expense') {
      row.isTransfer = false;
      row.transferKind = null;
      row.isDeposit = false;
      row.status = 'import';
    } else if (mode === 'other') {
      row.isTransfer = true;
      row.transferKind = 'other';
      row.isDeposit = false;
      row.status = 'transfer';
    } else {
      row.isTransfer = true;
      row.isDeposit = false;
      row.transferKind = importRowTransferKind(row.bankText || row.note, row.layout, true);
      row.status = 'transfer';
    }
    row.include = true;
    row.userSetTransfer = row.isTransfer !== row.initialIsTransfer
      || (row.transferKind || null) !== (row.initialTransferKind || null)
      || !!row.isDeposit !== !!row.initialIsDeposit;
  }

  function importReviewHasUnsavedChanges() {
    if (!pendingImport || !pendingImport.rows) return false;
    return pendingImport.rows.some(function (r) {
      if (importRowIsBankChange(r)) return !!r.include;
      if (r.status !== 'import' && r.status !== 'transfer') return false;
      return !!(r.userSetCategory || r.userSetTransfer);
    });
  }

  function dismissImportReview() {
    hideImportDiscardPrompt();
    pendingImport = null;
    plaidSyncRun = null; // discarding a bank review never acks
    if ($importModal) $importModal.classList.remove('show');
  }

  function hideImportDiscardPrompt() {
    if ($importReviewDiscardScrim) {
      $importReviewDiscardScrim.classList.remove('show');
      $importReviewDiscardScrim.setAttribute('aria-hidden', 'true');
    }
  }

  function showImportDiscardPrompt() {
    if ($importReviewDiscardScrim) {
      $importReviewDiscardScrim.classList.add('show');
      $importReviewDiscardScrim.setAttribute('aria-hidden', 'false');
    }
  }

  function requestDismissImportReview() {
    if (!importReviewHasUnsavedChanges()) {
      dismissImportReview();
      return;
    }
    showImportDiscardPrompt();
  }

  function importRowIsBankChange(r) {
    return !!r && (r.status === 'changed' || r.status === 'removed' || r.status === 'repeat');
  }

  function importRowNeedsReview(r) {
    if (importRowIsBankChange(r)) return true;
    if (!r || (r.status !== 'import' && r.status !== 'transfer')) return false;
    if (r.status === 'transfer') return false;
    var cat = r.categoryId || 'other';
    return cat === 'other';
  }

  function importFilterCounts(rows) {
    var c = { review: 0, transfers: 0, income: 0, all: 0, skipped: 0 };
    rows.forEach(function (r) {
      if (importRowWasSkipped(r)) { c.skipped++; return; }
      if (importRowIsBankChange(r)) { c.all++; c.review++; return; }
      if (r.status !== 'import' && r.status !== 'transfer') return;
      c.all++;
      if (r.status === 'transfer' || r.isTransfer) c.transfers++;
      if (r.isDeposit || r.categoryId === INCOME_CATEGORY_ID) c.income++;
      if (importRowNeedsReview(r)) c.review++;
    });
    return c;
  }

  function importRowWasSkipped(r) {
    return r.status === 'pending' || r.status === 'credit' || r.status === 'unreadable';
  }

  // Read-only: what the file said and why it isn't imported.
  function skippedRowHTML(r) {
    var text = r.note || (r.raw || []).filter(Boolean).join(' \u00B7 ') || '(no description)';
    return '<div class="import-row import-row--compact import-row--skipped"><div class="import-row-main">'
      + '<span class="import-row-merchant">' + escHtml(text) + '</span>'
      + '<span class="import-row-meta">' + escHtml(r.reason || 'Skipped') + '</span></div>'
      + (r.amount > 0 ? '<span class="import-row-amt">' + fmtMoneyDisplay(r.amount) + '</span>' : '') + '</div>';
  }

  function importRowPassesFilter(r) {
    if (importReviewFilter === 'skipped') return importRowWasSkipped(r);
    if (importRowIsBankChange(r)) return importReviewFilter === 'review' || importReviewFilter === 'all';
    if (r.status !== 'import' && r.status !== 'transfer') return false;
    if (importReviewFilter === 'all') return true;
    if (importReviewFilter === 'transfers') return r.status === 'transfer' || r.isTransfer;
    if (importReviewFilter === 'income') return r.isDeposit || r.categoryId === INCOME_CATEGORY_ID;
    return importRowNeedsReview(r);
  }

  function countSimilarImportRows(row, catId) {
    if (!pendingImport || !row) return 0;
    var key = merchantMatchKey(row.note || row.bankText);
    if (!key) return 0;
    var n = 0;
    pendingImport.rows.forEach(function (r) {
      if (r === row) return;
      if (r.status !== 'import') return;
      if (merchantMatchKey(r.note || r.bankText) !== key) return;
      if ((r.categoryId || 'other') === (catId || row.categoryId)) return;
      n++;
    });
    return n;
  }

  // Short list: first five non-income categories, then "More…". "More…" swaps in
  // every category inline, so no prompt() and no unknown ids. Income is listed only
  // for deposits (or a row already in Income) so a purchase can't be filed as income.
  function importCategoryChipHTML(row, idx) {
    var catId = row.categoryId;
    var html = '<div class="import-cat-chips" data-idx="' + idx + '">';
    var quick = categories.filter(function (c) { return c.id !== INCOME_CATEGORY_ID; }).slice(0, 5);
    var allowIncome = (!!row.isDeposit && row.layout !== 'card') || catId === INCOME_CATEGORY_ID;
    var all = categories.filter(function (c) { return allowIncome || c.id !== INCOME_CATEGORY_ID; });
    var showAll = importCatShowAllIdx === idx;
    var shown = showAll ? all : quick;
    shown.forEach(function (c) {
      html += '<button type="button" class="import-cat-chip' + (c.id === catId ? ' is-selected' : '') + '" data-cat="' + escHtml(c.id) + '">'
        + iconBadge(c, 'xs') + '<span>' + escHtml(c.name) + '</span></button>';
    });
    if (showAll) {
      html += '<button type="button" class="import-cat-chip import-cat-chip--more" data-less="1" aria-expanded="true">Less</button>';
    } else if (all.length > quick.length) {
      html += '<button type="button" class="import-cat-chip import-cat-chip--more" data-more="1" aria-expanded="false">More\u2026</button>';
    }
    html += '</div>';
    return html;
  }

  function renderImportBalanceOffer() {
    var offer = pendingImport && pendingImport.balanceOffer;
    if (!offer || !pendingImport.useBalanceOffer) return '';
    return '';
  }

  function bankChangeRowHTML(r, i) {
    var fmtD = function (ts) { return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }); };
    var meta = r.reason;
    if (r.status === 'changed') {
      var parts = [];
      if (Math.round(r.oldAmount * 100) !== Math.round(r.amount * 100)) parts.push(fmtMoneyDisplay(r.oldAmount) + ' \u2192 ' + fmtMoneyDisplay(r.amount));
      if (dayKey(r.oldTs) !== dayKey(r.ts)) parts.push(fmtD(r.oldTs) + ' \u2192 ' + fmtD(r.ts));
      meta += ': ' + parts.join(' \u00B7 ');
    } else {
      meta += ' \u00B7 ' + fmtD(r.ts) + ' \u00B7 ' + fmtMoneyDisplay(r.amount);
    }
    var label = r.status === 'repeat' ? (r.include ? 'Will add' : 'Add') : r.status === 'removed' ? (r.include ? 'Will delete' : 'Delete') : (r.include ? 'Will update' : 'Update');
    return '<div class="import-row import-row--compact import-row--bank-change" data-idx="' + i + '"><div class="import-row-hit">'
      + '<span class="import-row-main"><span class="import-row-merchant">' + escHtml(r.note || '(no description)') + '</span>'
      + '<span class="import-row-meta">' + escHtml(meta) + '</span></span>'
      + '<button type="button" class="btn-secondary import-bank-change-btn" data-bank-change="' + i + '" aria-pressed="' + (r.include ? 'true' : 'false') + '">'
      + label + '</button></div></div>';
  }

  function renderImportReview() {
    if (!pendingImport) return;
    hideImportDiscardPrompt();
    var rows = pendingImport.rows;
    var counts = summarizeImportRows(rows);
    var fCounts = importFilterCounts(rows);
    var html = '';
    var offer = pendingImport.balanceOffer;
    var checking = getCheckingAccount();
    var offerIsCard = !!(offer && offer.source === 'plaid' && pendingImport.layout === 'card');
    if (offerIsCard) {
      var chaseAcct = getChaseAccount();
      if (chaseAcct) {
        var cardAsOf = new Date(offer.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        var cardSnap = getCardBalanceSnapshot(Date.now());
        var cardNow = cardSnap && cardSnap.ok ? formatCardOwedLabel(cardSnap.owed) : '\u2014';
        html += '<div class="import-balance-offer' + (pendingImport.useBalanceOffer ? ' is-on' : '') + '">';
        html += '<div class="import-balance-offer-top">';
        html += '<div class="import-balance-offer-icon" aria-hidden="true"><span data-ui-icon="ui-insight" data-ui-icon-size="sm"></span></div>';
        html += '<div class="import-balance-offer-main"><p class="import-balance-offer-title">Balance from the bank. <strong>Set Chase balance owed to '
          + formatCardOwedLabel(offer.amount) + ' as of ' + escHtml(cardAsOf) + '?</strong></p>';
        html += '<p class="hint">In the app now: ' + escHtml(cardNow) + '. Includes charges the bank still shows as pending.</p>';
        html += '<p class="import-balance-foot">Saved when you tap Import</p></div></div>';
        html += '<button type="button" class="btn-secondary import-balance-use" id="importBalanceUseBtn" aria-pressed="'
          + (pendingImport.useBalanceOffer ? 'true' : 'false') + '">' + (pendingImport.useBalanceOffer ? 'Using' : 'Use') + '</button></div>';
      }
    } else if (offer && checking && pendingImport.layout === 'bank') {
      var asOfLbl = new Date(offer.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      var nowBal = typeof checking.currentBalance === 'number' ? fmtMoneyDisplay(checking.currentBalance) : '\u2014';
      var nowAsOf = checking.balanceAsOf ? formatBalanceAsOfLabel(checking.balanceAsOf) : '';
      html += '<div class="import-balance-offer' + (pendingImport.useBalanceOffer ? ' is-on' : '') + '">';
      html += '<div class="import-balance-offer-top">';
      html += '<div class="import-balance-offer-icon" aria-hidden="true"><span data-ui-icon="ui-insight" data-ui-icon-size="sm"></span></div>';
      html += '<div class="import-balance-offer-main"><p class="import-balance-offer-title">Balance in this file. <strong>Set Checking to '
        + fmtMoneyDisplay(offer.amount) + ' as of ' + escHtml(asOfLbl) + '?</strong></p>';
      html += '<p class="hint">In the app now: ' + escHtml(nowBal) + (nowAsOf ? ', set ' + escHtml(nowAsOf.replace(/^Today, /, '')) : '') + '</p>';
      html += '<p class="import-balance-foot">Saved when you tap Import</p></div></div>';
      html += '<button type="button" class="btn-secondary import-balance-use" id="importBalanceUseBtn" aria-pressed="'
        + (pendingImport.useBalanceOffer ? 'true' : 'false') + '">' + (pendingImport.useBalanceOffer ? 'Using' : 'Use') + '</button></div>';
    }
    html += '<div class="import-stats">';
    html += '<div class="import-stat"><strong>' + counts.import + '</strong><span> to import</span></div>';
    html += '<div class="import-stat"><strong>' + counts.duplicate + '</strong><span> duplicates</span></div>';
    html += '<div class="import-stat"><strong>' + counts.transfer + '</strong><span> transfers</span></div>';
    html += '<div class="import-stat"><strong>' + counts.credit + '</strong><span> credits skipped</span></div>';
    html += '<div class="import-stat"><strong>' + counts.pending + '</strong><span> pending</span></div>';
    html += '<div class="import-stat"><strong>' + counts.unreadable + '</strong><span> unreadable</span></div>';
    if (counts.repeat) html += '<div class="import-stat"><strong>' + counts.repeat + '</strong><span> possible repeats</span></div>';
    if (counts.changed + counts.removed) html += '<div class="import-stat"><strong>' + (counts.changed + counts.removed) + '</strong><span> bank changes</span></div>';
    html += '</div>';
    html += '<p class="hint">Transfers are payments between your accounts (e.g. card autopay). Toggle per row or change category \u2014 we remember your choices.</p>';
    $importSummary.innerHTML = html;
    if (EI && EI.hydrateUiIcons) EI.hydrateUiIcons($importSummary);
    var useBtn = document.getElementById('importBalanceUseBtn');
    if (useBtn) {
      useBtn.addEventListener('click', function () {
        pendingImport.useBalanceOffer = !pendingImport.useBalanceOffer;
        renderImportReview();
      });
    }

    var incomeLabel = pendingImport.layout === 'card' ? 'Refund' : 'Income';
    if ($importReviewToolbar) {
      var showIncomeChip = fCounts.income > 0;
      var tb = '<p class="import-file-meta">' + escHtml(String(pendingImport.rows.length)) + ' rows from '
        + escHtml(pendingImport.fileName || 'import') + '</p>';
      tb += '<div class="import-filter-chips" role="tablist">';
      tb += '<button type="button" class="import-filter-chip' + (importReviewFilter === 'review' ? ' is-active' : '') + '" data-filter="review">Needs review <span class="import-filter-count">' + fCounts.review + '</span></button>';
      tb += '<button type="button" class="import-filter-chip' + (importReviewFilter === 'transfers' ? ' is-active' : '') + '" data-filter="transfers">Transfers <span class="import-filter-count">' + fCounts.transfers + '</span></button>';
      if (showIncomeChip) tb += '<button type="button" class="import-filter-chip' + (importReviewFilter === 'income' ? ' is-active' : '') + '" data-filter="income">' + (incomeLabel === 'Refund' ? 'Refunds' : incomeLabel) + ' <span class="import-filter-count">' + fCounts.income + '</span></button>';
      tb += '<button type="button" class="import-filter-chip' + (importReviewFilter === 'all' ? ' is-active' : '') + '" data-filter="all">All <span class="import-filter-count">' + fCounts.all + '</span></button>';
      if (fCounts.skipped) tb += '<button type="button" class="import-filter-chip' + (importReviewFilter === 'skipped' ? ' is-active' : '') + '" data-filter="skipped">Skipped <span class="import-filter-count">' + fCounts.skipped + '</span></button>';
      tb += '</div>';
      tb += '<p class="hint import-filter-hint">Needs review = rows that landed in Other.'
        + (showIncomeChip || incomeLabel === 'Refund' ? '' : ' Income is hidden: this file has none.')
        + (counts.changed + counts.removed + counts.repeat ? ' Bank changes and possible repeats apply only if you tap them.' : '') + '</p>';
      $importReviewToolbar.innerHTML = tb;
      $importReviewToolbar.hidden = false;
      Array.prototype.forEach.call($importReviewToolbar.querySelectorAll('[data-filter]'), function (btn) {
        btn.addEventListener('click', function () {
          importReviewFilter = btn.dataset.filter;
          importReviewExpandedIdx = null;
          importCatShowAllIdx = null;
          renderImportReview();
        });
      });
    }

    var listHtml = '';
    rows.forEach(function (r, i) {
      // Keep the open row in place after a pick moves it out of the filter, so its
      // apply-to-similar prompt can still show. It drops out once collapsed.
      var keepOpen = i === importReviewExpandedIdx && (r.status === 'import' || r.status === 'transfer');
      if (!importRowPassesFilter(r) && !keepOpen) return;
      if (importRowWasSkipped(r)) { listHtml += skippedRowHTML(r); return; }
      if (importRowIsBankChange(r)) { listHtml += bankChangeRowHTML(r, i); return; }
      var d = r.ts ? new Date(r.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '\u2014';
      var cat = getCat(r.categoryId || 'other');
      var expanded = importReviewExpandedIdx === i;
      var rowMode = importRowXferMode(r);
      listHtml += '<div class="import-row import-row--compact' + (r.status === 'transfer' ? ' is-transfer' : '') + (expanded ? ' is-expanded' : '') + '" data-idx="' + i + '">';
      listHtml += '<button type="button" class="import-row-hit" data-expand="' + i + '">';
      listHtml += '<span class="import-row-icon">' + iconBadge(cat, 'sm') + '</span>';
      listHtml += '<span class="import-row-main"><span class="import-row-merchant">' + escHtml(r.note || '(no description)') + '</span>';
      listHtml += '<span class="import-row-meta">' + escHtml(d) + ' \u00B7 ' + escHtml(cat.name) + (r.isDeposit && !r.isTransfer ? ' \u00B7 ' + incomeLabel : '') + '</span></span>';
      listHtml += '<span class="import-row-amt">' + (r.isDeposit && !r.isTransfer ? '+' : '') + fmtMoneyDisplay(r.amount) + '</span>';
      listHtml += '<span class="import-row-chevron" aria-hidden="true">' + (expanded ? '\u2304' : '\u203A') + '</span></button>';
      if (expanded) {
        listHtml += '<div class="import-row-expanded">';
        listHtml += importCategoryChipHTML(r, i);
        listHtml += '<div class="seg-control import-xfer-seg import-xfer-seg--4" role="group" aria-label="Row type" data-idx="' + i + '">';
        listHtml += '<button type="button" class="seg-btn' + (rowMode === 'expense' ? ' is-active' : '') + '" data-mode="expense">Expense</button>';
        listHtml += '<button type="button" class="seg-btn' + (rowMode === 'income' ? ' is-active' : '') + '" data-mode="income">' + incomeLabel + '</button>';
        listHtml += '<button type="button" class="seg-btn' + (rowMode === 'paired' ? ' is-active' : '') + '" data-mode="paired">Transfer</button>';
        listHtml += '<button type="button" class="seg-btn' + (rowMode === 'other' ? ' is-active' : '') + '" data-mode="other">Other</button>';
        listHtml += '</div></div>';
        if (importApplyPrompt && importApplyPrompt.idx === i) {
          var ap = importApplyPrompt;
          var catName = getCat(ap.categoryId).name;
          listHtml += '<div class="import-apply-prompt"><p><strong>Apply ' + escHtml(catName) + ' to ' + ap.count + ' more like this?</strong></p>';
          listHtml += '<p class="hint">' + ap.count + ' other ' + escHtml(ap.merchantLabel) + ' rows in this file are in Other. Import will also remember it.</p>';
          listHtml += '<div class="import-apply-actions"><button type="button" class="btn-secondary" data-apply-one="' + i + '">Just this row</button>';
          listHtml += '<button type="button" class="save-btn import-apply-all" data-apply-all="' + i + '">Apply to ' + ap.count + '</button></div></div>';
        }
      }
      listHtml += '</div>';
    });
    if (!listHtml) listHtml = '<div class="empty">No rows in this filter.</div>';
    $importRowList.innerHTML = listHtml;
    if (EI && EI.hydrateUiIcons) EI.hydrateUiIcons($importRowList);

    Array.prototype.forEach.call($importRowList.querySelectorAll('[data-bank-change]'), function (btn) {
      btn.addEventListener('click', function () {
        var row = pendingImport.rows[parseInt(btn.dataset.bankChange, 10)];
        row.include = !row.include;
        renderImportReview();
      });
    });
    Array.prototype.forEach.call($importRowList.querySelectorAll('[data-expand]'), function (btn) {
      btn.addEventListener('click', function () {
        var idx = parseInt(btn.dataset.expand, 10);
        importReviewExpandedIdx = importReviewExpandedIdx === idx ? null : idx;
        importCatShowAllIdx = null;
        importApplyPrompt = null;
        renderImportReview();
      });
    });
    Array.prototype.forEach.call($importRowList.querySelectorAll('.import-cat-chip'), function (chip) {
      chip.addEventListener('click', function () {
        var idx = parseInt(chip.closest('.import-cat-chips').dataset.idx, 10);
        if (chip.dataset.more || chip.dataset.less) {
          importCatShowAllIdx = chip.dataset.more ? idx : null;
          renderImportReview();
          return;
        }
        var row = pendingImport.rows[idx];
        if (!row || !categories.some(function (c) { return c.id === chip.dataset.cat; })) return;
        row.categoryId = chip.dataset.cat;
        row.userSetCategory = row.categoryId !== row.initialCategoryId;
        var similar = countSimilarImportRows(row, row.categoryId);
        if (similar > 0) {
          importApplyPrompt = {
            idx: idx,
            categoryId: row.categoryId,
            count: similar,
            merchantLabel: (row.note || '').split(/\s+/).slice(0, 2).join(' ').toUpperCase()
          };
        } else importApplyPrompt = null;
        renderImportReview();
      });
    });
    Array.prototype.forEach.call($importRowList.querySelectorAll('.import-xfer-seg'), function (seg) {
      var idx = parseInt(seg.dataset.idx, 10);
      Array.prototype.forEach.call(seg.querySelectorAll('.seg-btn'), function (btn) {
        btn.addEventListener('click', function () {
          var row = pendingImport.rows[idx];
          setImportRowXferMode(row, btn.dataset.mode);
          importApplyPrompt = null;
          renderImportReview();
        });
      });
    });
    Array.prototype.forEach.call($importRowList.querySelectorAll('[data-apply-one]'), function (btn) {
      btn.addEventListener('click', function () { importApplyPrompt = null; renderImportReview(); });
    });
    Array.prototype.forEach.call($importRowList.querySelectorAll('[data-apply-all]'), function (btn) {
      btn.addEventListener('click', function () {
        var idx = parseInt(btn.dataset.applyAll, 10);
        var row = pendingImport.rows[idx];
        if (!row || !importApplyPrompt) return;
        var key = merchantMatchKey(row.note || row.bankText);
        var catId = importApplyPrompt.categoryId;
        pendingImport.rows.forEach(function (r) {
          if (r.status !== 'import') return;
          if (merchantMatchKey(r.note || r.bankText) !== key) return;
          r.categoryId = catId;
          r.userSetCategory = true;
        });
        upsertImportRule(key, { categoryId: catId, isTransfer: false, countAsSpending: true });
        importApplyPrompt = null;
        renderImportReview();
      });
    });
    $importModal.classList.add('show');
  }

  function learnFromImportRow(row) {
    if (!row.userSetCategory && !row.userSetTransfer) return;
    if (!row.note) return;
    var pattern = descriptionMatchKey(row.note);
    if (!pattern || pattern.length < 4) return;
    var existing = null;
    for (var i = 0; i < importRules.length; i++) {
      if (importRules[i].pattern === pattern) { existing = importRules[i]; break; }
    }
    var rule = existing || { id: uid(), pattern: pattern };
    rule.categoryId = row.categoryId;
    rule.isTransfer = !!row.isTransfer;
    rule.countAsSpending = row.isTransfer ? false : !!rule.countAsSpending;
    if (!existing) importRules.push(rule);
  }

  function backfillEntryAccount(entryId, accountId) {
    if (!entryId || !accountId) return false;
    for (var i = 0; i < entries.length; i++) {
      if (entries[i].id === entryId) {
        if (entries[i].accountId) return false;
        entries[i].accountId = accountId;
        return true;
      }
    }
    return false;
  }

  function pushImportedEntry(r, batchId, accountId) {
    var entry = {
      id: uid(),
      amount: r.amount,
      categoryId: r.categoryId,
      note: r.note || '',
      ts: r.ts,
      importBatchId: batchId,
      importRowKey: r.importRowKey,
      importSource: importSourceKind(r.layout),
      accountId: accountId,
      isTransfer: !!r.isTransfer,
      typeVal: r.typeVal || ''
    };
    if (r.transferKind) entry.transferKind = r.transferKind;
    if (r.isDeposit) {
      entry.isDeposit = true;
      var inc = r.layout === 'card' ? null : incomeCategoryIdForDeposit(r.note);
      if (inc) entry.categoryId = inc;
    }
    if (r.bankText) entry.bankText = r.bankText;
    entry.importDedupeSnapshot = {
      ts: r.ts,
      amount: r.amount,
      note: r.dedupeNote || r.note || '',
      categoryId: r.categoryId,
      accountId: r.layout === 'app-export' ? (accountId || '') : (accountId || ''),
      sign: importRowSignFromRow(r)
    };
    entries.push(entry);
  }

  /** Applies one tapped bank flag to the ledger (inside commitImport's rollback snapshot). */
  function applyBankChange(r) {
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      if (e.id !== r.existingEntryId) continue;
      if (r.status === 'removed') { entries.splice(i, 1); return true; }
      e.amount = r.amount;
      e.ts = r.ts;
      if (e.importDedupeSnapshot) { e.importDedupeSnapshot.amount = r.amount; e.importDedupeSnapshot.ts = r.ts; }
      return true;
    }
    return false;
  }

  function restoreImportCommitSnapshot(snap) {
    entries = snap.entries;
    accounts = snap.accounts;
    importRules = snap.importRules;
    importAccountPrefs = snap.importAccountPrefs;
    // Guarded saves: undoing an import must never write over data that could not be read.
    saveEntries();
    saveAccounts();
    saveImportRules();
    saveImportAccountPrefs();
  }

  function commitImport() {
    if (!pendingImport || importBlockedByGuard()) return;
    var fromPlaid = !!pendingImport.plaidSync;
    var commitSnap = {
      entries: JSON.parse(JSON.stringify(entries)),
      accounts: JSON.parse(JSON.stringify(accounts)),
      importRules: JSON.parse(JSON.stringify(importRules)),
      importAccountPrefs: JSON.parse(JSON.stringify(importAccountPrefs))
    };
    var batchId = pendingImport.batchId;
    var rows = pendingImport.rows;
    var accountId = pendingImport.accountId || '';
    var layout = pendingImport.layout || 'generic';
    var added = 0;
    var dup = 0;
    var tagged = 0;
    var skippedTransfer = 0;
    var skippedCredit = 0;
    var skippedPending = 0;
    var skippedBad = 0;
    var bankChanged = 0;
    rows.forEach(function (r) {
      if (importRowIsBankChange(r)) {
        if (r.status === 'repeat') {
          if (r.include) { pushImportedEntry(r, batchId, accountId); added++; }
        } else if (r.include && applyBankChange(r)) bankChanged++;
        return;
      }
      if (r.status === 'duplicate') {
        dup++;
        if (r.existingEntryId && accountId && backfillEntryAccount(r.existingEntryId, accountId)) tagged++;
        return;
      }
      if (r.status === 'credit') { skippedCredit++; return; }
      if (r.status === 'pending') { skippedPending++; return; }
      if (r.status === 'unreadable') { skippedBad++; return; }
      if (r.status === 'transfer' || r.isTransfer) {
        if (r.userSetTransfer || r.userSetCategory) learnFromImportRow(r);
        pushImportedEntry(r, batchId, accountId);
        added++;
        return;
      }
      if (r.status !== 'import' || r.include === false) return;
      if (r.userSetTransfer || r.userSetCategory) learnFromImportRow(r);
      pushImportedEntry(r, batchId, accountId);
      added++;
    });
    var prefsKey = layout && accountId;
    if (prefsKey) {
      importAccountPrefs[layout === 'app-export' ? 'app' : layout] = accountId;
    }
    var accountsBalanceTouched = false;
    var cardOffer = pendingImport.balanceOffer;
    if (cardOffer && cardOffer.source === 'plaid' && pendingImport.useBalanceOffer && pendingImport.layout === 'card') {
      var cardAcct = getAccount(accountId);
      if (cardAcct && cardAcct.type === 'credit_card') {
        if (hasCardBalanceAnchor(cardAcct)) cardAcct.balanceHistory = { amount: cardAcct.currentBalance, asOf: cardAcct.balanceAsOf };
        cardAcct.currentBalance = cardOffer.amount;
        cardAcct.balanceAsOf = dayKey(cardOffer.ts);
        accountsBalanceTouched = true;
      }
    } else if (pendingImport.balanceOffer && pendingImport.useBalanceOffer && accountId === DEFAULT_ACCOUNT_CHECKING) {
      var chk = getCheckingAccount();
      if (chk) {
        chk.currentBalance = pendingImport.balanceOffer.amount;
        chk.balanceAsOf = dayKey(pendingImport.balanceOffer.ts);
        accountsBalanceTouched = true;
      }
    }
    var importStored = false;
    try {
      if (!saveEntries()) throw new Error('entries');
      if (accountsBalanceTouched && !saveAccounts()) throw new Error('accounts');
      if (prefsKey) saveImportAccountPrefs();
      saveImportRules();
      importStored = true;
    } catch (storeErr) {
      importStored = false;
    }
    if (!importStored) {
      restoreImportCommitSnapshot(commitSnap);
      toast('Import not saved — could not store your data');
      return;
    }
    saveCategories();
    autoPairTransfers();
    renderAll(); rebuildFilterDropdowns();
    renderCategoryList(); buildYearSelect(true); renderReport();
    $importModal.classList.remove('show');
    pendingImport = null;
    renderImportRulesList();
    var parts = [added + ' new'];
    if (tagged) parts.push(tagged + ' already there, tagged');
    if (dup > tagged) parts.push((dup - tagged) + ' already imported');
    else if (dup && !tagged) parts.push(dup + ' already imported');
    if (skippedTransfer) parts.push(skippedTransfer + ' transfers');
    if (skippedCredit) parts.push(skippedCredit + ' credits');
    if (skippedPending) parts.push(skippedPending + ' pending');
    if (skippedBad) parts.push(skippedBad + ' unreadable');
    if (bankChanged) parts.push(bankChanged + ' bank change' + (bankChanged === 1 ? '' : 's') + ' applied');
    toast('Imported ' + parts.join(', '), true);
    if (fromPlaid) setTimeout(nextPlaidReview, modalTransitionMs());
  }

  function modalTransitionMs() {
    return prefersReducedMotion() ? 0 : 300;
  }

  function closeOverlayThen(overlay, cb) {
    if (!overlay) {
      if (cb) cb();
      return;
    }
    overlay.classList.remove('show');
    if (cb) setTimeout(cb, modalTransitionMs());
  }

  function renderImportAccountSheet() {
    if (!pendingImportAccount) return;
    if ($importModal) $importModal.classList.remove('show');
    ensureDefaultAccounts();
    var layout = pendingImportAccount.layout;
    var suggested = suggestImportAccountId(layout);
    importAccountPickId = importAccountPickId || suggested;
    var rowCount = pendingImportAccount.rows.length;
    var fname = pendingImportAccount.fileName || 'Import file';
    $importAccountFileMeta.innerHTML = '<span class="file-doc-icon" aria-hidden="true"><svg width="20" height="20" viewBox="0 0 20 20" fill="none"><path d="M6 2.5h5.5L15 6v11.5a1 1 0 01-1 1H6a1 1 0 01-1-1v-13a1 1 0 011-1z" stroke="currentColor" stroke-width="1.25"/><path d="M11.5 2.5V6H15" stroke="currentColor" stroke-width="1.25"/></svg></span><span>'
      + escHtml(fname) + ' \u00B7 ' + rowCount + ' row' + (rowCount === 1 ? '' : 's') + '</span>';
    var html = '';
    accounts.forEach(function (a) {
      var checked = importAccountPickId === a.id;
      var sub = a.type === 'bank' ? 'Bank account' : 'Credit card';
      html += '<button type="button" class="import-account-option" role="radio" aria-checked="' + (checked ? 'true' : 'false') + '" data-account-pick="' + escHtml(a.id) + '">';
      html += accountMiniIconHTML(a);
      html += '<div class="import-account-option-main"><div class="import-account-option-name">' + escHtml(a.name);
      if (a.id === suggested) html += ' <span class="import-account-suggested"><span data-ui-icon="ui-sparkles" data-ui-icon-size="xs" aria-hidden="true"></span> Suggested</span>';
      html += '</div><div class="import-account-option-sub">' + sub + '</div></div>';
      html += '<span class="import-account-radio" aria-hidden="true"></span></button>';
    });
    html += '<button type="button" class="import-account-option import-account-add" id="importAccountAddBtn"><span class="account-mini-icon" style="background:var(--raised);color:var(--text-dim)"><svg viewBox="0 0 16 16" fill="none"><path d="M8 3.5v9M3.5 8h9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></span><span class="import-account-option-main"><div class="import-account-option-name">Add account</div></div></button>';
    $importAccountList.innerHTML = html;
    if ($importAccountHint) {
      $importAccountHint.hidden = false;
      $importAccountHint.innerHTML = '<span class="hint-info-icon" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 16 16" fill="none"><circle cx="8" cy="8" r="6.25" stroke="currentColor"/><path d="M8 7v4M8 5.2h.01" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/></svg></span><span>'
        + escHtml(importAccountHintText(layout, suggested)) + '</span>';
    }
    if (EI && EI.hydrateUiIcons) EI.hydrateUiIcons($importAccountList);
    Array.prototype.forEach.call($importAccountList.querySelectorAll('[data-account-pick]'), function (btn) {
      btn.addEventListener('click', function () {
        importAccountPickId = btn.dataset.accountPick;
        renderImportAccountSheet();
      });
    });
    var addBtn = document.getElementById('importAccountAddBtn');
    if (addBtn) {
      addBtn.addEventListener('click', function () {
        pendingAddAccountFromImport = true;
        $newAccountName.value = '';
        newAccountType = 'bank';
        Array.prototype.forEach.call(document.querySelectorAll('.account-type-btn'), function (b) {
          b.setAttribute('aria-pressed', b.dataset.accountType === newAccountType ? 'true' : 'false');
        });
        $addAccountModal.classList.add('show');
      });
    }
    $importAccountModal.classList.add('show');
  }

  var pendingAddAccountFromImport = false;

  function continueImportAccountSheet() {
    if (!pendingImportAccount || !importAccountPickId) { toast('Choose an account'); return; }
    var payload = pendingImportAccount;
    pendingImportAccount = null;
    var accountId = importAccountPickId;
    importAccountPickId = null;
    closeOverlayThen($importAccountModal, function () {
      var rows = payload.rows;
      if (accountId !== payload.dedupeAccountId) {
        rows = reapplyImportDedupe(payload.rows.slice(), payload.layout, accountId);
      }
      pendingImport = {
        batchId: payload.batchId,
        rows: rows,
        fileName: payload.fileName,
        layout: payload.layout,
        accountId: accountId,
        balanceOffer: payload.balanceOffer || null,
        useBalanceOffer: false
      };
      renderImportReview();
    });
  }

  function parseTableFromCsvText(text) {
    var lines = text.split(/\r?\n/).filter(function (l) { return l.trim().length > 0; });
    if (lines.length < 2) throw new Error('File appears empty');
    var table = lines.map(function (line) { return parseCSVLine(line); });
    return table;
  }

  function rowDateFromImportTable(cols, header) {
    var postIdx = findCol(header, ['post date']);
    var dateIdx = findCol(header, ['transaction date', 'post date', 'date']);
    var dateCell = postIdx !== -1 ? cols[postIdx] : (dateIdx !== -1 ? cols[dateIdx] : '');
    return /^\d+(\.\d+)?$/.test(String(dateCell).trim()) ? excelSerialToTs(dateCell) : parseUsDate(dateCell);
  }

  function importTableDateDescending(table, header) {
    var first = null;
    var last = null;
    for (var ri = 1; ri < table.length; ri++) {
      var cols = table[ri];
      if (isRowEmpty(cols)) continue;
      var ts = rowDateFromImportTable(cols, header);
      if (!ts) continue;
      if (first == null) first = ts;
      last = ts;
    }
    if (first == null || last == null) return true;
    return first >= last;
  }

  function extractCheckingBalanceOffer(table, layout) {
    if (layout !== 'bank' || !table || table.length < 2) return null;
    var header = table[0];
    var balIdx = findCol(header, ['balance']);
    if (balIdx === -1) return null;
    var descending = importTableDateDescending(table, header);
    var best = null;
    for (var ri = 1; ri < table.length; ri++) {
      var cols = table[ri];
      if (isRowEmpty(cols)) continue;
      var bal = parseAmountCell(cols[balIdx]);
      if (isNaN(bal)) continue;
      var ts = rowDateFromImportTable(cols, header);
      if (!ts) continue;
      var pick = false;
      if (!best || ts > best.ts) pick = true;
      else if (ts === best.ts) {
        if (descending && ri < best.ri) pick = true;
        if (!descending && ri > best.ri) pick = true;
      }
      if (pick) best = { amount: Math.round(bal * 100) / 100, ts: ts, ri: ri };
    }
    if (!best) return null;
    return { amount: best.amount, ts: best.ts };
  }

  function processImportTable(table, batchId, fileName) {
    var header = table[0];
    var layout = detectImportLayout(header);
    if (layout === 'unknown') {
      toast('Unrecognized file layout — check column headers');
      return;
    }
    var dataRows = table.slice(1);
    var dedupeAccountId = suggestImportAccountId(layout);
    var rows = rowsFromTable(dataRows, header, layout, batchId, dedupeAccountId);
    var balanceOffer = extractCheckingBalanceOffer(table, layout);
    importReviewFilter = 'review';
    importReviewExpandedIdx = null;
    importCatShowAllIdx = null;
    pendingImportAccount = {
      batchId: batchId,
      rows: rows,
      fileName: fileName,
      layout: layout,
      dedupeAccountId: dedupeAccountId,
      balanceOffer: balanceOffer
    };
    importAccountPickId = suggestImportAccountId(layout);
    renderImportAccountSheet();
  }

  function handleImportFile(file) {
    if (!file) return;
    var name = (file.name || '').toLowerCase();
    if (name.endsWith('.xls')) {
      toast('.xls files are not supported — export as .xlsx or CSV from your bank');
      return;
    }
    if (name.endsWith('.xlsx')) {
      file.arrayBuffer().then(function (buf) {
        var batchId = importBatchIdFromBytes(new Uint8Array(buf));
        return parseXlsxBuffer(buf).then(function (table) {
          if (table.length < 2) { toast('Spreadsheet appears empty'); return; }
          processImportTable(table, batchId, file.name);
        });
      }).catch(function (err) {
        toast(err.message || 'Could not read Excel file');
      });
      return;
    }
    if (name.endsWith('.csv') || file.type.indexOf('csv') !== -1 || file.type.indexOf('text') !== -1) {
      var reader = new FileReader();
      reader.onload = function (e) {
        try {
          var text = e.target.result;
          var batchId = importBatchIdFromBytes(text);
          var table = parseTableFromCsvText(text);
          processImportTable(table, batchId, file.name);
        } catch (err) {
          toast(err.message || 'Error parsing CSV');
        }
      };
      reader.readAsText(file);
      return;
    }
    toast('Use a .csv or .xlsx file');
  }

  function renderImportRulesList() {
    if (!$importRulesList) return;
    if (importRules.length === 0) {
      $importRulesList.innerHTML = '<div class="empty">No import rules yet. Change a category or mark a transfer during import to create one.</div>';
      return;
    }
    var html = '';
    importRules.forEach(function (r) {
      var cat = r.categoryId ? getCat(r.categoryId).name : '—';
      html += '<div class="settings-row import-rule"><div class="import-rule-text"><div>' + escHtml(r.pattern) + '</div>'
        + '<div class="row-sub">' + escHtml(r.isTransfer ? 'Transfer' : cat) + '</div></div>'
        + '<button class="del-btn" type="button" data-del-rule="' + escHtml(r.id) + '" aria-label="Delete rule for ' + escHtml(r.pattern) + '">'
        + '\u2715</button></div>';
    });
    $importRulesList.innerHTML = html;
    Array.prototype.forEach.call($importRulesList.querySelectorAll('[data-del-rule]'), function (btn) {
      btn.addEventListener('click', function () {
        importRules = importRules.filter(function (x) { return x.id !== btn.dataset.delRule; });
        saveImportRules();
        Motion.collapse(btn.closest('.import-rule'), renderImportRulesList);
      });
    });
  }

  // ---------- Agent brief (one payload for preview, Copy, and Save file) ----------
  var agentBriefLevel = 'L0';
  var agentBriefText = '';
  var agentBriefInputCache = null;

  function agentBriefSource() {
    var nowMs = Date.now();
    var checking = getCheckingAccount();
    var chase = getChaseAccount();
    return {
      level: agentBriefLevel,
      nowMs: nowMs,
      generatedAt: new Date(nowMs).toISOString(),
      entries: entries,
      categories: categories,
      accounts: accounts,
      recurringItems: recurringItems,
      transferPairs: transferPairs,
      overrides: forecastOverrides,
      countedOneOffs: forecastCountedOneOffsList(),
      cardStatement: getCardStatementInput(),
      cushion: getForecastCushion(),
      chartDays: forecastChartDays,
      maxLookaheadDays: 365,
      checkingId: checking && checking.id,
      chaseId: chase && chase.id
    };
  }

  function syncAgentBriefLevelUi() {
    if ($agentBriefL0) {
      var on0 = agentBriefLevel !== 'L1';
      $agentBriefL0.classList.toggle('is-active', on0);
      $agentBriefL0.setAttribute('aria-pressed', on0 ? 'true' : 'false');
    }
    if ($agentBriefL1) {
      var on1 = agentBriefLevel === 'L1';
      $agentBriefL1.classList.toggle('is-active', on1);
      $agentBriefL1.setAttribute('aria-pressed', on1 ? 'true' : 'false');
    }
  }

  function publishAgentBrief() {
    try {
      agentBriefInputCache = agentBriefSource();
      var brief = null;
      if (window.ExpenseBrief && window.ExpenseBrief.buildAgentBrief) {
        brief = window.ExpenseBrief.buildAgentBrief(agentBriefInputCache);
      }
      agentBriefText = brief ? JSON.stringify(brief, null, 2) : '';
    } catch (err) {
      agentBriefInputCache = null;
      agentBriefText = '';
    }
    if ($agentBriefPreview) $agentBriefPreview.textContent = agentBriefText;
    syncAgentBriefLevelUi();
  }

  function selectAgentBriefLevel(level) {
    var next = level === 'L1' ? 'L1' : 'L0';
    if (next === agentBriefLevel && agentBriefText) return;
    agentBriefLevel = next;
    publishAgentBrief();
  }

  function copyAgentBriefFallback(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    toast(ok ? 'Copied' : 'Could not copy', ok);
    if (ok) Motion.swapToCheck($agentBriefCopyBtn);
  }

  function copyAgentBrief() {
    var text = agentBriefText;
    if (!text) { toast('Nothing to copy'); return; }
    var clip = navigator.clipboard;
    if (clip && clip.writeText) {
      try {
        var pending = clip.writeText(text);
        if (pending && pending.then) {
          pending.then(function () { toast('Copied', true); Motion.swapToCheck($agentBriefCopyBtn); }, function () { copyAgentBriefFallback(text); });
          return;
        }
      } catch (e) {}
    }
    copyAgentBriefFallback(text);
  }

  function saveAgentBriefFile() {
    var text = agentBriefText;
    if (!text) { toast('Nothing to save'); return; }
    var blob = new Blob([text], { type: 'application/json' });
    downloadBlob(blob, 'agent-brief-' + agentBriefLevel.toLowerCase() + '-' + localDateStamp() + '.json');
  }

  // ---------- Export / import ----------
  function exportCSV() {
    if (entries.length === 0) { toast('Nothing to export yet'); return; }
    var sorted = entries.slice().sort(function (a, b) { return a.ts - b.ts; });
    var lines = [];
    lines.push(['Date','Time','Category','Amount','Note','Recurring','Receipt','Split'].join(','));
    sorted.forEach(function (e) {
      var d = new Date(e.ts);
      var dateStr = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
      var timeStr = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
      var cat = getCat(e.categoryId);
      lines.push([
        dateStr, timeStr,
        csvField(cat.name), e.amount.toFixed(2),
        csvField(e.note || ''),
        e.recurringId ? 'Yes' : 'No',
        e.hasReceipt ? 'Yes' : 'No',
        csvField(entryParts(e).slice(1).map(function (p) { return getCat(p.categoryId).name + ' ' + p.amount.toFixed(2); }).join('; '))
      ].join(','));
    });
    var csv = '\uFEFF' + lines.join('\r\n');
    var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    var filename = 'expenses-' + localDateStamp() + '.csv';
    shareOrDownload(blob, filename, 'text/csv');
  }

  // Photos by expense id, leaving out photos whose expense no longer exists.
  function receiptMapForEntries(receipts) {
    var ids = {};
    entries.forEach(function (e) { ids['receipt:' + e.id] = true; });
    var map = {};
    receipts.forEach(function (r) {
      // If the expenses could not be read, keep every photo.
      if (r && r.id && r.id.indexOf('receipt:') === 0 && (ids[r.id] || storageGuard.entries) && isDataURL(r.dataURL)) map[r.id.slice(8)] = r.dataURL;
    });
    return map;
  }

  function exportJSON() {
    idbAll().then(function (receipts) {
      var receiptMap = receiptMapForEntries(receipts);
      var data = {
        version: APP_VERSION,
        exported: new Date().toISOString(),
        entries: entries,
        categories: categories,
        budgets: budgets,
        recurring: recurringItems,
        receipts: receiptMap
      };
      var json = JSON.stringify(data);
      var blob = new Blob([json], { type: 'application/json' });
      var filename = 'expense-backup-' + localDateStamp() + '.json';
      shareOrDownload(blob, filename, 'application/json');
    }).catch(function () {
      toast('Could not read receipts');
    });
  }

  /** Resolves true once the file is shared or downloaded, false if the share sheet was closed. */
  function shareOrDownload(blob, filename, mimeType) {
    var nav = window.navigator;
    var file = null;
    try { file = new File([blob], filename, { type: mimeType }); } catch (e) { file = null; }
    if (file && nav.canShare && nav.canShare({ files: [file] })) {
      return nav.share({ files: [file], title: 'Expense Export', text: 'My expenses' }).then(function () {
        return true;
      }, function (err) {
        if (err && err.name === 'AbortError') return false; // share sheet closed on purpose
        downloadBlob(blob, filename);
        return true;
      });
    }
    downloadBlob(blob, filename);
    return Promise.resolve(true);
  }
  function downloadBlob(blob, filename) {
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    document.body.appendChild(a);
    a.click();
    setTimeout(function () {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 1500);
    toast('Downloaded ' + filename);
  }

  $exportBtn.addEventListener('click', exportCSV);
  if ($agentBriefL0) $agentBriefL0.addEventListener('click', function () { selectAgentBriefLevel('L0'); });
  if ($agentBriefL1) $agentBriefL1.addEventListener('click', function () { selectAgentBriefLevel('L1'); });
  if ($agentBriefCopyBtn) $agentBriefCopyBtn.addEventListener('click', copyAgentBrief);
  if ($agentBriefSaveBtn) $agentBriefSaveBtn.addEventListener('click', saveAgentBriefFile);
  $('exportJsonBtn').addEventListener('click', exportJSON);
  var $backupDataBtn = $('backupDataBtn');
  if ($backupDataBtn) $backupDataBtn.addEventListener('click', runBackupExport);
  function openBackupRestoreConfirm(data) {
    var check = validateBackupDocument(data);
    if (!check.ok) { toast(check.error || 'Invalid backup'); return; }
    pendingBackupRestore = data;
    if ($backupRestoreSummary && check.summary) {
      var s = check.summary;
      $backupRestoreSummary.innerHTML =
        '<p class="hint">This will replace all data on this device.</p>'
        + '<div class="summary-row"><span class="label">Entries</span><span class="value">' + s.entryCount + '</span></div>'
        + '<div class="summary-row"><span class="label">Date range</span><span class="value">' + formatBackupDateRange(s.minTs, s.maxTs) + '</span></div>'
        + '<div class="summary-row"><span class="label">Categories</span><span class="value">' + formatCategorySummaryLabel(s) + '</span></div>'
        + '<div class="summary-row"><span class="label">Receipt photos</span><span class="value">' + (s.photoCount == null ? 'Not in this backup' : s.photoCount) + '</span></div>';
    }
    if ($backupRestoreModal) $backupRestoreModal.classList.add('show');
  }
  var $backupFileInput = $('backupFileInput');
  if ($backupFileInput) {
    $backupFileInput.addEventListener('change', function (ev) {
      var f = ev.target.files && ev.target.files[0];
      ev.target.value = '';
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function (e) {
        var data;
        try { data = JSON.parse(e.target.result); }
        catch (err) { toast('Invalid backup file'); return; }
        openBackupRestoreConfirm(data);
      };
      reader.readAsText(f);
    });
  }
  if ($backupRestoreCancelBtn) {
    $backupRestoreCancelBtn.addEventListener('click', function () {
      pendingBackupRestore = null;
      if ($backupRestoreModal) $backupRestoreModal.classList.remove('show');
    });
  }
  if ($backupRestoreConfirmBtn) {
    $backupRestoreConfirmBtn.addEventListener('click', function () {
      if (!pendingBackupRestore) return;
      commitBackupRestore(pendingBackupRestore);
    });
  }
  var $backupNudgeDismiss = $('backupNudgeDismiss');
  if ($backupNudgeDismiss) $backupNudgeDismiss.addEventListener('click', dismissBackupNudge);
  var $homeBackupNudgeDismiss = $('homeBackupNudgeDismiss');
  if ($homeBackupNudgeDismiss) {
    $homeBackupNudgeDismiss.addEventListener('click', function (ev) {
      ev.stopPropagation();
      dismissBackupNudge();
    });
  }
  var $homeBackupNudgeBtn = $('homeBackupNudgeBtn');
  if ($homeBackupNudgeBtn) {
    $homeBackupNudgeBtn.addEventListener('click', function () {
      switchTab('settings', true);
    });
  }
  $('importJsonBtn').addEventListener('click', function () { $('jsonFileInput').click(); });
  $('importCsvBtn').addEventListener('click', function () { $importFileInput.click(); });
  if ($importCancelBtn) {
    $importCancelBtn.addEventListener('click', requestDismissImportReview);
  }
  if ($importDiscardKeepBtn) {
    $importDiscardKeepBtn.addEventListener('click', hideImportDiscardPrompt);
  }
  if ($importDiscardConfirmBtn) {
    $importDiscardConfirmBtn.addEventListener('click', function () {
      hideImportDiscardPrompt();
      dismissImportReview();
    });
  }
  if ($importConfirmBtn) {
    $importConfirmBtn.addEventListener('click', commitImport);
  }
  var $countCardPayments = $('countCardPayments');
  if ($countCardPayments) {
    $countCardPayments.addEventListener('change', function () {
      importSettings.countCardPayments = $countCardPayments.checked;
      saveImportSettings();
    });
  }

  $('jsonFileInput').addEventListener('change', function (ev) {
    var f = ev.target.files && ev.target.files[0];
    if (!f) return;
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        var data = JSON.parse(e.target.result);
        // A full backup picked here is restored, not merged.
        if (data && data.backupFormat && data.storage) openBackupRestoreConfirm(data);
        else importJSON(data);
      } catch (err) { toast('Invalid JSON file'); }
      ev.target.value = '';
    };
    reader.readAsText(f);
  });

  function importJSON(data) {
    if (!data || typeof data !== 'object') { toast('Invalid backup format'); return; }
    if (importBlockedByGuard()) return;
    // Photos go in first; the ledger then changes and saves in one step, or not at all.
    var photoIds = {};
    var photos = data.receipts && typeof data.receipts === 'object' ? data.receipts : {};
    return Promise.all(Object.keys(photos).map(function (entryId) {
      var dataURL = photos[entryId];
      if (!isDataURL(dataURL)) return null;
      return idbPut({ id: 'receipt:' + entryId, dataURL: dataURL, ts: Date.now() })
        .then(function () { photoIds[entryId] = true; }).catch(function () {});
    })).then(function () {
      var prev = { entries: entries, categories: categories, budgets: budgets, recurring: recurringItems };
      var counts = mergeImportedJSON(data, photoIds);
      if (!(saveCategories() && saveRecurring() && saveBudgets() && saveEntries())) {
        entries = prev.entries;
        categories = prev.categories;
        budgets = prev.budgets;
        recurringItems = prev.recurring;
        saveCategories(); saveRecurring(); saveBudgets(); saveEntries();
        Object.keys(photoIds).forEach(function (id) {
          if (!entries.some(function (e) { return e.id === id; })) idbDelete('receipt:' + id).catch(function () {});
        });
        toast(saveFailedMessage(STORAGE_KEY));
        return false;
      }
      buildCategoryButtons();
      renderAll(); rebuildFilterDropdowns();
      renderCategoryList(); renderRecurringList();
      buildYearSelect(true);
      renderReport();
      var msg = counts.added + ' new, ' + counts.already + ' already present';
      var photoCount = Object.keys(photoIds).length;
      if (photoCount) msg += ', ' + photoCount + ' receipts';
      toast('Imported ' + msg, true);
      return true;
    });
  }

  /** Builds new lists from the current ones plus the file, so a failed save can put the old ones back. */
  function mergeImportedJSON(data, photoIds) {
    var added = 0;
    var already = 0;
    var contentKey = function (e) {
      return entryDedupeKey({ id: null, ts: e.ts, amount: e.amount, categoryId: e.categoryId, note: e.note });
    };
    entries = entries.slice();
    categories = categories.slice();
    budgets = Object.assign({}, budgets);
    recurringItems = recurringItems.slice();

    if (Array.isArray(data.categories)) {
      data.categories.forEach(function (c) {
        if (c && c.id && c.name && !categories.some(function (x) { return x.id === c.id; })) categories.push(c);
      });
    }

    if (Array.isArray(data.entries)) {
      var haveId = {};
      var haveContent = {};
      entries.forEach(function (e) {
        if (e.id) haveId[e.id] = true;
        var k = contentKey(e);
        haveContent[k] = (haveContent[k] || 0) + 1;
      });
      data.entries.forEach(function (row) {
        if (!row || typeof row.amount !== 'number' || !row.categoryId) return;
        var e = Object.assign({}, row);
        // Ids decide when a row has one: two $5 coffees on one day are two purchases.
        // Rows without an id are matched by content, one existing row each.
        if (e.id) {
          if (haveId[e.id]) { already++; return; }
        } else {
          var key = contentKey(e);
          if (haveContent[key]) { haveContent[key]--; already++; return; }
          e.id = uid();
        }
        [e].concat(Array.isArray(e.splits) ? e.splits : []).forEach(function (p) {
          if (p && p.categoryId && !categories.some(function (c) { return c.id === p.categoryId; })) {
            categories.push({ id: p.categoryId, name: p.categoryId, emoji: '📦', color: '#adb5bd' });
          }
        });
        haveId[e.id] = true;
        entries.push(e);
        added++;
      });
    }
    entries = entries.map(function (e) {
      return photoIds[e.id] && !e.hasReceipt ? Object.assign({}, e, { hasReceipt: true }) : e;
    });

    if (data.budgets && typeof data.budgets === 'object') Object.assign(budgets, data.budgets);

    if (Array.isArray(data.recurring)) {
      data.recurring.forEach(function (r) {
        if (!r || typeof r.amount !== 'number' || !r.categoryId) return;
        var dup = recurringItems.some(function (x) {
          return r.id ? x.id === r.id
            : x.amount === r.amount && x.categoryId === r.categoryId && x.dayOfMonth === r.dayOfMonth && normText(x.note) === normText(r.note);
        });
        if (!dup) recurringItems.push(r.id ? r : Object.assign({ id: uid() }, r));
      });
    }
    return { added: added, already: already };
  }

  if ($importFileInput) {
    $importFileInput.addEventListener('change', function (ev) {
      var f = ev.target.files && ev.target.files[0];
      if (f) handleImportFile(f);
      ev.target.value = '';
    });
  }

  function parseCSVLine(line) {
    var result = [];
    var current = '';
    var inQuotes = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (inQuotes) {
        if (ch === '"') {
          if (i + 1 < line.length && line[i + 1] === '"') { current += '"'; i++; }
          else inQuotes = false;
        } else current += ch;
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ',') { result.push(current); current = ''; }
        else current += ch;
      }
    }
    result.push(current);
    return result;
  }

  // ---------- Bank sync pairing (Plaid Worker, plan #46) ----------
  var $bankSyncStatus = $('bankSyncStatus');
  var $bankSyncUrl = $('bankSyncUrl');
  var $bankSyncCode = $('bankSyncCode');
  var $bankSyncPairForm = $('bankSyncPairForm');
  var $bankSyncDisconnectBtn = $('bankSyncDisconnectBtn');

  function loadSyncState() {
    try {
      var s = JSON.parse(localStorage.getItem(SYNC_KEY) || 'null');
      if (s && typeof s.deviceToken === 'string' && typeof s.workerUrl === 'string') return s;
    } catch (e) {}
    return null;
  }

  function normalizeWorkerUrl(raw) {
    var s = String(raw || '').trim().replace(/\/+$/, '');
    return /^https:\/\/[a-z0-9.-]+(:\d+)?(\/[^\s?#]*)?$/i.test(s) ? s : '';
  }

  /** Resolves { status, data }; status 0 means the Worker could not be reached. */
  function workerRequest(workerUrl, path, method, auth, body) {
    var headers = { 'Content-Type': 'application/json' };
    if (auth) headers.Authorization = auth;
    return fetch(workerUrl + path, {
      method: method, headers: headers, cache: 'no-store', credentials: 'omit',
      body: body ? JSON.stringify(body) : undefined
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (d) { return { status: res.status, data: d || {} }; });
    }).catch(function () { return { status: 0, data: {} }; });
  }

  function renderBankSyncStatus() {
    if (!$bankSyncStatus) return;
    var s = loadSyncState();
    if (s) {
      var host = s.workerUrl.replace(/^https:\/\//, '').split('/')[0];
      var when = s.pairedAt ? new Date(s.pairedAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
      $bankSyncStatus.textContent = 'Paired with ' + host + (when ? ' since ' + when : '')
        + ((s.failedLabels || []).length ? '. ' + s.failedLabels.join(' and ') + ' could not sync last time.' : '');
      if ($bankSyncUrl && !$bankSyncUrl.value) $bankSyncUrl.value = s.workerUrl;
    } else {
      $bankSyncStatus.textContent = 'Not paired';
    }
    var $rc = $('bankSyncReconnect');
    if ($rc) {
      $rc.textContent = '';
      var need = (s && s.needsReconnect) || [];
      need.forEach(function (x) {
        var a = document.createElement('a');
        a.className = 'settings-row-btn bank-sync-reconnect-btn';
        a.target = '_blank'; a.rel = 'noopener';
        a.href = 'link.html?update=' + encodeURIComponent(x.itemId) + '&worker=' + encodeURIComponent(s.workerUrl);
        a.appendChild(document.createTextNode('Reconnect ' + (x.label || 'bank') + ' (opens Safari) '));
        var ch = document.createElement('span'); ch.className = 'chevron'; ch.textContent = '\u203A';
        a.appendChild(ch);
        $rc.appendChild(a);
      });
      $rc.hidden = !need.length;
    }
    if ($bankSyncPairForm) $bankSyncPairForm.hidden = !!s;
    if ($bankSyncDisconnectBtn) $bankSyncDisconnectBtn.hidden = !s;
    if ($('bankSyncPaired')) $('bankSyncPaired').hidden = !s;
    $('bankSyncAuto').checked = !s || s.autoAdd !== false;
    var onMain = !!s && !isViewMode();
    if ($('bankSyncNowBtn')) $('bankSyncNowBtn').hidden = !onMain;
    if ($('settingsSyncGroup')) $('settingsSyncGroup').hidden = !onMain;
    renderSettingsValues();
    renderSettingsDot();
  }

  function pairBankSync() {
    var url = normalizeWorkerUrl($bankSyncUrl && $bankSyncUrl.value);
    var code = String(($bankSyncCode && $bankSyncCode.value) || '').trim();
    if (!url) { invalid('Enter the Worker URL (https://…)', $bankSyncUrl); return Promise.resolve(false); }
    if (!code) { invalid('Enter the setup code', $bankSyncCode); return Promise.resolve(false); }
    return workerRequest(url, '/pair', 'POST', null, { setupCode: code }).then(function (r) {
      var token = r.data && r.data.deviceToken;
      if (r.status === 200 && typeof token === 'string' && /^[0-9a-f]{64}$/.test(token)) {
        try {
          localStorage.setItem(SYNC_KEY, JSON.stringify({ workerUrl: url, deviceToken: token, pairedAt: new Date().toISOString() }));
        } catch (e) { toast('Could not save pairing: storage is full'); return false; }
        if ($bankSyncCode) $bankSyncCode.value = '';
        renderBankSyncStatus();
        Motion.decode($bankSyncStatus, $bankSyncStatus.textContent);
        renderHouseholdSettings();
        toast('Bank sync paired', true);
        return true;
      }
      if (r.status === 0) toast('Could not reach the Worker');
      else if (r.status === 429) toast('Too many tries. Wait a few minutes');
      else if (r.status === 401) invalid('Setup code not accepted', $bankSyncCode);
      else toast('Pairing failed (' + r.status + ')');
      return false;
    });
  }

  function disconnectBankSync() {
    var s = loadSyncState();
    if (!s) { renderBankSyncStatus(); return Promise.resolve(true); }
    return workerRequest(s.workerUrl, '/disconnect', 'POST', 'Bearer ' + s.deviceToken, {}).then(function (r) {
      // 401 means the Worker already forgot this token, so it is safe to forget it here too.
      if (r.status !== 200 && r.status !== 401) {
        toast(r.status === 0 ? 'Could not reach the Worker. Still paired' : 'Disconnect failed (' + r.status + ')');
        return false;
      }
      try { localStorage.removeItem(SYNC_KEY); } catch (e) {}
      renderBankSyncStatus();
      toast('This phone is disconnected', true);
      return true;
    });
  }

  var $bankSyncPairBtn = $('bankSyncPairBtn');
  if ($bankSyncPairBtn) $bankSyncPairBtn.addEventListener('click', function () { Motion.busy($bankSyncPairBtn, pairBankSync()); });
  if ($bankSyncDisconnectBtn) holdToConfirm($bankSyncDisconnectBtn, 1500, disconnectBankSync);

  // ---------- Bank sync: pull into import review (Plaid E) ----------
  // GET /pull -> one import review per account (existing rowsFromTable + dedupe) -> POST /ack
  // only after every review was saved. Discard or a failed save never acks, so the Worker
  // re-serves the same rows next time.
  var SYNC_DEFAULT_CUTOVER = '2025-01-01';
  var plaidSyncRun = null; // { batchId, queue: [pendingImport, ...], dropped }

  function syncCutoverFor(accountId) {
    var c = null;
    try { c = (JSON.parse(localStorage.getItem(SYNC_CUTOVER_KEY) || '{}') || {})[accountId]; } catch (e) {}
    return /^\d{4}-\d{2}-\d{2}$/.test(c || '') ? c : SYNC_DEFAULT_CUTOVER;
  }

  function saveSyncCutover(accountId, day) {
    var all = {};
    try { all = JSON.parse(localStorage.getItem(SYNC_CUTOVER_KEY) || '{}') || {}; } catch (e) {}
    if (/^\d{4}-\d{2}-\d{2}$/.test(day || '')) all[accountId] = day; else delete all[accountId];
    try { localStorage.setItem(SYNC_CUTOVER_KEY, JSON.stringify(all)); } catch (e) { toast('Could not save the start date'); }
  }

  /** Plaid row -> CSV-shaped table row. Plaid sign: positive = money out. */
  function plaidTableRow(t, layout) {
    var amt = Number(t.amount);
    var desc = t.original_description || t.name || '';
    if (layout === 'bank') return [t.date, desc, amt > 0 ? amt.toFixed(2) : '', amt < 0 ? (-amt).toFixed(2) : ''];
    var pfc = t.personal_finance_category || {};
    var type = amt > 0 ? 'Sale' : (/CREDIT_CARD_PAYMENT/.test(pfc.detailed || '') ? 'Payment' : 'Return');
    return [t.authorized_date || t.date, desc, type, (-amt).toFixed(2)];  // CSV sign: purchases negative
  }

  function plaidTxnDay(t, layout) {
    return String((layout === 'card' && t.authorized_date) || t.date || '');
  }

  // personal_finance_category -> app category, only for rows that would land in Other and
  // have no saved import rule. Detailed codes first, then primary.
  var PLAID_CATEGORY_HINTS = {
    FOOD_AND_DRINK_GROCERIES: 'groceries', FOOD_AND_DRINK: 'dining', GENERAL_MERCHANDISE_SUPERSTORES: 'groceries',
    TRANSPORTATION_GAS: 'gas', RENT_AND_UTILITIES: 'bills', LOAN_PAYMENTS: 'bills', BANK_FEES: 'bills',
    GENERAL_SERVICES_INSURANCE: 'bills', ENTERTAINMENT: 'fun'
  };

  // Categories the user made: matched by name.
  var PLAID_NAME_HINTS = [
    [/COFFEE/, /coffee/i], [/PET_SUPPLIES|VETERINARY/, /\bpets?\b|\bdogs?\b|\bcats?\b/i], [/TV_AND_MOVIES|MUSIC_AND_AUDIO/, /subscri|stream/i],
    [/GYMS_AND_FITNESS/, /gym|fitness/i], [/DONATIONS|GIFTS/, /gift|donat|charit/i], [/EDUCATION|STUDENT_LOAN/, /school|educat|tuition/i],
    [/CHILDCARE/, /kid|child|baby/i], [/AUTOMOTIVE|CAR_PAYMENT/, /\bcars?\b|\bauto/i], [/^TRAVEL/, /travel|trip|vacation/i], [/^MEDICAL/, /health|medical|doctor/i],
    [/^PERSONAL_CARE/, /personal|beauty|hair|self/i], [/^TRANSPORTATION/, /transport|transit|commut/i], [/^HOME_IMPROVEMENT/, /\bhome\b|house/i],
    [/CLOTHING/, /cloth/i], [/^GENERAL_MERCHANDISE/, /shopping/i], [/^RENT_AND_UTILITIES_RENT|MORTGAGE/, /\brent\b|mortgage|housing/i], [/^RENT_AND_UTILITIES/, /utilit/i]
  ];

  function plaidCategoryHint(pfc) {
    if (!pfc) return null;
    var says = [pfc.detailed || '', pfc.primary || ''];
    for (var i = 0; i < PLAID_NAME_HINTS.length; i++) {
      var h = PLAID_NAME_HINTS[i];
      if (!h[0].test(says[0]) && !h[0].test(says[1])) continue;
      for (var j = 0; j < categories.length; j++) if (h[1].test(categories[j].name)) return categories[j].id;
    }
    var id = PLAID_CATEGORY_HINTS[pfc.detailed] || PLAID_CATEGORY_HINTS[pfc.primary] || null;
    return id && categories.some(function (c) { return c.id === id; }) ? id : null;
  }

  /** Turns a review row into a "changed since import" / "bank removed this" flag. Never auto-applied. */
  function markBankChange(r, kind, had, next) {
    r.status = kind;
    r.include = false;
    r.existingEntryId = had.id;
    r.reason = kind === 'changed' ? 'Changed since import' : 'Bank removed this';
    r.note = had.note || r.note;
    r.oldAmount = had.amount;
    r.oldTs = had.ts;
    r.amount = next ? next.amount : had.amount;
    r.ts = next ? next.ts : had.ts;
    return r;
  }

  function buildPlaidImports(pull, accountMap, auto) {
    var groups = {};
    var dropped = 0;
    var txns = (pull.added || []).concat(pull.modified || []);
    for (var i = 0; i < txns.length; i++) {
      var t = txns[i];
      if (!t || t.pending) continue;
      var acct = getAccount(accountMap[t.account_id]);
      if (!acct) return { error: 'Bank sent rows for an account this phone does not know. Nothing saved' };
      var layout = acct.type === 'credit_card' ? 'card' : 'bank';
      if (plaidTxnDay(t, layout) < syncCutoverFor(acct.id)) { dropped++; continue; }
      var g = groups[acct.id] || (groups[acct.id] = { acct: acct, layout: layout, txns: [], extra: [] });
      g.txns.push(t);
    }
    var inLedger = {};
    entries.forEach(function (e) { if (e.importRowKey) inLedger[e.importRowKey] = e; });
    var inPull = {};
    txns.forEach(function (t) { if (t) inPull['plaid:' + t.transaction_id] = true; });
    (pull.removed || []).forEach(function (x) {
      var had = x && inLedger['plaid:' + x.transaction_id];
      var acct = had && getAccount(had.accountId);
      if (!acct) return; // never imported here: nothing to flag
      var g = groups[acct.id] || (groups[acct.id] = { acct: acct, layout: acct.type === 'credit_card' ? 'card' : 'bank', txns: [], extra: [] });
      g.extra.push(markBankChange({ importRowKey: had.importRowKey, layout: g.layout }, 'removed', had, null));
    });
    var imports = [];
    var learned = categoryLearner();
    Object.keys(groups).forEach(function (id) {
      var g = groups[id];
      var header = g.layout === 'bank' ? ['Date', 'Description', 'Debit', 'Credit'] : ['Transaction Date', 'Description', 'Type', 'Amount'];
      var batchId = 'plaid:' + pull.batchId;
      // Bank rows are told apart by their id, so only other entries (CSV, typed in) can make one a duplicate.
      // New ids go first, so rows already in the ledger don't use up those matches.
      var isKnown = function (t) { return inLedger['plaid:' + t.transaction_id] ? 1 : 0; };
      g.txns.sort(function (a, b) { return isKnown(a) - isKnown(b); });
      var rows = rowsFromTable(g.txns.map(function (t) { return plaidTableRow(t, g.layout); }), header, g.layout, batchId, id,
        function (e) { return !isPlaidEntry(e); });
      // Same purchase as a saved bank row that this sync does not mention: a second one, or an old one
      // with a new id (reconnecting a bank changes every id). Only the user can tell.
      var twins = buildExistingContentCounts(g.layout, id, function (e) { return isPlaidEntry(e) && !inPull[e.importRowKey]; });
      rows.forEach(function (r, ri) {
        var t = g.txns[ri];
        r.importRowKey = 'plaid:' + t.transaction_id;
        if (r.status === 'import' || r.status === 'transfer') {
          // Dedupe keys stay on the bank text (matches CSV rows); the note shows the merchant.
          r.dedupeNote = r.note;
          r.note = cleanImportNote(t.merchant_name || t.name || r.note);
          r.bankText = t.original_description || t.name || '';
        }
        var had = inLedger[r.importRowKey];
        if (had && r.status !== 'credit' && r.status !== 'unreadable') {
          var next = { amount: Math.round(Math.abs(Number(t.amount)) * 100) / 100, ts: parseUsDate(plaidTxnDay(t, g.layout)) };
          var differs = function (from) {
            return Math.round(next.amount * 100) !== Math.round(from.amount * 100) || dayKey(next.ts) !== dayKey(from.ts);
          };
          // It changed only if the bank's own version moved, not because the user edited the entry here.
          if (differs(had) && differs(had.importDedupeSnapshot || had)) {
            markBankChange(r, 'changed', had, next);
            return;
          }
        }
        if (r.status === 'import' && !r.isDeposit && (r.categoryId || 'other') === 'other' && !findImportRule(r.dedupeNote || r.note)) {
          var hint = learned(r.note) || plaidCategoryHint(t.personal_finance_category);
          if (hint) r.categoryId = r.suggestedCategoryId = r.initialCategoryId = hint;
        }
        if (!had && (r.status === 'import' || r.status === 'transfer') && twins[r.contentKey] > 0) {
          twins[r.contentKey]--;
          r.status = 'repeat';
          r.include = false;
          r.reason = 'Same as one already saved. A second purchase?';
        }
        if (had && r.status !== 'duplicate') {
          r.dedupeBaseStatus = r.status === 'transfer' ? 'transfer' : 'import';
          r.status = 'duplicate';
          r.reason = 'Already imported from bank sync';
          r.existingEntryId = had.id;
        }
      });
      rows = rows.concat(g.extra);
      var hasNew = rows.some(function (r) { return r.status === 'import' || r.status === 'transfer' || importRowIsBankChange(r); });
      if (hasNew) {
        imports.push({ batchId: batchId, rows: rows, fileName: 'Bank sync \u00B7 ' + g.acct.name, layout: g.layout,
          accountId: id, balanceOffer: auto && bankIsTrusted(id) ? null : bankBalanceOffer(pull, accountMap, id), useBalanceOffer: false, plaidSync: true });
      }
    });
    return { imports: imports, dropped: dropped };
  }

  /** What the bank says an account holds (or, for a card, what is owed), or null when it did not say. */
  function bankBalanceOffer(pull, accountMap, appId) {
    var balanceByAccount = {};
    var pendingByAccount = {};
    (pull.accounts || []).forEach(function (a) {
      if (a && a.account_id && typeof a.current === 'number' && isFinite(a.current)) balanceByAccount[a.account_id] = a.current;
      if (a && a.account_id) pendingByAccount[a.account_id] = a.pendingTotal;
    });
    var plaidId = Object.keys(accountMap).filter(function (k) { return accountMap[k] === appId; })[0];
    if (!plaidId || balanceByAccount[plaidId] == null) return null;
    // The bank's balance leaves out pending charges, which post later with an earlier date and
    // would never be counted. Add them so the anchor matches the bank's app. If the Worker
    // could not say what is pending, offer nothing rather than a number that drifts low.
    var pending = 0;
    if (appId === DEFAULT_ACCOUNT_CHASE || (getAccount(appId) || {}).type === 'credit_card') {
      pending = pendingByAccount[plaidId];
      if (typeof pending !== 'number' || !isFinite(pending)) return null;
    }
    return { amount: Math.round((balanceByAccount[plaidId] + pending) * 100) / 100, ts: startOfDay(Date.now()), source: 'plaid' };
  }

  /** The user has accepted this account's bank rows before. Until then the bank changes nothing without a review. */
  function bankIsTrusted(accountId) {
    return entries.some(function (e) { return isPlaidEntry(e) && e.accountId === accountId; });
  }

  /** The accounts' balances follow the bank. False when they could not be saved. */
  function applyBankBalances(pull, accountMap) {
    if (storageGuard.accounts) return false;
    var before = accounts;
    var changed = false;
    accounts = accounts.map(function (a) {
      var offer = bankIsTrusted(a.id) ? bankBalanceOffer(pull, accountMap, a.id) : null;
      var asOf = offer && dayKey(offer.ts);
      if (!offer || (a.currentBalance === offer.amount && a.balanceAsOf === asOf)) return a;
      changed = true;
      var next = Object.assign({}, a, { currentBalance: offer.amount, balanceAsOf: asOf });
      if (a.type === 'credit_card' && hasCardBalanceAnchor(a) && a.currentBalance !== offer.amount) next.balanceHistory = { amount: a.currentBalance, asOf: a.balanceAsOf };
      return next;
    });
    if (!changed) return true;
    if (!saveAccounts()) { accounts = before; return false; }
    renderAll();
    return true;
  }

  /** The user has not changed the amount or the date since the bank sent it. */
  function isAsBankSentIt(e) {
    var was = e.importDedupeSnapshot;
    return !!was && Math.round(was.amount * 100) === Math.round(e.amount * 100) && dayKey(was.ts) === dayKey(e.ts) && !(e.splits || []).length;
  }

  /** One entry for one purchase: the bank row takes over the entry that was typed in or posted as recurring. */
  function joinBankRow(e, r, batchId, accountId) {
    if (e.recurringId) e.amount = r.amount; // the real bill, not the usual amount
    e.accountId = e.accountId || accountId;
    e.importRowKey = r.importRowKey;
    e.importBatchId = batchId;
    e.importSource = importSourceKind(r.layout);
    e.typeVal = r.typeVal || '';
    if (r.bankText) e.bankText = r.bankText;
    e.importDedupeSnapshot = { ts: r.ts, amount: r.amount, note: r.dedupeNote || r.note || '', categoryId: r.categoryId, accountId: accountId, sign: importRowSignFromRow(r) };
  }

  /** Pairs new bank rows with entries that were typed in or posted as recurring: same merchant first, then same amount. */
  function matchTypedEntries(rows, accountId) {
    var open = entries.filter(function (e) {
      return !e.importRowKey && !e.isTransfer && !e.isDeposit && !e.excluded && (!e.accountId || e.accountId === accountId);
    });
    var pairs = [];
    [true, false].forEach(function (byName) {
      rows.forEach(function (r) {
        if (r.status !== 'import' || r.isDeposit || r.joined) return;
        var best = null;
        open.forEach(function (e) {
          var days = daysApart(e.ts, r.ts);
          var exact = Math.round(e.amount * 100) === Math.round(r.amount * 100);
          if (days > 4 || (best && days >= daysApart(best.ts, r.ts))) return;
          var name = sameMerchant(e.note || '', r.note + ' ' + (r.bankText || ''));
          if (byName ? name && (exact || (e.recurringId && closeAmounts(e.amount, r.amount))) : exact && e.accountId) best = e;
        });
        if (!best) return;
        open.splice(open.indexOf(best), 1);
        r.joined = true;
        pairs.push({ entry: best, row: r });
      });
    });
    return pairs;
  }

  /**
   * Saves what the bank is sure of and leaves the rest for the review: possible repeats, removed rows, and
   * changes to something the user edited. The first rows of an account are always reviewed.
   * Returns { added, updated, left }, or null when it could not be saved.
   */
  function settleBankImports(imports) {
    var snap = {
      entries: JSON.parse(JSON.stringify(entries)), accounts: JSON.parse(JSON.stringify(accounts)),
      importRules: JSON.parse(JSON.stringify(importRules)), importAccountPrefs: JSON.parse(JSON.stringify(importAccountPrefs))
    };
    var done = { added: 0, updated: 0, left: [] };
    imports.forEach(function (imp) {
      if (!bankIsTrusted(imp.accountId)) { done.left.push(imp); return; }
      // The bank gave a saved purchase a new id: the entry stays and takes the id.
      imp.rows.filter(function (r) { return r.status === 'removed'; }).forEach(function (gone) {
        var had = entries.filter(function (e) { return e.id === gone.existingEntryId; })[0];
        var again = had && imp.rows.filter(function (r) {
          return (r.status === 'repeat' || r.status === 'import') && Math.round(r.amount * 100) === Math.round(had.amount * 100)
            && daysApart(r.ts, had.ts) <= 5 && sameMerchant(had.note || had.bankText || '', r.note + ' ' + (r.bankText || ''));
        })[0];
        if (!again) return;
        had.importRowKey = again.importRowKey;
        gone.settled = again.settled = true;
        done.updated++;
      });
      var fresh = imp.rows.filter(function (r) { return !r.settled; });
      matchTypedEntries(fresh, imp.accountId).forEach(function (p) {
        joinBankRow(p.entry, p.row, imp.batchId, imp.accountId);
        p.row.settled = true;
        done.updated++;
      });
      fresh.forEach(function (r) {
        if (r.settled) return;
        if (r.status === 'import' || r.status === 'transfer') {
          pushImportedEntry(r, imp.batchId, imp.accountId);
          var e = entries[entries.length - 1];
          if (e.categoryId === 'other' && !e.isTransfer && !e.isDeposit) e.needsCategory = true;
          done.added++;
        } else if (r.status === 'duplicate') {
          if (r.existingEntryId) backfillEntryAccount(r.existingEntryId, imp.accountId);
        } else if (r.status === 'changed' && isAsBankSentIt(entries.filter(function (x) { return x.id === r.existingEntryId; })[0] || {})) {
          applyBankChange(r);
          done.updated++;
        } else return;
        r.settled = true;
      });
      imp.rows = imp.rows.filter(function (r) { return !r.settled; });
      if (imp.rows.some(importRowIsBankChange)) done.left.push(imp);
    });
    if (!done.added && !done.updated) return done;
    if (!saveEntries()) { restoreImportCommitSnapshot(snap); return null; }
    saveCategories();
    autoPairTransfers();
    renderAll();
    rebuildFilterDropdowns();
    buildYearSelect(true);
    renderReport();
    return done;
  }

  function nextPlaidReview() {
    if (!plaidSyncRun) return;
    if (!plaidSyncRun.queue.length) { ackPlaidBatch(); return; }
    pendingImport = plaidSyncRun.queue.shift();
    plaidSyncRun.reviewed = true;
    importReviewFilter = 'review';
    importReviewExpandedIdx = null;
    importCatShowAllIdx = null;
    renderImportReview();
  }

  function ackPlaidBatch() {
    var run = plaidSyncRun;
    plaidSyncRun = null;
    var s = loadSyncState();
    if (!run || !s) return Promise.resolve(false);
    return workerRequest(s.workerUrl, '/ack', 'POST', 'Bearer ' + s.deviceToken, { batchId: run.batchId }).then(function (r) {
      var note = run.dropped ? ' (' + run.dropped + ' before the start date skipped)' : '';
      if (run.added) { toast('Added ' + run.added + ' from your bank', true); return r.status === 200; }
      if (run.quiet && !run.reviewed) return r.status === 200; // sync on open: nothing new, stay quiet
      if (r.status === 200 && run.failed) toast((run.reviewed ? 'Bank sync done' : 'Nothing new') + ', but ' + run.failed + ' could not sync' + note);
      else if (r.status === 200) { if (!run.reviewed || note) toast((run.reviewed ? 'Bank sync done' : 'Nothing new from the bank') + note); }
      else if (r.status === 409) toast('Saved. More bank rows arrived, sync again');
      else toast('Saved, but the Worker did not confirm. Next sync shows these as duplicates');
      return r.status === 200;
    });
  }

  /** quiet: sync on open. No toast when nothing is new or anything fails; rows still open review. */
  function syncBankNow(quiet) {
    quiet = quiet === true;
    var say = quiet ? function () {} : toast;
    var s = loadSyncState();
    if (!s) { say('Pair bank sync first'); return Promise.resolve(false); }
    if (plaidSyncRun || pendingImport) { say('Finish the open import review first'); return Promise.resolve(false); }
    return workerRequest(s.workerUrl, '/pull', 'GET', 'Bearer ' + s.deviceToken).then(function (r) {
      if (r.status !== 200) {
        say(r.status === 0 ? 'Could not reach the Worker' : (r.status === 401 ? 'This phone is no longer paired' : 'Sync failed (' + r.status + ')'));
        return false;
      }
      var d = r.data;
      var map = s.accountMap || {};
      // The Worker sends every linked account's mapping even when Plaid sent no account list.
      if (d.accountMap && typeof d.accountMap === 'object') {
        Object.keys(d.accountMap).forEach(function (k) { if (typeof d.accountMap[k] === 'string' && d.accountMap[k]) map[k] = d.accountMap[k]; });
      }
      (d.accounts || []).forEach(function (a) { if (a && a.account_id && a.appAccountId) map[a.account_id] = a.appAccountId; });
      s.accountMap = map;
      s.needsReconnect = (d.needsReconnect || []).filter(function (x) { return typeof x === 'string' && x; }).map(function (x) { return { itemId: x }; });
      // A failing item sends no accounts, so remember each item's label from earlier good pulls.
      var names = s.itemLabels || {};
      (d.accounts || []).forEach(function (a) { if (a && a.itemId && a.appAccountId) names[a.itemId] = a.appAccountId === DEFAULT_ACCOUNT_CHASE ? 'Chase card' : 'Checking'; });
      s.itemLabels = names;
      s.needsReconnect.forEach(function (x) { x.label = names[x.itemId] || 'Bank'; });
      s.failedLabels = (d.errors || []).map(function (x) { return (x && names[x.itemId]) || 'A bank account'; })
        .filter(function (label, i, all) { return all.indexOf(label) === i; });
      try { localStorage.setItem(SYNC_KEY, JSON.stringify(s)); } catch (e) {}
      renderBankSyncStatus();
      var failed = s.failedLabels.join(' and ');
      var auto = s.autoAdd !== false && !isViewMode();
      if (auto) applyBankBalances(d, map);
      if (s.needsReconnect.length) toast('Bank needs to be reconnected. See Settings, Bank sync');
      if (!d.batchId) {
        if (failed) say(failed + ' could not sync. Try again later.');
        else if (!s.needsReconnect.length) say('Bank is up to date');
        return !failed;
      }
      if (plaidSyncRun || pendingImport) return false; // a review opened while we waited
      var plan = buildPlaidImports(d, map, auto);
      if (plan.error) { say(plan.error); return false; }
      var added = 0;
      if (auto && plan.imports.length && !storageGuard.entries && !storageGuard.categories) {
        var done = settleBankImports(plan.imports);
        if (!done) { toast('Bank rows not saved. Storage is full or blocked.'); return false; }
        plan.imports = done.left;
        added = done.added;
      }
      plaidSyncRun = { added: added, batchId: d.batchId, queue: plan.imports, dropped: plan.dropped, quiet: quiet, failed: failed };
      nextPlaidReview();
      return true;
    });
  }

  // Sync on app open (plan #46): once per launch, after boot, only when paired and online, and
  // at most every AUTO_SYNC_MIN_MS so quick relaunches don't hit the Worker. Never blocks boot.
  var AUTO_SYNC_MIN_MS = 4 * 3600 * 1000;
  var AUTO_SYNC_DELAY_MS = 1500;
  function autoSyncBankOnOpen() {
    if (isViewMode()) return Promise.resolve(false);
    var s = loadSyncState();
    if (!s || (navigator && navigator.onLine === false)) return Promise.resolve(false);
    var last = Date.parse(s.lastAutoSyncAt || '');
    if (!isNaN(last) && Date.now() - last >= 0 && Date.now() - last < AUTO_SYNC_MIN_MS) return Promise.resolve(false);
    s.lastAutoSyncAt = new Date().toISOString(); // stamped before the call so failures throttle too
    try { localStorage.setItem(SYNC_KEY, JSON.stringify(s)); } catch (e) { return Promise.resolve(false); }
    return syncBankNow(true).catch(function () { return false; });
  }

  $('bankSyncAuto').addEventListener('change', function () {
    var s = loadSyncState();
    if (!s) return;
    s.autoAdd = $('bankSyncAuto').checked;
    try { localStorage.setItem(SYNC_KEY, JSON.stringify(s)); } catch (e) { toast('Not saved. Storage is full or blocked.'); }
  });

  // Back to the app: sync if it has been a while. On a new day start fresh, so the month, recurring
  // bills and any app update are current.
  var openedOn = dayKey(Date.now());
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    if (dayKey(Date.now()) !== openedOn && !pendingImport && !document.querySelector('.modal-overlay.show')) { location.reload(); return; }
    autoSyncBankOnOpen();
  });

  var $bankSyncNowBtn = $('bankSyncNowBtn');
  if ($bankSyncNowBtn) $bankSyncNowBtn.addEventListener('click', function () { Motion.busy($bankSyncNowBtn, syncBankNow(false)); });
  [['bankSyncCutoverChecking', DEFAULT_ACCOUNT_CHECKING], ['bankSyncCutoverChase', DEFAULT_ACCOUNT_CHASE]].forEach(function (p) {
    var el = $(p[0]);
    if (!el) return;
    el.value = syncCutoverFor(p[1]);
    el.addEventListener('change', function () { saveSyncCutover(p[1], el.value); el.value = syncCutoverFor(p[1]); });
  });

  // ---------- Household mirror (plan #66) ----------
  var HC = window.ExpenseHouseholdCrypto;
  var $householdWriterGroup = $('householdWriterGroup');
  var $householdViewerGroup = $('householdViewerGroup');
  var $householdViewerRefreshBtn = $('householdViewerRefreshBtn');
  var $householdPassInput = $('householdPassInput');
  var $householdPassSaveBtn = $('householdPassSaveBtn');
  var $householdRestoreBtn = $('householdRestoreBtn');
  var $householdJoinSheet = $('householdJoinSheet');
  var $householdJoinUrl = $('householdJoinUrl');
  var $householdJoinCode = $('householdJoinCode');
  var $householdJoinPass = $('householdJoinPass');
  var $householdJoinBtn = $('householdJoinBtn');
  var $householdJoinCancelBtn = $('householdJoinCancelBtn');
  var $householdJoinOpenBtn = $('householdJoinOpenBtn');
  var $householdJoinConfirmSheet = $('householdJoinConfirmSheet');
  var $householdJoinConfirmCancelBtn = $('householdJoinConfirmCancelBtn');
  var $householdJoinConfirmBtn = $('householdJoinConfirmBtn');
  var $householdRestoreSheet = $('householdRestoreSheet');
  var $householdRestorePass = $('householdRestorePass');
  var $householdRestoreCancelBtn = $('householdRestoreCancelBtn');
  var $householdRestoreConfirmBtn = $('householdRestoreConfirmBtn');
  var $householdWriterForm = $('householdWriterForm');
  var HOUSEHOLD_UPLOAD_DELAY_MS = 2000;
  var pendingHouseholdJoin = null;
  var householdJoinBusy = false;

  function loadHouseholdConfig() {
    var h = loadHouseholdConfigRaw();
    return h && typeof h === 'object' ? h : {};
  }

  function saveHouseholdConfig(h) {
    try { localStorage.setItem(HOUSEHOLD_KEY, JSON.stringify(h || {})); return true; } catch (e) { return false; }
  }

  function loadHouseholdPassphrase() {
    try {
      var p = localStorage.getItem(HOUSEHOLD_PASS_KEY);
      return typeof p === 'string' && p.length ? p : '';
    } catch (e) { return ''; }
  }

  function saveHouseholdPassphrase(pass) {
    try {
      if (!pass) localStorage.removeItem(HOUSEHOLD_PASS_KEY);
      else localStorage.setItem(HOUSEHOLD_PASS_KEY, pass);
      return true;
    } catch (e) { return false; }
  }

  function householdWorkerUrl() {
    var sync = loadSyncState();
    if (sync && sync.workerUrl) return sync.workerUrl;
    var h = loadHouseholdConfig();
    return normalizeWorkerUrl(h.workerUrl || '');
  }

  function buildBriefPayload(level) {
    if (!window.ExpenseBrief) return null;
    var input = agentBriefSource();
    if (!input) return null;
    input.level = level;
    try { return window.ExpenseBrief.buildAgentBrief(input); } catch (e) { return null; }
  }

  function encryptHouseholdSnapshot(passphrase, saltB64) {
    if (!HC) return Promise.reject(new Error('no-crypto'));
    var doc = buildBackupDocument();
    var saltBytes = saltB64 ? HC.b64Decode(saltB64) : null;
    return HC.encryptPlaintext(passphrase, saltBytes, JSON.stringify(doc)).then(function (r) {
      return { blob: r.blob, saltB64: r.saltB64 };
    });
  }

  function decryptHouseholdSnapshot(passphrase, blob) {
    if (!HC) return Promise.reject(new Error('no-crypto'));
    return HC.decryptBlob(passphrase, blob).then(function (text) {
      var doc = JSON.parse(text);
      var v = validateBackupDocument(doc);
      if (!v.ok) throw new Error(v.error || 'bad-backup');
      return doc;
    });
  }

  /** Marks the uploaded copy as current, unless the ledger changed after `uploadedRev`. */
  function clearHouseholdDirty(uploadedRev) {
    var h = loadHouseholdConfig();
    if (h.role !== 'writer') return;
    h.copiedAt = new Date().toISOString();
    if ((h.rev || 0) === uploadedRev) h.dirty = false;
    saveHouseholdConfig(h);
    renderBackupReminder();
  }

  function setHouseholdBriefDirty(on) {
    var h = loadHouseholdConfig();
    if (h.role !== 'writer') return;
    if (on) h.briefDirty = true;
    else delete h.briefDirty;
    saveHouseholdConfig(h);
  }

  function pushHouseholdBriefs(workerUrl, deviceToken) {
    var l0 = buildBriefPayload('L0');
    var l1 = buildBriefPayload('L1');
    if (!l0 || !l1) return Promise.resolve(false);
    return workerRequest(workerUrl, '/brief', 'POST', 'Bearer ' + deviceToken, { briefs: { L0: l0, L1: l1 } })
      .then(function (r) { return r.status === 200; });
  }

  function retryHouseholdBriefUpload() {
    if (isViewMode()) return Promise.resolve(false);
    var h = loadHouseholdConfig();
    if (h.role !== 'writer' || !h.briefDirty || h.dirty) return Promise.resolve(false);
    var sync = loadSyncState();
    if (!sync) return Promise.resolve(false);
    return pushHouseholdBriefs(sync.workerUrl, sync.deviceToken).then(function (briefOk) {
      if (briefOk) setHouseholdBriefDirty(false);
      return briefOk;
    });
  }

  function uploadHouseholdMirror() {
    if (isViewMode() || !HC) return Promise.resolve(false);
    var h = loadHouseholdConfig();
    if (h.role !== 'writer') return Promise.resolve(false);
    if (!h.dirty) return Promise.resolve(false);
    var pass = loadHouseholdPassphrase();
    if (!pass) return Promise.resolve(false);
    var sync = loadSyncState();
    if (!sync) return Promise.resolve(false);
    var url = sync.workerUrl;
    var saltB64 = h.saltB64 || '';
    var uploadedRev = h.rev || 0;
    return encryptHouseholdSnapshot(pass, saltB64).then(function (enc) {
      if (!saltB64) {
        var latest = loadHouseholdConfig(); // `h` may be out of date by now
        latest.saltB64 = enc.saltB64;
        saveHouseholdConfig(latest);
      }
      return workerRequest(url, '/snapshot', 'POST', 'Bearer ' + sync.deviceToken, { blob: enc.blob }).then(function (r) {
        if (r.status !== 200) return false;
        clearHouseholdDirty(uploadedRev);
        return pushHouseholdBriefs(url, sync.deviceToken).then(function (briefOk) {
          setHouseholdBriefDirty(!briefOk);
          return briefOk;
        });
      });
    }).catch(function () { return false; });
  }

  function restoreFromHouseholdCopy(passphrase) {
    var sync = loadSyncState();
    if (!sync) { toast('Pair bank sync first'); return Promise.resolve(false); }
    if (!passphrase) { toast('Enter the household passphrase'); return Promise.resolve(false); }
    return workerRequest(sync.workerUrl, '/snapshot', 'GET', 'Bearer ' + sync.deviceToken, null).then(function (r) {
      if (r.status !== 200 || !r.data.blob) { toast('No household copy yet'); return false; }
      return decryptHouseholdSnapshot(passphrase, r.data.blob).then(function (doc) {
        return commitBackupRestore(doc);
      }).catch(function () {
        toast('Could not decrypt — check the passphrase');
        return false;
      });
    });
  }

  function rememberViewerSnapshotId(id) {
    if (id == null) return;
    try { localStorage.setItem(VIEWER_LAST_SNAP_KEY, String(id)); } catch (e) {}
  }

  function applyViewerHouseholdDocument(doc) {
    var deviceMetaKeep = pickDeviceBackupMeta(loadMetaObj());
    return applyBackupStorageReplacingAppData(doc.storage, deviceMetaKeep);
  }

  function refreshViewerHouseholdSnapshot(manual) {
    if (!isViewMode()) return Promise.resolve(false);
    var h = loadHouseholdConfig();
    var url = normalizeWorkerUrl(h.workerUrl || '');
    var token = h.viewerToken;
    var pass = loadHouseholdPassphrase();
    if (!url || typeof token !== 'string' || !token || !pass) {
      if (manual) toast('Household not ready');
      return Promise.resolve(false);
    }
    return workerRequest(url, '/snapshot', 'GET', 'Bearer ' + token, null).then(function (r) {
      if (r.status !== 200 || !r.data.blob) {
        toast(manual ? 'Could not refresh household copy' : 'Could not update household copy');
        return false;
      }
      if (!manual && r.data.id != null) {
        try {
          if (localStorage.getItem(VIEWER_LAST_SNAP_KEY) === String(r.data.id)) return false;
        } catch (e) {}
      }
      return decryptHouseholdSnapshot(pass, r.data.blob).then(function (doc) {
        if (!applyViewerHouseholdDocument(doc)) {
          toast('Restore failed: storage is full. Your data is unchanged');
          return false;
        }
        rememberViewerSnapshotId(r.data.id);
        window.location.reload();
        return true;
      }).catch(function () {
        toast('Could not decrypt — check the passphrase');
        return false;
      });
    }).catch(function () {
      toast('Could not reach the Worker');
      return false;
    });
  }

  function phoneHasLedgerDataForJoinReplace() {
    var snap = buildBackupStorageSnapshot();
    var sum = summarizeBackupStorage(snap);
    if (sum.entryCount > 0) return true;
    try {
      var cats = JSON.parse(snap[CATS_KEY] || '[]');
      if (!categoriesMatchDefaults(cats)) return true;
      var ui = JSON.parse(snap[UI_KEY] || '{}');
      if (uiSettingsDifferFromDefaults(ui)) return true;
      var impSet = JSON.parse(snap[IMPORT_SETTINGS_KEY] || '{}');
      if (impSet && impSet.countCardPayments) return true;
      var impPrefs = JSON.parse(snap[IMPORT_ACCOUNT_PREFS_KEY] || '{}');
      if (impPrefs && typeof impPrefs === 'object' && Object.keys(impPrefs).length) return true;
      var accts = JSON.parse(snap[ACCOUNTS_KEY] || '[]');
      if (Array.isArray(accts) && accts.length && !accountsMatchDefaults(accts)) return true;
      if (Array.isArray(accts) && accts.some(function (a) {
        return a && (a.currentBalance != null || a.balanceAsOf != null);
      })) return true;
      if (snap[META_KEY]) {
        var meta = JSON.parse(snap[META_KEY]);
        if (meta && (meta.forecastCushion != null || meta.lastBackupAt || meta.backupNudgeHiddenUntil)) return true;
      }
      if (snap[SYNC_CUTOVER_KEY]) {
        var cut = JSON.parse(snap[SYNC_CUTOVER_KEY] || '{}');
        if (cut && typeof cut === 'object' && Object.keys(cut).length) return true;
      }
      // Both are objects keyed by event, not lists.
      var fo = JSON.parse(snap[FORECAST_OVERRIDES_KEY] || '{}');
      if (fo && Object.keys(fo).length) return true;
      var oneoffs = JSON.parse(snap[FORECAST_ONEOFFS_KEY] || '{}');
      if (oneoffs && Object.keys(oneoffs).length) return true;
      var tpats = JSON.parse(snap[TRANSFER_PATTERNS_KEY] || '[]');
      if (Array.isArray(tpats) && tpats.length) return true;
      var rec = JSON.parse(snap[RECURRING_KEY] || '[]');
      if (Array.isArray(rec) && rec.length) return true;
      var bud = JSON.parse(snap[BUDGETS_KEY] || '{}');
      if (bud && Object.keys(bud).length) return true;
      var tp = JSON.parse(snap[TRANSFER_PAIRS_KEY] || '[]');
      if (Array.isArray(tp) && tp.some(function (p) { return p && !p.unlinked; })) return true;
      var rules = JSON.parse(snap[IMPORT_RULES_KEY] || '[]');
      if (Array.isArray(rules) && rules.length) return true;
      var unlink = JSON.parse(snap[TRANSFER_UNLINK_KEY] || '[]');
      if (Array.isArray(unlink) && unlink.length) return true;
    } catch (e) {
      return true;
    }
    return false;
  }

  function normalizeCategoryRowForJoinReplace(c) {
    if (!c || typeof c.id !== 'string') return null;
    return {
      id: c.id,
      name: String(c.name || ''),
      icon: String(c.icon || ''),
      color: String(c.color || '')
    };
  }

  function categoriesMatchDefaults(cats) {
    if (!Array.isArray(cats)) return false;
    var norm = cats.map(normalizeCategoryRowForJoinReplace).filter(Boolean).sort(function (a, b) {
      return a.id.localeCompare(b.id);
    });
    var def = DEFAULT_CATEGORIES.map(normalizeCategoryRowForJoinReplace).filter(Boolean).sort(function (a, b) {
      return a.id.localeCompare(b.id);
    });
    return JSON.stringify(norm) === JSON.stringify(def);
  }

  function normalizeAccountRowForJoinReplace(a) {
    if (!a || !a.id) return null;
    return {
      id: a.id,
      name: String(a.name || ''),
      type: a.type === 'credit_card' ? 'credit_card' : 'bank',
      color: String(a.color || '')
    };
  }

  function accountsMatchDefaults(accts) {
    if (!Array.isArray(accts) || !accts.length) return true;
    var norm = accts.map(normalizeAccountRowForJoinReplace).filter(Boolean).sort(function (a, b) {
      return a.id.localeCompare(b.id);
    });
    var def = DEFAULT_ACCOUNTS.map(normalizeAccountRowForJoinReplace).filter(Boolean).sort(function (a, b) {
      return a.id.localeCompare(b.id);
    });
    return JSON.stringify(norm) === JSON.stringify(def);
  }

  function uiSettingsDifferFromDefaults(ui) {
    if (!ui || typeof ui !== 'object') return false;
    if (ui.reportChartMonths === 12) return true;
    if (ui.reportTxSort && ui.reportTxSort !== 'latest') return true;
    if (normalizeActivityRangeId(ui.activityRange) !== 'this-month') return true;
    if (ui.activityAccountId) return true;
    if (ui.dismissedWrapped && Object.keys(ui.dismissedWrapped).length) return true;
    return false;
  }

  function setHouseholdJoinBusy(on) {
    householdJoinBusy = !!on;
    if ($householdJoinBtn) {
      $householdJoinBtn.disabled = householdJoinBusy;
      $householdJoinBtn.classList.toggle('is-busy', householdJoinBusy);
    }
  }

  function clearPendingHouseholdJoin() {
    pendingHouseholdJoin = null;
    if ($householdJoinConfirmSheet) {
      $householdJoinConfirmSheet.hidden = true;
      $householdJoinConfirmSheet.classList.remove('show');
    }
  }

  function householdJoinReachabilityToast(status) {
    return status === 0 ? 'Could not reach the Worker' : null;
  }

  function completeHouseholdJoinSuccess() {
    if ($householdJoinSheet) {
      $householdJoinSheet.hidden = true;
      $householdJoinSheet.classList.remove('show');
    }
    clearPendingHouseholdJoin();
    toast('Joined household', true);
    window.location.reload();
  }

  function applyHouseholdJoinFinish(workerUrl, viewerToken, passphrase, blob, snapshotId) {
    return finishHouseholdJoin(workerUrl, viewerToken, passphrase, blob, snapshotId).then(function (ok) {
      if (!ok) {
        setHouseholdJoinBusy(false);
        return false;
      }
      completeHouseholdJoinSuccess();
      return true;
    }).catch(function () {
      toast('Could not decrypt — check the passphrase');
      setHouseholdJoinBusy(false);
      return false;
    });
  }

  function proceedHouseholdJoinAfterSnapshot(workerUrl, viewerToken, passphrase, blob, snapshotId) {
    if (phoneHasLedgerDataForJoinReplace()) {
      pendingHouseholdJoin = {
        workerUrl: workerUrl,
        viewerToken: viewerToken,
        passphrase: passphrase,
        blob: blob,
        snapshotId: snapshotId
      };
      setHouseholdJoinBusy(false);
      if ($householdJoinConfirmSheet) {
        $householdJoinConfirmSheet.hidden = false;
        $householdJoinConfirmSheet.classList.add('show');
      }
      return;
    }
    applyHouseholdJoinFinish(workerUrl, viewerToken, passphrase, blob, snapshotId);
  }

  function finishHouseholdJoin(workerUrl, viewerToken, passphrase, blob, snapshotId) {
    return decryptHouseholdSnapshot(passphrase, blob).then(function (doc) {
      // Pairing details first: if they can't be stored, this phone keeps its own data.
      var prevConfig = loadHouseholdConfigRaw();
      var prevPass = loadHouseholdPassphrase();
      var putBack = function () {
        saveHouseholdPassphrase(prevPass);
        if (prevConfig) saveHouseholdConfig(prevConfig);
        else try { localStorage.removeItem(HOUSEHOLD_KEY); } catch (e) {}
        return false;
      };
      if (!saveHouseholdPassphrase(passphrase) || !saveHouseholdConfig({
        role: 'viewer',
        workerUrl: workerUrl,
        viewerToken: viewerToken
      })) {
        toast('Not joined. Storage is full or blocked. Your data is unchanged.');
        return putBack();
      }
      return commitBackupRestore(doc).then(function (ok) {
        if (!ok) return putBack();
        rememberViewerSnapshotId(snapshotId);
        return true;
      });
    });
  }

  function runHouseholdJoin() {
    if (householdJoinBusy) return;
    var url = normalizeWorkerUrl($householdJoinUrl && $householdJoinUrl.value);
    var code = ($householdJoinCode && $householdJoinCode.value || '').trim();
    var pass = $householdJoinPass && $householdJoinPass.value || '';
    if (!url || !code || !pass) { invalid('Fill in all fields', !url ? $householdJoinUrl : !code ? $householdJoinCode : $householdJoinPass); return; }
    setHouseholdJoinBusy(true);
    workerRequest(url, '/household/pair', 'POST', null, { setupCode: code }).then(function (pr) {
      var net = householdJoinReachabilityToast(pr.status);
      if (net) { toast(net); setHouseholdJoinBusy(false); return; }
      if (pr.status !== 200 || !pr.data.viewerToken) { invalid('Setup code not accepted', $householdJoinCode); setHouseholdJoinBusy(false); return; }
      var vt = pr.data.viewerToken;
      workerRequest(url, '/snapshot', 'GET', 'Bearer ' + vt, null).then(function (sr) {
        var snapNet = householdJoinReachabilityToast(sr.status);
        if (snapNet) { toast(snapNet); setHouseholdJoinBusy(false); return; }
        if (sr.status !== 200 || !sr.data.blob) {
          toast(sr.status === 404 ? 'No snapshot on the server yet' : 'Could not load household copy');
          setHouseholdJoinBusy(false);
          return;
        }
        proceedHouseholdJoinAfterSnapshot(url, vt, pass, sr.data.blob, sr.data.id);
      }).catch(function () {
        toast('Could not reach the Worker');
        setHouseholdJoinBusy(false);
      });
    }).catch(function () {
      toast('Could not reach the Worker');
      setHouseholdJoinBusy(false);
    });
  }

  function saveWriterHouseholdPassphrase() {
    if (isViewMode()) return;
    var pass = ($householdPassInput && $householdPassInput.value) || '';
    if (pass.length < 8) { invalid('Use at least 8 characters', $householdPassInput); return; }
    if (!loadSyncState()) { toast('Pair bank sync first'); return; }
    var h = loadHouseholdConfig();
    h.role = 'writer';
    h.workerUrl = loadSyncState().workerUrl;
    if (!h.saltB64 && HC) h.saltB64 = HC.newHouseholdSaltB64();
    h.dirty = true;
    if (!saveHouseholdPassphrase(pass) || !saveHouseholdConfig(h)) {
      toast('Could not save');
      return;
    }
    if ($householdPassInput) $householdPassInput.value = '';
    toast('Household passphrase saved', true);
    markHouseholdDirty();
    uploadHouseholdMirror();
  }

  function applyViewModeChrome() {
    if (!isViewMode()) return;
    document.body.classList.add('el-view-mode');
    var hide = function (id) { var el = $(id); if (el) el.hidden = true; };
    hide('backupDataBtn');
    hide('restoreBackupLabel');
    hide('exportBtn');
    hide('exportJsonBtn');
    hide('importJsonBtn');
    hide('importCsvBtn');
    hide('clearAllBtn');
    hide('addCategoryBtn');
    hide('bankSyncCard');
    ['settingsSyncGroup', 'settingsDataGroup', 'settingsLinkBank', 'settingsLinkHousehold'].forEach(hide);
    hide('householdWriterGroup');
    hide('householdRestoreBtn');
    if ($householdViewerGroup) $householdViewerGroup.hidden = false;
    var addTab = document.querySelector('.tab-btn-add');
    if (addTab) addTab.hidden = true;
  }

  // ---------- Settings pages ----------
  var settingsPage = '';
  var settingsScrollY = 0;

  /** The state shown at the right of each Settings row. */
  function renderSettingsValues() {
    var set = function (id, text) { var el = $(id + 'Value'); if (el) el.textContent = text; };
    var active = recurringItems.filter(function (r) { return !r.paused; }).length;
    var s = loadSyncState();
    set('settingsLinkCategories', String(categories.length));
    set('settingsLinkRecurring', recurringItems.length ? active + (active < recurringItems.length ? ' of ' + recurringItems.length + ' on' : '') : 'None');
    set('settingsLinkRules', importRules.length ? String(importRules.length) : 'None');
    set('settingsLinkBank', !s ? 'Off' : (s.needsReconnect || []).length ? 'Reconnect' : 'On');
    set('settingsLinkHousehold', loadHouseholdConfig().role ? 'On' : 'Off');
  }

  /** Show one Settings page, or the main list when name is empty. */
  function showSettingsPage(name) {
    var tab = $('tab-settings');
    if (!tab) return;
    var target = null;
    Array.prototype.forEach.call(tab.querySelectorAll('.settings-page'), function (el) {
      var on = !!name && el.dataset.settingsPage === name;
      el.hidden = !on;
      if (on) target = el;
    });
    if (target && !settingsPage) settingsScrollY = window.scrollY;
    settingsPage = target ? name : '';
    $('settingsMain').hidden = !!target;
    tab.querySelector('.screen-header-wrap').hidden = !!target;
    renderSettingsValues();
    renderDataMetaLines();
    window.scrollTo(0, target ? 0 : settingsScrollY);
    if (!target) syncScreenTitle(tab);
    if (target) target.querySelector('.forecast-nav-title').focus({ preventScroll: true });
  }

  // Swiping from the left edge goes back, with the screen you came from underneath.
  Gestures.back(function () {
    if (viewingTransferPairId) {
      return { page: $transferDetailView, y: transferFromY, under: [$entriesEl, $('activitySummaryCard')], go: closeTransferDetail };
    }
    if (forecastScreenOpen) return { page: $('tab-forecast'), y: forecastFromY, under: [$('tab-' + currentTab)], go: closeForecastScreen };
    if (settingsPage && shownTab === 'settings') {
      var tab = $('tab-settings');
      return {
        page: tab.querySelector('.settings-page:not([hidden])'), y: settingsScrollY,
        under: [$('settingsMain'), tab.querySelector('.screen-header-wrap')], go: function () { showSettingsPage(''); }
      };
    }
    return null;
  });

  if ($('tab-settings')) {
    $('tab-settings').addEventListener('click', function (ev) {
      var open = ev.target.closest('[data-settings-open]');
      if (open) showSettingsPage(open.dataset.settingsOpen);
      else if (ev.target.closest('[data-settings-back]')) showSettingsPage('');
    });
  }

  function renderHouseholdSettings() {
    if (isViewMode()) {
      applyViewModeChrome();
      return;
    }
    if ($householdViewerGroup) $householdViewerGroup.hidden = true;
    var paired = !!loadSyncState();
    var showJoin = loadHouseholdConfig().role !== 'writer' && !paired;
    if ($householdWriterGroup) $householdWriterGroup.hidden = false;
    if ($householdJoinOpenBtn) $householdJoinOpenBtn.hidden = !showJoin;
    if ($householdWriterForm) $householdWriterForm.hidden = !paired;
    if ($householdRestoreBtn) $householdRestoreBtn.hidden = !paired;
  }

  function closeHouseholdJoinSheet() {
    if (!$householdJoinSheet) return;
    $householdJoinSheet.hidden = true;
    $householdJoinSheet.classList.remove('show');
  }

  function openHouseholdJoinSheet() {
    if (!$householdJoinSheet) return;
    $householdJoinSheet.hidden = false;
    $householdJoinSheet.classList.add('show');
  }

  function updateHouseholdRestoreConfirmBtn() {
    if (!$householdRestoreConfirmBtn) return;
    var pass = ($householdRestorePass && $householdRestorePass.value) || '';
    $householdRestoreConfirmBtn.disabled = !pass.trim();
  }

  function openHouseholdRestoreSheet() {
    if (!$householdRestoreSheet) return;
    if ($householdRestorePass) $householdRestorePass.value = '';
    $householdRestoreSheet.hidden = false;
    $householdRestoreSheet.classList.add('show');
    updateHouseholdRestoreConfirmBtn();
  }

  function closeHouseholdRestoreSheet() {
    if (!$householdRestoreSheet) return;
    $householdRestoreSheet.hidden = true;
    $householdRestoreSheet.classList.remove('show');
    if ($householdRestorePass) $householdRestorePass.value = '';
    updateHouseholdRestoreConfirmBtn();
  }

  if ($householdPassSaveBtn) {
    $householdPassSaveBtn.addEventListener('click', saveWriterHouseholdPassphrase);
  }
  if ($householdRestoreBtn) {
    $householdRestoreBtn.addEventListener('click', openHouseholdRestoreSheet);
  }
  if ($householdRestoreCancelBtn) {
    $householdRestoreCancelBtn.addEventListener('click', closeHouseholdRestoreSheet);
  }
  if ($householdRestoreConfirmBtn) {
    $householdRestoreConfirmBtn.addEventListener('click', function () {
      if ($householdRestoreConfirmBtn.disabled) return;
      var pass = ($householdRestorePass && $householdRestorePass.value) || '';
      if (!pass.trim()) return;
      closeHouseholdRestoreSheet();
      Motion.busy($householdRestoreBtn, restoreFromHouseholdCopy(pass));
    });
  }
  if ($householdRestorePass) {
    $householdRestorePass.addEventListener('input', updateHouseholdRestoreConfirmBtn);
  }
  if ($householdJoinConfirmCancelBtn) {
    $householdJoinConfirmCancelBtn.addEventListener('click', function () {
      clearPendingHouseholdJoin();
    });
  }
  if ($householdJoinConfirmBtn) {
    $householdJoinConfirmBtn.addEventListener('click', function () {
      if (!pendingHouseholdJoin) return;
      var p = pendingHouseholdJoin;
      clearPendingHouseholdJoin();
      setHouseholdJoinBusy(true);
      applyHouseholdJoinFinish(p.workerUrl, p.viewerToken, p.passphrase, p.blob, p.snapshotId);
    });
  }
  if ($householdJoinBtn) $householdJoinBtn.addEventListener('click', runHouseholdJoin);
  if ($householdJoinCancelBtn) $householdJoinCancelBtn.addEventListener('click', closeHouseholdJoinSheet);
  if ($householdJoinOpenBtn) $householdJoinOpenBtn.addEventListener('click', openHouseholdJoinSheet);
  if ($householdViewerRefreshBtn) {
    $householdViewerRefreshBtn.addEventListener('click', function () {
      Motion.busy($householdViewerRefreshBtn, refreshViewerHouseholdSnapshot(true));
    });
  }

  function commitClearAllData() {
    hideUndo(); // an old Undo must not bring back part of what is being cleared
    entries = []; budgets = {}; recurringItems = [];
    categories = DEFAULT_CATEGORIES.slice();
    selectedCat = null;
    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(CATS_KEY);
      localStorage.removeItem(BUDGETS_KEY);
      localStorage.removeItem(RECURRING_KEY);
      localStorage.removeItem(IMPORT_RULES_KEY);
      localStorage.removeItem(IMPORT_SETTINGS_KEY);
      localStorage.removeItem(TRANSFER_PAIRS_KEY);
      localStorage.removeItem(TRANSFER_UNLINK_KEY);
    } catch (e) {}
    transferPairs = [];
    transferUnlinkKeys = [];
    storageGuard.entries = false; // any unreadable data is gone now, so saving works again
    storageGuard.categories = false;
    markHouseholdDirty();
    importRules = [];
    importSettings = { countCardPayments: false };
    idbClear().catch(function () {});
    buildCategoryButtons(); rebuildFilterDropdowns();
    renderAll(); renderCategoryList(); renderRecurringList();
    buildYearSelect(true); renderReport();
    toast('All data cleared', true);
  }

  // ---------- Clear all ----------
  holdToConfirm($('clearAllBtn'), 2000, commitClearAllData);

  // ---------- Filters ----------
  function rebuildFilterDropdowns() {
    var currentVal = $filterCategory.value;
    var html = '<option value="">All categories</option>';
    categories.forEach(function (c) {
      html += '<option value="' + escHtml(c.id) + '">' + escHtml(c.name) + '</option>';
    });
    $filterCategory.innerHTML = html;
    if (currentVal && categories.some(function (c) { return c.id === currentVal; })) $filterCategory.value = currentVal;
  }

  // ---------- Tabs ----------
  $tabBar.addEventListener('click', function (e) {
    var btn = e.target.closest('.tab-btn');
    if (!btn) return;
    // Tapping the tab you are on goes to its top.
    switchTab(btn.dataset.tab, btn.dataset.tab === shownTab && !forecastScreenOpen);
  });

  function openAddSheet() {
    if (isViewMode()) { toast('View only'); return; }
    if (!$addSheet) return;
    if (!addEntryDate) addEntryDate = localDateStamp();
    if ($addDate) $addDate.value = addEntryDate;
    updateAddDatePreview();
    updateAddNotePreview();
    if ($receiptClearBtn) $receiptClearBtn.hidden = true;
    if ($receiptPreview) {
      $receiptPreview.hidden = true;
      if ($receiptPreview.src && $receiptPreview.src.indexOf('blob:') === 0) {
        try { URL.revokeObjectURL($receiptPreview.src); } catch (e) {}
      }
      $receiptPreview.removeAttribute('src');
    }
    pendingReceiptBlob = null;
    rebuildAddAccountSelect();
    updateAddAccountPreview();
    $addSheet.classList.add('show');
    setTimeout(function () { if ($amount) $amount.focus(); }, prefersReducedMotion() ? 0 : 280);
  }
  function closeAddSheet() {
    if ($addSheet) $addSheet.classList.remove('show');
    var noteWrap = $('addNoteField');
    if (noteWrap) noteWrap.hidden = true;
    if ($note) {
      $note.classList.add('visually-hidden-input');
      $note.setAttribute('tabindex', '-1');
    }
  }
  function updateAddDatePreview() {
    if (!$addDatePreview || !$addDate) return;
    var v = $addDate.value;
    if (!v) { $addDatePreview.textContent = 'Today'; return; }
    var today = localDateStamp();
    if (v === today) $addDatePreview.textContent = 'Today, ' + new Date().toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    else $addDatePreview.textContent = new Date(v + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }
  function updateAddNotePreview() {
    if ($addNotePreview && $note) {
      $addNotePreview.textContent = ($note.value || '').trim() || 'Add note';
    }
  }

  function getCheckingAccount() {
    ensureDefaultAccounts();
    var acct = getAccount(DEFAULT_ACCOUNT_CHECKING);
    if (acct) return acct;
    for (var i = 0; i < accounts.length; i++) {
      if (accounts[i].type === 'bank') return accounts[i];
    }
    return accounts[0] || null;
  }

  function getChaseAccount() {
    var acct = getAccount(DEFAULT_ACCOUNT_CHASE);
    if (acct && acct.type === 'credit_card') return acct;
    for (var i = 0; i < accounts.length; i++) {
      if (accounts[i].type === 'credit_card') return accounts[i];
    }
    return null;
  }

  function cardBalanceAnchorMs(acct) {
    if (!acct) return null;
    return accountBalanceAsOfMs(acct);
  }

  function hasCardBalanceAnchor(acct) {
    return !!(acct && typeof acct.currentBalance === 'number' && acct.balanceAsOf);
  }

  function getCardBalanceSnapshot(nowMs) {
    if (!FC || !FC.computeCardBalanceOwed) return null;
    var chase = getChaseAccount();
    if (!hasCardBalanceAnchor(chase)) return null;
    return FC.computeCardBalanceOwed({
      anchorAmount: chase.currentBalance,
      anchorAsOfMs: cardBalanceAnchorMs(chase),
      entries: entries,
      chaseId: chase.id,
      nowMs: nowMs || Date.now()
    });
  }

  function formatCardOwedLabel(amount) {
    if (amount == null || isNaN(amount)) return '—';
    if (amount < 0) return fmtMoneyDisplay(amount);
    return fmtMoneyDisplay(amount);
  }

  function formatCardOwedSignedDelta(delta) {
    if (delta == null || isNaN(delta) || Math.abs(delta) < 0.005) return 'No change';
    var sign = delta > 0 ? '+' : '\u2212';
    return 'Change ' + sign + fmtMoneyDisplay(Math.abs(delta));
  }

  function formatCardAnchorShort(asOfStr) {
    if (!asOfStr) return 'Set date';
    return new Date(asOfStr + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function chaseCardPurchaseEntries(chaseId, sinceMs, nowMs) {
    var out = [];
    var end = endOfLocalDay(nowMs || Date.now());
    entries.forEach(function (e) {
      if (!e || e.accountId !== chaseId) return;
      if (e.ts < sinceMs || e.ts > end) return;
      if (!FC || !FC.entryCardOwedDelta) return;
      if (FC.entryCardOwedDelta(e, chaseId) <= 0) return;
      if (!entryCountsAsSpending(e)) return;
      out.push(e);
    });
    out.sort(function (a, b) { return b.ts - a.ts; });
    return out;
  }

  function chaseCardCreditEntries(chaseId, sinceMs, nowMs) {
    var out = [];
    var end = endOfLocalDay(nowMs || Date.now());
    entries.forEach(function (e) {
      if (!e || e.accountId !== chaseId) return;
      if (e.ts < sinceMs || e.ts > end) return;
      if (!FC || !FC.entryCardOwedDelta) return;
      if (FC.entryCardOwedDelta(e, chaseId) >= 0) return;
      out.push(e);
    });
    out.sort(function (a, b) { return b.ts - a.ts; });
    return out;
  }

  function findCardPaymentPairForCreditEntry(cardEntry) {
    if (!cardEntry) return null;
    for (var i = 0; i < transferPairs.length; i++) {
      var p = transferPairs[i];
      if (!p || p.unlinked) continue;
      if (p.entryIds[0] === cardEntry.id || p.entryIds[1] === cardEntry.id) return p;
    }
    return null;
  }

  function closeChaseCardSheet() {
    var sheet = $('chaseCardSheet');
    if (sheet) {
      sheet.classList.remove('show');
      sheet.setAttribute('aria-hidden', 'true');
    }
  }

  function openChaseCardSheet() {
    var chase = getChaseAccount();
    if (!chase) return;
    renderChaseCardSheet(chase);
    var sheet = $('chaseCardSheet');
    if (sheet) {
      sheet.classList.add('show');
      sheet.setAttribute('aria-hidden', 'false');
    }
    if (EI && EI.hydrateUiIcons) EI.hydrateUiIcons(sheet);
  }

  function renderChaseCardSheet(chase) {
    var body = $('chaseCardSheetBody');
    if (!body || !chase) return;
    var nowMs = Date.now();
    var snap = getCardBalanceSnapshot(nowMs);
    var checking = getCheckingAccount();
    var owed = snap && snap.ok ? snap.owed : null;
    var html = '';
    html += '<div class="chase-card-hero">';
    html += '<button type="button" class="chase-card-set-btn" id="chaseCardSetBalanceBtn">Set balance</button>';
    html += '<p class="chase-card-hero-label">Balance owed</p>';
    html += '<p class="chase-card-hero-amt">' + (owed != null ? formatCardOwedLabel(owed) : '—') + '</p>';
    html += '<p class="chase-card-hero-asof">As of today, ' + escHtml(formatBalanceAsOfLabel(localDateStamp()).replace(/^Today, /, '')) + '</p>';
    html += '</div>';
    if (snap && snap.ok && !snap.purchasesTotal && !snap.paymentsTotal) {
      // Nothing to add up: the balance is the one you set.
    } else if (snap && snap.ok) {
      html += '<div class="chase-card-math">';
      html += '<div class="chase-card-math-row"><span>Set on ' + escHtml(formatCardAnchorShort(chase.balanceAsOf)) + '</span><span>' + fmtMoneyDisplay(snap.anchorAmount) + '</span></div>';
      html += '<div class="chase-card-math-row"><span>Purchases</span><span>' + (snap.purchasesTotal ? '+' : '') + fmtMoneyDisplay(snap.purchasesTotal) + '</span></div>';
      html += '<div class="chase-card-math-row' + (snap.paymentsTotal ? ' is-credit' : '') + '"><span>Payments &amp; credits</span><span>' + (snap.paymentsTotal ? '\u2212' : '') + fmtMoneyDisplay(snap.paymentsTotal) + '</span></div>';
      html += '</div>';
    } else {
      html += '<p class="hint">Set your balance owed to match the Chase app. Purchases and payments will keep it up to date.</p>';
    }
    // The balance you set already includes that day, so list from the day after, like the totals.
    var sinceMs = snap && snap.ok ? FC.addDays(snap.anchorAsOfMs, 1) : 0;
    var purchases = chaseCardPurchaseEntries(chase.id, sinceMs, nowMs);
    var credits = chaseCardCreditEntries(chase.id, sinceMs, nowMs);
    if (purchases.length) {
      html += '<div class="chase-card-section-label"><span>Purchases</span></div>';
      purchases.slice(0, 3).forEach(function (e) {
        var cat = getCat(e.categoryId);
        html += '<button type="button" class="chase-card-row-btn" data-chase-entry="' + escHtml(e.id) + '">';
        html += iconBadge(cat || { icon: 'receipt', color: '#878e96' }, 'sm');
        html += '<div class="chase-card-row-main"><p class="chase-card-row-title">' + escHtml((e.note || 'Purchase').trim()) + '</p>';
        html += '<p class="chase-card-row-sub">' + escHtml(formatForecastWeekdayDate(e.ts)) + ' · ' + escHtml(cat ? cat.name : 'Other') + '</p></div>';
        html += '<span class="chase-card-row-amt">+' + fmtMoneyDisplay(e.amount).replace(/^\$/, '$') + '</span>';
        html += '<span class="chevron" aria-hidden="true">›</span></button>';
      });
      if (purchases.length > 3) {
        html += '<button type="button" class="chase-card-all-link" id="chaseCardAllPurchasesBtn">All ' + purchases.length + ' purchases <span style="float:right;font-weight:600;color:var(--text)">+' + fmtMoneyDisplay(snap ? snap.purchasesTotal : 0).replace(/^\$/, '$') + '</span></button>';
      }
    }
    if (credits.length || (snap && snap.ok)) {
      html += '<div class="chase-card-section-label"><span>' + (credits.length ? 'Payments &amp; credits' : 'Payments') + '</span></div>';
      credits.slice(0, 5).forEach(function (e) {
        var pair = findCardPaymentPairForCreditEntry(e);
        var isPay = pair && FC && FC.isCardPaymentCreditEntry && FC.isCardPaymentCreditEntry(e);
        var cat = getCat(e.categoryId);
        var title = (e.note || 'Credit').trim();
        if (isPay && checking) title = 'Paid from ' + checking.name;
        html += '<button type="button" class="chase-card-row-btn" data-chase-credit="' + escHtml(e.id) + '"' + (pair ? ' data-chase-pair="' + escHtml(pair.id) + '"' : '') + '>';
        html += iconBadge(cat || { icon: 'receipt', color: '#34C77B' }, 'sm');
        html += '<div class="chase-card-row-main"><p class="chase-card-row-title">' + escHtml(title) + '</p>';
        html += '<p class="chase-card-row-sub">' + escHtml(formatForecastWeekdayDate(e.ts)) + (isPay ? '' : ' · ' + escHtml(cat ? cat.name : 'Refund')) + '</p>';
        if (isPay) html += '<span class="chase-neutral-tag">Not spending</span>';
        html += '</div>';
        html += '<span class="chase-card-row-amt is-credit">\u2212' + fmtMoneyDisplay(Math.abs(FC.entryCardOwedDelta(e, chase.id))).replace(/^\$/, '$') + '</span>';
        html += '<span class="chevron" aria-hidden="true">›</span></button>';
      });
      var cardSched = null;
      if (lastForecastSim && lastForecastSim.schedules) {
        lastForecastSim.schedules.forEach(function (s) {
          if (s && s.kind === 'card-payment') cardSched = s;
        });
      }
      if (!cardSched && FC) {
        var payloadNext = buildForecastPayload(forecastChartDays);
        if (payloadNext) {
          var built = FC.buildScheduledEvents(payloadNext);
          (built.schedules || []).forEach(function (s) {
            if (s && s.kind === 'card-payment') cardSched = s;
          });
        }
      }
      var nextPay = null;
      if (cardSched && FC && FC.nextProjectedOccurrence) {
        nextPay = FC.nextProjectedOccurrence(
          cardSched,
          FC.startOfDay(nowMs),
          entries,
          checking ? checking.id : DEFAULT_ACCOUNT_CHECKING,
          FC.addDays(nowMs, 450)
        );
      }
      if (nextPay) {
        html += '<button type="button" class="chase-card-row-btn" id="chaseCardNextPaymentBtn">';
        html += '<span class="account-mini-icon" style="background:var(--raised);color:var(--text-dim)" aria-hidden="true">' + uiIcon('ui-calendar', 'sm') + '</span>';
        html += '<div class="chase-card-row-main"><p class="chase-card-row-title">Next payment</p>';
        html += '<p class="chase-card-row-sub">' + escHtml(formatForecastWeekdayDate(nextPay.ts)) + ' · forecast</p></div>';
        html += '<span class="chase-card-row-amt is-forecast">~' + fmtMoneyDisplay(nextPay.amount).replace(/^\$/, '$') + '</span>';
        html += '<span class="chevron" aria-hidden="true">›</span></button>';
      }
    }
    body.innerHTML = html;
    var showName = function (a) { $('chaseCardSheetTitle').textContent = a.name; };
    showName(chase);
    var nameHost = document.createElement('div');
    body.appendChild(nameHost);
    mountAccountNameField(nameHost, chase, showName);
    var setBtn = document.getElementById('chaseCardSetBalanceBtn');
    if (setBtn) setBtn.addEventListener('click', function () {
      closeChaseCardSheet();
      openChaseBalanceSheet();
    });
    var allBtn = document.getElementById('chaseCardAllPurchasesBtn');
    if (allBtn) allBtn.addEventListener('click', function () {
      closeChaseCardSheet();
      openChasePurchasesActivity(chase.id, sinceMs);
    });
    var nextBtn = document.getElementById('chaseCardNextPaymentBtn');
    if (nextBtn) nextBtn.addEventListener('click', function () {
      closeChaseCardSheet();
      openForecastFromChase();
    });
    Array.prototype.forEach.call(body.querySelectorAll('[data-chase-entry]'), function (btn) {
      btn.addEventListener('click', function () {
        closeChaseCardSheet();
        openEntryEditor(btn.getAttribute('data-chase-entry'));
      });
    });
    Array.prototype.forEach.call(body.querySelectorAll('[data-chase-credit]'), function (btn) {
      btn.addEventListener('click', function () {
        var pairId = btn.getAttribute('data-chase-pair');
        closeChaseCardSheet();
        if (pairId) {
          switchTab('history');
          openTransferDetail(pairId);
        } else {
          openEntryEditor(btn.getAttribute('data-chase-credit'));
        }
      });
    });
    refreshIconObservers(body);
  }

  function openChasePurchasesActivity(chaseId, sinceMs) {
    uiState.activityAccountId = chaseId;
    uiState.activityRange = 'all';
    saveUI();
    switchTab('history', true);
    renderAll();
  }

  function openForecastFromChase() {
    openForecastScreen();
  }

  function setChaseBalanceAmountError(msg) {
    var el = $('chaseBalanceAmountError');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
    if (msg) Motion.shake($('chaseBalanceAmountInput').closest('.balance-input-wrap'));
  }

  function chaseBalanceSheetDirty() {
    if (!chaseBalanceDraftInitial) return false;
    var inp = $('chaseBalanceAmountInput');
    var val = parseMoneyInput(inp && inp.value);
    var asOf = normalizeBalanceAsOfDate(($('chaseBalanceAsOfInput') && $('chaseBalanceAsOfInput').value) || '');
    if (isNaN(val) && chaseBalanceDraftInitial.amount == null) return false;
    if (isNaN(val)) return true;
    return val !== chaseBalanceDraftInitial.amount || asOf !== chaseBalanceDraftInitial.asOf;
  }

  function updateChaseBalanceChangeLine() {
    var line = $('chaseBalanceChangeLine');
    if (!line) return;
    var snap = getCardBalanceSnapshot(Date.now());
    var nowAmt = snap && snap.ok ? snap.owed : null;
    var inp = $('chaseBalanceAmountInput');
    var val = parseMoneyInput(inp && inp.value);
    if (nowAmt == null || isNaN(val) || Math.abs(val - nowAmt) < 0.005) {
      line.hidden = true;
      return;
    }
    line.hidden = false;
    if ($('chaseBalanceNowLine')) $('chaseBalanceNowLine').textContent = 'In the app now: ' + formatCardOwedLabel(nowAmt);
    if ($('chaseBalanceDeltaLine')) $('chaseBalanceDeltaLine').textContent = formatCardOwedSignedDelta(val - nowAmt);
  }

  function hideChaseBalanceDiscardPrompt() {
    var scrim = $('chaseBalanceDiscardScrim');
    if (scrim) {
      scrim.classList.remove('show');
      scrim.setAttribute('aria-hidden', 'true');
    }
  }

  function showChaseBalanceDiscardPrompt() {
    var scrim = $('chaseBalanceDiscardScrim');
    if (scrim) {
      scrim.classList.add('show');
      scrim.setAttribute('aria-hidden', 'false');
    }
  }

  function requestDismissChaseBalanceSheet() {
    if (!chaseBalanceSheetDirty()) {
      closeChaseBalanceSheet();
      return;
    }
    showChaseBalanceDiscardPrompt();
  }

  function closeChaseBalanceSheet() {
    hideChaseBalanceDiscardPrompt();
    chaseBalanceDraftInitial = null;
    setChaseBalanceAmountError('');
    var sheet = $('chaseBalanceSheet');
    if (sheet) {
      sheet.classList.remove('show');
      sheet.setAttribute('aria-hidden', 'true');
    }
  }

  function openChaseBalanceSheet() {
    var chase = getChaseAccount();
    if (!chase) return;
    var snap = getCardBalanceSnapshot(Date.now());
    var startVal = snap && snap.ok ? snap.owed : (typeof chase.currentBalance === 'number' ? chase.currentBalance : null);
    var asOf = normalizeBalanceAsOfDate(chase.balanceAsOf || localDateStamp());
    chaseBalanceDraftInitial = { amount: startVal, asOf: asOf };
    $('chaseBalanceTitle').textContent = chase.name;
    var inp = $('chaseBalanceAmountInput');
    if (inp) inp.value = startVal != null && !isNaN(startVal) ? fmtMoneyDisplay(startVal) : '';
    if ($('chaseStatementAmountInput')) $('chaseStatementAmountInput').value = typeof chase.statementBalance === 'number' ? fmtMoneyDisplay(chase.statementBalance) : '';
    if ($('chaseStatementDueInput')) $('chaseStatementDueInput').value = chase.statementDue || '';
    if ($('chaseBalanceAsOfInput')) $('chaseBalanceAsOfInput').value = asOf;
    if ($('chaseBalanceAsOfPreview')) $('chaseBalanceAsOfPreview').textContent = formatBalanceAsOfLabel(asOf);
    updateChaseBalanceChangeLine();
    var sheet = $('chaseBalanceSheet');
    if (sheet) {
      sheet.classList.add('show');
      sheet.setAttribute('aria-hidden', 'false');
    }
    if (EI && EI.hydrateUiIcons) EI.hydrateUiIcons(sheet);
    if (inp && inp.focus) {
      try { inp.focus(); } catch (e) {}
    }
  }

  function saveChaseBalanceSheet() {
    var chase = getChaseAccount();
    if (!chase) return;
    var inp = $('chaseBalanceAmountInput');
    if (inp && inp.blur) inp.blur();
    var val = parseMoneyInput(inp && inp.value);
    if (isNaN(val)) {
      setChaseBalanceAmountError('Enter a valid balance (e.g. 1284.17, 1,284.17, or -50).');
      return;
    }
    var asOf = normalizeBalanceAsOfDate(($('chaseBalanceAsOfInput') && $('chaseBalanceAsOfInput').value) || '');
    var staged = Object.assign({}, chase);
    if (hasCardBalanceAnchor(chase)) {
      staged.balanceHistory = { amount: chase.currentBalance, asOf: chase.balanceAsOf };
    }
    staged.currentBalance = val;
    staged.balanceAsOf = asOf;
    var stRaw = ($('chaseStatementAmountInput') && $('chaseStatementAmountInput').value || '').trim();
    var stDue = ($('chaseStatementDueInput') && $('chaseStatementDueInput').value) || '';
    var stVal = stRaw ? parseMoneyInput(stRaw) : NaN;
    if ((stRaw || stDue) && (!stRaw || !stDue || isNaN(stVal) || stVal < 0)) {
      setChaseBalanceAmountError('Enter both the autopay amount and its due date, or clear both.');
      return;
    }
    if (stRaw) {
      staged.statementBalance = stVal;
      staged.statementDue = stDue;
    } else {
      delete staged.statementBalance;
      delete staged.statementDue;
    }
    if (!commitAccount(chase, staged)) {
      setChaseBalanceAmountError(saveFailedMessage(ACCOUNTS_KEY));
      return;
    }
    closeChaseBalanceSheet();
    renderSettingsAccounts();
    renderHomeForecastCard();
    if (forecastScreenOpen) renderForecastScreen();
    toast('Balance saved', true);
  }

  // Next card autopay = statement balance on its due date (user-entered in the Chase balance sheet).
  function getCardStatementInput() {
    var chase = getChaseAccount();
    if (!chase || typeof chase.statementBalance !== 'number' || !chase.statementDue) return null;
    var p = String(chase.statementDue).split('-');
    if (p.length !== 3) return null;
    var due = new Date(+p[0], +p[1] - 1, +p[2]).getTime();
    if (isNaN(due)) return null;
    return { amount: chase.statementBalance, dueTs: due };
  }

  function buildForecastPayload(chartDays) {
    if (!FC) return null;
    var checking = getCheckingAccount();
    if (!checking) return null;
    var asOfMs = accountBalanceAsOfMs(checking);
    var nowMs = Date.now();
    var cardSnap = getCardBalanceSnapshot(nowMs);
    return {
      nowMs: nowMs,
      checkingId: checking.id,
      chaseId: DEFAULT_ACCOUNT_CHASE,
      balance: typeof checking.currentBalance === 'number' ? checking.currentBalance : null,
      balanceAsOfMs: asOfMs,
      cardBalanceOwed: cardSnap && cardSnap.ok ? cardSnap.owed : null,
      cardStatement: getCardStatementInput(),
      cushion: getForecastCushion(),
      entries: entries,
      recurringItems: recurringItems,
      transferPairs: transferPairs,
      overrides: forecastOverrides,
      countedOneOffs: forecastCountedOneOffsList(),
      chartDays: chartDays || forecastChartDays,
      maxLookaheadDays: 365
    };
  }

  function formatForecastDate(ts) {
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  }

  function formatForecastShortDate(ts) {
    return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function formatForecastWeekdayDate(ts) {
    return new Date(ts).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  function fmtForecastWhole(n, opts) {
    opts = opts || {};
    var v = Math.round(n);
    if (v === 0 && opts.zeroText) return opts.zeroText;
    var abs = Math.abs(v).toLocaleString(undefined, { maximumFractionDigits: 0 });
    if (opts.alwaysPlus && v > 0) return '+\u0024' + abs;
    if (v < 0) return '\u2212$' + abs;
    return '$' + abs;
  }

  function fmtForecastMoneyShort(n) {
    var v = Math.round(n);
    var sign = v < 0 ? '-' : '';
    var abs = Math.abs(v);
    if (abs >= 1000) {
      return sign + '$' + (abs / 1000).toFixed(abs % 1000 === 0 ? 0 : 1).replace(/\.0$/, '') + 'k';
    }
    return sign + '$' + abs;
  }

  function fmtForecastDailyRate(n) {
    var v = Math.round(n * 100) / 100;
    if (!isFinite(v) || v <= 0) return '$0.00';
    return '$' + v.toFixed(2);
  }

  function fmtForecastAmountCents(n, opts) {
    opts = opts || {};
    var rounded = Math.round(n * 100) / 100;
    var abs = Math.abs(rounded).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    if (opts.inflow) {
      if (rounded <= 0) return '\u2212$' + abs;
      return '+\u0024' + abs;
    }
    if (rounded < 0) return '\u2212$' + abs;
    if (opts.alwaysPlus && rounded > 0) return '+\u0024' + abs;
    return '$' + abs;
  }

  function renderHomeForecastCard() {
    clearHomeForecastError();
    try {
      if (typeof window !== 'undefined' && window.__elTestThrowForecastBoot) {
        throw new Error('__elTestThrowForecastBoot');
      }
      var card = $('homeForecastCard');
      if (!card) return;
      var checking = getCheckingAccount();
      if (!checking || typeof checking.currentBalance !== 'number') {
        card.hidden = true;
        return;
      }
      var payload = buildForecastPayload(60);
      var result = payload && FC ? FC.runForecast(payload) : null;
      if (!result || !result.ok) {
        card.hidden = true;
        return;
      }
      card.hidden = false;
      $('homeForecastKicker').hidden = !!(result.neverRunsOut || result.alreadyBelowZero);
      var dateEl = $('homeForecastDate');
      var daysEl = $('homeForecastDays');
      var balEl = $('homeForecastBalanceVal');
      if (result.neverRunsOut || result.alreadyBelowZero) {
        if (dateEl) {
          dateEl.textContent = result.alreadyBelowZero ? 'Already below zero' : 'Money lasts over a year';
          dateEl.classList.add('is-long');
        }
        if (daysEl) daysEl.textContent = '';
      } else {
        if (dateEl) dateEl.classList.remove('is-long');
        if (dateEl) dateEl.textContent = formatForecastDate(result.lastsUntil);
        if (daysEl) daysEl.textContent = result.daysAway + ' days away';
      }
      Motion.roll(balEl, fmtMoneyDisplay(result.startingBalance));
    } catch (err) {
      logBootSectionError('home forecast card', err);
      showHomeForecastError('Forecast could not be shown. Your balance and entries on this device are unchanged.');
    }
  }

  function closeForecastScreen() {
    if (!forecastScreenOpen) return;
    forecastScreenOpen = false;
    var fs = $('tab-forecast');
    if (fs) fs.hidden = true;
    if ($('tab-summary')) $('tab-summary').hidden = currentTab !== 'summary';
    window.scrollTo(0, forecastFromY);
    syncScreenTitle($('tab-' + currentTab));
  }

  /** The range has a switch on two cards; both always show the same choice. */
  function setForecastRange(days) {
    forecastChartDays = days;
    Array.prototype.forEach.call(document.querySelectorAll('.forecast-range-btn'), function (b) {
      b.setAttribute('aria-pressed', parseInt(b.dataset.forecastDays, 10) === days ? 'true' : 'false');
    });
    if (forecastScreenOpen) renderForecastScreen();
  }

  var forecastFromY = 0;
  function openForecastScreen() {
    if (!forecastScreenOpen) forecastFromY = window.scrollY;
    forecastScreenOpen = true;
    if ($('tab-summary')) $('tab-summary').hidden = true;
    var fs = $('tab-forecast');
    if (fs) {
      fs.hidden = false;
      fs.scrollTop = 0;
    }
    renderForecastScreen();
    if (fs) fs.scrollTop = 0;
    try { window.scrollTo(0, 0); } catch (e) {}
  }

  function forecastWindowRangeLabel(nowMs, days) {
    var today = FC.startOfDay(nowMs);
    var start = FC.addDays(today, 1);
    var end = FC.addDays(today, days);
    return 'Next ' + days + ' days \u00B7 ' + formatForecastShortDate(start) + ' \u2013 ' + formatForecastShortDate(end);
  }

  function forecastSignedMoney(n, opts) {
    opts = opts || {};
    var rounded = Math.round(n * 100) / 100;
    if (opts.alwaysSign) {
      if (rounded > 0) return '+' + fmtMoneyDisplay(rounded);
      if (rounded < 0) return '-' + fmtMoneyDisplay(Math.abs(rounded));
    }
    if (rounded < 0) return '-' + fmtMoneyDisplay(Math.abs(rounded));
    return fmtMoneyDisplay(rounded);
  }

  function billSchedulesForWindow(schedules, breakdown) {
    if (breakdown && breakdown.details && breakdown.details.billItems) {
      return breakdown.details.billItems;
    }
    return [];
  }

  function renderForecastFlowBarsHTML(breakdown) {
    if (!breakdown) return '';
    var scale = Math.max(breakdown.income, breakdown.totalOut, 1);
    function widthPct(v) { return Math.max(0, Math.min(100, (v / scale) * 100)); }
    var html = '';
    html += '<div class="forecast-bar-row"><span class="forecast-bar-label">IN</span>';
    if (breakdown.income <= 0) {
      html += '<div class="forecast-bar-track is-in-empty"></div><span class="forecast-bar-amt">' + fmtForecastWhole(0, { alwaysPlus: true }) + '</span></div>';
    } else {
      html += '<div class="forecast-bar-track"><span class="forecast-bar-seg forecast-bar-seg--income" style="width:' + widthPct(breakdown.income) + '%"></span></div>';
      html += '<span class="forecast-bar-amt">' + fmtForecastWhole(breakdown.income, { alwaysPlus: true }) + '</span></div>';
    }
    html += '<div class="forecast-bar-row"><span class="forecast-bar-label">OUT</span><div class="forecast-bar-track">';
    if (breakdown.bills > 0) html += '<span class="forecast-bar-seg forecast-bar-seg--bills" style="width:' + widthPct(breakdown.bills) + '%"></span>';
    if (breakdown.cardPayments > 0) html += '<span class="forecast-bar-seg forecast-bar-seg--card" style="width:' + widthPct(breakdown.cardPayments) + '%"></span>';
    if (breakdown.everyday > 0) html += '<span class="forecast-bar-seg forecast-bar-seg--daily" style="width:' + widthPct(breakdown.everyday) + '%"></span>';
    html += '</div><span class="forecast-bar-amt">' + fmtForecastWhole(-breakdown.totalOut) + '</span></div>';
    return html;
  }

  function forecastBreakdownRowIcon(kind) {
    if (kind === 'income') return { bg: '#34C77B22', color: '#34C77B', svg: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none"><path d="M3 6h12v8H3z" stroke="currentColor"/><path d="M6 10h6" stroke="currentColor"/></svg>' };
    if (kind === 'bills') return { bg: '#cc5de822', color: '#cc5de8', svg: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none"><path d="M5 3h8v12H5z" stroke="currentColor"/><path d="M7 7h4M7 10h4" stroke="currentColor"/></svg>' };
    if (kind === 'card') return { bg: '#748FFC22', color: '#748FFC', svg: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none"><rect x="2" y="4" width="14" height="10" rx="1.5" stroke="currentColor"/><path d="M2 7h14" stroke="currentColor"/></svg>' };
    return { bg: '#ff922b22', color: '#ff922b', svg: '<svg width="18" height="18" viewBox="0 0 18 18" fill="none"><path d="M4 4h10l-1 9H5L4 4z" stroke="currentColor"/><path d="M7 4V3h4v1" stroke="currentColor"/></svg>' };
  }

  function renderForecastBreakdownCard(breakdown, result, schedules) {
    var list = $('forecastBreakdownList');
    if (!list || !breakdown) return;
    var det = breakdown.details || {};
    var billItems = det.billItems || [];
    var billSub = billItems.length
      ? (billItems.length === 1 ? '1 bill \u00B7 ' + billItems[0].label : billItems.length + ' bills')
      : 'No bills in this view';
    var cardCount = det.cardCount || 0;
    var cardSub;
    if (cardCount > 0) {
      var otherLabel = (det.cardItems || []).some(function (c) { return !/chase/i.test(c.label); }) ? 'Other bank' : (det.cardItems[0] && det.cardItems[0].label);
      cardSub = cardCount + ' payment' + (cardCount > 1 ? 's' : '') + ' \u00B7 ' + otherLabel;
    } else if (breakdown.nextCardAfterWindow) {
      cardSub = 'None in this view \u00B7 next ' + formatForecastWeekdayDate(breakdown.nextCardAfterWindow.ts);
    } else {
      cardSub = 'None in this view';
    }
    var incomeCount = det.incomeCount || 0;
    var incomeSub = incomeCount > 0
      ? (incomeCount + ' paycheck' + (incomeCount > 1 ? 's' : '') + ' \u00B7 ' + fmtForecastWhole(det.incomeEach) + ' each')
      : 'No deposits found';
    var daily = breakdown.dailyRate || 0;
    var spendSub = daily > 0 ? '~' + fmtForecastDailyRate(daily) + '/day \u00B7 groceries, gas, dining' : 'No everyday pace detected';
    var rows = [
      { kind: 'income', title: 'Income', sub: incomeSub, amt: breakdown.income, inflow: true, zeroNeutral: true },
      { kind: 'bills', title: 'Bills', sub: billSub, amt: -breakdown.bills },
      { kind: 'card', title: 'Card payments', sub: cardSub, amt: -breakdown.cardPayments, allowZero: true },
      { kind: 'daily', title: 'Everyday spending', sub: spendSub, amt: -breakdown.everyday }
    ];
    var html = '';
    rows.forEach(function (row) {
      var ic = forecastBreakdownRowIcon(row.kind);
      var amtClass = 'forecast-bd-amt';
      var amtTxt;
      if (row.inflow && breakdown.income <= 0) {
        amtClass += ' is-zero';
        amtTxt = fmtForecastWhole(0, { alwaysPlus: true });
      } else if (row.allowZero && row.amt === 0) {
        amtClass += ' is-zero';
        amtTxt = fmtForecastWhole(0);
      } else if (row.inflow) {
        amtClass += ' is-in';
        amtTxt = fmtForecastWhole(row.amt, { alwaysPlus: true });
      } else {
        amtTxt = fmtForecastWhole(row.amt);
      }
      html += '<button type="button" class="forecast-bd-row" data-forecast-detail="' + row.kind + '">';
      html += '<div class="forecast-bd-icon" style="background:' + ic.bg + ';color:' + ic.color + '">' + ic.svg + '</div>';
      html += '<div class="forecast-bd-text"><p class="forecast-bd-title">' + escHtml(row.title) + '</p><p class="forecast-bd-sub">' + escHtml(row.sub) + '</p></div>';
      html += '<div class="' + amtClass + '">' + amtTxt + '</div>';
      html += '<span class="forecast-bd-chev" aria-hidden="true">\u203A</span></button>';
    });
    list.innerHTML = html;
    var flowToday = $('forecastFlowToday');
    if (flowToday && breakdown.endBalance != null) {
      flowToday.innerHTML = 'Today <strong>' + fmtForecastWhole(breakdown.startBalance) + '</strong> \u2192 '
        + formatForecastShortDate(breakdown.endMs) + ' <strong>' + fmtForecastWhole(breakdown.endBalance) + '</strong>';
    }
    var flowNet = $('forecastFlowNet');
    if (flowNet) {
      flowNet.textContent = fmtForecastWhole(breakdown.net, { alwaysPlus: true });
      flowNet.classList.toggle('is-neg', breakdown.net < 0);
      flowNet.classList.toggle('is-pos', breakdown.net > 0);
    }
    var bars = $('forecastFlowBars');
    if (bars) bars.innerHTML = renderForecastFlowBarsHTML(breakdown);
    var notice = $('forecastNoIncomeNotice');
    if (notice) notice.hidden = !result.noIncomeDetected || breakdown.income > 0;
    Array.prototype.forEach.call(list.querySelectorAll('[data-forecast-detail]'), function (btn) {
      btn.addEventListener('click', function () {
        openForecastDetailSheet(btn.getAttribute('data-forecast-detail'));
      });
    });
  }

  function renderForecastHeadlineUI(headline, result) {
    var prefixEl = $('forecastHeadlinePrefix');
    var lastsEl = $('forecastLastsDate');
    var daysEl = $('forecastDaysAway');
    var causeEl = $('forecastCauseLine');
    var posEl = $('forecastPositiveLine');
    if (causeEl) causeEl.hidden = true;
    if (posEl) posEl.hidden = true;
    if (headline.positiveAllWindow) {
      if (prefixEl) prefixEl.textContent = 'Money lasts';
      if (lastsEl) {
        lastsEl.textContent = 'All ' + headline.windowDays + ' days';
        lastsEl.classList.add('is-all-days');
        lastsEl.classList.remove('is-long');
      }
      if (daysEl) daysEl.textContent = 'through ' + formatForecastWeekdayDate(headline.windowEndMs);
      if (posEl && headline.lowestInWindow) {
        posEl.hidden = false;
        posEl.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M2 11l4-4 3 3 5-6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>'
          + ' Stays positive \u00B7 lowest <strong>' + fmtForecastWhole(headline.lowestInWindow.balance) + '</strong> on '
          + formatForecastWeekdayDate(headline.lowestInWindow.ts);
      }
    } else if (result.alreadyBelowZero) {
      if (prefixEl) prefixEl.textContent = 'Checking balance';
      if (lastsEl) {
        lastsEl.textContent = 'Already below zero';
        lastsEl.classList.add('is-long');
        lastsEl.classList.remove('is-all-days');
      }
      if (daysEl) daysEl.textContent = '';
    } else if (result.neverRunsOut) {
      if (prefixEl) prefixEl.textContent = 'Money lasts until';
      if (lastsEl) {
        lastsEl.textContent = 'Stays positive for a year+';
        lastsEl.classList.add('is-long');
        lastsEl.classList.remove('is-all-days');
      }
      if (daysEl) daysEl.textContent = '';
    } else {
      if (prefixEl) prefixEl.textContent = 'Money lasts until';
      if (lastsEl) {
        lastsEl.classList.remove('is-long', 'is-all-days');
        lastsEl.textContent = formatForecastWeekdayDate(result.lastsUntil);
      }
      if (daysEl) daysEl.textContent = result.daysAway + ' days away';
      if (causeEl && headline.cause) {
        causeEl.hidden = false;
        var c = headline.cause;
        causeEl.innerHTML = '<span aria-hidden="true"><svg width="16" height="16" viewBox="0 0 16 16" fill="none"><rect x="2" y="4" width="12" height="8" rx="1.2" stroke="currentColor"/><path d="M2 6.5h12" stroke="currentColor"/></svg></span>'
          + ' Then <strong>' + escHtml(c.label) + ' ' + fmtForecastWhole(-c.amount) + '</strong> <span class="forecast-cause-when">on '
          + escHtml(formatForecastWeekdayDate(c.ts)) + '</span>';
      }
    }
  }

  function forecastChartSubtitle(sim, cushion) {
    if (!sim || !sim.ok) return '';
    if (sim.alreadyBelowZero) return 'Below $0 today';
    var belowZero = null;
    (sim.upcoming || []).some(function (u) {
      if (u.balanceAfter < 0) { belowZero = u; return true; }
      return false;
    });
    if (belowZero) {
      return 'Drops below $0 on ' + formatForecastShortDate(belowZero.ts);
    }
    return '';
  }

  function forecastMovedFromHTML(nominalTs, actualTs) {
    if (!nominalTs || nominalTs === actualTs) return '';
    return '<span class="forecast-up-moved-chip">Moved from ' + escHtml(formatForecastWeekdayDate(nominalTs)) + '</span>';
  }

  function closeForecastDetailSheet() {
    var sheet = $('forecastDetailSheet');
    if (sheet) sheet.classList.remove('show');
  }

  function scheduleCadenceLabel(s) {
    if (!s) return '';
    if (s.scheduleType === 'monthly_dom') return 'Monthly \u00B7 ' + (s.dayOfMonth || 1) + ordinalSuffix(s.dayOfMonth || 1);
    if (s.scheduleType === 'biweekly') return 'Every 2 weeks';
    if (s.scheduleType === 'semimonthly') return 'Twice a month';
    return s.inferenceDetail || 'Recurring';
  }

  function ordinalSuffix(n) {
    if (n >= 11 && n <= 13) return 'th';
    var r = n % 10;
    if (r === 1) return 'st';
    if (r === 2) return 'nd';
    if (r === 3) return 'rd';
    return 'th';
  }

  function openForecastDetailSheet(kind) {
    if (!FC || !lastForecastSim) return;
    var body = $('forecastDetailBody');
    var sheet = $('forecastDetailSheet');
    if (!body || !sheet) return;
    var schedules = lastForecastSim.schedules || [];
    var html = '';
    if (kind === 'bills') {
      var nowMs = FC.startOfDay(Date.now());
      var checkingId = getCheckingAccount().id;
      var detB = lastForecastBreakdown && lastForecastBreakdown.details;
      var billCount = detB ? detB.billCount : 0;
      var billSchedules = (schedules || []).filter(function (s) {
        return s && s.kind === 'outflow' && !s.fromOneOff;
      });
      if (detB && detB.billItems && detB.billItems.length) {
        var keys = {};
        detB.billItems.forEach(function (b) { keys[b.itemKey] = true; });
        billSchedules = billSchedules.filter(function (s) { return keys[s.itemKey]; });
      }
      var possible = FC.detectPossibleOneOffs(entries, schedules, checkingId, nowMs, { minAmount: 200 });
      var total = lastForecastBreakdown ? lastForecastBreakdown.bills : 0;
      html += '<div class="forecast-detail-hero">';
      html += '<div class="forecast-bd-icon" style="background:#cc5de822;color:#cc5de8">' + forecastBreakdownRowIcon('bills').svg + '</div>';
      html += '<div class="forecast-detail-hero-text"><h3>Bills</h3><p>Next ' + forecastChartDays + ' days \u00B7 ' + billCount + ' bills</p></div>';
      html += '<div class="forecast-detail-hero-amt">' + fmtForecastWhole(-total) + '</div></div>';
      html += '<div class="forecast-detail-section-label"><span>Recurring \u00B7 Counted</span><span>Typical amount</span></div>';
      billSchedules.forEach(function (s) {
        var next = FC.nextProjectedOccurrence(s, nowMs, entries, checkingId, FC.addDays(nowMs, 450));
        html += '<div class="forecast-detail-row"><div><p class="forecast-detail-row-name">' + escHtml(s.label) + '</p><p class="forecast-detail-row-sub">\u21BB ' + escHtml(scheduleCadenceLabel(s)) + '</p></div>';
        html += '<div><div class="forecast-detail-row-amt">' + fmtForecastWhole(s.amount) + '</div>';
        html += '<div class="forecast-detail-row-date">Next ' + (next ? formatForecastWeekdayDate(next.ts) : '\u2014') + '</div></div></div>';
      });
      if (possible.length) {
        html += '<div class="forecast-detail-section-label"><span>Possible one-offs</span><span>Not counted</span></div>';
        possible.forEach(function (p) {
          var on = !!forecastCountedOneOffs[p.oneOffKey];
          html += '<div class="forecast-detail-row"><div><p class="forecast-detail-row-name">' + fmtMoneyDisplay(p.amount) + ' \u00B7 ' + escHtml(p.label) + '</p>';
          html += '<p class="forecast-detail-row-sub">Seen once \u00B7 ' + formatForecastShortDate(p.ts) + '</p></div>';
          html += '<div class="forecast-oneoff-toggle"><span>Count this?</span>';
          html += '<button type="button" class="toggle-switch' + (on ? ' is-on' : '') + '" data-oneoff-key="' + escHtml(p.oneOffKey) + '" role="switch" aria-checked="' + (on ? 'true' : 'false') + '"></button></div></div>';
        });
      }
      html += '<p class="forecast-detail-note"><span aria-hidden="true">\u24D8</span><span>One-offs are charges seen only once. Turn on &ldquo;Count this?&rdquo; to repeat one in the forecast.</span></p>';
      html += '<p class="forecast-detail-note"><span aria-hidden="true">\u21BB</span><span>Recurring bills are found from your Checking history. Amounts use your typical recent charge.</span></p>';
    } else if (kind === 'income') {
      var inc = schedules.filter(function (s) { return s && s.kind === 'inflow'; });
      html += '<div class="forecast-detail-hero"><div class="forecast-bd-icon" style="background:#34C77B22;color:#34C77B">' + forecastBreakdownRowIcon('income').svg + '</div>';
      html += '<div><h3>Income</h3><p>Deposits counted in this view</p></div>';
      html += '<div class="forecast-detail-hero-amt">' + forecastSignedMoney(lastForecastBreakdown ? lastForecastBreakdown.income : 0, { alwaysSign: true }) + '</div></div>';
      if (!inc.length) html += '<p class="hint">No recurring deposits detected. Import checking history with paychecks.</p>';
      inc.forEach(function (s) {
        var next = FC.expandSchedule(s, FC.startOfDay(Date.now()), FC.addDays(Date.now(), 120))[0];
        html += '<div class="forecast-detail-row"><div><p class="forecast-detail-row-name">' + escHtml(s.label) + '</p><p class="forecast-detail-row-sub">' + escHtml(scheduleCadenceLabel(s)) + '</p></div>';
        html += '<div><div class="forecast-detail-row-amt">' + forecastSignedMoney(s.amount, { alwaysSign: true }) + '</div>';
        html += '<div class="forecast-detail-row-date">Next ' + (next ? formatForecastShortDate(next.ts) : '\u2014') + '</div></div></div>';
      });
    } else if (kind === 'card') {
      var cards = schedules.filter(function (s) { return s && s.kind === 'card-payment'; });
      html += '<div class="forecast-detail-hero"><div class="forecast-bd-icon" style="background:#748FFC22;color:#748FFC">' + forecastBreakdownRowIcon('card').svg + '</div>';
      html += '<div><h3>Card payments</h3><p>Autopay from Checking</p></div>';
      html += '<div class="forecast-detail-hero-amt">' + forecastSignedMoney(lastForecastBreakdown ? -lastForecastBreakdown.cardPayments : 0) + '</div></div>';
      var nowCard = FC.startOfDay(Date.now());
      cards.forEach(function (s) {
        var next = FC.nextProjectedOccurrence(s, nowCard, entries, getCheckingAccount().id, FC.addDays(nowCard, 450));
        html += '<div class="forecast-detail-row"><div><p class="forecast-detail-row-name">' + escHtml(s.label) + '</p><p class="forecast-detail-row-sub">' + escHtml(scheduleCadenceLabel(s)) + '</p></div>';
        html += '<div><div class="forecast-detail-row-amt">' + fmtForecastWhole(s.amount) + '</div>';
        html += '<div class="forecast-detail-row-date">Next ' + (next ? formatForecastWeekdayDate(next.ts) : '\u2014') + '</div></div></div>';
      });
    } else {
      var rate = lastForecastSim.dailySpend || 0;
      html += '<div class="forecast-detail-hero"><div class="forecast-bd-icon" style="background:#ff922b22;color:#ff922b">' + forecastBreakdownRowIcon('daily').svg + '</div>';
      html += '<div><h3>Everyday spending</h3><p>Typical daily pace from recent Checking</p></div>';
      html += '<div class="forecast-detail-hero-amt">' + forecastSignedMoney(lastForecastBreakdown ? -lastForecastBreakdown.everyday : 0) + '</div></div>';
      html += '<div class="forecast-detail-row"><div><p class="forecast-detail-row-name">Daily rate</p><p class="forecast-detail-row-sub">Groceries, dining, gas, and other small debits</p></div>';
      html += '<div class="forecast-detail-row-amt">~' + fmtForecastDailyRate(rate) + '/day</div></div>';
      html += '<p class="forecast-detail-note"><span aria-hidden="true">\u24D8</span><span>Spread across each day in the forecast window (not shown as separate dated rows).</span></p>';
    }
    body.innerHTML = html;
    Array.prototype.forEach.call(body.querySelectorAll('[data-oneoff-key]'), function (tog) {
      tog.addEventListener('click', function () {
        var key = tog.getAttribute('data-oneoff-key');
        var item = possibleOneOffByKey(key);
        if (!item) return;
        if (forecastCountedOneOffs[key]) delete forecastCountedOneOffs[key];
        else {
          forecastCountedOneOffs[key] = {
            oneOffKey: key,
            label: item.label,
            amount: item.amount,
            dayOfMonth: item.dayOfMonth,
            lastTs: item.ts
          };
        }
        saveForecastCountedOneOffs();
        renderHomeForecastCard();
        renderForecastScreen();
        openForecastDetailSheet('bills');
      });
    });
    sheet.classList.add('show');
  }

  function possibleOneOffByKey(key) {
    if (!FC || !lastForecastSchedules) return null;
    var list = FC.detectPossibleOneOffs(entries, lastForecastSchedules, getCheckingAccount().id, Date.now(), { minAmount: 200 });
    for (var i = 0; i < list.length; i++) {
      if (list[i].oneOffKey === key) return list[i];
    }
    return null;
  }

  function bindForecastNavScroll() {
    var fs = $('tab-forecast');
    var nav = $('forecastNav');
    if (!fs || !nav || fs.__forecastScrollBound) return;
    fs.__forecastScrollBound = true;
    fs.addEventListener('scroll', function () {
      nav.classList.toggle('is-scrolled', fs.scrollTop > 8);
    }, { passive: true });
  }

  function renderForecastScreen() {
    try {
    var checking = getCheckingAccount();
    var empty = $('forecastEmptyState');
    var main = $('forecastMain');
    if (!checking || typeof checking.currentBalance !== 'number') {
      if (empty) empty.hidden = false;
      if (main) main.hidden = true;
      $('forecastEmptySetBtn').hidden = false;
      $('forecastEmptyImportBtn').hidden = true;
      if ($('forecastEmptyTitle')) $('forecastEmptyTitle').textContent = 'Set your checking balance';
      if ($('forecastEmptyText')) $('forecastEmptyText').textContent = 'Add the balance from your bank app so we can project cash flow.';
      return;
    }
    var checkingEntries = entries.filter(function (e) { return e.accountId === checking.id; });
    if (checkingEntries.length < 3) {
      if (empty) empty.hidden = false;
      if (main) main.hidden = true;
      $('forecastEmptySetBtn').hidden = true;
      $('forecastEmptyImportBtn').hidden = isViewMode();
      if ($('forecastEmptyTitle')) $('forecastEmptyTitle').textContent = 'Need more checking history';
      if ($('forecastEmptyText')) $('forecastEmptyText').textContent = 'Import a few weeks of checking transactions so we can detect bills, paychecks, and spending pace.';
      return;
    }
    if (empty) empty.hidden = true;
    if (main) main.hidden = false;

    if (!FC) {
      if (empty) {
        empty.hidden = false;
        if ($('forecastEmptyTitle')) $('forecastEmptyTitle').textContent = 'Forecast unavailable';
        if ($('forecastEmptyText')) $('forecastEmptyText').textContent = 'Close the app completely and reopen on a connection to load the latest version.';
      }
      if (main) main.hidden = true;
      return;
    }

    var payload = buildForecastPayload(forecastChartDays);
    var result = FC.runForecast(payload);
    if (!result.ok) return;

    bindForecastNavScroll();

    if ($('forecastBalanceVal')) $('forecastBalanceVal').textContent = fmtMoneyDisplay(result.startingBalance);
    if ($('forecastBalanceLabel')) {
      $('forecastBalanceLabel').textContent = checking.name + ' balance \u00B7 as of today';
    }
    if ($('forecastUpcomingWindow')) $('forecastUpcomingWindow').textContent = 'Next ' + forecastChartDays + ' days';
    if ($('forecastUpcomingLabel')) $('forecastUpcomingLabel').textContent = 'Upcoming \u00B7 ' + accountShortName(checking);
    if ($('forecastBalanceRange')) $('forecastBalanceRange').textContent = forecastWindowRangeLabel(payload.nowMs, forecastChartDays);

    var sim = FC.simulateBalanceTimeline({
      nowMs: payload.nowMs,
      startingBalance: result.startingBalance,
      entries: entries,
      checkingId: checking.id,
      chaseId: DEFAULT_ACCOUNT_CHASE,
      transferPairs: transferPairs,
      recurringItems: recurringItems,
      overrides: forecastOverrides,
      countedOneOffs: forecastCountedOneOffsList(),
      chartDays: forecastChartDays,
      maxLookaheadDays: 365,
      cushion: getForecastCushion(),
      cardBalanceOwed: payload.cardBalanceOwed,
      cardStatement: payload.cardStatement
    });
    if (sim.schedules) lastForecastSchedules = sim.schedules;
    lastForecastSim = sim;
    var cushion = getForecastCushion();
    var headline = FC.buildForecastHeadline({
      nowMs: payload.nowMs,
      windowDays: forecastChartDays,
      cushion: cushion,
      sim: sim
    });
    lastForecastHeadline = headline;
    renderForecastHeadlineUI(headline, result);
    var breakdown = FC.computeWindowBreakdown({
      nowMs: payload.nowMs,
      windowDays: forecastChartDays,
      startingBalance: result.startingBalance,
      points: sim.points,
      entries: entries,
      checkingId: checking.id,
      chaseId: DEFAULT_ACCOUNT_CHASE,
      transferPairs: transferPairs,
      recurringItems: recurringItems,
      overrides: forecastOverrides,
      countedOneOffs: forecastCountedOneOffsList(),
      maxLookaheadDays: 365,
      cardBalanceOwed: payload.cardBalanceOwed,
      cardStatement: payload.cardStatement
    });
    lastForecastBreakdown = breakdown.ok ? breakdown : null;
    if (breakdown.ok) renderForecastBreakdownCard(breakdown, result, sim.schedules);
    if ($('forecastLowestSub')) $('forecastLowestSub').textContent = forecastChartSubtitle(sim, cushion);
    var showMore = $('forecastShowMoreBtn');
    if (showMore) {
      if (forecastChartDays < 60) {
        showMore.hidden = false;
        showMore.textContent = 'Show 60 days';
      } else if (forecastChartDays < 90) {
        showMore.hidden = false;
        showMore.textContent = 'Show 90 days';
      } else showMore.hidden = true;
    }
    drawForecastChart(sim, cushion);
    renderForecastUpcoming(sim, cushion);
    } catch (err) {
      logBootSectionError('forecast screen', err);
      var emptySt = $('forecastEmptyState');
      var mainSt = $('forecastMain');
      if (mainSt) mainSt.hidden = true;
      if (emptySt) {
        emptySt.hidden = false;
        if ($('forecastEmptyTitle')) $('forecastEmptyTitle').textContent = 'Forecast unavailable';
        if ($('forecastEmptyText')) $('forecastEmptyText').textContent = 'Something went wrong reading saved forecast data. Your entries and balance are unchanged.';
      }
    }
  }

  function drawForecastChart(sim, cushion) {
    var canvas = $('forecastChart');
    var wrap = $('forecastChartWrap');
    if (!canvas || !sim || !sim.ok) return;
    var todayMs = FC.startOfDay(Date.now());
    var horizon = FC.addDays(todayMs, forecastChartDays);
    var points = sim.points.filter(function (p) { return p.ts <= horizon; });
    if (!points.length) return;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var cssW = canvas.clientWidth || 360;
    var cssH = 200;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var padL = 8;
    var padR = 44;
    var padT = 12;
    var padB = 26;
    var w = cssW - padL - padR;
    var h = cssH - padT - padB;
    var dataMin = points[0].balance;
    var dataMax = points[0].balance;
    points.forEach(function (p) {
      if (p.balance < dataMin) dataMin = p.balance;
      if (p.balance > dataMax) dataMax = p.balance;
    });
    var yScale = FC.computeForecastChartYScale(dataMin, dataMax, { cushion: cushion });
    var minBal = yScale.minBal;
    var maxBal = yScale.maxBal;
    var step = yScale.step;
    var cushionNear = yScale.cushionNear;
    var t0 = points[0].ts;
    var t1 = points[points.length - 1].ts;
    function xAt(ts) { return padL + ((ts - t0) / (t1 - t0 || 1)) * w; }
    function yAt(bal) { return padT + h - ((bal - minBal) / (maxBal - minBal)) * h; }
    var gridColor = cssVar('--text-dim', '#8A91A3');
    var lineColor = cssVar('--accent', '#5B8CFF');
    var histColor = cssVar('--text-secondary', '#6B7280');
    var warnColor = cssVar('--warn', '#F5A524');
    ctx.clearRect(0, 0, cssW, cssH);
    var cy = cushionNear ? yAt(cushion) : null;
    if (cushionNear && cy >= padT && cy <= padT + h) {
      ctx.fillStyle = 'rgba(245, 165, 36, 0.14)';
      ctx.fillRect(padL, cy, w, padT + h - cy);
      ctx.strokeStyle = warnColor;
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, cy);
      ctx.lineTo(padL + w, cy);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    function strokeBalanceSegment(seg, color, width) {
      if (!seg.length) return;
      ctx.strokeStyle = color;
      ctx.lineWidth = width;
      ctx.beginPath();
      seg.forEach(function (p, i) {
        var x = xAt(p.ts);
        var y = yAt(p.balance);
        if (i === 0) ctx.moveTo(x, y);
        else {
          var px = xAt(seg[i - 1].ts);
          ctx.lineTo(px, y);
          ctx.lineTo(x, y);
        }
      });
      ctx.stroke();
    }
    var hist = [];
    var future = [];
    points.forEach(function (p) {
      if (p.ts <= todayMs) hist.push(p);
      else future.push(p);
    });
    if (hist.length) strokeBalanceSegment(hist, histColor, 2);
    if (future.length) {
      if (hist.length) future.unshift(hist[hist.length - 1]);
      strokeBalanceSegment(future, lineColor, 2.5);
    }
    ctx.strokeStyle = gridColor;
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    var tx = xAt(todayMs);
    ctx.moveTo(tx, padT);
    ctx.lineTo(tx, padT + h);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = lineColor;
    points.forEach(function (p) {
      if (!p.today) return;
      ctx.beginPath();
      ctx.arc(xAt(p.ts), yAt(p.balance), 4, 0, Math.PI * 2);
      ctx.fill();
    });
    var axisPlan = FC.planForecastChartYAxisLabels({
      minBal: minBal,
      maxBal: maxBal,
      step: step,
      cushion: cushion,
      cushionNear: cushionNear,
      crossesZero: yScale.crossesZero,
      padT: padT,
      innerH: h,
      baselineNudge: 4
    });
    ctx.font = '11px system-ui, sans-serif';
    ctx.textAlign = 'right';
    axisPlan.labels.forEach(function (lb) {
      ctx.fillStyle = lb.isCushion ? warnColor : gridColor;
      ctx.font = lb.isCushion ? '600 11px system-ui, sans-serif' : '11px system-ui, sans-serif';
      ctx.fillText(fmtForecastMoneyShort(lb.bal), padL + w + padR - 4, lb.y);
    });
    if (axisPlan.showCushionNote) {
      ctx.textAlign = 'left';
      ctx.fillStyle = warnColor;
      ctx.font = '600 11px system-ui, sans-serif';
      ctx.fillText('Cushion ' + fmtForecastMoneyShort(cushion), padL, axisPlan.cushionLabelY);
    }
    if (typeof window !== 'undefined') {
      window.__forecastChartAxisDebug = {
        chartDays: forecastChartDays,
        colorScheme: window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
        cushionNear: cushionNear,
        plan: axisPlan,
        collides: FC.yAxisLabelsCollide(axisPlan)
      };
    }
    ctx.textAlign = 'center';
    ctx.fillStyle = gridColor;
    var labels = [
      { ts: todayMs, text: 'Today' },
      { ts: FC.addDays(todayMs, Math.round(forecastChartDays * 0.35)), text: null },
      { ts: FC.addDays(todayMs, Math.round(forecastChartDays * 0.65)), text: null },
      { ts: FC.addDays(todayMs, forecastChartDays), text: null }
    ];
    labels.forEach(function (lb, idx) {
      if (idx > 0) {
        var d = new Date(lb.ts);
        lb.text = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      }
      ctx.fillText(lb.text, xAt(lb.ts), cssH - 6);
    });
    if (wrap && !prefersReducedMotion()) {
      wrap.classList.add('is-loading');
      requestAnimationFrame(function () {
        wrap.classList.remove('is-loading');
      });
    }
  }

  function formatForecastEditAmount(n) {
    var v = Math.round(n * 100) / 100;
    return v.toFixed(2);
  }

  function forecastOverrideStorageKey(itemKey) {
    return FC && FC.scheduleOverrideKey ? FC.scheduleOverrideKey(itemKey) : itemKey;
  }

  function forecastItemHasOverride(itemKey, occTs) {
    var key = forecastOverrideStorageKey(itemKey);
    var o = forecastOverrides[key];
    if (!o) return false;
    if (FC && FC.forecastOverrideIsExpired && FC.forecastOverrideIsExpired(o, Date.now())) return false;
    if (typeof o.applyFromTs === 'number' && occTs != null && FC.startOfDay(o.applyFromTs) !== FC.startOfDay(occTs)) {
      return o.scope === 'always';
    }
    return true;
  }

  function openForecastItemEditor(itemKey, label, amount, ts, kind, categoryId, detectedAmount, detectedTs) {
    if (!itemKey || itemKey === 'daily-spend') return;
    editingForecastItemKey = itemKey;
    editingForecastOccurrenceTs = ts;
    editingForecastItemMeta = { label: label, kind: kind, categoryId: categoryId };
    forecastEditScope = 'once';
    forecastEditDetected = {
      amount: detectedAmount != null ? detectedAmount : amount,
      ts: detectedTs != null ? detectedTs : ts,
      label: label
    };
    var storageKey = forecastOverrideStorageKey(itemKey);
    var existing = forecastOverrides[storageKey];
    if (existing && existing.scope === 'always') forecastEditScope = 'always';
    var title = $('forecastItemEditTitle');
    if (title) title.textContent = kind === 'inflow' ? 'Upcoming deposit' : 'Upcoming bill';
    var heroLabel = $('forecastEditHeroLabel');
    if (heroLabel) heroLabel.textContent = label || '';
    var detectedLine = $('forecastEditDetectedLine');
    if (detectedLine && forecastEditDetected) {
      detectedLine.textContent = 'Detected: ' + fmtMoneyDisplay(forecastEditDetected.amount) + ' on '
        + formatForecastWeekdayDate(forecastEditDetected.ts);
    }
    var editedTag = $('forecastEditedTag');
    var resetBtn = $('forecastItemResetBtn');
    var hasEdit = forecastItemHasOverride(itemKey, ts);
    if (editedTag) editedTag.hidden = !hasEdit;
    if (resetBtn) resetBtn.hidden = !hasEdit;
    var amtIn = $('forecastItemAmountInput');
    if (amtIn) amtIn.value = formatForecastEditAmount(amount);
    var dateIn = $('forecastItemDateInput');
    if (dateIn) {
      var d = new Date(ts);
      dateIn.value = d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
    }
    var seg = $('forecastApplySeg');
    if (seg) {
      Array.prototype.forEach.call(seg.querySelectorAll('.seg-btn'), function (btn) {
        btn.classList.toggle('is-active', btn.dataset.forecastScope === forecastEditScope);
      });
    }
    var hint = $('forecastApplyHint');
    if (hint) {
      hint.textContent = forecastEditScope === 'always'
        ? 'Future months use this date and amount until you reset.'
        : 'Only this occurrence moves. Later months keep the usual date.';
    }
    var m = $('forecastItemEditModal');
    if (m) m.classList.add('show');
  }

  function saveForecastItemOverride() {
    if (!editingForecastItemKey) return;
    var amt = parseFloat($('forecastItemAmountInput') && $('forecastItemAmountInput').value);
    var dateVal = $('forecastItemDateInput') && $('forecastItemDateInput').value;
    if (isNaN(amt) || amt <= 0) { invalid('Enter a valid amount', $('forecastItemAmountInput')); return; }
    if (!dateVal) { invalid('Pick a date', $('forecastItemDateInput')); return; }
    var parts = dateVal.split('-');
    var nextTs = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10)).getTime();
    var meta = editingForecastItemMeta || {};
    var storageKey = forecastOverrideStorageKey(editingForecastItemKey);
    var payload = {
      amount: Math.round(amt * 100) / 100,
      nextTs: nextTs,
      label: meta.label,
      kind: meta.kind,
      categoryId: meta.categoryId,
      scope: forecastEditScope
    };
    if (forecastEditScope === 'once') payload.applyFromTs = editingForecastOccurrenceTs;
    forecastOverrides[storageKey] = payload;
    saveForecastOverrides();
    editingForecastItemKey = null;
    editingForecastOccurrenceTs = null;
    var m = $('forecastItemEditModal');
    if (m) m.classList.remove('show');
    renderHomeForecastCard();
    if (forecastScreenOpen) renderForecastScreen();
    toast('Forecast updated', true);
  }

  function resetForecastItemOverride() {
    if (!editingForecastItemKey) return;
    var storageKey = forecastOverrideStorageKey(editingForecastItemKey);
    delete forecastOverrides[storageKey];
    saveForecastOverrides();
    editingForecastItemKey = null;
    editingForecastOccurrenceTs = null;
    var m = $('forecastItemEditModal');
    if (m) m.classList.remove('show');
    renderHomeForecastCard();
    if (forecastScreenOpen) renderForecastScreen();
    toast('Reset to detected schedule', true);
  }

  function skipForecastOccurrence() {
    if (!editingForecastItemKey || editingForecastOccurrenceTs == null) return;
    var storageKey = forecastOverrideStorageKey(editingForecastItemKey);
    var o = forecastOverrides[storageKey] || {
      label: (editingForecastItemMeta || {}).label,
      kind: (editingForecastItemMeta || {}).kind,
      categoryId: (editingForecastItemMeta || {}).categoryId,
      scope: 'once',
      applyFromTs: editingForecastOccurrenceTs
    };
    o.scope = 'once';
    o.applyFromTs = editingForecastOccurrenceTs;
    o.skipped = o.skipped || [];
    if (o.skipped.indexOf(editingForecastOccurrenceTs) === -1) o.skipped.push(editingForecastOccurrenceTs);
    forecastOverrides[storageKey] = o;
    saveForecastOverrides();
    editingForecastItemKey = null;
    editingForecastOccurrenceTs = null;
    var m = $('forecastItemEditModal');
    if (m) m.classList.remove('show');
    renderHomeForecastCard();
    if (forecastScreenOpen) renderForecastScreen();
    toast('Skipped this occurrence', true);
  }

  // The balance itself is on the line above, so the tag only says what is wrong with it.
  function forecastLowBalanceChipHTML(balance, cushion) {
    if (balance >= 0 && balance >= cushion) return '';
    return '<div class="forecast-cushion-chip' + (balance < 0 ? ' is-critical' : '') + '">'
      + '<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><path d="M6 2.2v4M6 8.2h.01" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/><path d="M2.2 9.2h7.6L10.2 6 6 2.2 1.8 6l.4 3.2z" stroke="currentColor" stroke-width="1"/></svg>'
      + 'Below ' + (balance < 0 ? '$0' : fmtForecastWhole(cushion)) + '</div>';
  }

  function renderForecastUpcoming(sim, cushion) {
    var list = $('forecastUpcomingList');
    if (!list || !sim) return;
    var html = '';
    var daily = sim.dailySpend || 0;
    var chartDays = sim.chartDays || forecastChartDays;
    if (daily > 0) {
      var dailyTotal = Math.round(daily * chartDays * 100) / 100;
      html += '<div class="forecast-up-row forecast-up-row--summary">';
      html += '<div class="forecast-up-icon" style="background:#ff922b22;color:#ff922b">';
      html += '<svg width="18" height="18" viewBox="0 0 18 18" fill="none"><path d="M4 4h10l-1 9H5L4 4z" stroke="currentColor"/><path d="M7 4V3h4v1" stroke="currentColor"/></svg></div>';
      html += '<div><p class="forecast-up-title">Everyday spending</p>';
      html += '<p class="forecast-up-sub">~' + fmtForecastDailyRate(daily) + '/day \u00B7 groceries, gas, dining</p></div>';
      html += '<div class="forecast-up-amt-col"><div class="forecast-up-amt">' + fmtForecastAmountCents(-dailyTotal) + '</div>';
      html += '<div class="forecast-up-run">over ' + chartDays + ' days</div></div></div>';
    }
    var items = sim.upcoming.slice().sort(function (a, b) { return a.ts - b.ts; });
    if (!items.length && daily <= 0) {
      list.innerHTML = '<div class="empty" style="padding:16px">No scheduled items in this window.</div>';
      return;
    }
    items.forEach(function (u) {
      var cat = u.categoryId ? getCat(u.categoryId) : null;
      var iconBg = '#cc5de822';
      var iconColor = '#cc5de8';
      var iconSvg = iconBadge(cat || { icon: 'receipt', color: '#cc5de8' }, 'sm');
      var sub = formatForecastWeekdayDate(u.ts);
      if (u.kind === 'inflow') {
        iconBg = '#34C77B22'; iconColor = '#34C77B';
        iconSvg = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none"><path d="M4 9h10M10 5l4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>';
        sub += ' \u00B7 Paycheck';
      } else if (u.kind === 'card-payment') {
        iconBg = '#748FFC22'; iconColor = '#748FFC';
        iconSvg = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none"><rect x="2" y="4" width="14" height="10" rx="1.5" stroke="currentColor"/><path d="M2 7h14" stroke="currentColor"/></svg>';
        var cardSnapUp = getCardBalanceSnapshot(Date.now());
        if (cardSnapUp && cardSnapUp.ok) sub += ' \u00B7 Balance owed today';
        else sub += ' \u00B7 Card payment';
      } else if (u.kind === 'transfer-other') {
        iconBg = 'var(--raised)'; iconColor = 'var(--text-secondary)';
        iconSvg = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none"><path d="M3 7h8M9 5l3 2-3 2M15 11H7M9 13l-3-2 3-2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>';
        sub += ' \u00B7 Transfer';
      } else {
        sub += ' \u00B7 Bills';
      }
      var amtClass = 'forecast-up-amt';
      var amtTxt = '';
      if (u.kind === 'inflow') {
        amtClass += ' is-in';
        amtTxt = fmtForecastAmountCents(u.amount, { inflow: true });
      } else if (u.kind === 'transfer-other') {
        amtClass += ' is-xfer';
        amtTxt = fmtForecastAmountCents(u.amount);
      } else {
        amtTxt = fmtForecastAmountCents(-u.amount);
      }
      var rowClass = 'forecast-up-row';
      if (u.amount >= 500) rowClass += ' forecast-up-row--major';
      var tap = '';
      if (u.itemKey && u.itemKey !== 'daily-spend') {
        tap = ' data-forecast-item="' + escHtml(u.itemKey) + '" data-forecast-ts="' + u.ts + '"';
      }
      html += '<button type="button" class="' + rowClass + '"' + tap + '>';
      html += '<div class="forecast-up-icon" style="background:' + iconBg + ';color:' + iconColor + '">' + iconSvg + '</div>';
      html += '<div><p class="forecast-up-title">' + escHtml(u.label);
      if (u.itemKey && forecastItemHasOverride(u.itemKey, u.nominalTs || u.ts)) {
        html += ' <span class="forecast-edited-tag">Edited</span>';
      }
      html += '</p><p class="forecast-up-sub">' + sub + '</p>';
      if (u.nominalTs && u.nominalTs !== u.ts) html += forecastMovedFromHTML(u.nominalTs, u.ts);
      html += '</div>';
      html += '<div class="forecast-up-amt-col"><div class="' + amtClass + '">' + amtTxt + '</div>';
      html += '<div class="forecast-up-run">\u2192 ' + fmtForecastWhole(u.balanceAfter) + '</div>';
      html += forecastLowBalanceChipHTML(u.balanceAfter, cushion);
      html += '</div></button>';
    });
    var peek = sim.peekPastWindow;
    if (peek) {
      html += '<div class="forecast-up-divider"><span>Just past this view</span><span>Day ' + (chartDays + 1) + '</span></div>';
      var peekKind = peek.kind === 'card-payment' ? 'Card payment' : peek.kind === 'transfer-other' ? 'Transfer' : 'Bills';
      html += '<div class="forecast-up-row forecast-up-row--past">';
      html += '<div class="forecast-up-icon" style="background:#748FFC22;color:#748FFC">';
      html += '<svg width="18" height="18" viewBox="0 0 18 18" fill="none"><rect x="2" y="4" width="14" height="10" rx="1.5" stroke="currentColor"/><path d="M2 7h14" stroke="currentColor"/></svg></div>';
      html += '<div><p class="forecast-up-title">' + escHtml(peek.label) + '</p>';
      html += '<p class="forecast-up-sub">' + formatForecastWeekdayDate(peek.ts) + ' \u00B7 ' + peekKind + '</p>';
      if (peek.nominalTs && peek.nominalTs !== peek.ts) html += forecastMovedFromHTML(peek.nominalTs, peek.ts);
      html += '</div>';
      html += '<div class="forecast-up-amt-col"><div class="forecast-up-amt">' + fmtForecastAmountCents(-peek.amount) + '</div>';
      if (peek.balanceAfter != null) {
        html += '<div class="forecast-up-run">\u2192 ' + fmtForecastWhole(peek.balanceAfter) + '</div>'
          + forecastLowBalanceChipHTML(peek.balanceAfter, cushion);
      }
      html += '</div></div>';
    }
    list.innerHTML = html;
    Array.prototype.forEach.call(list.querySelectorAll('[data-forecast-item]'), function (btn) {
      btn.addEventListener('click', function () {
        var key = btn.getAttribute('data-forecast-item');
        var occTs = parseInt(btn.getAttribute('data-forecast-ts'), 10);
        var match = null;
        items.forEach(function (u) {
          if (u.itemKey === key && u.ts === occTs) match = u;
        });
        if (match) openForecastItemEditor(key, match.label, match.amount, match.ts, match.kind, match.categoryId, match.detectedAmount, match.detectedTs);
      });
    });
  }

  function renderForecastScheduleInfo() {
    var el = $('forecastScheduleList');
    if (!el) return;
    if (!lastForecastSchedules.length) {
      el.innerHTML = '<p class="hint">No recurring patterns detected yet.</p>';
      return;
    }
    var html = '<div class="forecast-schedule-list">';
    lastForecastSchedules.forEach(function (s) {
      html += '<div class="forecast-schedule-row"><div class="forecast-schedule-name">' + escHtml(s.label) + '</div>';
      html += '<div class="forecast-schedule-detail">' + escHtml(s.inferenceDetail || '') + '</div></div>';
    });
    html += '</div>';
    el.innerHTML = html;
  }

  function closeBalanceSheet() {
    resetBalanceSheetViewportPadding();
    setBalanceAmountError('');
    var sheet = $('balanceSheet');
    if (sheet) sheet.classList.remove('show');
  }

  function openBalanceSheet(accountId) {
    var acct = getAccount(accountId) || getCheckingAccount();
    if (!acct) return;
    balanceSheetAccountId = acct.id;
    setBalanceAmountError('');
    resetBalanceSheetViewportPadding();
    bindBalanceSheetViewport();
    var sheet = $('balanceSheet');
    var showName = function (a) {
      $('balanceSheetTitle').textContent = a.name;
    };
    showName(acct);
    mountAccountNameField($('balanceSheetName'), acct, showName);
    var inp = $('balanceAmountInput');
    if (inp) inp.value = typeof acct.currentBalance === 'number' ? fmtMoneyDisplay(acct.currentBalance) : '';
    var asOf = normalizeBalanceAsOfDate(acct.balanceAsOf || localDateStamp());
    if ($('balanceAsOfInput')) $('balanceAsOfInput').value = asOf;
    if ($('balanceAsOfPreview')) $('balanceAsOfPreview').textContent = formatBalanceAsOfLabel(asOf);
    var foot = $('balanceSheetFoot');
    if (foot) {
      var hist = acct.balanceHistory;
      var histAsOf = hist && hist.asOf ? normalizeBalanceAsOfDate(hist.asOf) : null;
      if (hist && typeof hist.amount === 'number' && histAsOf) {
        foot.textContent = acct.name + ' transactions dated after ' + formatBalanceAsOfLabel(asOf).split(',')[0].replace('Today', 'today')
          + ' adjust it automatically. Last set: ' + fmtMoneyDisplay(hist.amount) + ' on ' + formatForecastShortDate(new Date(histAsOf + 'T12:00:00').getTime()) + '.';
      } else {
        foot.textContent = acct.name + ' transactions dated after ' + formatBalanceAsOfLabel(asOf).split(',')[0].replace('Today', 'today') + ' adjust it automatically.';
      }
    }
    if (sheet) sheet.classList.add('show');
    if (EI && EI.hydrateUiIcons) EI.hydrateUiIcons(sheet);
    requestAnimationFrame(function () {
      var btn = $('balanceSaveBtn');
      if (btn && btn.scrollIntoView) {
        try { btn.scrollIntoView({ block: 'nearest' }); } catch (e) { btn.scrollIntoView(false); }
      }
    });
  }

  function saveBalanceSheet() {
    setBalanceAmountError('');
    var acct = getAccount(balanceSheetAccountId) || getCheckingAccount();
    if (!acct) {
      setBalanceAmountError('Could not find this account. Close and try again.');
      return;
    }
    balanceSheetAccountId = acct.id;
    var inp = $('balanceAmountInput');
    if (inp && inp.blur) inp.blur();
    var val = parseMoneyInput(inp && inp.value);
    if (isNaN(val)) {
      setBalanceAmountError('Enter a valid balance (e.g. 2378.42, 2,378.42, or -50).');
      return;
    }
    var asOf = normalizeBalanceAsOfDate(($('balanceAsOfInput') && $('balanceAsOfInput').value) || '');
    var staged = Object.assign({}, acct);
    if (typeof acct.currentBalance === 'number' && acct.balanceAsOf) {
      staged.balanceHistory = { amount: acct.currentBalance, asOf: acct.balanceAsOf };
    }
    staged.currentBalance = val;
    staged.balanceAsOf = asOf;
    if (!commitAccount(acct, staged)) {
      setBalanceAmountError(saveFailedMessage(ACCOUNTS_KEY));
      return;
    }
    closeBalanceSheet();
    renderHomeForecastCard();
    if (forecastScreenOpen) renderForecastScreen();
    renderSettingsAccounts();
    toast('Balance saved', true);
  }

  // Only the name changes. Forecasts, pairs and entries all use the account's id.
  function renameAccount(id, value) {
    var acct = getAccount(id);
    var name = String(value || '').replace(/\s+/g, ' ').trim().slice(0, 30);
    if (!acct || name === acct.name) return true;
    if (!name) { toast('Enter a name'); return false; }
    if (!commitAccount(acct, Object.assign({}, acct, { name: name }))) {
      toast(saveFailedMessage(ACCOUNTS_KEY));
      return false;
    }
    renderAll();
    toast('Renamed to ' + name, true);
    return true;
  }

  function mountAccountNameField(host, acct, onRenamed) {
    host.innerHTML = '<label class="account-name-field"><span>Account name</span>'
      + '<input type="text" maxlength="30" autocomplete="off" enterkeyhint="done" value="' + escHtml(acct.name) + '"></label>';
    var input = host.querySelector('input');
    input.addEventListener('change', function () {
      if (renameAccount(acct.id, input.value)) onRenamed(getAccount(acct.id));
      input.value = getAccount(acct.id).name;
    });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') input.blur(); });
  }

  function renderSettingsAccounts() {
    var el = $('settingsAccountsList');
    if (!el) return;
    ensureDefaultAccounts();
    var html = '';
    var checking = getCheckingAccount();
    var chaseSnap = getCardBalanceSnapshot(Date.now());
    accounts.forEach(function (a) {
      if (a.type === 'bank') {
        html += '<button type="button" class="settings-account-row settings-account-row-btn" data-balance-acct="' + escHtml(a.id) + '">';
        html += '<div class="settings-account-main">' + accountMiniIconHTML(a) + '<div><div class="settings-account-name">' + escHtml(a.name) + '</div>';
        html += '<div class="settings-account-sub">Bank account</div></div></div>';
        html += (typeof a.currentBalance === 'number' ? '<span class="settings-value">' + fmtMoneyDisplay(a.currentBalance) : '<span class="settings-value is-unset">Set balance') + '</span><span class="chevron" aria-hidden="true">›</span></button>';
      } else if (a.type === 'credit_card') {
        var sub = 'Credit card';
        if (checking) sub += ' · paid from ' + checking.name;
        var owed = chaseSnap && chaseSnap.ok ? chaseSnap.owed : null;
        var owedLabel = owed != null
          ? (a.name + ', balance owed ' + formatCardOwedLabel(owed) + ' as of today')
          : a.name;
        html += '<button type="button" class="settings-account-row settings-account-row-btn" data-open-chase-card aria-label="' + escHtml(owedLabel) + '">';
        html += '<div class="settings-account-main">' + accountMiniIconHTML(a) + '<div><div class="settings-account-name">' + escHtml(a.name) + '</div>';
        html += '<div class="settings-account-sub">' + escHtml(sub) + '</div></div></div>';
        if (owed != null) {
          html += '<div class="settings-account-owed"><span class="settings-account-owed-amt">' + formatCardOwedLabel(owed) + '</span>';
          html += '<span class="settings-account-owed-label">owed</span></div>';
        } else {
          html += '<span class="settings-value is-unset">Set balance</span>';
        }
        html += '<span class="chevron" aria-hidden="true">›</span></button>';
      }
    });
    el.innerHTML = html;
    Array.prototype.forEach.call(el.querySelectorAll('[data-balance-acct]'), function (btn) {
      btn.addEventListener('click', function () { openBalanceSheet(btn.dataset.balanceAcct); });
    });
    Array.prototype.forEach.call(el.querySelectorAll('[data-open-chase-card]'), function (btn) {
      btn.addEventListener('click', function () { openChaseCardSheet(); });
    });
  }

  function otherTransferPatternEnabled(entry) {
    var pat = normalizeTransferPattern(entry.bankText || entry.note || '');
    if (!pat) return false;
    for (var i = 0; i < transferPatterns.length; i++) {
      if (transferPatterns[i].pattern === pat) return true;
    }
    return false;
  }

  function setOtherTransferPattern(entry, enabled) {
    var pat = normalizeTransferPattern(entry.bankText || entry.note || '');
    if (!pat) return;
    var idx = -1;
    for (var i = 0; i < transferPatterns.length; i++) {
      if (transferPatterns[i].pattern === pat) { idx = i; break; }
    }
    if (enabled && idx === -1) {
      transferPatterns.push({ id: uid(), pattern: pat, createdAt: Date.now() });
      saveTransferPatterns();
    } else if (!enabled && idx !== -1) {
      transferPatterns.splice(idx, 1);
      saveTransferPatterns();
    }
  }

  function openOtherTransferSheet(entryId) {
    viewingOtherTransferEntryId = entryId;
    var entry = getEntryById(entryId);
    if (!entry) return;
    var checking = getAccount(entry.accountId);
    var body = $('otherTransferSheetBody');
    if (!body) return;
    var title = (entry.note || 'Transfer').trim();
    var bankText = entry.bankText || entry.note || '';
    var pairedMap = {};
    transferPairs.forEach(function (p) {
      if (!p || p.unlinked) return;
      pairedMap[p.entryIds[0]] = true;
      pairedMap[p.entryIds[1]] = true;
    });
    var delta = FC ? FC.entryCheckingDelta(entry, entry.accountId, pairedMap) : (isDepositEntry(entry) ? entry.amount : -entry.amount);
    var html = '';
    html += '<div class="other-transfer-hero">';
    html += '<div class="other-transfer-icon"><svg width="24" height="24" viewBox="0 0 20 20" fill="none"><path d="M4 7h9.5M13.5 7L11 4.5M13.5 7L11 9.5M16 13H6.5M6.5 13L9 10.5M6.5 13L9 15.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg></div>';
    html += '<div><h3 class="other-transfer-title">' + escHtml(title) + '</h3>';
    html += '<p class="other-transfer-sub">' + escHtml(checking ? checking.name : 'Checking') + ' \u2192 Other account</p></div>';
    html += '<div class="other-transfer-amt">' + fmtMoneyDisplay(entry.amount) + '</div></div>';
    html += '<div class="other-transfer-chip"><svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M3.5 7.2l2.2 2.2 5-5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>Not counted as spending or income</div>';
    html += '<div class="transfer-section-label">Details</div>';
    html += '<div class="transfer-details-card">';
    html += '<div class="transfer-details-row"><span>Type</span><span>Transfer \u00B7 Other account</span></div>';
    html += '<div class="transfer-details-row"><span>Date</span><span>' + new Date(entry.ts).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) + '</span></div>';
    html += '<div class="transfer-details-row"><span>Balance effect</span><span>' + (delta >= 0 ? '+' : '') + fmtMoneyDisplay(Math.abs(delta)) + ' ' + escHtml(checking ? checking.name : 'Checking') + '</span></div>';
    html += '<div class="transfer-details-row"><span>Bank text</span><span style="font-family:ui-monospace,Menlo,monospace;font-size:12px;text-align:right;max-width:58%">' + escHtml(bankText) + '</span></div>';
    html += '</div>';
    var patOn = otherTransferPatternEnabled(entry);
    html += '<div class="other-transfer-toggle-card"><div><p>Treat future matches as transfers</p><span>Remembers &ldquo;' + escHtml(normalizeTransferPattern(bankText).slice(0, 28)) + '&rdquo;</span></div>';
    html += '<button type="button" class="toggle-switch' + (patOn ? ' is-on' : '') + '" id="otherTransferPatternToggle" role="switch" aria-checked="' + (patOn ? 'true' : 'false') + '" aria-label="Treat future matches as transfers"></button></div>';
    html += '<p class="other-transfer-foot"><span aria-hidden="true"><svg width="14" height="14" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="5.5" stroke="currentColor"/><path d="M7 6.2v3.6M7 4.4h.01" stroke="currentColor" stroke-width="1.2" stroke-linecap="round"/></svg></span><span>Moves your Checking balance and the forecast, but never counts as income or spending.</span></p>';
    body.innerHTML = html;
    var toggle = document.getElementById('otherTransferPatternToggle');
    if (toggle) {
      toggle.addEventListener('click', function () {
        var on = !toggle.classList.contains('is-on');
        toggle.classList.toggle('is-on', on);
        toggle.setAttribute('aria-checked', on ? 'true' : 'false');
        setOtherTransferPattern(entry, on);
      });
    }
    var sheet = $('otherTransferSheet');
    if (sheet) sheet.classList.add('show');
  }

  function closeOtherTransferSheet() {
    viewingOtherTransferEntryId = null;
    var sheet = $('otherTransferSheet');
    if (sheet) sheet.classList.remove('show');
  }

  var shownTab = '';
  /** A title shrinks once its screen is scrolled; hidden screens miss that, so set it when one opens. */
  function syncScreenTitle(screen) {
    var header = screen && screen.querySelector('.screen-header-wrap');
    if (header) header.classList.toggle('compact', window.scrollY > 8);
  }

  var tabScroll = {};
  /** Shows a tab where it was left. `top` starts at the top instead. */
  function switchTab(tab, top) {
    closeForecastScreen();
    closeOtherTransferSheet();
    closeTransferDetail();
    if (shownTab) tabScroll[shownTab] = shownTab === 'settings' && settingsPage ? settingsScrollY : window.scrollY;
    if (tab === 'add') {
      if (isViewMode()) { toast('View only'); return; }
      tabBeforeAdd = currentTab === 'add' ? tabBeforeAdd : currentTab;
      openAddSheet();
      Array.prototype.forEach.call($tabBar.querySelectorAll('.tab-btn'), function (b) {
        b.classList.toggle('active', b.dataset.tab === tabBeforeAdd);
        b.setAttribute('aria-selected', b.dataset.tab === tabBeforeAdd ? 'true' : 'false');
      });
      return;
    }
    closeAddSheet();
    currentTab = tab;
    saveUI();
    Array.prototype.forEach.call($tabBar.querySelectorAll('.tab-btn'), function (b) {
      var on = b.dataset.tab === tab;
      b.classList.toggle('active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if ($('tab-add')) $('tab-add').hidden = true;
    var tabSummary = $('tab-summary');
    var tabReport = $('tab-report');
    var tabHistory = $('tab-history');
    var tabSettings = $('tab-settings');
    if (tabSummary) tabSummary.hidden = tab !== 'summary';
    if (tabReport) tabReport.hidden = tab !== 'report';
    if (tabHistory) tabHistory.hidden = tab !== 'history';
    if (tabSettings) tabSettings.hidden = tab !== 'settings';
    if (tab !== 'summary' && tab !== 'report' && tab !== 'history' && tab !== 'settings') {
      tab = 'summary';
      currentTab = tab;
      if (tabSummary) tabSummary.hidden = false;
    }
    var changed = shownTab !== tab;
    shownTab = tab;
    if (tab === 'summary') {
      renderTotals(); renderRecent(); renderBackupReminder();
      renderHomeForecastCard();
      requestAnimationFrame(layoutDonutCenter);
    }
    if (tab === 'history') { renderEntries(); updateActivityStickyTop(); }
    if (tab === 'report') renderReport();
    if (tab === 'settings') {
      renderCategoryList(); renderRecurringList();
      renderImportRulesList(); renderSettingsAccounts();
      if ($countCardPayments) $countCardPayments.checked = importSettings.countCardPayments;
      renderDataMetaLines();
      renderBackupReminder();
      publishAgentBrief();
      renderHouseholdSettings();
      settingsScrollY = 0;
      showSettingsPage('');
      $versionLine.textContent = 'Version ' + APP_VERSION;
    }
    window.scrollTo(0, top ? 0 : tabScroll[tab] || 0);
    syncScreenTitle($('tab-' + tab));
    if (changed) Motion.stagger($('tab-' + tab));
  }

  $('viewAllBtn').addEventListener('click', function () { switchTab('history', true); });
  if ($addCancelBtn) $addCancelBtn.addEventListener('click', function () {
    closeAddSheet();
    switchTab(tabBeforeAdd || 'summary');
  });
  function openAddNoteField() {
    if (!$note) return;
    var wrap = $('addNoteField');
    if (wrap) wrap.hidden = false;
    $note.classList.remove('visually-hidden-input');
    $note.removeAttribute('tabindex');
    requestAnimationFrame(function () {
      try { $note.focus({ preventScroll: true }); } catch (e) { $note.focus(); }
    });
  }
  if ($addNoteRow) $addNoteRow.addEventListener('click', openAddNoteField);
  if ($addDateRow) $addDateRow.addEventListener('click', function () {
    if ($addDate && $addDate.showPicker) try { $addDate.showPicker(); } catch (e) { $addDate.focus(); }
    else if ($addDate) $addDate.focus();
  });
  if ($addDate) $addDate.addEventListener('change', function () { addEntryDate = $addDate.value; updateAddDatePreview(); });
  // A note used before picks its category, until the user picks one.
  var pickedByNote = null;
  if ($note) $note.addEventListener('input', function () {
    updateAddNotePreview();
    if (selectedCat && selectedCat !== pickedByNote) return;
    var cat = categoryLearner()($note.value);
    if (!cat || cat === selectedCat) return;
    selectedCat = pickedByNote = cat;
    Array.prototype.forEach.call($cats.children, function (el) { el.classList.toggle('selected', el.dataset.id === cat); });
    updateSaveState();
  });
  $cats.addEventListener('click', function () { pickedByNote = null; });
  if ($openWrappedBtn) $openWrappedBtn.addEventListener('click', function () {
    var val = $reportMonth.value;
    var y, m;
    if (val) { var p = val.split('-'); y = parseInt(p[0], 10); m = parseInt(p[1], 10) - 1; }
    else { var n = new Date(); y = n.getFullYear(); m = n.getMonth(); }
    openWrappedModal(y, m, this);
  });
  if ($homeRecapCard) $homeRecapCard.addEventListener('click', function () {
    var now = new Date();
    var pm = now.getMonth() - 1, py = now.getFullYear();
    if (pm < 0) { pm = 11; py -= 1; }
    openWrappedModal(py, pm, $homeRecapCard);
    if (!uiState.dismissedWrapped) uiState.dismissedWrapped = {};
    uiState.dismissedWrapped[py + '-' + pm] = true;
    saveUI();
    updateHomeRecapTeaser();
  });
  if ($wrappedCloseBtn) $wrappedCloseBtn.addEventListener('click', closeWrappedModal);
  var $homeForecastCard = $('homeForecastCard');
  if ($homeForecastCard) $homeForecastCard.addEventListener('click', function () {
    Motion.expand($homeForecastCard, function () { return $('tab-forecast'); }, openForecastScreen);
  });
  var $forecastBackBtn = $('forecastBackBtn');
  if ($forecastBackBtn) $forecastBackBtn.addEventListener('click', function () {
    Motion.expand($('tab-forecast'), function () { return $homeForecastCard; }, closeForecastScreen);
  });
  var $forecastImportLink = $('forecastImportLink');
  if ($forecastImportLink) $forecastImportLink.addEventListener('click', function () {
    var inp = $('importFileInput');
    if (inp) inp.click();
  });
  var $forecastShowMoreBtn = $('forecastShowMoreBtn');
  if ($forecastShowMoreBtn) $forecastShowMoreBtn.addEventListener('click', function () {
    setForecastRange(forecastChartDays < 60 ? 60 : 90);
  });
  var $forecastDetailDoneBtn = $('forecastDetailDoneBtn');
  if ($forecastDetailDoneBtn) $forecastDetailDoneBtn.addEventListener('click', closeForecastDetailSheet);
  var $forecastDetailCloseBtn = $('forecastDetailCloseBtn');
  if ($forecastDetailCloseBtn) $forecastDetailCloseBtn.addEventListener('click', closeForecastDetailSheet);
  if ($('forecastDetailSheet')) $('forecastDetailSheet').addEventListener('click', function (ev) {
    if (ev.target === $('forecastDetailSheet')) closeForecastDetailSheet();
  });
  var $forecastUpdateBtn = $('forecastUpdateBtn');
  if ($forecastUpdateBtn) $forecastUpdateBtn.addEventListener('click', function () {
    var c = getCheckingAccount();
    if (c) openBalanceSheet(c.id);
  });
  $('forecastEmptyImportBtn').addEventListener('click', function () { $importFileInput.click(); });
  var $forecastEmptySetBtn = $('forecastEmptySetBtn');
  if ($forecastEmptySetBtn) $forecastEmptySetBtn.addEventListener('click', function () {
    var c = getCheckingAccount();
    if (c) openBalanceSheet(c.id);
  });
  var $forecastInfoBtn = $('forecastInfoBtn');
  if ($forecastInfoBtn) $forecastInfoBtn.addEventListener('click', function () {
    var inp = $('forecastCushionInput');
    if (inp) inp.value = String(getForecastCushion());
    var note = $('forecastInfoDailyNote');
    var payload = buildForecastPayload(60);
    if (note && payload && FC) {
      var r = FC.runForecast(payload);
      if (r.ok && r.dailySpend > 0) note.textContent = 'Includes ~' + fmtMoneyDisplay(r.dailySpend) + '/day typical checking spending.';
      else note.textContent = '';
      if (r.schedules) lastForecastSchedules = r.schedules;
    }
    renderForecastScheduleInfo();
    var m = $('forecastInfoModal');
    if (m) m.classList.add('show');
  });
  if ($('forecastInfoCloseBtn')) $('forecastInfoCloseBtn').addEventListener('click', function () {
    var m = $('forecastInfoModal');
    if (m) m.classList.remove('show');
  });
  if ($('forecastCushionInput')) $('forecastCushionInput').addEventListener('change', function () {
    var v = parseFloat($('forecastCushionInput').value);
    if (!isNaN(v) && v >= 0) {
      setForecastCushion(v);
      renderHomeForecastCard();
      if (forecastScreenOpen) renderForecastScreen();
    }
  });
  if (typeof window !== 'undefined' && window.matchMedia) {
    var chartSchemeMq = window.matchMedia('(prefers-color-scheme: dark)');
    var onChartSchemeChange = function () {
      if (forecastScreenOpen && lastForecastSim) {
        drawForecastChart(lastForecastSim, getForecastCushion());
      }
    };
    if (chartSchemeMq.addEventListener) chartSchemeMq.addEventListener('change', onChartSchemeChange);
    else if (chartSchemeMq.addListener) chartSchemeMq.addListener(onChartSchemeChange);
  }
  Array.prototype.forEach.call(document.querySelectorAll('.forecast-range-btn'), function (btn) {
    btn.addEventListener('click', function () {
      var days = parseInt(btn.dataset.forecastDays, 10);
      if (days) setForecastRange(days);
    });
  });
  if ($('balanceSheetClose')) $('balanceSheetClose').addEventListener('click', closeBalanceSheet);
  if ($('balanceSaveBtn')) $('balanceSaveBtn').addEventListener('click', saveBalanceSheet);
  if ($('chaseCardSheetClose')) $('chaseCardSheetClose').addEventListener('click', closeChaseCardSheet);
  if ($('chaseBalanceCancelBtn')) $('chaseBalanceCancelBtn').addEventListener('click', requestDismissChaseBalanceSheet);
  if ($('chaseBalanceSaveBtn')) $('chaseBalanceSaveBtn').addEventListener('click', saveChaseBalanceSheet);
  if ($('chaseBalanceDiscardKeepBtn')) $('chaseBalanceDiscardKeepBtn').addEventListener('click', hideChaseBalanceDiscardPrompt);
  if ($('chaseBalanceDiscardConfirmBtn')) {
    $('chaseBalanceDiscardConfirmBtn').addEventListener('click', function () {
      hideChaseBalanceDiscardPrompt();
      closeChaseBalanceSheet();
    });
  }
  if ($('chaseCardSheet')) {
    $('chaseCardSheet').addEventListener('click', function (e) {
      if (e.target === $('chaseCardSheet')) closeChaseCardSheet();
    });
  }
  if ($('chaseBalanceSheet')) {
    $('chaseBalanceSheet').addEventListener('click', function (e) {
      if (e.target === $('chaseBalanceSheet')) requestDismissChaseBalanceSheet();
    });
  }
  if ($('chaseBalanceAmountInput')) {
    $('chaseBalanceAmountInput').addEventListener('input', function () {
      setChaseBalanceAmountError('');
      updateChaseBalanceChangeLine();
    });
  }
  if ($('chaseBalanceAsOfRow')) $('chaseBalanceAsOfRow').addEventListener('click', function () {
    var inp = $('chaseBalanceAsOfInput');
    if (inp && inp.showPicker) try { inp.showPicker(); } catch (e) { inp.focus(); }
    else if (inp) inp.focus();
  });
  if ($('chaseBalanceAsOfInput')) $('chaseBalanceAsOfInput').addEventListener('change', function () {
    if ($('chaseBalanceAsOfPreview')) $('chaseBalanceAsOfPreview').textContent = formatBalanceAsOfLabel($('chaseBalanceAsOfInput').value);
    updateChaseBalanceChangeLine();
  });
  if ($('balanceAmountInput')) {
    $('balanceAmountInput').addEventListener('input', function () { setBalanceAmountError(''); });
    $('balanceAmountInput').addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        ev.preventDefault();
        saveBalanceSheet();
      }
    });
  }
  if ($('balanceAsOfRow')) $('balanceAsOfRow').addEventListener('click', function () {
    var inp = $('balanceAsOfInput');
    if (inp && inp.showPicker) try { inp.showPicker(); } catch (e) { inp.focus(); }
    else if (inp) inp.focus();
  });
  if ($('balanceAsOfInput')) $('balanceAsOfInput').addEventListener('change', function () {
    if ($('balanceAsOfPreview')) $('balanceAsOfPreview').textContent = formatBalanceAsOfLabel($('balanceAsOfInput').value);
  });
  if ($('forecastItemEditCancelBtn')) $('forecastItemEditCancelBtn').addEventListener('click', function () {
    editingForecastItemKey = null;
    editingForecastOccurrenceTs = null;
    var m = $('forecastItemEditModal');
    if (m) m.classList.remove('show');
  });
  if ($('forecastItemEditSaveBtn')) $('forecastItemEditSaveBtn').addEventListener('click', saveForecastItemOverride);
  if ($('forecastItemResetBtn')) $('forecastItemResetBtn').addEventListener('click', resetForecastItemOverride);
  if ($('forecastItemSkipBtn')) $('forecastItemSkipBtn').addEventListener('click', skipForecastOccurrence);
  var forecastApplySeg = $('forecastApplySeg');
  if (forecastApplySeg) {
    Array.prototype.forEach.call(forecastApplySeg.querySelectorAll('.seg-btn'), function (btn) {
      btn.addEventListener('click', function () {
        forecastEditScope = btn.dataset.forecastScope || 'once';
        Array.prototype.forEach.call(forecastApplySeg.querySelectorAll('.seg-btn'), function (b) {
          b.classList.toggle('is-active', b === btn);
        });
        var hint = $('forecastApplyHint');
        if (hint) {
          hint.textContent = forecastEditScope === 'always'
            ? 'Future months use this date and amount until you reset.'
            : 'Only this occurrence moves. Later months keep the usual date.';
        }
      });
    });
  }
  if ($('otherTransferSheet')) $('otherTransferSheet').addEventListener('click', function (ev) {
    if (ev.target === $('otherTransferSheet')) closeOtherTransferSheet();
  });
  if ($wrappedCloseBtn) $wrappedCloseBtn.addEventListener('click', function () { $wrappedModal.classList.remove('show'); });


  var wrappedFrame = 0;
  $wrappedSlides.addEventListener('scroll', function () {
    if (wrappedFrame) return;
    wrappedFrame = requestAnimationFrame(function () { wrappedFrame = 0; placeWrappedSlides(); });
  }, { passive: true });
  // Swipe, or tap: a neighbour comes to the front, and the slide in front moves on (or back, on its left).
  $wrappedSlides.addEventListener('click', function (e) {
    if (e.target.closest('#wrappedShareBtn')) { shareWrapped(); return; }
    var at = Array.prototype.indexOf.call($wrappedSlides.children, e.target.closest('.wrapped-slide'));
    if (at !== -1 && at !== wrappedSlideIndex) wrappedGo(at);
    else wrappedGo(wrappedSlideIndex + (e.clientX < window.innerWidth * 0.35 ? -1 : 1));
  });
  document.addEventListener('keydown', function (e) {
    if (!$wrappedModal.classList.contains('show')) return;
    if (e.key === 'Escape') closeWrappedModal();
    else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); wrappedGo(wrappedSlideIndex + (e.key === 'ArrowRight' ? 1 : -1)); }
  });
  var $summaryMonthPrev = $('summaryMonthPrev');
  var $summaryMonthNext = $('summaryMonthNext');
  var $reportMonthPrev = $('reportMonthPrev');
  var $reportMonthNext = $('reportMonthNext');
  if ($summaryMonthPrev) $summaryMonthPrev.addEventListener('click', function () { shiftMonthInput($summaryMonth, -1); });
  if ($summaryMonthNext) $summaryMonthNext.addEventListener('click', function () { shiftMonthInput($summaryMonth, 1); });
  if ($reportMonthPrev) $reportMonthPrev.addEventListener('click', function () { shiftMonthInput($reportMonth, -1); });
  if ($reportMonthNext) $reportMonthNext.addEventListener('click', function () { shiftMonthInput($reportMonth, 1); });
  if ($addSheet) $addSheet.addEventListener('click', function (e) {
    if (e.target === $addSheet) {
      closeAddSheet();
      switchTab(tabBeforeAdd || 'summary');
    }
  });

  // ---------- Event wiring ----------
  $amount.addEventListener('input', updateSaveState);
  $('addAmountDisplay').addEventListener('click', function (ev) { if (ev.target !== $amount) $amount.focus(); });
  $saveBtn.addEventListener('click', addEntry);
  // While something is missing the button is off and taps fall through to the sheet: show what is missing.
  $addSheet.querySelector('.modal').addEventListener('click', function (e) {
    if (!$saveBtn.disabled || e.target !== e.currentTarget) return;
    var b = $saveBtn.getBoundingClientRect();
    if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) return;
    if (!(parseFloat($amount.value) > 0)) Motion.shake($('addAmountDisplay'));
    if (!selectedCat) Motion.shake($cats);
  });
  $('addCategoryBtn').addEventListener('click', function () { openCategoryModal(null); });

  $note.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); if (!$saveBtn.disabled) addEntry(); }
  });
  $amount.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); $note.focus(); }
  });

  var searchTimer = null;
  $searchInput.addEventListener('input', function () {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderEntries, 200);
  });
  $filterCategory.addEventListener('change', renderEntries);
  $filterType.addEventListener('change', renderEntries);
  $filterSort.addEventListener('change', renderEntries);

  $summaryMonth.addEventListener('change', renderTotals);
  $reportMonth.addEventListener('change', renderReport);
  (function () {
    var backdrop = $('reportMonthBackdrop');
    if (!$reportMonth || !backdrop) return;
    function showBackdrop() { backdrop.hidden = false; }
    function hideBackdrop() {
      window.setTimeout(function () { backdrop.hidden = true; }, 200);
    }
    $reportMonth.addEventListener('focus', showBackdrop);
    $reportMonth.addEventListener('blur', hideBackdrop);
  })();
  $reportExportPdfBtn.addEventListener('click', function () { window.print(); });

  $yearSelect.addEventListener('change', function () {
    renderYearlySummary();
  });

  // Close modals on backdrop tap
  if ($importAccountContinueBtn) {
    $importAccountContinueBtn.addEventListener('click', continueImportAccountSheet);
  }
  if ($transferDetailBackBtn) {
    $transferDetailBackBtn.addEventListener('click', closeTransferDetail);
  }
  if ($addAccountRow && $addAccountSelect) {
    $addAccountRow.addEventListener('click', function () {
      rebuildAddAccountSelect();
      if ($addAccountSelect.showPicker) $addAccountSelect.showPicker();
      else $addAccountSelect.focus();
    });
    $addAccountSelect.addEventListener('change', function () {
      selectedAddAccountId = $addAccountSelect.value || '';
      updateAddAccountPreview();
    });
  }
  if ($addAccountCancelBtn) {
    $addAccountCancelBtn.addEventListener('click', function () {
      $addAccountModal.classList.remove('show');
      pendingAddAccountFromImport = false;
    });
  }
  if ($addAccountSaveBtn) {
    $addAccountSaveBtn.addEventListener('click', function () {
      var name = ($newAccountName && $newAccountName.value || '').trim();
      if (!name) { invalid('Enter a name', $newAccountName); return; }
      var id = createAccountRecord(name, newAccountType);
      if (pendingAddAccountFromImport) {
        importAccountPickId = id;
        pendingAddAccountFromImport = false;
        $addAccountModal.classList.remove('show');
        renderImportAccountSheet();
      } else {
        selectedAddAccountId = id;
        $addAccountModal.classList.remove('show');
        rebuildAddAccountSelect();
        updateAddAccountPreview();
      }
      renderActivityAccountSegments();
      toast('Account added');
    });
  }
  Array.prototype.forEach.call(document.querySelectorAll('.account-type-btn'), function (btn) {
    btn.addEventListener('click', function () {
      newAccountType = btn.dataset.accountType === 'credit_card' ? 'credit_card' : 'bank';
      Array.prototype.forEach.call(document.querySelectorAll('.account-type-btn'), function (b) {
        b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
      });
    });
  });

  [$budgetModal, $catModal, $receiptModal, $importAccountModal, $addAccountModal, $wrappedModal, $backupRestoreModal, $householdJoinSheet, $householdJoinConfirmSheet, $householdRestoreSheet].forEach(function (ov) {
    if (!ov) return;
    ov.addEventListener('click', function (e) {
      if (e.target === ov) {
        ov.classList.remove('show');
        if (ov === $receiptModal) editingEntryId = null;
        if (ov === $importAccountModal) pendingImportAccount = null;
        if (ov === $backupRestoreModal) pendingBackupRestore = null;
        if (ov === $householdJoinSheet) {
          ov.hidden = true;
        }
        if (ov === $householdJoinConfirmSheet) clearPendingHouseholdJoin();
        if (ov === $householdRestoreSheet) {
          ov.hidden = true;
          if ($householdRestorePass) $householdRestorePass.value = '';
        }
      }
    });
  });
  if ($importModal) {
    $importModal.addEventListener('click', function (e) {
      if (e.target === $importModal) requestDismissImportReview();
    });
  }

  if (!isViewMode()) window.Gestures.rows(function (id) {
    var ok = softDeleteEntry(id);
    buildYearSelect(true);
    return ok;
  });

  // Every sheet closes with a tap outside, and so with a swipe down (touch.js).
  [['recurringEditModal', 'recEditCancelBtn'], ['balanceSheet', 'balanceSheetClose'], ['forecastInfoModal', 'forecastInfoCloseBtn'], ['forecastItemEditModal', 'forecastItemEditCancelBtn']].forEach(function (p) {
    $(p[0]).addEventListener('click', function (e) { if (e.target === this) $(p[1]).click(); });
  });

  // Resize / orientation
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      if (currentTab === 'summary') renderTotals();
    }, 120);
  });
  window.addEventListener('orientationchange', function () {
    setTimeout(function () { if (currentTab === 'summary') renderTotals(); }, 200);
  });

  // Midnight / new-month rollover
  var lastDay = new Date().getDate();
  setInterval(function () {
    var d = new Date().getDate();
    if (d !== lastDay) {
      lastDay = d;
      processRecurring();
      renderAll();
      if (currentTab === 'report') renderReport();
    }
  }, 60000);

  // Follow system dark/light changes for the canvas chart
  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-color-scheme: dark)');
    var mqHandler = function () {
      if (currentTab === 'summary') renderTotals();
      else if (lastDonutData) drawDonutFrame(lastDonutData.byCat, lastDonutData.total, 1, selectedLegendCatId);
    };
    if (mq.addEventListener) mq.addEventListener('change', mqHandler);
    else if (mq.addListener) mq.addListener(mqHandler);
  }

  // ---------- Render all ----------
  function renderAll() {
    renderRecent();
    renderEntries();
    renderTotals();
    renderBackupReminder();
    if (currentTab === 'report') renderReport();
    if (currentTab === 'settings') { buildYearSelect(); renderSettingsAccounts(); }
  }

  function refreshCategorySurfacesAfterIcons() {
    buildCategoryButtons();
    rebuildFilterDropdowns();
    renderCategoryList();
    renderAll();
    renderReport();
    if ($wrappedModal && $wrappedModal.classList.contains('show') && wrappedMonth) {
      var p = buildWrappedPayload(wrappedMonth.y, wrappedMonth.m);
      if (!p.empty) renderWrappedStories(p, wrappedSlideIndex);
    }
    if (EI && EI.hydrateUiIcons) EI.hydrateUiIcons(document);
    refreshIconObservers(document);
  }

  // ---------- Service worker ----------
  var swReloading = false;
  var swReloadTimer = null;
  var SW_RELOAD_GUARD = 'expenseLogger.swReloadGuard';

  function postSkipWaiting(worker) {
    if (!worker || !worker.postMessage) return;
    try { worker.postMessage('SKIP_WAITING'); } catch (e) {}
  }

  function flushPendingSkipWaiting() {
    if (!window.__elPendingSkipWaitingWorker) return;
    if (!window.__elBootCompleted) return;
    var w = window.__elPendingSkipWaitingWorker;
    window.__elPendingSkipWaitingWorker = null;
    postSkipWaiting(w);
  }
  window.__elFlushPendingSkipWaiting = flushPendingSkipWaiting;

  function flushPendingSwReload() {
    if (!window.__elPendingSwReload || swReloading) return;
    if (!window.__elBootCompleted) return;
    dismissSplash();
  }
  window.__elFlushPendingSwReload = flushPendingSwReload;

  function hasUnsavedWork() {
    var el = document.activeElement;
    return !!pendingImport || !!document.querySelector('.modal-overlay.show')
      || $undoToast.classList.contains('show')
      || !!(el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
  }

  // Loads the new version, but not on top of something half-typed or an open import review.
  function reloadForUpdate() {
    if (swReloading) return;
    if (hasUnsavedWork()) {
      clearTimeout(swReloadTimer);
      swReloadTimer = setTimeout(reloadForUpdate, 1000);
      return;
    }
    swReloading = true;
    try { sessionStorage.setItem(SW_RELOAD_GUARD, '1'); } catch (e) {}
    window.location.reload();
  }

  function registerSW() {
    if (!('serviceWorker' in navigator)) return;

    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!navigator.serviceWorker.controller || swReloading) return;
      if (!window.__elBootCompleted) {
        window.__elPendingSwReload = true;
        return;
      }
      try {
        if (sessionStorage.getItem(SW_RELOAD_GUARD) === '1') {
          sessionStorage.removeItem(SW_RELOAD_GUARD);
          return;
        }
      } catch (e) {}
      reloadForUpdate();
    });

    navigator.serviceWorker.register('sw.js').then(function (reg) {
      if (reg.update) reg.update().catch(function () {});
      reg.addEventListener('updatefound', function () {
        var nw = reg.installing;
        if (!nw) return;
        nw.addEventListener('statechange', function () {
          if (nw.state !== 'installed' || !navigator.serviceWorker.controller) return;
          if (!window.__elBootCompleted) {
            window.__elPendingSkipWaitingWorker = nw;
            return;
          }
          postSkipWaiting(nw);
        });
      });
      if (reg.waiting && navigator.serviceWorker.controller) {
        if (!window.__elBootCompleted) window.__elPendingSkipWaitingWorker = reg.waiting;
        else postSkipWaiting(reg.waiting);
      }
    }).catch(function () {});
  }

  function bootApp() {
    var bootFailed = false;
    // Passcode lock was removed; drop any stale hash left by older versions.
    try { localStorage.removeItem(PIN_KEY); } catch (e) {}
    resetStorageGuard();
    try {
      // ---------- Boot ----------
      initPersistentStorage();
      categories = loadCategories();
      budgets = loadBudgets();
      recurringItems = loadRecurring();
      importRules = loadImportRules();
      importSettings = loadImportSettings();
      accounts = loadAccounts();
      transferPairs = loadTransferPairs();
      transferUnlinkKeys = loadTransferUnlinkKeys();
      importAccountPrefs = loadImportAccountPrefs();
      transferPatterns = loadTransferPatterns();
      refreshForecastOverridesFromStorage();
      forecastCountedOneOffs = loadForecastCountedOneOffs();
      ensureDefaultAccounts();
      ensureIncomeCategory();
      if ($countCardPayments) $countCardPayments.checked = importSettings.countCardPayments;
      entries = loadEntries();

      var ui = loadUI();
      currentTab = ui.tab || 'summary';
      if (currentTab === 'add') currentTab = 'summary';
      tabBeforeAdd = currentTab;

      (function () {
        var now = new Date();
        var v = now.getFullYear() + '-' + pad2(now.getMonth() + 1);
        if ($summaryMonth) $summaryMonth.value = v;
        if ($reportMonth) $reportMonth.value = v;
      })();

      migrate();
      showStorageGuardBootError();
      buildCategoryButtons();
      rebuildFilterDropdowns();
      renderAll();
      renderCategoryList();
      renderRecurringList();
      buildYearSelect(true);
      renderReport();
      updateSaveState();
      renderRecent();
      if ($versionLine) $versionLine.textContent = 'Version ' + APP_VERSION;
      renderDataMetaLines();
      renderBackupReminder();
      renderBankSyncStatus();
      applyViewModeChrome();
      renderHouseholdSettings();

      if ($app) $app.hidden = false;

      initScreenTitleObservers();
      wireActivityFilters();
      syncActivityRangeChips();
      updateMonthPillLabels();
      addEntryDate = localDateStamp();
      if ($addDate) $addDate.value = addEntryDate;
      updateAddDatePreview();

      switchTab(currentTab);

      if (EI && EI.hydrateUiIcons) EI.hydrateUiIcons(document);
      refreshIconObservers(document);
    } catch (err) {
      bootFailed = true;
      logBootSectionError('boot', err);
      showHomeBootError('Something went wrong while opening the app. Your saved entries and settings on this device were not changed.');
      if ($app) $app.hidden = false;
      try {
        if ($('tab-summary')) $('tab-summary').hidden = false;
      } catch (e3) {}
    } finally {
      setTimeout(dismissSplash, prefersReducedMotion() ? 80 : 400);
    }
    return !bootFailed;
  }

  try {
    bootApp();
  } catch (bootErr) {
    logBootSectionError('boot-outer', bootErr);
    showHomeBootError('Something went wrong while opening the app. Your saved entries and settings on this device were not changed.');
    try {
      if ($app) $app.hidden = false;
      if ($('tab-summary')) $('tab-summary').hidden = false;
    } catch (e2) {}
    hideSplashVisualOnly();
  }
  registerSW();
  setTimeout(function () { try { autoSyncBankOnOpen(); } catch (e) {} }, AUTO_SYNC_DELAY_MS);
  setTimeout(function () {
    try {
      Promise.resolve(uploadHouseholdMirror()).finally(function () {
        try { retryHouseholdBriefUpload(); } catch (e) {}
      });
    } catch (e) {}
  }, HOUSEHOLD_UPLOAD_DELAY_MS);
  setTimeout(function () {
    try { refreshViewerHouseholdSnapshot(false); } catch (e) {}
  }, HOUSEHOLD_UPLOAD_DELAY_MS);
  if (EI && EI.preloadIcons) {
    EI.preloadIcons(function () {
      refreshCategorySurfacesAfterIcons();
    });
  }

  window.ExpenseLoggerBackup = {
    buildBackupDocument: buildBackupDocument,
    buildFullBackupDocument: buildFullBackupDocument,
    buildBackupStorageSnapshot: buildBackupStorageSnapshot,
    validateBackupDocument: validateBackupDocument,
    applyStorageSnapshot: applyStorageSnapshot,
    applyBackupStorageReplacingAppData: applyBackupStorageReplacingAppData,
    collectExpenseLoggerKeys: collectExpenseLoggerKeys,
    summarizeBackupStorage: summarizeBackupStorage,
    formatCategorySummaryLabel: formatCategorySummaryLabel,
    pickDeviceBackupMeta: pickDeviceBackupMeta,
    commitBackupRestore: commitBackupRestore
  };

  window.ExpenseLoggerTest = {
    APP_VERSION: APP_VERSION,
    BACKUP_FORMAT: BACKUP_FORMAT,
    suggestImportAccountId: suggestImportAccountId,
    importRowMatchKey: importRowMatchKey,
    importContentKey: importContentKey,
    reapplyImportDedupe: reapplyImportDedupe,
    importReviewHasUnsavedChanges: importReviewHasUnsavedChanges,
    requestDismissImportReview: requestDismissImportReview,
    merchantMatchKey: merchantMatchKey,
    countSimilarImportRows: countSimilarImportRows,
    countSimilarImportRowsForRows: function (rows, row, catId) {
      pendingImport = { rows: rows };
      return countSimilarImportRows(row, catId);
    },
    upsertImportRule: upsertImportRule,
    extractCheckingBalanceOffer: extractCheckingBalanceOffer,
    setPendingBulkRecategorize: function (p) { pendingBulkRecategorize = p; },
    renderEntries: renderEntries,
    saveEntryEdit: saveEntryEdit,
    openEntryEditor: openEntryEditor,
    forecastOverrides: function () { return forecastOverrides; },
    setForecastOverrides: function (o) { forecastOverrides = o || {}; saveForecastOverrides(); },
    resetForecastItemOverride: resetForecastItemOverride,
    skipForecastOccurrence: skipForecastOccurrence,
    buildExistingContentCounts: buildExistingContentCounts,
    descriptionMatchKey: descriptionMatchKey,
    dayKey: dayKey,
    fmtMoney: fmtMoney,
    rowsFromTable: rowsFromTable,
    pendingImportRows: function () { return pendingImport ? pendingImport.rows : null; },
    detectImportLayout: detectImportLayout,
    autoPairTransfers: autoPairTransfers,
    unlinkTransferPair: unlinkTransferPair,
    isTransferPairBlocked: isTransferPairBlocked,
    transferPairBlockKey: transferPairBlockKey,
    entryCountsAsSpending: entryCountsAsSpending,
    entryQualifiesForTransferPair: entryQualifiesForTransferPair,
    buildActivityDisplayItems: buildActivityDisplayItems,
    computeActivitySummary: computeActivitySummary,
    getActivityRangeBounds: getActivityRangeBounds,
    backfillEntryAccount: backfillEntryAccount,
    getAccount: getAccount,
    getEntryById: getEntryById,
    getActivePairForEntry: getActivePairForEntry,
    accountShortName: accountShortName,
    ensureDefaultAccounts: ensureDefaultAccounts,
    DEFAULT_ACCOUNT_CHECKING: DEFAULT_ACCOUNT_CHECKING,
    DEFAULT_ACCOUNT_CHASE: DEFAULT_ACCOUNT_CHASE,
    parseMoneyInput: parseMoneyInput,
    excelSerialToTs: excelSerialToTs,
    normalizeBalanceAsOfDate: normalizeBalanceAsOfDate,
    openBalanceSheet: openBalanceSheet,
    saveBalanceSheet: saveBalanceSheet,
    closeBalanceSheet: closeBalanceSheet,
    getChaseAccount: getChaseAccount,
    getCardBalanceSnapshot: getCardBalanceSnapshot,
    hasCardBalanceAnchor: hasCardBalanceAnchor,
    saveChaseBalanceSheet: saveChaseBalanceSheet,
    openChaseCardSheet: openChaseCardSheet,
    closeChaseCardSheet: closeChaseCardSheet,
    openChaseBalanceSheet: openChaseBalanceSheet,
    closeChaseBalanceSheet: closeChaseBalanceSheet,
    chaseBalanceSheetDirty: chaseBalanceSheetDirty,
    getState: function () {
      return {
        entries: entries,
        accounts: accounts,
        transferPairs: transferPairs,
        transferUnlinkKeys: transferUnlinkKeys,
        importAccountPrefs: importAccountPrefs
      };
    },
    setState: function (patch) {
      if (patch.entries) entries = patch.entries;
      if (patch.accounts) accounts = patch.accounts;
      if (patch.transferPairs) transferPairs = patch.transferPairs;
      if (patch.transferUnlinkKeys) transferUnlinkKeys = patch.transferUnlinkKeys;
      if (patch.importAccountPrefs) importAccountPrefs = patch.importAccountPrefs;
    },
    persist: function () {
      saveEntries();
      saveAccounts();
      saveTransferPairs();
      saveTransferUnlinkKeys();
      saveImportAccountPrefs();
    },
    reloadFromStorage: reloadAllStateFromStorage,
    buildWrappedPayload: buildWrappedPayload,
    drawWrappedToCanvas: drawWrappedToCanvas,
    openWrappedModal: openWrappedModal,
    updateHomeRecapTeaser: updateHomeRecapTeaser,
    ExpenseForecast: FC,
    normalizeTransferPattern: normalizeTransferPattern,
    isOtherAccountTransferEntry: isOtherAccountTransferEntry,
    projectedStartingBalance: function (balance, asOfMs) {
      var checking = getCheckingAccount();
      if (!checking || !FC) return null;
      return FC.projectedStartingBalance(balance, asOfMs, entries, checking.id, transferPairs, Date.now());
    },
    runForecast: function (opts) {
      var p = buildForecastPayload(opts && opts.chartDays);
      if (!p) return { ok: false };
      return FC.runForecast(p);
    },
    openForecastScreen: openForecastScreen,
    renderForecastScreen: renderForecastScreen,
    getForecastCountedOneOffs: function () { return forecastCountedOneOffs; },
    setForecastCountedOneOffs: function (map) {
      forecastCountedOneOffs = map || {};
      saveForecastCountedOneOffs();
    },
    getTransferPatterns: function () { return transferPatterns; },
    setTransferPatterns: function (p) { transferPatterns = p; saveTransferPatterns(); },
    storageGuardStatus: function () {
      return {
        entries: storageGuard.entries,
        categories: storageGuard.categories,
        accounts: storageGuard.accounts
      };
    },
    getLocalStorageRaw: function (key) { return localStorage.getItem(key); },
    trySaveEntries: function () { return saveEntries(); },
    trySaveCategories: function () { return saveCategories(); },
    trySaveAccounts: function () { return saveAccounts(); },
    agentBriefText: function () { return agentBriefText; },
    agentBriefInput: function () { return agentBriefInputCache; },
    publishAgentBrief: publishAgentBrief,
    isViewMode: isViewMode,
    markHouseholdDirty: markHouseholdDirty,
    uploadHouseholdMirror: uploadHouseholdMirror,
    retryHouseholdBriefUpload: retryHouseholdBriefUpload,
    encryptHouseholdSnapshot: encryptHouseholdSnapshot,
    restoreFromHouseholdCopy: restoreFromHouseholdCopy,
    finishHouseholdJoin: finishHouseholdJoin,
    runHouseholdJoin: runHouseholdJoin,
    phoneHasLedgerDataForJoinReplace: phoneHasLedgerDataForJoinReplace,
    openHouseholdJoinSheet: openHouseholdJoinSheet,
    refreshViewerHouseholdSnapshot: refreshViewerHouseholdSnapshot,
    applyViewerHouseholdDocument: applyViewerHouseholdDocument,
    VIEWER_LAST_SNAP_KEY: VIEWER_LAST_SNAP_KEY,
    loadHouseholdConfig: loadHouseholdConfig,
    saveHouseholdConfig: saveHouseholdConfig,
    saveHouseholdPassphrase: saveHouseholdPassphrase,
    loadHouseholdPassphrase: loadHouseholdPassphrase,
    HOUSEHOLD_KEY: HOUSEHOLD_KEY,
    HOUSEHOLD_PASS_KEY: HOUSEHOLD_PASS_KEY,
    SYNC_KEY: SYNC_KEY,
    tryLocalStorageWrite: function (k, v) {
      try { localStorage.setItem(k, v); return true; } catch (e) { return false; }
    }
  };

  window.ExpenseLoggerHousehold = {
    uploadHouseholdMirror: uploadHouseholdMirror,
    encryptHouseholdSnapshot: encryptHouseholdSnapshot,
    decryptHouseholdSnapshot: decryptHouseholdSnapshot,
    buildBackupDocument: buildBackupDocument
  };

})();