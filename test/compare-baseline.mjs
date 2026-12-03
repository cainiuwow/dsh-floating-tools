import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { mountTools, snapshot } from './ui-harness.mjs';
import { loadClient } from './load-client.mjs';

const revision = process.argv[2] ?? 'c64ddac';
const beforeSource = execFileSync('git', ['show', `${revision}:client.js`], { encoding: 'utf8' });
const afterSource = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const before = mountTools({ source: beforeSource }), after = mountTools({ source: afterSource });
let renderComparisons = 0, feeRoundingViews = 0, dateErrorViews = 0, allowFeeRounding = false;
function feeTextNormalized(value) {
  if (typeof value === 'string') return value.replace(/\d[\d,]*(?:\.\d+)?(?= 元)/g, '<fee>');
  if (Array.isArray(value)) return value.map(feeTextNormalized);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, feeTextNormalized(v)]));
  return value;
}
function compare() {
  const oldTree = snapshot(before.tree), newTree = snapshot(after.tree);
  if (allowFeeRounding && !isDeepStrictEqual(newTree, oldTree)) {
    // Fee values are checked separately against the integer-cent band model.
    // Only rendered currency amounts may differ from the old rounding bug.
    assert.deepEqual(feeTextNormalized(newTree), feeTextNormalized(oldTree));
    feeRoundingViews++;
  } else if (!isDeepStrictEqual(newTree, oldTree)) {
    // The old LPR form rendered this same error twice. Retain one required
    // message, so dropping the error entirely would still fail comparison.
    const deduplicateDateError = tree => {
      if (!tree || typeof tree !== 'object') return tree;
      let seen = false;
      return { ...tree, children: tree.children.map(deduplicateDateError).filter(child => {
        const isDateError = child?.props?.role === 'alert' && child.children[0] === '截止日期不能早于起算日期';
        if (isDateError && seen) return false;
        seen ||= isDateError;
        return true;
      }) };
    };
    assert.deepEqual(deduplicateDateError(newTree), deduplicateDateError(oldTree));
    dateErrorViews++;
  }
  renderComparisons++;
}
function click(label) {
  for (const ui of [before, after]) { ui.button(label).props.onClick(); ui.render(); }
  compare();
}
function change(label, value) {
  for (const ui of [before, after]) { ui.byLabel(label).props.onChange({ target: { value } }); ui.render(); }
  compare();
}
try {
  compare();
  click('计算');
  for (const expression of ['1+2*3', '(12-3)/4', '100×2.5%', '-(3+4)', '1/0', '(', '']) {
    change('计算式输入', expression); click('=');
  }
  click('法务');
  allowFeeRounding = true;
  for (const type of ['property', 'divorce', 'personality', 'ip', 'labor', 'admin', 'jurisdiction']) {
    change('案件类型', type);
    for (const amount of ['0', '1000', '10001', '100000', '5000000', 'bad']) {
      change('诉讼标的金额', amount);
      for (let mask = 0; mask < 32; mask++) {
        for (const ui of [before, after]) {
          ui.all(node => node.type === 'input' && node.props.type === 'checkbox').forEach((node, i) =>
            node.props.onChange({ target: { checked: Boolean(mask & (1 << i)) } }));
          ui.render();
        }
        compare();
      }
    }
  }
  click('仲裁费');
  for (const amount of ['0', '1000', '100001', '1000000', 'bad']) {
    change('仲裁争议金额', amount);
    for (const ratio of ['0', '0.3', '0.4', '0.5']) change('案件处理费比例', ratio);
  }
  click('利息');
  allowFeeRounding = false;
  for (const mode of ['lpr', 'general', 'delay']) {
    change('计息类型', mode);
    for (const principal of ['0', '100000', 'bad']) {
      change('计息本金', principal);
      for (const [start, end] of [['2006-08-18', '2006-08-20'], ['2019-08-19', '2019-08-21'], ['2026-01-01', '2026-02-01'], ['2026-03-01', '2026-02-01']]) {
        change('起算日期', start); change('截止日期', end);
        for (const method of ['one', 'both']) change('天数计算方式', method);
        if (mode === 'lpr') {
          change('LPR档位', '5y'); change('利率倍率', '1.5'); change('全年计息基数', '360');
          for (const ui of [before, after]) {
            const manual = ui.all(node => node.type === 'input' && node.props.type === 'text' && !node.props['aria-label'])[0];
            if (manual) { manual.props.onChange({ target: { value: '5.125' } }); ui.render(); }
          }
          compare();
        } else {
          change('计息天数', '45');
          if (mode === 'general') for (const unit of ['year', 'month', 'day']) change('利率单位', unit);
        }
      }
    }
  }
  for (let mask = 0; mask < 8; mask++) for (const showTodo of [false, true]) {
    const props = { enabledTabs: ['memo', 'calc', 'legal'].filter((_tab, i) => mask & (1 << i)), showTodo };
    before.render(props); after.render(props); compare();
  }
  const extractCss = source => source.match(/const CSS_TEXT = `([\s\S]*?)`;/)[1];
  assert.equal(extractCss(afterSource), extractCss(beforeSource), 'all style rules must remain unchanged');
} finally { before.dispose(); after.dispose(); }

const oldApi = loadClient(beforeSource), newApi = loadClient(afterSource);
let expressionComparisons = 0;
for (let n = 0; n < 2000; n++) {
  const expr = `${n % 41}.25*(${n % 19}-${n % 7})/3+${n % 11}%`;
  assert.deepEqual(newApi.evaluateExpression(expr), oldApi.evaluateExpression(expr));
  expressionComparisons++;
}
console.log(JSON.stringify({ revision, renderComparisons, feeRoundingViews, dateErrorViews, expressionComparisons, css: 'identical' }, null, 2));
