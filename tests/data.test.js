import test from 'node:test';
import assert from 'node:assert/strict';
import { copyData, freezeData, assertKey } from '../src/core/data.js';

test('copies JSON values and safely preserves special own property names', () => {
  const input = JSON.parse('{"__proto__":{"x":1},"a":[null,true,2,"x"]}');
  const copy = copyData(input); assert.deepEqual(copy, input); assert.notEqual(copy.a, input.a);
  assert.equal(Object.getPrototypeOf(copy), Object.prototype); assert.equal(Object.hasOwn(copy, '__proto__'), true);
  assert.equal(freezeData(copy), copy); assert.equal(Object.isFrozen(copy.a), true);
  const shared = {}; assert.deepEqual(copyData([shared, shared]), [{}, {}]);
  assert.doesNotThrow(() => assertKey('x')); assert.throws(() => assertKey(1));
});
test('rejects cycles, sparse arrays, non-JSON values and accessors without invoking them', () => {
  const cycle = {}; cycle.self = cycle; const getter = { get x() { assert.fail('Getter invoked'); } };
  const hidden = Object.defineProperty({}, 'x', { value: 1 });
  for (const input of [cycle, getter, hidden, [, 1], { [Symbol('x')]: 1 }, new Map(), Infinity, undefined, 1n, () => {}]) {
    assert.throws(() => copyData(input), TypeError);
  }
});
