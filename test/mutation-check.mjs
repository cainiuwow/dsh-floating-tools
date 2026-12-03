import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const cases = [
  ['shared memo compare-before-write', 'const expected = confirmedOtherDraft ?? saved;', 'const expected = current;',
    'test/properties.test.mjs', 'generated two-tab saves'],
  ['reload draft ownership', 'if (superseded()) return false;', '',
    'test/properties.test.mjs', 'generated reloads'],
  ['overwrite approval revision', 'if (useThisDraft && confirmedRevision !== revision) return false;', '',
    'test/history.properties.test.mjs', 'overwrite approval'],
  ['unload lock ownership', '(canFlushSync() && commit(null))', 'commit(null)',
    'test/history.properties.test.mjs', 'unload either'],
  ['clipboard unmount boundary', 'if (!mountedRef.current || attempt !== attemptRef.current) return;', '',
    'test/ui.test.mjs', 'discard completions after unmount'],
  ['clipboard attempt ownership', ' || attempt !== attemptRef.current', '',
    'test/ui.test.mjs', 'latest attempt'],
  ['negative input rejection', 'if (!Number.isFinite(num) || num < 0) return NaN;',
    'if (!Number.isFinite(num) || num < 0) return 0;', 'test/history.properties.test.mjs', 'malformed days/rates'],
  ['manual rate multiplier', '(info.rateLabel === undefined ? multiplier : 1)', 'multiplier',
    'test/properties.test.mjs', 'independent daily-rate oracle'],
  ['rate coverage warning', 'exclusiveEnd > LPR_COVERAGE_END', 'false',
    'test/history.properties.test.mjs', 'coverage warnings'],
  ['scientific result grammar', '(?:[eE][+-]?\\d+)?', '',
    'test/history.properties.test.mjs', 'numeric results round-trip'],
  ['exact decimal fee rounding', /function feeCents\(amount, basisPoints, fixedYuan = 0\) \{[\s\S]*?\n    \}/,
    'function feeCents(amount, basisPoints, fixedYuan = 0) { return Math.round((amount * basisPoints / 10000 + fixedYuan + Number.EPSILON) * 100); }',
    'test/fees.properties.test.mjs', 'all fee types'],
];
const directory = mkdtempSync(join(tmpdir(), 'floating-tools-mutants-'));
try {
  const results = [];
  for (const [name, target, replacement, file, pattern] of cases) {
    const mutant = source.replace(target, replacement);
    assert.notEqual(mutant, source, `missing mutation anchor: ${name}`);
    const path = join(directory, 'client.js'); writeFileSync(path, mutant);
    let output = '', code = 0;
    try {
      output = execFileSync(process.execPath, ['--test', '--test-name-pattern', pattern, file], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, DSH_FLOATING_TEST_SOURCE: path },
      });
    } catch (error) { output = String(error.stdout); code = error.status; }
    assert.equal(code, 1, `mutation survived: ${name}\n${output}`);
    assert.match(output, /AssertionError/, `mutation must fail a behavioral assertion: ${name}\n${output}`);
    results.push({ name, detected: true });
  }
  console.log(JSON.stringify({ detected: results.length, total: cases.length, results }, null, 2));
} finally { rmSync(directory, { recursive: true, force: true }); }
