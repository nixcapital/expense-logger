/**
 * Forecast projection unit tests (pure forecast.js).
 * Run: node scripts/forecast-test.mjs
 */
import { createRequire } from 'module';
import assert from 'assert';
import { buildForecastFixture164, FIXTURE_NOW } from './forecast-fixture-164.mjs';
import { buildForecastFixture165Income } from './forecast-fixture-165-income.mjs';

const require = createRequire(import.meta.url);
const FC = require('../forecast.js');

const MS_DAY = FC.MS_DAY;
const CHECKING = 'acct-checking';
const CHASE = 'acct-chase';

function ts(y, m, d) {
  return new Date(y, m, d, 12, 0, 0).getTime();
}

function addDays(t, n) {
  return FC.addDays(t, n);
}

function entry(id, amount, note, dayTs, extra) {
  return Object.assign({
    id: id,
    amount: amount,
    note: note,
    ts: dayTs,
    accountId: CHECKING,
    categoryId: 'bills',
    isTransfer: false
  }, extra || {});
}

console.log('forecast-test: small purchases not recurring');
var coffees = [];
for (var ci = 0; ci < 8; ci++) {
  coffees.push(entry('c' + ci, 5.5 + (ci % 3), 'Starbucks', ts(2026, 8, 5) + ci * 7 * MS_DAY, { categoryId: 'dining' }));
}
var coffeeSched = FC.detectRecurringSchedules(coffees, {
  checkingId: CHECKING, sinceMs: 0, nowMs: ts(2026, 9, 16), kind: 'outflow', transferPairs: []
});
assert.strictEqual(coffeeSched.length, 0, 'small debits stay in daily spend only');

console.log('forecast-test: two-post monthly rent (low confidence)');
var rentTwo = [
  entry('rt1', 1650, 'Maple Court Apts', ts(2026, 8, 1), {}),
  entry('rt2', 1650, 'Maple Court Apts', ts(2026, 9, 1), {})
];
var nowOct = ts(2026, 9, 16);
var rentTwoSched = FC.detectRecurringSchedules(rentTwo, {
  checkingId: CHECKING, sinceMs: 0, nowMs: nowOct, kind: 'outflow', transferPairs: []
});
assert.ok(rentTwoSched.length >= 1, 'two rent posts detected');
assert.strictEqual(rentTwoSched[0].confidence, 'low');

console.log('forecast-test: chart-window lowest');
var simWin = FC.simulateBalanceTimeline({
  nowMs: nowOct,
  startingBalance: 2000,
  entries: rentTwo,
  checkingId: CHECKING,
  transferPairs: [],
  recurringItems: [],
  chartDays: 60,
  maxLookaheadDays: 365,
  cushion: 600,
  dailySpend: 0
});
assert.ok(simWin.lowestInWindow);
assert.ok(simWin.lowestInWindow.ts <= FC.addDays(nowOct, 60));

console.log('forecast-test: monthly dom paycheck');
const paychecks = [
  entry('p1', 2140, 'ACME CORP PAYROLL', ts(2026, 7, 15), { isDeposit: true, categoryId: 'other' }),
  entry('p2', 2140, 'ACME CORP PAYROLL', ts(2026, 8, 15), { isDeposit: true, categoryId: 'other' }),
  entry('p3', 2140, 'ACME CORP PAYROLL', ts(2026, 9, 15), { isDeposit: true, categoryId: 'other' })
];
const recIn = FC.detectRecurringSchedules(paychecks, { checkingId: CHECKING, sinceMs: 0, kind: 'inflow', transferPairs: [] });
assert.ok(recIn.length >= 1, 'detect paycheck recurrence');
assert.strictEqual(recIn[0].scheduleType, 'monthly_dom');
assert.strictEqual(recIn[0].dayOfMonth, 15);

console.log('forecast-test: weekend shift for rent (Sat -> Mon)');
var rent = [
  entry('r1', 1650, 'Maple Court Apts', ts(2025, 9, 1), {}),
  entry('r2', 1650, 'Maple Court Apts', ts(2025, 10, 3), {}),
  entry('r3', 1650, 'Maple Court Apts', ts(2025, 11, 1), {}),
  entry('r4', 1650, 'Maple Court Apts', ts(2026, 0, 1), {}),
  entry('r5', 1650, 'Maple Court Apts', ts(2026, 1, 2), {})
];
var rentSched = FC.detectRecurringSchedules(rent, { checkingId: CHECKING, sinceMs: 0, kind: 'outflow', transferPairs: [] });
assert.ok(rentSched.length >= 1);
var satNominal = FC.dateMs(2025, 10, 1);
var shifted = FC.adjustToBusinessDay(satNominal, 'next');
assert.strictEqual(new Date(satNominal).getDay(), 6, 'Nov 1 2025 is Saturday');
assert.strictEqual(new Date(shifted).getDay(), 1, 'debit shifts to Monday');
assert.strictEqual(new Date(shifted).getDate(), 3);

