import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const clientPath = path.resolve(__dirname, '../client.js');

function loadPluginFactory() {
  let loaded = null;
  globalThis.window = {
    __ModuleLoader__: {
      load(entry) {
        loaded = entry;
      },
    },
  };
  const source = fs.readFileSync(clientPath, 'utf8');
  // Execute the module loader registration in-process with a stubbed React require.
  const fn = new Function(source);
  fn();
  assert.ok(loaded, 'client.js should register via window.__ModuleLoader__.load');
  const stubReact = {
    createElement: () => null,
    useCallback: fn => fn,
    useEffect: () => {},
    useMemo: fn => fn(),
    useRef: v => ({ current: v }),
    useState: v => [typeof v === 'function' ? v() : v, () => {}],
  };
  return loaded.factory(id => {
    if (id === 'react') return stubReact;
    throw new Error(`Unexpected require: ${id}`);
  });
}

const plugin = loadPluginFactory();
const {
  createMemoBuffer,
  guardUnsavedMemo,
  parseNonNegativeNumber,
  evaluateExpression,
  formatDisplayNumber,
  smartParenToken,
  calcLitigationFees,
  calcArbitrationFees,
  diffDays,
  calcInterest,
  calcSegmentedLprInterest,
} = plugin.__test__;

test('memo keeps a failed draft and can retry without reporting a false save', async () => {
  let value = 'saved';
  let canWrite = false;
  const store = {
    getItem: () => value,
    setItem: (_key, text) => {
      if (!canWrite) throw new Error('quota');
      value = text;
    },
  };
  const memo = createMemoBuffer(() => store, 'fixture');
  memo.refresh();
  memo.edit('unsaved');
  assert.equal(await memo.save(), false);
  assert.equal(value, 'saved');
  assert.equal(memo.snapshot().text, 'unsaved');
  assert.match(memo.snapshot().status, /保存失败/);
  canWrite = true;
  assert.equal(await memo.save(), true);
  assert.equal(value, 'unsaved');
});

test('memo stops old writes when another window changes storage, even before its event arrives', async () => {
  let value = 'base';
  const store = { getItem: () => value, setItem: (_key, text) => { value = text; } };
  const tab = createMemoBuffer(() => store, 'fixture');
  tab.refresh();
  tab.edit('draft A');
  value = 'saved B';
  assert.equal(await tab.save(), false);
  assert.equal(tab.snapshot().text, 'draft A');
  assert.equal(tab.snapshot().conflict, 'saved B');
  tab.refresh();
  assert.equal(await tab.save(), false);
  assert.equal(value, 'saved B');
  value = 'saved C';
  assert.equal(await tab.save(true), false);
  assert.equal(tab.snapshot().conflict, 'saved C');
  assert.equal(tab.useOtherDraft(), 'draft A');
  assert.equal(tab.snapshot().text, 'saved C');
  assert.equal(await tab.save(), true);
  assert.equal(value, 'saved C');
});

test('memo serializes concurrent tab saves and restoring a draft never auto-overwrites the chosen saved version', async () => {
  let value = 'base';
  const store = { getItem: () => value, setItem: (_key, text) => { value = text; } };
  let lock = Promise.resolve();
  const serialize = task => { const next = lock.then(task); lock = next.then(() => {}); return next; };
  const a = createMemoBuffer(() => store, 'fixture', serialize);
  const b = createMemoBuffer(() => store, 'fixture', serialize);
  a.refresh();
  b.refresh();
  a.edit('draft A');
  b.edit('draft B');
  assert.deepEqual(await Promise.all([a.save(), b.save()]), [true, false]);
  assert.equal(value, 'draft A');
  assert.equal(b.snapshot().text, 'draft B');
  const backup = b.useOtherDraft();
  assert.equal(backup, 'draft B');
  b.restoreDraft(backup);
  assert.equal(await b.save(), false);
  assert.equal(value, 'draft A');
  assert.equal(await b.save(true), true);
  assert.equal(value, 'draft B');
});

test('memo cancels an overwrite approval when the user chooses another draft while waiting for the lock', async () => {
  let value = 'base';
  let release;
  const store = { getItem: () => value, setItem: (_key, text) => { value = text; } };
  const tab = createMemoBuffer(() => store, 'fixture', task => new Promise(resolve => {
    release = () => resolve(task());
  }));
  tab.refresh();
  tab.edit('draft A');
  value = 'saved B';
  tab.refresh();
  const staleSave = tab.save(true);
  tab.restoreDraft(tab.useOtherDraft());
  release();
  assert.equal(await staleSave, false);
  assert.equal(value, 'saved B');
  assert.equal(tab.snapshot().text, 'draft A');
  assert.equal(tab.snapshot().dirty, true);
});

