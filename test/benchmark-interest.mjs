import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import { loadClient } from './load-client.mjs';

const oldSource = execFileSync('git', ['show', 'backup/pre-optimization-20261203:client.js'], { encoding: 'utf8' });
const before = loadClient(oldSource), after = loadClient();
const fixtures = [
  { principal: 100000, startDate: '2026-01-01', endDate: '2026-02-01' },
  { principal: 100000, startDate: '2005-01-01', endDate: '2026-12-03', manualAnnualRate: '4.25' },
];
for (let n = 0; n < 512; n++) {
  const start = Date.UTC(2005, 0, 1) + n * 17 * 86400000;
  const input = { principal: 100000 + n, startDate: new Date(start).toISOString().slice(0, 10),
    endDate: new Date(start + n * 86400000).toISOString().slice(0, 10),
    lprTerm: n % 2 ? '5y' : '1y', multiplier: 1 + n % 4, manualAnnualRate: '4.25',
    dayCountMethod: n % 3 ? 'one' : 'both', yearBasis: n % 5 ? 365 : 360 };
  assert.deepEqual(after.calcSegmentedLprInterest(input), before.calcSegmentedLprInterest(input));
}
const median = values => values.sort((a, b) => a - b)[Math.floor(values.length / 2)];
const results = [];
for (const input of fixtures) {
  const times = [[], []];
  for (const api of [before, after]) for (let n = 0; n < 500; n++) api.calcSegmentedLprInterest(input);
  for (let run = 0; run < 5; run++) {
    for (const index of run % 2 ? [1, 0] : [0, 1]) {
      const api = [before, after][index], start = performance.now();
      for (let n = 0; n < 2000; n++) api.calcSegmentedLprInterest(input);
      times[index].push((performance.now() - start) / 2000);
    }
  }
  const oldMs = median(times[0]), newMs = median(times[1]);
  results.push({ interval: [input.startDate, input.endDate], before_ms: oldMs, after_ms: newMs, speedup: oldMs / newMs });
}
console.log(JSON.stringify({ equivalent_inputs: 512, results }, null, 2));