console.log('forecast-test: biweekly anchoring');
var bi = [];
var anchor = ts(2026, 0, 9);
for (var i = 0; i < 6; i++) {
  bi.push(entry('b' + i, 200, 'Transfer to savings', anchor + i * 14 * MS_DAY, { isTransfer: true, transferKind: 'other' }));
}
var biSched = FC.detectRecurringSchedules(bi, { checkingId: CHECKING, sinceMs: 0, kind: 'transfer-other', transferPairs: [] });
assert.ok(biSched.length >= 1);
assert.strictEqual(biSched[0].scheduleType, 'biweekly');
var nextBi = FC.expandSchedule(biSched[0], bi[bi.length - 1].ts, ts(2026, 5, 1));
assert.ok(nextBi.length >= 1);
assert.strictEqual(nextBi[0].ts, addDays(bi[5].ts, 14));

console.log('forecast-test: semimonthly');
var semi = [];
[ts(2026, 0, 1), ts(2026, 0, 15), ts(2026, 1, 2), ts(2026, 1, 15), ts(2026, 2, 2), ts(2026, 2, 16)].forEach(function (t, idx) {
  semi.push(entry('s' + idx, 500, 'Split pay', t, { isDeposit: true, categoryId: 'other' }));
});
var semiSched = FC.detectRecurringSchedules(semi, { checkingId: CHECKING, sinceMs: 0, kind: 'inflow', transferPairs: [] });
assert.ok(semiSched.some(function (s) { return s.scheduleType === 'semimonthly'; }), 'semimonthly detected');

console.log('forecast-test: Chase payment day of month');
var paired = [
  { id: 'pair1', entryIds: ['b1', 'c1'], unlinked: false },
  { id: 'pair2', entryIds: ['b2', 'c2'], unlinked: false }
];
var cardEntries = [
  entry('b1', 1500, 'CHASE CARD PAYMENT', ts(2026, 6, 8), { isTransfer: true }),
  { id: 'c1', amount: 1500, note: 'Payment Thank You', ts: ts(2026, 6, 7), accountId: CHASE, isTransfer: true, categoryId: 'other' },
  entry('b2', 1566.75, 'CHASE CARD PAYMENT', ts(2026, 7, 8), { isTransfer: true }),
  { id: 'c2', amount: 1566.75, note: 'Payment Thank You', ts: ts(2026, 7, 7), accountId: CHASE, isTransfer: true, categoryId: 'other' }
];
var chaseSched = FC.detectCardPaymentSchedule(cardEntries, paired, CHECKING);
assert.ok(chaseSched);
assert.strictEqual(chaseSched.dayOfMonth, 8);
assert.ok(chaseSched.amount > 0);

console.log('forecast-test: holiday shift (Jul 4 observed)');
var july4Nominal = FC.dateMs(2026, 6, 4);
var adjusted = FC.adjustToBusinessDay(july4Nominal, 'next');
assert.ok(FC.isBankHoliday(july4Nominal) || new Date(july4Nominal).getDay() === 6 || new Date(july4Nominal).getDay() === 0);
assert.ok(FC.isBusinessDay(adjusted));

console.log('forecast-test: forecast overrides');
var now = ts(2026, 9, 16);
var runout = FC.runForecast({
  nowMs: now,
  checkingId: CHECKING,
  balance: 5000,
  balanceAsOfMs: now,
  cushion: 600,
  entries: rent.concat(paychecks),
  recurringItems: [],
  transferPairs: [],
  chartDays: 60,
  maxLookaheadDays: 120,
  dailySpend: 0,
  overrides: {}
});
assert.ok(runout.ok);

console.log('forecast-test: other-account transfer delta');
var xferOut = entry('x1', 200, 'Transfer to savings', ts(2026, 9, 1), { isTransfer: true, transferKind: 'other' });
assert.strictEqual(FC.entryCheckingDelta(xferOut, CHECKING, {}), -200);

console.log('forecast-test: checking cash math by entry sign (not pair status)');
var discoverUnpaired = entry('disc1', 412.5, 'DISCOVER E-PAYMENT', ts(2026, 9, 10), { isTransfer: true, categoryId: 'transfer' });
assert.strictEqual(FC.entryCheckingDelta(discoverUnpaired, CHECKING, {}), -412.5, 'unpaired card autopay debit moves checking');
var asOfDiscover = FC.startOfDay(ts(2026, 9, 1));
var rolledDiscover = FC.projectedStartingBalance(
  5000,
  asOfDiscover,
  [discoverUnpaired],
  CHECKING,
  [],
  FC.startOfDay(ts(2026, 9, 16))
);
assert.strictEqual(rolledDiscover, 5000 - 412.5, 'unpaired discover reduces rolled-forward balance');

