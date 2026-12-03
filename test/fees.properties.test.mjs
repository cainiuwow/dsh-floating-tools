import assert from 'node:assert/strict';
import test from 'node:test';
import { loadClient } from './load-client.mjs';

const { calcLitigationFees, calcArbitrationFees } = loadClient();
const rounded = (numerator, denominator = 10000n) => (numerator + denominator / 2n) / denominator;

// Independent marginal-band model, in cents and integer basis points. It does
// not use the implementation's affine formulas or floating-point rounding.
function progressive(amount, baseCents, firstYuan, bands) {
  let lower = BigInt(firstYuan) * 100n, numerator = BigInt(baseCents) * 10000n;
  for (const [upperYuan, basisPoints] of bands) {
    const upper = upperYuan === Infinity ? amount : BigInt(upperYuan) * 100n;
    const width = (amount < upper ? amount : upper) - lower;
    if (width > 0n) numerator += width * BigInt(basisPoints);
    if (amount <= upper) break;
    lower = upper;
  }
  return rounded(numerator);
}
function property(p) {
  return p === 0n ? 0n : progressive(p, 5000, 10000,
    [[100000, 250], [200000, 200], [500000, 150], [1000000, 100], [2000000, 90],
      [5000000, 80], [10000000, 70], [20000000, 60], [Infinity, 50]]);
}
function preservation(p) {
  const fee = progressive(p, 3000, 1000, [[100000, 100], [Infinity, 50]]);
  return fee < 500000n ? fee : 500000n;
}
function execution(p) {
  return p === 0n ? 50000n : progressive(p, 5000, 10000,
    [[500000, 150], [5000000, 100], [10000000, 50], [Infinity, 10]]);
}
function arbitration(p) {
  return p === 0n ? 0n : progressive(p, 10000, 1000,
    [[50000, 500], [100000, 400], [200000, 300], [500000, 200], [1000000, 100], [Infinity, 50]]);
}
function acceptance(type, p) {
  if (type === 'divorce') return progressive(p, 30000, 200000, [[Infinity, 50]]);
  if (type === 'personality') return progressive(p, 50000, 50000, [[100000, 100], [Infinity, 50]]);
  if (type === 'ip') return p ? property(p) : 100000n;
  if (type === 'labor') return 1000n;
  if (type === 'admin') return 5000n;
  if (type === 'jurisdiction') return 10000n;
  return property(p);
}
function amounts() {
  const result = new Set([0, 1000100, 1002100, 1024300, 1025300, 3351620, 6567340, 21282300]);
  for (const edge of [1000, 10000, 50000, 100000, 200000, 500000, 1000000, 2000000, 5000000, 10000000, 20000000]) {
    for (const offset of [-1, 0, 1]) result.add(edge * 100 + offset);
  }
  let seed = 20261203;
  for (let n = 0; n < 512; n++) { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; result.add(seed); }
  return [...result].map(BigInt);
}

test('all fee types, marginal boundaries and option combinations agree with the integer-cent model', () => {
  for (const p of amounts()) for (const type of ['property', 'divorce', 'personality', 'ip', 'labor', 'admin', 'jurisdiction']) {
    for (const mask of [0, 1, 3, 17, 31]) {
      const half = Boolean(mask & 2), accept = mask & 1 ? rounded(acceptance(type, p), half ? 2n : 1n) : 0n;
      const keep = mask & 4 ? preservation(p) : 0n, execute = mask & 8 ? execution(p) : 0n;
      const order = mask & 16 ? rounded(property(p), 3n) : 0n;
      const actual = calcLitigationFees({ caseType: type, amount: Number(p) / 100,
        includeAccept: Boolean(mask & 1), halfAccept: half, includePreservation: Boolean(mask & 4),
        includeExecution: Boolean(mask & 8), includePaymentOrder: Boolean(mask & 16) });
      assert.deepEqual([actual.acceptFee, actual.preservationFee, actual.executionFee, actual.paymentOrderFee, actual.total],
        [accept, keep, execute, order, accept + keep + execute + order].map(n => Number(n) / 100), `${type}: ${p} cents mask=${mask}`);
    }
  }
});

test('arbitration processing ratios round once in cents and preserve the acceptance fee', () => {
  for (const p of amounts()) for (const tenths of [0, 3, 4, 5]) {
    const fee = arbitration(p), handling = rounded(fee * BigInt(tenths), 10n);
    const actual = calcArbitrationFees({ amount: Number(p) / 100, handlingRatio: tenths / 10 });
    assert.deepEqual(actual, { acceptFee: Number(fee) / 100, handlingFee: Number(handling) / 100,
      total: Number(fee + handling) / 100 }, `${p} cents, ${tenths}/10`);
  }
});
