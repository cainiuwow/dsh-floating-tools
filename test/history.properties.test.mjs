import assert from 'node:assert/strict';
import test from 'node:test';
import { loadClient } from './load-client.mjs';
import { memoryStorage } from './ui-harness.mjs';

const api = loadClient();

test('numeric results round-trip through the calculator grammar over positive and negative exponents', () => {
  let seed = 20261203;
  for (let n = 0; n < 4000; n++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const value = (seed % 20001 - 10000) / 1000 * 10 ** (n % 601 - 300);
    const result = api.evaluateExpression(String(value));
    assert.equal(result.ok, true, String(value));
    assert.equal(result.value, Number(value.toPrecision(12)) || 0, String(value));
    assert.equal(api.evaluateExpression(`${String(value)}*2`).value, Number((value * 2).toPrecision(12)) || 0);
  }
  for (const expression of ['1e', '1e+', '1e-', '1e9999', '2e2;alert(1)', '2e2.constructor', 'Infinity', 'NaN']) {
    assert.equal(api.evaluateExpression(expression).ok, false, expression);
  }
});

test('unload either preserves the exact draft, safely writes it, or blocks leaving under every storage/lock condition', () => {
  for (let n = 0; n < 32; n++) for (let flags = 0; flags < 16; flags++) {
    const hasTabStorage = Boolean(flags & 1), hasLock = Boolean(flags & 2);
    const quotaFailure = Boolean(flags & 4), changedElsewhere = Boolean(flags & 8);
    let sharedText = 'base';
    const shared = { getItem: () => sharedText, setItem: (_key, text) => {
      if (quotaFailure) throw Error('quota');
      sharedText = text;
    } };
    const tab = memoryStorage(), text = `draft ${n} 🙂\n${'x'.repeat(n)}`;
    const buffer = api.createMemoBuffer(() => shared, 'memo', undefined, {
      draftStorage: () => { if (!hasTabStorage) throw Error('denied'); return tab; },
      canFlushSync: () => !hasLock,
    });
    buffer.refresh(); buffer.edit(text);
    if (changedElsewhere) sharedText = 'other';
    let blocked = false;
    api.guardUnsavedMemo({ preventDefault() { blocked = true; } }, buffer);
    const mustBlock = !hasTabStorage && (hasLock || quotaFailure || changedElsewhere);
    assert.equal(blocked, mustBlock, `flags=${flags}`);
    if (hasTabStorage) assert.equal(JSON.parse(tab.getItem('memo.draft')).text, text);
    if (!hasTabStorage && !mustBlock) assert.equal(sharedText, text);
    if (changedElsewhere) assert.equal(sharedText, 'other');
    if (blocked) assert.equal(buffer.snapshot().text, text);
  }
});

test('an overwrite approval never survives a later edit or draft choice while awaiting the save lock', async () => {
  for (let n = 0; n < 128; n++) for (const chooseOther of [false, true]) {
    const shared = memoryStorage(); shared.setItem('memo', 'base');
    let release;
    const buffer = api.createMemoBuffer(() => shared, 'memo', task => new Promise(resolve => { release = () => resolve(task()); }));
    buffer.refresh(); buffer.edit(`draft ${n}`);
    shared.setItem('memo', `other ${n}`); buffer.refresh();
    const pending = buffer.save(true);
    if (chooseOther) buffer.restoreDraft(buffer.useOtherDraft());
    else buffer.edit(`new draft ${n}`);
    release(); assert.equal(await pending, false);
    assert.equal(shared.getItem('memo'), `other ${n}`);
    assert.equal(buffer.snapshot().text, chooseOther ? `draft ${n}` : `new draft ${n}`);
    assert.equal(buffer.snapshot().dirty, true);
  }
});

test('calendar validation follows the Gregorian leap rule over a full 400-year cycle', () => {
  for (let year = 1900; year < 2300; year++) {
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const result = api.calcSegmentedLprInterest({ principal: 100, startDate: `${year}-02-29`,
      endDate: `${year}-03-01`, manualAnnualRate: '4' });
    assert.equal(result.ok, leap, String(year));
    if (leap) assert.equal(result.totalDays, 1);
    assert.equal(api.diffDays(`${year}-02-30`, `${year}-03-02`), 0);
  }
});

test('coverage warnings track the included final day and malformed days/rates never become a valid zero', () => {
  const checked = Date.parse('2026-11-28T00:00:00Z') / 86400000;
  for (let offset = -32; offset <= 32; offset++) for (const method of ['one', 'both']) {
    const end = new Date((checked + offset) * 86400000).toISOString().slice(0, 10);
    const result = api.calcSegmentedLprInterest({ principal: 1000, startDate: '2026-01-01', endDate: end, dayCountMethod: method });
    assert.equal(Boolean(result.afterCheckedThrough), offset + Number(method === 'both') > 1);
  }
  for (let n = 1; n <= 128; n++) for (const raw of [`-${n}`, `${n}x`, `${n}/2`, 'Infinity', 'NaN']) {
    assert.ok(Number.isNaN(api.parseNonNegativeNumber(raw)), raw);
  }
});