var chasePayChecking = entry('chpay-b', 800, 'CHASE CREDIT CRD AUTOPAY', ts(2026, 9, 8), { isTransfer: true, categoryId: 'transfer' });
var chasePayCard = {
  id: 'chpay-c',
  amount: 800,
  note: 'Payment Thank You',
  ts: ts(2026, 9, 7),
  accountId: CHASE,
  categoryId: 'transfer',
  isTransfer: true,
  isDeposit: true
};
var chasePairs = [{ id: 'pair-ch', entryIds: ['chpay-b', 'chpay-c'], unlinked: false }];
var chasePairedMap = { 'chpay-b': true, 'chpay-c': true };
assert.strictEqual(FC.entryCheckingDelta(chasePayChecking, CHECKING, chasePairedMap), -800);
assert.strictEqual(FC.entryCheckingDelta(chasePayCard, CHECKING, chasePairedMap), 0, 'card leg does not move checking');
var rolledChase = FC.projectedStartingBalance(
  5000,
  asOfDiscover,
  [chasePayChecking, chasePayCard],
  CHECKING,
  chasePairs,
  FC.startOfDay(ts(2026, 9, 16))
);
assert.strictEqual(rolledChase, 4200, 'paired chase payment deducted once from checking');

var chasePurchase = {
  id: 'ch-pur',
  amount: 120,
  note: 'AMAZON',
  ts: ts(2026, 9, 5),
  accountId: CHASE,
  categoryId: 'shopping',
  isTransfer: false
};
assert.strictEqual(FC.entryCheckingDelta(chasePurchase, CHECKING, {}), 0, 'card purchase has no checking effect');

var xferInChecking = entry('xfer-in-b', 350, 'Transfer from savings', ts(2026, 9, 4), {
  isTransfer: true,
  isDeposit: true,
  categoryId: 'transfer'
});
var xferInOther = {
  id: 'xfer-in-o',
  amount: 350,
  note: 'Transfer to checking',
  ts: ts(2026, 9, 4),
  accountId: 'acct-savings',
  isTransfer: true,
  transferKind: 'other',
  categoryId: 'transfer'
};
var xferInPairs = [{ id: 'pair-in', entryIds: ['xfer-in-b', 'xfer-in-o'], unlinked: false }];
assert.strictEqual(
  FC.entryCheckingDelta(xferInChecking, CHECKING, { 'xfer-in-b': true, 'xfer-in-o': true }),
  350,
  'paired deposit into checking adds'
);

console.log('forecast-test: override targets tapped occurrence');
var nowFix = ts(2026, 9, 16);
var itemKey = 'dukeenergy';
var oct22 = ts(2026, 9, 22);
var oct25 = ts(2026, 9, 25);
var nov22 = ts(2026, 10, 22);
var baseEvents = [
  { ts: oct22, amount: 142.4, itemKey: itemKey, kind: 'outflow', label: 'Duke Energy' },
  { ts: nov22, amount: 142.4, itemKey: itemKey, kind: 'outflow', label: 'Duke Energy' }
];
var overridden = FC.applyForecastOverrides(baseEvents, {
  dukeenergy: { amount: 142.4, nextTs: oct25, applyFromTs: oct22, kind: 'outflow' }
}, nowFix);
assert.ok(overridden.some(function (e) { return e.itemKey === itemKey && e.ts === FC.startOfDay(oct25); }));
assert.ok(!overridden.some(function (e) { return e.itemKey === itemKey && e.ts === FC.startOfDay(oct22); }));
assert.ok(overridden.some(function (e) { return e.itemKey === itemKey && e.ts === nov22; }));

console.log('forecast-test: stale override does not hit next occurrence');
var afterOct18 = ts(2026, 9, 18);
var rentKey = 'maplecourt';
var oct15 = ts(2026, 9, 15);
var oct17 = ts(2026, 9, 17);
var nov15 = ts(2026, 10, 15);
var novOnly = [
  { ts: nov15, amount: 1650, itemKey: rentKey, kind: 'outflow', label: 'Maple Court Apts' }
];
var staleOverride = {
  maplecourt: { amount: 1650, nextTs: oct17, applyFromTs: oct15, kind: 'outflow' }
};
var afterStale = FC.applyForecastOverrides(novOnly, staleOverride, afterOct18);
assert.ok(
  afterStale.some(function (e) {
    return e.itemKey === rentKey && FC.startOfDay(e.ts) === FC.startOfDay(nov15);
  }),
  'November rent stays on schedule'
);
assert.ok(
  !afterStale.some(function (e) { return e.itemKey === rentKey && e.ts === FC.startOfDay(oct17); }),
  'stale override must not move a later month into the past'
);
var pruned = FC.pruneForecastOverrides(staleOverride, afterOct18);
assert.strictEqual(Object.keys(pruned).length, 0, 'expired override pruned');

console.log('forecast-test: money lasts until last solvent EOD');
var eodSim = FC.simulateBalanceTimeline({
  nowMs: nowFix,
  startingBalance: 50,
  entries: [],
  checkingId: CHECKING,
  transferPairs: [],
  recurringItems: [],
  chartDays: 30,
  maxLookaheadDays: 30,
  cushion: 600,
  dailySpend: 20
});
assert.ok(eodSim.lastsUntil != null);
assert.strictEqual(eodSim.lastsUntil, FC.addDays(nowFix, 2));
var brokePoint = eodSim.points.filter(function (p) { return p.ts === FC.addDays(nowFix, 3); })[0];
assert.ok(brokePoint && brokePoint.balance < 0);

