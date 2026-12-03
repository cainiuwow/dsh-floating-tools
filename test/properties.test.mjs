import assert from 'node:assert/strict';
import test from 'node:test';
import { loadClient } from './load-client.mjs';

const api = loadClient();
function random(seed = 20261203) {
  let value = seed >>> 0;
  return max => { value = (Math.imul(value, 1664525) + 1013904223) >>> 0; return value % max; };
}
function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
}
const day = text => Date.parse(text + 'T00:00:00Z') / 86400000;
const iso = number => new Date(number * 86400000).toISOString().slice(0, 10);
const cents = value => Math.round((value + Number.EPSILON) * 100) / 100;

test('generated expression trees agree with arithmetic and normalized Chinese operators', () => {
  const next = random();
  function tree(depth) {
    if (!depth) { const value = next(101); return { expr: String(value), value }; }
    const a = tree(depth - 1), b = tree(depth - 1), op = next(3);
    return { expr: `（${a.expr}${['＋', '-', '×'][op].replace('＋', '+')}${b.expr}）`,
      value: op === 0 ? a.value + b.value : op === 1 ? a.value - b.value : a.value * b.value };
  }
  for (let n = 0; n < 2000; n++) {
    const item = tree(3), result = api.evaluateExpression(item.expr);
    assert.equal(result.ok, true, item.expr);
    assert.equal(result.value, Number(item.value.toPrecision(12)), item.expr);
    assert.equal(api.evaluateExpression(result.normalized).value, result.value);
  }
});

test('generated zero divisors and non-arithmetic tokens are always rejected', () => {
  const next = random();
  for (let n = 0; n < 1000; n++) {
    const value = next(100000);
    for (const expr of [`${value}/0`, `${value}/(${value}-${value})`, `${value};alert(1)`, `${value}+NaN`, `${value}**2`]) {
      assert.equal(api.evaluateExpression(expr).ok, false, expr);
    }
  }
});

test('generated intervals match an independent daily-rate oracle and cover each day exactly once', () => {
  const next = random();
  const history = [...api.PBOC_BENCHMARK_HISTORY, ...api.LPR_HISTORY];
  assert.ok(history.every((row, i) => i === 0 || row.date > history[i - 1].date), 'history must be strictly ordered');
  const starts = history.flatMap(row => [-1, 0, 1].map(offset => day(row.date) + offset));
  for (let n = 0; n < 2000 + starts.length; n++) {
    const start = n < starts.length ? starts[n] : day('2005-01-01') + next(8500);
    const length = next(121), end = start + length, both = next(2) === 1;
    const term = next(2) ? '1y' : '5y', principal = 100000 + next(1000000), multiplier = 1 + next(4);
    const basis = next(2) ? 365 : 360;
    const result = api.calcSegmentedLprInterest({ principal, startDate: iso(start), endDate: iso(end),
      lprTerm: term, multiplier, yearBasis: basis, dayCountMethod: both ? 'both' : 'one', manualAnnualRate: '4.25' });
    assert.equal(result.ok, true);
    const exclusiveEnd = end + Number(both);
    let rateDays = 0;
    for (let current = start; current < exclusiveEnd; current++) {
      const row = history.findLast(row => day(row.date) <= current);
      rateDays += row ? row[term] * multiplier : 0.0425;
    }
    // Allow one cent for different IEEE-754 addition orders near a rounding tie.
    assert.ok(Math.abs(result.interest - cents(principal * rateDays / basis)) <= 0.010001);
    assert.equal(result.totalDays, exclusiveEnd - start);
    let cursor = start;
    for (const segment of result.segments) {
      assert.equal(day(segment.start), cursor);
      assert.equal(segment.days, day(segment.end) - cursor + 1);
      assert.ok(segment.days > 0);
      cursor += segment.days;
    }
    assert.equal(cursor, exclusiveEnd);
  }
});