function fakeStorage() {
  const values = new Map();
  return {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
}

test('a pending draft survives a reload in its own tab and still requires conflict confirmation', async () => {
  const shared = fakeStorage();
  const tab = fakeStorage();
  const open = () => createMemoBuffer(() => shared, 'memo', undefined, { draftStorage: () => tab });
  shared.setItem('memo', 'previous');
  const before = open();
  before.refresh();
  before.edit('draft in this tab');
  shared.setItem('memo', 'change in a different tab');
  assert.equal(await before.save(), false);
  assert.equal(before.preserveOnUnload(), true);
  const after = open();
  after.refresh();
  assert.equal(after.snapshot().text, 'draft in this tab');
  assert.equal(after.snapshot().conflict, 'change in a different tab');
  assert.equal(await after.save(), false);
  assert.equal(shared.getItem('memo'), 'change in a different tab');
  assert.equal(await after.save(true), true);
  assert.equal(shared.getItem('memo'), 'draft in this tab');
  assert.equal(tab.getItem('memo.draft'), null);
});

test('an unloaded instance waiting for the lock leaves a newer tab draft alone', async () => {
  const shared = fakeStorage();
  const tab = fakeStorage();
  const options = { draftStorage: () => tab };
  let release;
  const before = createMemoBuffer(() => shared, 'memo', task => new Promise(resolve => {
    release = () => resolve(task());
  }), options);
  before.refresh();
  before.edit('old text');
  const pending = before.save();
  const after = createMemoBuffer(() => shared, 'memo', undefined, options);
  after.refresh();
  after.edit('new text');
  release();
  assert.equal(await pending, false);
  assert.equal(shared.getItem('memo'), null);
  assert.equal(JSON.parse(tab.getItem('memo.draft')).text, 'new text');
  assert.equal(await after.save(), true);
  assert.equal(shared.getItem('memo'), 'new text');
});

test('when tab storage is unavailable, unload cannot bypass the shared save lock', () => {
  const shared = fakeStorage();
  const memo = createMemoBuffer(() => shared, 'memo', undefined, {
    draftStorage: () => { throw new Error('storage denied'); },
    canFlushSync: () => false,
  });
  memo.refresh();
  memo.edit('pending');
  let blocked = false;
  guardUnsavedMemo({ preventDefault() { blocked = true; } }, memo);
  assert.equal(blocked, true);
  assert.equal(shared.getItem('memo'), null);
  assert.equal(memo.snapshot().text, 'pending');
});

test('evaluateExpression handles basic arithmetic and precedence', () => {
  assert.equal(evaluateExpression('1 + 2 * 3').value, 7);
  assert.equal(evaluateExpression('(1 + 2) * 3').value, 9);
  assert.equal(evaluateExpression('0.1 + 0.2').value, 0.3);
  assert.equal(evaluateExpression('-5 + 12.5').value, 7.5);
});

test('evaluateExpression handles Chinese symbols, commas, and percentages', () => {
  assert.equal(evaluateExpression('100,000 × 2.5%').value, 2500);
  assert.equal(evaluateExpression('（120,000 - 20,000）÷ 4').value, 25000);
  assert.equal(evaluateExpression('50%').value, 0.5);
});

test('evaluateExpression rejects division by zero and malformed expressions', () => {
  assert.equal(evaluateExpression('10 / 0').ok, false);
  assert.equal(evaluateExpression('(1 + 2').ok, false);
  assert.equal(evaluateExpression('1 + * 2').ok, false);
  assert.equal(evaluateExpression('').ok, false);
});

test('formatDisplayNumber groups thousands cleanly', () => {
  assert.equal(formatDisplayNumber(1234567.89), '1,234,567.89');
  assert.equal(formatDisplayNumber(-42000), '-42,000');
  assert.equal(formatDisplayNumber(0), '0');
});

test('smartParenToken inserts matching parentheses', () => {
  assert.equal(smartParenToken(''), '(');
  assert.equal(smartParenToken('10+'), '(');
  assert.equal(smartParenToken('(10+2'), ')');
  assert.equal(smartParenToken('10'), '×(');
});

test('calcLitigationFees computes statutory property, preservation, execution, and half fees', () => {
  const tenK = calcLitigationFees({ amount: 10000 });
  assert.equal(tenK.acceptFee, 50);

  const hundredK = calcLitigationFees({
    amount: 100000,
    includePreservation: true,
    includeExecution: true,
  });
  assert.equal(hundredK.acceptFee, 2300);
  assert.equal(hundredK.preservationFee, 1020);
  assert.equal(hundredK.executionFee, 1400);
  assert.equal(hundredK.total, 4720);

  const big = calcLitigationFees({
    amount: 5000000,
    halfAccept: true,
    includePreservation: true,
  });
  assert.equal(big.acceptFee, 23400); // 46800 / 2
  assert.equal(big.preservationFee, 5000); // capped at 5,000

  const labor = calcLitigationFees({ caseType: 'labor', amount: 80000 });
  assert.equal(labor.acceptFee, 10);
});

test('calcArbitrationFees computes progressive acceptance and handling fees', () => {
  assert.equal(calcArbitrationFees({ amount: 1000, handlingRatio: 0 }).acceptFee, 100);
  assert.equal(calcArbitrationFees({ amount: 50000, handlingRatio: 0 }).acceptFee, 2550);
  const halfM = calcArbitrationFees({ amount: 500000, handlingRatio: 0.3 });
  assert.equal(halfM.acceptFee, 13550);
  assert.equal(halfM.handlingFee, 4065);
  assert.equal(halfM.total, 17615);
});

test('diffDays and calcInterest compute general and delay interest accurately', () => {
  assert.equal(diffDays('2026-01-01', '2026-01-31'), 30);
  assert.equal(diffDays('2026-02-01', '2026-01-01'), 0);

  const general = calcInterest({
    mode: 'general',
    principal: 100000,
    days: 365,
    rate: 3.0,
    rateUnit: 'year',
    yearBasis: 365,
  });
  assert.equal(general.interest, 3000);
  assert.equal(general.total, 103000);

  const delay = calcInterest({
    mode: 'delay',
    principal: 100000,
    days: 100,
  });
  assert.equal(delay.interest, 1750);
  assert.equal(delay.total, 101750);
});

test('calcSegmentedLprInterest preserves exact day sum across rate changes (no off-by-one bug)', () => {
  // 2024-07-22 LPR changed from 3.45% to 3.35%
  const oneRes = calcSegmentedLprInterest({
    principal: 100000,
    startDate: '2024-07-20',
    endDate: '2024-07-25',
    lprTerm: '1y',
    multiplier: 1,
    dayCountMethod: 'one',
    yearBasis: 365,
  });
  assert.equal(oneRes.ok, true);
  assert.equal(oneRes.totalDays, 5);
  assert.equal(oneRes.segments.length, 2);
  assert.equal(oneRes.segments[0].days, 2); // 07-20, 07-21
  assert.equal(oneRes.segments[1].days, 3); // 07-22, 07-23, 07-24
  assert.equal(oneRes.segments.reduce((s, x) => s + x.days, 0), oneRes.totalDays);

  const bothRes = calcSegmentedLprInterest({
    principal: 100000,
    startDate: '2024-07-20',
    endDate: '2024-07-25',
    lprTerm: '1y',
    multiplier: 1,
    dayCountMethod: 'both',
    yearBasis: 365,
  });
  assert.equal(bothRes.totalDays, 6);
  assert.equal(bothRes.segments[0].days, 2);
  assert.equal(bothRes.segments[1].days, 4);
  assert.equal(bothRes.segments.reduce((s, x) => s + x.days, 0), bothRes.totalDays);
});

test('calcSegmentedLprInterest handles the PBOC to LPR transition and rejects reversed dates', () => {
  const transition = calcSegmentedLprInterest({
    principal: 100000,
    startDate: '2019-08-18',
    endDate: '2019-08-20',
    lprTerm: '1y',
    dayCountMethod: 'both',
  });
  assert.equal(transition.ok, true);
  assert.equal(transition.totalDays, 3);
  assert.equal(transition.segments.length, 2);
  assert.equal(transition.segments[0].source, '央行基准');
  assert.equal(transition.segments[0].rate, 0.0435);
  assert.equal(transition.segments[0].days, 2);
  assert.equal(transition.segments[1].source, 'LPR');
  assert.equal(transition.segments[1].rate, 0.0425);
  assert.equal(transition.segments[1].days, 1);

  const pre2006 = calcSegmentedLprInterest({
    principal: 100000,
    startDate: '2006-08-15',
    endDate: '2006-08-18',
    lprTerm: '1y',
    dayCountMethod: 'one',
  });
  assert.equal(pre2006.ok, false);
  assert.deepEqual(pre2006.uncovered, { start: '2006-08-15', end: '2006-08-17' });

  const reversed = calcSegmentedLprInterest({
    principal: 100000,
    startDate: '2025-05-01',
    endDate: '2025-04-01',
  });
  assert.equal(reversed.ok, false);

  const multiYear = calcSegmentedLprInterest({
    principal: 500000,
    startDate: '2023-01-01',
    endDate: '2025-12-31',
    lprTerm: '1y',
    multiplier: 1.5,
    dayCountMethod: 'one',
  });
  assert.equal(multiYear.ok, true);
  assert.equal(multiYear.segments.reduce((s, x) => s + x.days, 0), multiYear.totalDays);
});

test('out-of-table rates apply to the submitted dates without a built-in multiplier', () => {
  const input = { principal: 365000, startDate: '2006-08-18', endDate: '2006-08-19',
    dayCountMethod: 'both', multiplier: 2 };
  const missing = calcSegmentedLprInterest(input);
  assert.equal(missing.ok, false);
  assert.equal(missing.total, undefined);
  assert.equal(calcSegmentedLprInterest({ ...input, manualAnnualRate: ' ' }).ok, false);
  const result = calcSegmentedLprInterest({ ...input, manualAnnualRate: '5.125' });
  assert.equal(result.ok, true);
  assert.equal(result.totalDays, 2);
  assert.deepEqual(result.segments.map(x => [x.source, x.days, x.interest]), [
    ['手填年利率', 1, 51.25],
    ['央行基准', 1, 122.4],
  ]);
  assert.equal(result.segments[0].rateLabel, '5.125');
  assert.equal(result.interest, 173.65);
  assert.equal(calcSegmentedLprInterest({ ...input, manualAnnualRate: '0' }).segments[0].interest, 0);
  const overflow = calcSegmentedLprInterest({ ...input, manualAnnualRate: '9'.repeat(307) });
  assert.equal(overflow.ok, false);
  assert.equal(overflow.total, undefined);
});

test('keeps the current-rate estimate and identifies dates beyond the last check', () => {
  const input = { principal: 365000, startDate: '2026-11-28', endDate: '2026-11-29' };
  const known = calcSegmentedLprInterest(input);
  assert.equal(known.totalDays, 1);
  assert.equal(known.interest, 30);
  assert.equal(known.afterCheckedThrough, undefined);
  const result = calcSegmentedLprInterest({ ...input, dayCountMethod: 'both', manualAnnualRate: '4' });
  assert.equal(result.ok, true);
  assert.equal(result.interest, 60);
  assert.equal(result.afterCheckedThrough, true);
  assert.equal(result.uncovered, undefined);
  assert.equal(result.segments.reduce((total, item) => total + item.days, 0), result.totalDays);
});

test('validates leap dates without normalizing invalid dates into the next month', () => {
  const input = { principal: 365000, dayCountMethod: 'both' };
  assert.equal(calcSegmentedLprInterest({ ...input, startDate: '2024-02-29', endDate: '2024-02-29' }).totalDays, 1);
  assert.equal(calcSegmentedLprInterest({ ...input, startDate: '2025-02-29', endDate: '2025-03-01' }).ok, false);
  assert.equal(diffDays('2000-02-30', '2000-03-02'), 0);
});

test('guardUnsavedMemo flushes synchronously when safe and blocks unload on conflict or write failure', () => {
  let value = 'base';
  let writable = true;
  const store = {
    getItem: () => value,
    setItem: (_k, text) => {
      if (!writable) throw new Error('quota');
      value = text;
    },
  };
  // Async lock serializer simulates navigator.locks.request
  const memo = createMemoBuffer(() => store, 'fixture', task => Promise.resolve().then(task));
  memo.refresh();
  memo.edit('clean draft');
  let prevented = false;
  guardUnsavedMemo({ preventDefault() { prevented = true; } }, memo);
  assert.equal(prevented, false);
  assert.equal(value, 'clean draft');
  assert.equal(memo.snapshot().dirty, false);

  // When storage fails, unload must be guarded
  writable = false;
  memo.edit('unsaved draft');
  prevented = false;
  const evtFail = { preventDefault() { prevented = true; } };
  guardUnsavedMemo(evtFail, memo);
  assert.equal(prevented, true);
  assert.equal(evtFail.returnValue, true);
  assert.equal(memo.snapshot().dirty, true);

  // When another tab changed storage, flushSync must not overwrite and must guard unload
  writable = true;
  value = 'other tab';
  prevented = false;
  const evtConflict = { preventDefault() { prevented = true; } };
  guardUnsavedMemo(evtConflict, memo);
  assert.equal(prevented, true);
  assert.equal(value, 'other tab');
  assert.equal(memo.snapshot().conflict, 'other tab');
});

test('parseNonNegativeNumber rejects negative and malformed inputs instead of silently coercing to zero', () => {
  assert.equal(parseNonNegativeNumber(''), 0);
  assert.equal(parseNonNegativeNumber(' 30.9 ', { integer: true }), 30);
  assert.equal(parseNonNegativeNumber('3.25'), 3.25);
  assert.ok(Number.isNaN(parseNonNegativeNumber('-5', { integer: true })));
  assert.ok(Number.isNaN(parseNonNegativeNumber('-0.1')));
  assert.ok(Number.isNaN(parseNonNegativeNumber('abc')));
});