console.log('forecast-test: upcoming row matches chart EOD on bill day');
var billEntries = [
  entry('b1', 1650, 'Maple Court Apts', ts(2026, 8, 1), {}),
  entry('b2', 1650, 'Maple Court Apts', ts(2026, 9, 1), {})
];
var billSim = FC.simulateBalanceTimeline({
  nowMs: nowFix,
  startingBalance: 2000,
  entries: billEntries,
  checkingId: CHECKING,
  transferPairs: [],
  recurringItems: [],
  chartDays: 90,
  maxLookaheadDays: 90,
  cushion: 600,
  dailySpend: 18
});
var rentRow = billSim.upcoming.filter(function (u) { return /maple/i.test(u.label); })[0];
assert.ok(rentRow, 'scheduled rent row exists');
var chartBal = billSim.points.filter(function (p) { return p.ts === rentRow.ts; })[0];
assert.ok(chartBal, 'chart point on rent day exists');
assert.strictEqual(rentRow.balanceAfter, chartBal.balance);

console.log('forecast-test: y-axis hides tick near $600 cushion');
var yScaleCush = FC.computeForecastChartYScale(200, 2400, { cushion: 600 });
var axisPlan = FC.planForecastChartYAxisLabels({
  minBal: yScaleCush.minBal,
  maxBal: yScaleCush.maxBal,
  step: yScaleCush.step,
  cushion: 600,
  cushionNear: yScaleCush.cushionNear,
  crossesZero: yScaleCush.crossesZero,
  padT: 12,
  innerH: 162,
  baselineNudge: 4
});
assert.strictEqual(FC.yAxisLabelsCollide(axisPlan), false);
assert.ok(axisPlan.labels.length <= 6, 'at most 6 y labels with cushion');
assert.ok(axisPlan.labels.some(function (l) { return l.isCushion && l.bal === 600; }));

console.log('forecast-test: y-axis plan across chart windows');
[30, 60, 90].forEach(function (days) {
  var simW = FC.simulateBalanceTimeline({
    nowMs: nowFix,
    startingBalance: 2382.42,
    entries: billEntries,
    checkingId: CHECKING,
    transferPairs: [],
    recurringItems: [],
    chartDays: days,
    maxLookaheadDays: 365,
    cushion: 600,
    dailySpend: 18
  });
  var pts = simW.points.filter(function (p) { return p.ts <= FC.addDays(nowFix, days); });
  var dMin = pts[0].balance;
  var dMax = pts[0].balance;
  pts.forEach(function (p) {
    if (p.balance < dMin) dMin = p.balance;
    if (p.balance > dMax) dMax = p.balance;
  });
  var spanW = Math.max(80, dMax - dMin);
  var near = 600 >= dMin - spanW * 0.25 && 600 <= dMax + spanW * 0.2;
  if (near) {
    var scaleW = FC.computeForecastChartYScale(dMin, dMax, { cushion: 600 });
    var planW = FC.planForecastChartYAxisLabels({
      minBal: scaleW.minBal,
      maxBal: scaleW.maxBal,
      step: scaleW.step,
      cushion: 600,
      cushionNear: scaleW.cushionNear,
      crossesZero: scaleW.crossesZero,
      padT: 12,
      innerH: 162
    });
    assert.strictEqual(FC.yAxisLabelsCollide(planW), false, 'window ' + days + 'd');
    assert.ok(planW.labels.length <= 6, 'label count window ' + days + 'd');
  }
});

console.log('forecast-test: y-axis large ranges crossing zero');
[
  { min: -10000, max: 9000, label: '9k-to--10k' },
  { min: -34000, max: 3500, label: '3.5k-to--34k' }
].forEach(function (case_) {
  var sc = FC.computeForecastChartYScale(case_.min, case_.max, { cushion: 600 });
  var planL = FC.planForecastChartYAxisLabels({
    minBal: sc.minBal,
    maxBal: sc.maxBal,
    step: sc.step,
    cushion: 600,
    cushionNear: sc.cushionNear,
    crossesZero: sc.crossesZero,
    padT: 12,
    innerH: 162
  });
  assert.ok(planL.labels.length <= 6, case_.label + ' label count');
  assert.strictEqual(FC.yAxisLabelsCollide(planL), false, case_.label + ' collisions');
  assert.ok(planL.labels.some(function (l) { return l.bal === 0; }), case_.label + ' includes zero');
});

console.log('forecast-test: projected balance ignores future-dated entries');
var nowProj = FC.startOfDay(FC.dateMs(2026, 9, 16));
var futureXfer = entry('fut-xfer', 612.9, 'CHASE CREDIT CRD AUTOPAY', FC.dateMs(2026, 10, 10), {
  accountId: CHECKING,
  isTransfer: true,
  isDeposit: false
});
var projEntries = billEntries.concat([futureXfer]);
var projected = FC.projectedStartingBalance(
  1234.56,
  nowProj,
  projEntries,
  CHECKING,
  [],
  nowProj
);
assert.strictEqual(projected, 1234.56, 'future ledger rows must not reduce today balance');

