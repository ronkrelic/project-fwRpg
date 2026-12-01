import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';

test('ordered delivery, topic isolation, and clean repeated unsubscribe', () => {
  const bus = new EventBus(); const seen = [];
  const stop = bus.subscribe('hit', value => seen.push(value));
  bus.subscribe('other', () => assert.fail('Wrong topic'));
  assert.deepEqual(bus.publish('hit', 3), []);
  assert.deepEqual(seen, [3]);
  assert.equal(stop(), true); assert.equal(stop(), false);
  assert.deepEqual(bus.publish('hit', 4), []); assert.deepEqual(seen, [3]);
});
test('listener failures do not break delivery and are observable', () => {
  const bus = new EventBus(); const failure = new Error('Listener failed'); const seen = [];
  bus.subscribe('x', () => { throw failure; }); bus.subscribe('x', () => seen.push(1));
  assert.deepEqual(bus.publish('x'), [failure]); assert.deepEqual(seen, [1]);
});
test('publish uses a snapshot and duplicate subscriptions are independent', () => {
  const bus = new EventBus(); const seen = []; let stop;
  bus.subscribe('x', () => { seen.push('a'); stop(); });
  stop = bus.subscribe('x', () => seen.push('b'));
  bus.publish('x'); bus.publish('x'); assert.deepEqual(seen, ['a', 'b', 'a']);
  const listener = () => seen.push('c'); const first = bus.subscribe('y', listener);
  bus.subscribe('y', listener); first(); bus.publish('y'); assert.equal(seen.at(-1), 'c');
});
test('invalid subscriptions are rejected', () => {
  const bus = new EventBus();
  assert.throws(() => bus.subscribe('', () => {}), TypeError);
  assert.throws(() => bus.subscribe('x', null), TypeError);
});
