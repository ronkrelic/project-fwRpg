import test from 'node:test';
import assert from 'node:assert/strict';
import { SeededRandom } from '../src/core/random.js';

test('Mulberry32 known vector and replay', () => {
  const rng = new SeededRandom(1);
  assert.equal(rng.next(), 0.6270739405881613);
  assert.equal(rng.next(), 0.002735721180215478);
  const state = rng.snapshot(); const expected = [rng.next(), rng.next()];
  rng.restore(state); assert.deepEqual([rng.next(), rng.next()], expected);
});
test('same seeds match, different seeds diverge, samples remain in range', () => {
  const a = new SeededRandom(0); const b = new SeededRandom(0); const c = new SeededRandom(2);
  assert.notEqual(a.next(), c.next()); a.restore(0);
  for (let i = 0; i < 10000; i++) { const x = a.next(); assert.equal(x, b.next()); assert.ok(x >= 0 && x < 1); }
});
test('seed validation and failed restore preserve state', () => {
  const rng = new SeededRandom(0xFFFFFFFF);
  for (const seed of [-1, 2 ** 32, NaN, 1.5, '1', undefined]) {
    assert.throws(() => new SeededRandom(seed)); assert.throws(() => rng.restore(seed));
  }
  assert.equal(rng.snapshot(), 0xFFFFFFFF);
});