console.log('forecast-test: invalid / iOS-style date inputs');
var badForecast = FC.runForecast({
  nowMs: Date.now(),
  checkingId: CHECKING,
  balance: 1200,
  balanceAsOfMs: Date.now(),
  entries: [
    entry('bad1', 10, 'note', '2026-10-16 09:15', { accountId: CHECKING }),
    entry('bad2', 5, 'note', NaN, { accountId: CHECKING }),
    { id: 'bad3', amount: 3, accountId: CHECKING, categoryId: 'other', note: 'no ts' }
  ],
  transferPairs: [],
  chartDays: 60,
  cushion: 600
});
assert.ok(badForecast && typeof badForecast.ok === 'boolean', 'invalid ts must not throw');
assert.ok(!FC.isBankHoliday(NaN), 'NaN ts is not a bank holiday');

console.log('forecast-test: 1.6.4 owner-shaped fake fixture');
const fx = buildForecastFixture164();
const fxRun = FC.runForecast({
  nowMs: fx.nowMs,
  checkingId: fx.checkingId,
  chaseId: fx.chaseId,
  balance: fx.balance,
  balanceAsOfMs: fx.nowMs,
  entries: fx.entries,
  transferPairs: fx.transferPairs,
  chartDays: 30,
  maxLookaheadDays: 365,
  cushion: 600
});
assert.ok(fxRun.ok, 'fixture forecast ok');
assert.ok(fxRun.dailySpend < 20, 'daily spend ~small, got ' + fxRun.dailySpend);
assert.strictEqual(fxRun.noIncomeDetected, true, 'no income flag');

function schedAmt(labelRe) {
  const s = (fxRun.schedules || []).find((x) => labelRe.test(x.label));
  return s;
}
function nextOccurrence(sched) {
  return FC.expandSchedule(sched, FIXTURE_NOW, FC.addDays(FIXTURE_NOW, 120))[0];
}

const mort = schedAmt(/MORTGAGE/i);
assert.ok(mort && mort.amount === 1117, 'mortgage latest amount');
const mortNext = nextOccurrence(mort);
assert.ok(mortNext && mortNext.amount === 1117);
assert.ok(new Date(mortNext.ts).getDate() <= 3, 'mortgage near 1st with weekend shift');

assert.ok(schedAmt(/TOYOTA/i).amount === 385);
assert.ok(schedAmt(/TUITION/i).amount === 450);
assert.ok(schedAmt(/NELNET/i).amount === 220);
assert.ok(schedAmt(/STATE FARM/i).scheduleType === 'semiannual');
assert.ok(schedAmt(/VERIZON/i).amount === 166);
assert.ok(!schedAmt(/PLANET FITNESS/i), 'stale gym not projected');
const discover = schedAmt(/DISCOVER/i);
assert.ok(discover, 'discover e-payment projected');
assert.strictEqual(discover.kind, 'card-payment', 'discover is card payment not bill');

const chase = schedAmt(/Chase card/i);
assert.ok(chase && chase.amount >= 3500);

const fxSim = FC.simulateBalanceTimeline({
  nowMs: fx.nowMs,
  startingBalance: fxRun.startingBalance,
  entries: fx.entries,
  checkingId: fx.checkingId,
  chaseId: fx.chaseId,
  transferPairs: fx.transferPairs,
  chartDays: 30,
  cushion: 600
});
assert.ok(fxSim.lowestInWindow.balance > -25000 && fxSim.lowestInWindow.balance < 5000, '30d low sane');

console.log('forecast-test: fixture with biweekly paychecks stays positive');
const fxPay = buildForecastFixture164({ withIncome: true, balance: 12000 });
const payRun = FC.runForecast({
  nowMs: fxPay.nowMs,
  checkingId: fxPay.checkingId,
  chaseId: fxPay.chaseId,
  balance: fxPay.balance,
  balanceAsOfMs: fxPay.nowMs,
  entries: fxPay.entries,
  transferPairs: fxPay.transferPairs,
  chartDays: 60,
  cushion: 600
});
assert.strictEqual(payRun.noIncomeDetected, false);
const paySim = FC.simulateBalanceTimeline({
  nowMs: fxPay.nowMs,
  startingBalance: payRun.startingBalance,
  entries: fxPay.entries,
  checkingId: fxPay.checkingId,
  chaseId: fxPay.chaseId,
  transferPairs: fxPay.transferPairs,
  chartDays: 60,
  cushion: 600
});
assert.ok(paySim.lowestInWindow.balance >= 0, 'with paychecks 60d window stays positive');

console.log('forecast-test: window breakdown totals');
const brFx = FC.computeWindowBreakdown({
  nowMs: fx.nowMs,
  windowDays: 30,
  startingBalance: fxRun.startingBalance,
  points: fxSim.points,
  entries: fx.entries,
  checkingId: fx.checkingId,
  chaseId: fx.chaseId,
  transferPairs: fx.transferPairs,
  maxLookaheadDays: 365
});
assert.ok(brFx.ok, 'breakdown ok');
assert.strictEqual(brFx.totalOut, brFx.bills + brFx.cardPayments + brFx.everyday);
assert.strictEqual(brFx.net, Math.round((brFx.income - brFx.totalOut) * 100) / 100);

