import test from 'node:test';
import assert from 'node:assert/strict';
import { SerialIdGenerator } from '../src/core/identity.js';

test('IDs are serial, namespaced, and restorable', () => {
  const ids = new SerialIdGenerator('item');
  assert.equal(ids.next(), 'item:1'); assert.equal(ids.next(), 'item:2');
  const saved = ids.snapshot(); const restored = new SerialIdGenerator(saved.prefix, saved.nextSerial);
  assert.equal(restored.next(), ids.next());
  saved.nextSerial = 1; assert.equal(ids.next(), 'item:4');
  assert.equal(new SerialIdGenerator().next(), 'instance:1');
});
test('invalid namespaces and serials fail; exhausted IDs never wrap', () => {
  for (const prefix of ['', 'a:b', null]) assert.throws(() => new SerialIdGenerator(prefix));
  for (const serial of [0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => new SerialIdGenerator('x', serial));
  const ids = new SerialIdGenerator('x', Number.MAX_SAFE_INTEGER - 1);
  assert.equal(ids.next(), 'x:' + (Number.MAX_SAFE_INTEGER - 1));
  assert.throws(() => ids.next(), /exhausted/); assert.throws(() => ids.next(), /exhausted/);
});
