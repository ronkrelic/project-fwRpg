import test from 'node:test';
import assert from 'node:assert/strict';
import { RealClock, ManualClock } from '../src/core/clock.js';

test('manual clock advances deterministically without ambient time', () => {
  const clock = new ManualClock(100); assert.equal(clock.now(), 100);
  assert.equal(clock.advance(25), 125); assert.equal(clock.advance(0), 125);
  assert.equal(new ManualClock().now(), 0);
});
test('invalid clock values never corrupt state', () => {
  for (const value of [NaN, Infinity, '3']) assert.throws(() => new ManualClock(value));
  const clock = new ManualClock(10);
  for (const delta of [-1, Infinity, NaN, '2']) assert.throws(() => clock.advance(delta));
  assert.equal(clock.now(), 10);
  assert.throws(() => new ManualClock(Number.MAX_VALUE).advance(Number.MAX_VALUE));
});
test('real wrapper invokes injected provider on each read', () => {
  let time = 40; const clock = new RealClock(() => time);
  assert.equal(clock.now(), 40); time = 41; assert.equal(clock.now(), 41);
  assert.throws(() => new RealClock(null));
  assert.throws(() => new RealClock(() => Infinity).now());
});
