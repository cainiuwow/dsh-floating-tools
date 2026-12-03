import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { mountTools } from './ui-harness.mjs';

const revision = process.argv[2] ?? 'c64ddac';
const sources = [execFileSync('git', ['show', `${revision}:client.js`], { encoding: 'utf8' }),
  readFileSync(new URL('../client.js', import.meta.url), 'utf8')];
const react = { createElement() {}, useCallback: fn => fn, useEffect() {}, useMemo: fn => fn(),
  useRef: value => ({ current: value }), useState: value => [value, () => {}] };
function prepare(source, DateClass = Date) {
  let entry;
  new Function('window', 'Date', source)({ __ModuleLoader__: { load(value) { entry = value; } } }, DateClass);
  return () => entry.factory(() => react).__test__;
}
const factories = sources.map(source => prepare(source)), apis = factories.map(factory => factory());
const expressions = ['123+456*7', '(123.45-67.89)/2', '100,000×2.5%', '（120000-20000）÷4',
  '-(7+3)*2', '1/0', '1+*2', Array.from({ length: 30 }, (_, n) => `${n + 1}.25`).join('+')];
for (const expression of expressions) assert.deepEqual(apis[0].evaluateExpression(expression), apis[1].evaluateExpression(expression));
const feeInputs = [100000, 500000, 1000000].map(amount => ({ amount, includeExecution: true, includePreservation: true }));
for (const input of feeInputs) assert.deepEqual(apis[0].calcLitigationFees(input), apis[1].calcLitigationFees(input));
let checksum = 0;
function benchmark(name, loops, functions) {
  const samples = [[], []];
  for (const fn of functions) for (let n = 0; n < 100; n++) fn(n);
  for (let round = 0; round < 9; round++) for (const i of round % 2 ? [1, 0] : [0, 1]) {
    const start = performance.now();
    for (let n = 0; n < loops; n++) functions[i](n);
    samples[i].push((performance.now() - start) * 1000 / loops);
  }
  const median = values => [...values].sort((a, b) => a - b)[4];
  const [beforeUs, afterUs] = samples.map(median);
  return { name, beforeUs, afterUs, speedup: beforeUs / afterUs };
}
const timings = [
  benchmark('registered factory initialization', 1000, factories.map(factory => () => { checksum += factory().LPR_HISTORY.length; })),
  benchmark('mixed expression evaluation', 20000, apis.map(api => n => { checksum += Number(api.evaluateExpression(expressions[n % expressions.length]).ok); })),
  benchmark('litigation fee components', 10000, apis.map(api => n => { checksum += api.calcLitigationFees(feeInputs[n % feeInputs.length]).total; })),
];
const initializationDateObjects = sources.map(source => {
  let count = 0;
  class CountingDate extends Date { constructor(...args) { super(...args); count++; } }
  prepare(source, CountingDate)();
  return count;
});
const inputAndEqualsEvaluations = sources.map(source => {
  const instrumented = source.replace('function evaluateExpression(raw) {',
    'function evaluateExpression(raw) { window.evaluations = (window.evaluations ?? 0) + 1;');
  const ui = mountTools({ source: instrumented });
  try {
    ui.button('计算').props.onClick(); ui.render();
    ui.byLabel('计算式输入').props.onChange({ target: { value: '1+2*3' } }); ui.render();
    ui.button('=').props.onClick(); ui.render();
    return ui.window.evaluations;
  } finally { ui.dispose(); }
});
assert.deepEqual(initializationDateObjects, [81, 0]);
assert.deepEqual(inputAndEqualsEvaluations, [3, 2]);
console.log(JSON.stringify({ revision, unit: 'microseconds per call; alternating nine-round median', timings,
  initializationDateObjects, inputAndEqualsEvaluations, checksum }, null, 2));