console.log('forecast-test: cause line after lasts-until');
const headlineFx = FC.buildForecastHeadline({
  nowMs: fx.nowMs,
  windowDays: 30,
  cushion: 600,
  sim: fxSim
});
if (fxSim.lastsUntil && !fxSim.neverRunsOut) {
  assert.ok(headlineFx.cause, 'cause event when runout in window');
  assert.ok(headlineFx.cause.ts > fxSim.lastsUntil);
}

console.log('forecast-test: moved-from on weekend-shifted card payment');
assert.ok(chase);
const chaseOcc = FC.expandSchedule(chase, fx.nowMs, FC.addDays(fx.nowMs, 45), fx.entries, fx.checkingId);
const shiftedOcc = chaseOcc.find(function (ev) { return ev.nominalTs && ev.nominalTs !== ev.ts; });
assert.ok(shiftedOcc, 'at least one shifted occurrence exposes nominalTs');

console.log('forecast-test: counted one-off repeats in schedule');
const oneOff = FC.detectPossibleOneOffs(fx.entries, fxRun.schedules, fx.checkingId, fx.nowMs, { minAmount: 200 });
assert.ok(oneOff.length >= 1, 'home depot one-off candidate');
const withOneOff = FC.buildScheduledEvents({
  nowMs: fx.nowMs,
  checkingId: fx.checkingId,
  entries: fx.entries,
  transferPairs: fx.transferPairs,
  maxLookaheadDays: 60,
  countedOneOffs: [{
    oneOffKey: oneOff[0].oneOffKey,
    label: oneOff[0].label,
    amount: oneOff[0].amount,
    dayOfMonth: oneOff[0].dayOfMonth,
    lastTs: oneOff[0].ts
  }]
});
assert.ok(withOneOff.events.some(function (e) {
  return e.itemKey && e.itemKey.indexOf('oneoff|') === 0;
}), 'counted one-off generates forecast events');

console.log('forecast-test: bills row matches window (count, names, total)');
const brWin = FC.computeWindowBreakdown({
  nowMs: fx.nowMs,
  windowDays: 30,
  startingBalance: fxRun.startingBalance,
  points: fxSim.points,
  entries: fx.entries,
  checkingId: fx.checkingId,
  chaseId: fx.chaseId,
  transferPairs: fx.transferPairs,
  maxLookaheadDays: 365
});
const billSum = (brWin.details.billItems || []).reduce(function (s, b) { return s + b.amount; }, 0);
assert.strictEqual(Math.round(billSum * 100) / 100, brWin.bills);
assert.strictEqual(brWin.details.billCount, brWin.details.billItems.length);
assert.ok(!brWin.details.billItems.some(function (b) { return /DISCOVER/i.test(b.label); }), 'discover not in bills bucket');

console.log('forecast-test: toyota next date in November after Oct 16');
const toyota = schedAmt(/TOYOTA/i);
const toyNext = FC.nextProjectedOccurrence(toyota, FIXTURE_NOW, fx.entries, fx.checkingId, FC.addDays(FIXTURE_NOW, 120));
assert.ok(toyNext, 'toyota next occurrence');
assert.strictEqual(new Date(toyNext.ts).getMonth(), 10, 'next toyota in November');

console.log('forecast-test: semiannual insurance next date after Oct payment');
const insSched = schedAmt(/STATE FARM/i);
const insNext = FC.nextProjectedOccurrence(insSched, FIXTURE_NOW, fx.entries, fx.checkingId, FC.addDays(FIXTURE_NOW, 450));
assert.ok(insNext, 'insurance next occurrence within horizon');
assert.strictEqual(new Date(insNext.ts).getMonth(), 3, 'next insurance in April after Oct charge');

console.log('forecast-test: income paycheck count matches 30d window');
const fxPayBr = buildForecastFixture164({ withIncome: true, balance: 12000 });
const payBr = FC.computeWindowBreakdown({
  nowMs: fxPayBr.nowMs,
  windowDays: 30,
  startingBalance: 12000,
  entries: fxPayBr.entries,
  checkingId: fxPayBr.checkingId,
  transferPairs: fxPayBr.transferPairs,
  maxLookaheadDays: 365
});
assert.strictEqual(payBr.income, payBr.details.incomeCount * payBr.details.incomeEach);
assert.strictEqual(payBr.details.incomeCount, 2, 'two projected paychecks in 30d window from Oct 16');

console.log('forecast-test: positive all-window headline with peek past chart');
const fxInc = buildForecastFixture164({ withIncome: true, balance: 25000 });
const simInc = FC.simulateBalanceTimeline({
  nowMs: fxInc.nowMs,
  startingBalance: 25000,
  entries: fxInc.entries,
  checkingId: fxInc.checkingId,
  chaseId: CHASE,
  transferPairs: fxInc.transferPairs,
  chartDays: 90,
  maxLookaheadDays: 365,
  cushion: 600
});
const headInc = FC.buildForecastHeadline({
  nowMs: fxInc.nowMs,
  windowDays: 90,
  cushion: 600,
  sim: simInc
});
assert.ok(simInc.peekPastWindow, 'large bill peek exists past 90d window');
assert.ok(headInc.positiveAllWindow, 'stays positive through 90d even with peek row');