test('manual pre-history rates and alternating terms never mutate the shared history', () => {
  const original = JSON.stringify([api.PBOC_BENCHMARK_HISTORY, api.LPR_HISTORY]);
  const input = { principal: 100000, startDate: '2005-01-01', endDate: '2026-01-01', manualAnnualRate: '4' };
  const expected = api.calcSegmentedLprInterest(input);
  for (let n = 0; n < 256; n++) {
    api.calcSegmentedLprInterest({ ...input, manualAnnualRate: String(n / 10), lprTerm: '5y' });
    assert.deepEqual(api.calcSegmentedLprInterest(input), expected);
  }
  assert.equal(JSON.stringify([api.PBOC_BENCHMARK_HISTORY, api.LPR_HISTORY]), original);
});

test('repeated short calculations only parse requested dates and segment endpoints', () => {
  let constructions = 0;
  class CountingDate extends Date { constructor(...args) { super(...args); constructions++; } }
  const measured = loadClient(undefined, CountingDate);
  constructions = 0;
  for (let n = 0; n < 256; n++) {
    assert.equal(measured.calcSegmentedLprInterest({ principal: 100000, startDate: '2026-01-01', endDate: '2026-02-01' }).ok, true);
  }
  assert.ok(constructions <= 256 * 4, `static history was parsed again: ${constructions} date constructions`);
});

test('generated quota failures preserve exact drafts until a later successful save', async () => {
  const next = random();
  for (let n = 0; n < 256; n++) {
    let value = 'base', denied = true;
    const shared = { getItem: () => value, setItem: (_key, text) => { if (denied) throw Error('quota'); value = text; } };
    const memo = api.createMemoBuffer(() => shared, 'memo');
    memo.refresh();
    const text = `合成草稿🙂 ${next(1000000)}\n${'x'.repeat(next(200))}`;
    memo.edit(text);
    assert.equal(await memo.save(), false);
    assert.equal(value, 'base');
    assert.equal(memo.snapshot().text, text);
    denied = false;
    assert.equal(await memo.save(), true);
    assert.equal(value, text);
  }
});

test('generated two-tab saves preserve the losing draft and require explicit conflict resolution', async () => {
  const next = random();
  for (let n = 0; n < 256; n++) {
    const shared = storage(); shared.setItem('memo', 'base');
    let lock = Promise.resolve();
    const serialize = task => { const promise = lock.then(task); lock = promise.catch(() => {}); return promise; };
    const a = api.createMemoBuffer(() => shared, 'memo', serialize), b = api.createMemoBuffer(() => shared, 'memo', serialize);
    a.refresh(); b.refresh();
    const first = `A ${next(1000000)}`, second = `B ${next(1000000)}`;
    a.edit(first); b.edit(second);
    assert.deepEqual(await Promise.all([a.save(), b.save()]), [true, false]);
    assert.equal(shared.getItem('memo'), first);
    assert.equal(b.snapshot().text, second);
    const kept = b.useOtherDraft(); b.restoreDraft(kept);
    assert.equal(await b.save(), false);
    assert.equal(await b.save(true), true);
    assert.equal(shared.getItem('memo'), second);
  }
});

test('generated reloads supersede pending old-instance saves without losing the newer draft', async () => {
  for (let n = 0; n < 256; n++) {
    const shared = storage(), tab = storage(), options = { draftStorage: () => tab };
    let release;
    const before = api.createMemoBuffer(() => shared, 'memo', task => new Promise(resolve => { release = () => resolve(task()); }), options);
    before.refresh(); before.edit(`old ${n}`);
    const pending = before.save();
    const after = api.createMemoBuffer(() => shared, 'memo', undefined, options);
    after.refresh(); after.edit(`new ${n}`);
    release(); assert.equal(await pending, false);
    assert.equal(shared.getItem('memo'), null);
    assert.equal(JSON.parse(tab.getItem('memo.draft')).text, `new ${n}`);
    assert.equal(await after.save(), true);
    assert.equal(shared.getItem('memo'), `new ${n}`);
  }
});