console.log('forecast-test: screenshot income fixture projects payroll in 90d window');
const fx165 = buildForecastFixture165Income();
const br165 = FC.computeWindowBreakdown({
  nowMs: fx165.nowMs,
  windowDays: 90,
  startingBalance: fx165.balance,
  entries: fx165.entries,
  checkingId: fx165.checkingId,
  chaseId: CHASE,
  transferPairs: fx165.transferPairs,
  maxLookaheadDays: 365
});
assert.ok(br165.income > 0, '165 income fixture has in-window payroll');
assert.ok(br165.details.incomeCount >= 1, 'at least one paycheck in 90d');
assert.strictEqual(br165.income, br165.details.incomeCount * br165.details.incomeEach);

console.log('forecast-test: manual recurring skips month when ledger row exists (no accountId)');
const nowOct20 = ts(2026, 9, 20);
const recGymId = 'rec-gym-196';
const recOtherId = 'rec-other-196';
const entries196 = [
  { id: 'gym-oct', amount: 50, note: 'Gym', ts: ts(2026, 9, 10), recurringId: recGymId }
];
const recurring196 = [
  { id: recGymId, amount: 50, dayOfMonth: 15, note: 'Gym', categoryId: 'bills' },
  { id: recOtherId, amount: 30, dayOfMonth: 25, note: 'Streaming', categoryId: 'fun' }
];
const proj196 = FC.projectedStartingBalance(1000, ts(2026, 9, 1), entries196, CHECKING, [], nowOct20);
assert.strictEqual(proj196, 1000, 'ledger row without accountId does not move checking');
const built196 = FC.buildScheduledEvents({
  nowMs: nowOct20,
  checkingId: CHECKING,
  entries: entries196,
  transferPairs: [],
  recurringItems: recurring196,
  maxLookaheadDays: 60,
  dailySpend: 0
});
function eventInMonth(ev, y, mo) {
  const d = new Date(ev.ts);
  return d.getFullYear() === y && d.getMonth() === mo;
}
const octGym = built196.events.filter(function (e) {
  return e.itemKey === 'recurring-' + recGymId && eventInMonth(e, 2026, 9);
});
assert.strictEqual(octGym.length, 0, 'no second gym outflow in October');
const novGym = built196.events.filter(function (e) {
  return e.itemKey === 'recurring-' + recGymId && eventInMonth(e, 2026, 10);
});
assert.strictEqual(novGym.length, 1, 'November still has gym');
assert.strictEqual(novGym[0].amount, 50);
const octOther = built196.events.filter(function (e) {
  return e.itemKey === 'recurring-' + recOtherId && eventInMonth(e, 2026, 9);
});
assert.ok(octOther.length >= 1, 'second recurring without ledger row still in October');

console.log('forecast-test: the lowest point only looks ahead');
{
  const sim = FC.simulateBalanceTimeline({
    nowMs: ts(2026, 9, 16), startingBalance: 3000, checkingId: CHECKING, transferPairs: [], recurringItems: [], dailySpend: 0, chartDays: 30,
    entries: [{ id: 'pay', amount: 2300, categoryId: 'income', note: 'PAY', ts: ts(2026, 9, 16), isDeposit: true, accountId: CHECKING }]
  });
  assert.ok(sim.points.some((p) => p.balance === 700), 'the chart still shows the days before payday');
  assert.strictEqual(sim.lowestInWindow.balance, 3000);
  assert.strictEqual(sim.lowestInWindow.ts, sim.points.find((p) => p.today).ts);
}

console.log('forecast-test: a recurring item is counted once (#162)');
{
  const monthly = (note, amount, extra) => [3, 4, 5, 6, 7, 8, 9].map((m) => Object.assign(
    { id: note + m, amount, categoryId: 'bills', note, ts: ts(2026, m, 1), accountId: CHECKING }, extra));
  const build = (entries, items) => FC.buildScheduledEvents({
    nowMs: ts(2026, 9, 16), checkingId: CHECKING, entries, transferPairs: [], recurringItems: items, maxLookaheadDays: 31
  });
  const nov = (r) => r.events.filter((e) => !e.daily).map((e) => [e.itemKey, e.amount]);
  const rent = { id: 'rent', amount: 1200, categoryId: 'bills', dayOfMonth: 1, note: 'Rent' };
  const own = monthly('Rent', 1200, { recurringId: 'rent' });

  let r = build(own, [rent]);
  assert.deepStrictEqual(nov(r), [['recurring-rent', 1200]], 'its own rows are not a second bill');
  assert.strictEqual(r.dailySpend, 0, 'nor typical spending');
  r = build(own, [Object.assign({ paused: true }, rent)]);
  assert.deepStrictEqual(nov(r), [], 'a paused item stays out');
  assert.strictEqual(r.dailySpend, 0);

  for (const note of ['RENT', 'ACH DEBIT RENT PAYMENT']) {
    r = build(monthly(note, 1200), [rent, { id: 'gym', amount: 50, categoryId: 'bills', dayOfMonth: 5, note: 'Gym' }]);
    assert.deepStrictEqual(nov(r).map((x) => x[1]).sort(), [1200, 50], note + ': one rent, and the gym still counts');
  }
  r = build(monthly('RENT', 700), [rent]);
  assert.deepStrictEqual(nov(r).map((x) => x[1]).sort(), [1200, 700], 'a different amount is a different bill');

  const gym = { id: 'gym', amount: 50, categoryId: 'bills', dayOfMonth: 20, note: 'Gym' };
  const paid = (note, amount) => nov(build([{ id: 'x', amount, note, categoryId: 'groceries', ts: ts(2026, 9, 14), accountId: CHECKING }], [gym]))
    .filter((x) => x[0] === 'recurring-gym').length === 0;
  assert.strictEqual(paid('Kroger', 48), false, 'groceries near the amount do not pay the gym');
  assert.strictEqual(paid('City Gym', 48), false, 'a 3-letter name has to match exactly');
  assert.strictEqual(paid('GYM', 52), true, 'same name, close amount');
  assert.strictEqual(paid('PLANET FIT', 50), true, 'exact amount');
}

console.log('forecast-test: paused recurring item projects nothing (#96)');
const recPaused = [
  { id: 'rec-paused', amount: 55, dayOfMonth: 2, note: 'Gym', categoryId: 'bills', paused: true },
  { id: 'rec-active', amount: 55, dayOfMonth: 2, note: 'Gym', categoryId: 'bills' }
];
const builtPaused = FC.buildScheduledEvents({
  nowMs: nowOct20,
  checkingId: CHECKING,
  entries: [],
  transferPairs: [],
  recurringItems: recPaused,
  maxLookaheadDays: 60,
  dailySpend: 0
});
assert.strictEqual(builtPaused.events.filter(function (e) { return e.itemKey === 'recurring-rec-paused'; }).length, 0, 'paused item has no events');
const activeEvs = builtPaused.events.filter(function (e) { return e.itemKey === 'recurring-rec-active' && eventInMonth(e, 2026, 10); });
assert.strictEqual(activeEvs.length, 1, 'active item projects one November event');
assert.strictEqual(activeEvs[0].amount, 55);

console.log('forecast-test: today\'s entries count once (#100, 16)');
const runToday = (balance, list) => FC.runForecast({
  nowMs: nowOct, checkingId: CHECKING, balance: balance, balanceAsOfMs: ts(2026, 9, 15),
  entries: list, transferPairs: [], recurringItems: [], dailySpend: 0, chartDays: 30
});
const spentToday = runToday(1000, [entry('today1', 200, 'Fake Shop', nowOct, {})]);
assert.strictEqual(spentToday.startingBalance, 800);
assert.strictEqual(spentToday.points.find(function (p) { return p.today; }).balance, 800, 'the chart starts at the same balance');
assert.strictEqual(spentToday.lowest.balance, 800);
assert.strictEqual(spentToday.points.filter(function (p) { return p.ts === FC.startOfDay(ts(2026, 9, 15)); })[0].balance, 1000, 'yesterday is before today\'s entry');

console.log('forecast-test: a negative start is zero runway (#100, 17)');
const below = runToday(-50, []);
assert.strictEqual(below.alreadyBelowZero, true);
assert.strictEqual(below.neverRunsOut, false);
assert.strictEqual(below.daysAway, 0);
assert.strictEqual(runToday(0, []).alreadyBelowZero, false, 'zero is not below zero');
assert.strictEqual(runToday(0, []).neverRunsOut, true);

console.log('forecast-test: one Chase payment per month (#100, 21)');
const autopay = [7, 8, 9].map(function (m) {
  return entry('auto' + m, 400, 'CHASE CREDIT CRD AUTOPAY', ts(2026, m, 5), { isTransfer: true });
});
const cardSpend = [entry('cs1', 250, 'Fake Store', ts(2026, 9, 8), { accountId: CHASE })];
const cardEvents = (list, extra) => FC.buildScheduledEvents(Object.assign({
  nowMs: nowOct, checkingId: CHECKING, chaseId: CHASE, entries: list, transferPairs: [],
  recurringItems: [], maxLookaheadDays: 40, dailySpend: 0
}, extra || {})).events.filter(function (e) { return e.kind === 'card-payment'; });
const detected = cardEvents(autopay.concat(cardSpend));
assert.deepStrictEqual(detected.map(function (e) { return e.amount; }), [400], 'detected autopay only, no estimate on top');
assert.deepStrictEqual(cardEvents(cardSpend).map(function (e) { return e.amount; }), [250], 'nothing detected: the estimate is used');
const stated = cardEvents(autopay.concat(cardSpend), { cardStatement: { amount: 512.34, dueTs: new Date(2026, 10, 5).getTime() } });
assert.deepStrictEqual(stated.map(function (e) { return e.amount; }), [512.34], 'an entered statement wins');

console.log('PASS');
