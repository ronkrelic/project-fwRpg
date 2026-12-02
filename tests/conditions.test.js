/**
 * Conditions contracts: deterministic manual time, real stat/pool authorities,
 * independent characters and observable no-mutation failures. No test sleeps.
 * The names deliberately expose discovery in the node:test runner output.
 * @module tests/conditions
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { ConditionSystem, registerCondition } from '../src/systems/conditions.js';

/** Real authorities isolate each fixture; shared definitions never share a ledger. */
function world() {
  const registry = new DefinitionRegistry(); const events = new EventBus(); const clock = new ManualClock(100);
  registerStat(registry, { key: 'power', name: 'Power', base: 10 });
  registerStat(registry, { key: 'maximum', name: 'Maximum', base: 100 });
  registerPool(registry, { key: 'hp', name: 'HP', stat: 'maximum' });
  const make = self => {
    const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator(self), keys: ['power', 'maximum'] });
    const pools = new PoolSystem({ registry, events, clock, targets: new Map([[self, stats]]) }); pools.open(self, 'hp', 50);
    const services = { registry, events, clock, self, stats, pools, tickMs: 10 };
    return { stats, pools, services, c: new ConditionSystem(services), hp: () => pools.read(self, 'hp').current };
  };
  const add = (key, options = {}) => registerCondition(registry, { key, name: key, effects: {}, ...options });
  return { registry, events, clock, make, add, ...make('hero') };
}
/** Exact snapshots prove rejected operations did not touch any authority or anchor. */
function capture(w) { return [w.c.snapshot(), w.stats.snapshot(), w.pools.snapshot()]; }
/** Restored stats already carry recipes; binding must check, not install them again. */
function resume(w, initial = 9000) {
  const clock = new ManualClock(initial); const events = new EventBus(); const snapshot = w.c.snapshot();
  const stats = StatBlock.restore(w.stats.snapshot(), { registry: w.registry, events });
  const pools = PoolSystem.restore(w.pools.snapshot(), { registry: w.registry, events, clock, targets: new Map([['hero', stats]]) });
  const c = ConditionSystem.restore(snapshot, { registry: w.registry, events, clock });
  c.bind({ stats, pools }); return { c, stats, pools, clock, events };
}

test('conditions lifecycle belongs to two independent interleaved characters', () => {
  const w = world(); const b = w.make('other'); const applied = []; const removed = [];
  w.add('stun', { duration: { rounds: 2 }, effects: { statModifiers: [{ stat: 'power', value: -2 }], prevents: ['act', 'cast'] } });
  w.events.subscribe('condition.applied', p => applied.push(p)); w.events.subscribe('condition.removed', p => removed.push(p));
  const receipt = w.c.apply('stun', 'trap'); b.c.apply('stun', 'spell');
  assert.equal(w.stats.get('power'), 8); assert.equal(b.stats.get('power'), 8);
  assert.ok(Object.isFrozen(receipt)); assert.ok(Object.isFrozen(receipt.remaining));
  assert.equal(w.c.isPrevented('cast'), true); assert.equal(w.c.isPrevented('move'), false);
  w.c.advanceRounds(1); assert.deepEqual(w.c.remaining('stun'), { rounds: 1 });
  assert.deepEqual(b.c.remaining('stun'), { rounds: 2 });
  w.c.remove('stun', 'cure'); assert.equal(w.stats.get('power'), 10); assert.equal(b.c.has('stun'), true);
  assert.equal(w.c.isPrevented('act'), false); assert.equal(removed[0].reason, 'cure');
  assert.ok(Object.isFrozen(applied[0])); assert.equal(w.c.remove('stun'), null);
  b.c.advanceRounds(2); assert.equal(b.stats.get('power'), 10); assert.equal(b.c.has('stun'), false);
});

test('conditions final round deals its final stack-scaled dose before expiry uninstall', () => {
  const w = world(); const expired = [];
  w.add('poison', { duration: { rounds: 2 }, stacking: 'stack', maxStacks: 3,
    effects: { statModifiers: [{ stat: 'power', value: -1 }], poolPerTick: [{ pool: 'hp', amount: -2 }], prevents: ['cast'] } });
  for (let i = 0; i < 3; i++) w.c.apply('poison');
  assert.equal(w.stats.get('power'), 7); w.events.subscribe('condition.expired', p => expired.push(p));
  w.c.advanceRounds(1); assert.equal(w.hp(), 44); assert.deepEqual(w.c.remaining('poison'), { rounds: 1 });
  w.c.advanceRounds(1); assert.equal(w.hp(), 38); assert.equal(w.stats.get('power'), 10);
  assert.equal(w.c.isPrevented('cast'), false); assert.equal(expired.length, 1);
  assert.equal(expired[0].reason, 'expired'); assert.ok(Object.isFrozen(expired[0]));
});

test('conditions default refresh resets rather than extends and stack cap refreshes without another copy', () => {
  const w = world(); w.add('fresh', { duration: { rounds: 3 } });
  w.c.apply('fresh'); w.c.advanceRounds(2); w.c.apply('fresh');
  assert.deepEqual(w.c.remaining('fresh'), { rounds: 3 }); assert.equal(w.c.detail('fresh').stacks, 1);
  w.add('copies', { duration: { rounds: 3 }, stacking: 'stack', maxStacks: 2, effects: { statModifiers: [{ stat: 'power', value: 2 }], poolPerTick: [{ pool: 'hp', amount: 3 }] } });
  w.c.apply('copies'); w.c.apply('copies'); w.c.advanceRounds(2); assert.equal(w.hp(), 62);
  w.c.apply('copies', 'cap'); assert.equal(w.c.detail('copies').stacks, 2);
  assert.deepEqual(w.c.remaining('copies'), { rounds: 3 }); assert.equal(w.stats.get('power'), 14);
  w.c.advanceRounds(1); assert.equal(w.hp(), 68);
});

test('conditions reject policy leaves every authority and reason unchanged', () => {
  const w = world(); w.add('once', { stacking: 'reject', effects: { statModifiers: [{ stat: 'power', value: 1 }] } });
  w.c.apply('once', 'first'); const before = capture(w);
  assert.throws(() => w.c.apply('once', 'second'), /rejected/); assert.deepEqual(capture(w), before);
});

test('conditions clock reads are pure at one-ms-left and exactly-at-expiry', () => {
  const w = world(); w.add('blessing', { duration: { ms: 20 }, effects: { statModifiers: [{ stat: 'power', value: 5 }], prevents: ['cast'] } });
  w.c.apply('blessing'); w.clock.advance(19); assert.deepEqual(w.c.remaining('blessing'), { ms: 1 });
  let before = capture(w); w.c.active(); w.c.has('blessing'); w.c.detail('blessing'); w.c.isPrevented('cast');
  assert.deepEqual(capture(w), before); w.clock.advance(1); before = capture(w);
  assert.equal(w.c.has('blessing'), false); assert.equal(w.c.detail('blessing'), null); assert.equal(w.c.isPrevented('cast'), false);
  assert.equal(w.c.remaining('blessing'), null); assert.deepEqual(w.c.active(), []); assert.deepEqual(capture(w), before);
  assert.equal(w.stats.get('power'), 15); w.c.settle(); assert.equal(w.stats.get('power'), 10);
});

test('conditions settlement carries partial intervals, caps at deadline and never invents a fractional dose', () => {
  const w = world(); w.add('fever', { duration: { ms: 25 }, effects: { poolPerTick: [{ pool: 'hp', amount: -3 }] } });
  w.c.apply('fever'); w.clock.advance(9); w.c.settle(); assert.equal(w.hp(), 50);
  w.clock.advance(1); w.c.settle(); assert.equal(w.hp(), 47);
  w.clock.advance(14); w.c.settle(); assert.equal(w.hp(), 44); assert.deepEqual(w.c.remaining('fever'), { ms: 1 });
  w.clock.advance(100); w.c.settle(); assert.equal(w.hp(), 44); assert.equal(w.c.has('fever'), false);
  w.c.settle(); assert.equal(w.hp(), 44);
});

test('conditions clock stacks are copies and exactly-at-interval-expiry ticks', () => {
  const w = world(); w.add('venom', { duration: { ms: 20 }, stacking: 'stack', maxStacks: 3,
    effects: { poolPerTick: [{ pool: 'hp', amount: -2 }], statModifiers: [{ stat: 'power', value: -1 }] } });
  w.c.apply('venom'); w.c.apply('venom'); w.c.apply('venom'); w.clock.advance(20); w.c.settle();
  assert.equal(w.hp(), 38); assert.equal(w.stats.get('power'), 10);
});

test('conditions two domains do not advance one another and indefinite ticks only on explicit calls', () => {
  const w = world(); w.add('round', { duration: { rounds: 2 } }); w.add('clock', { duration: { ms: 20 } });
  w.add('curse', { effects: { poolPerTick: [{ pool: 'hp', amount: -1 }], prevents: ['act'] } });
  for (const key of ['round', 'clock', 'curse']) w.c.apply(key);
  w.clock.advance(10); w.c.settle(); assert.deepEqual(w.c.remaining('round'), { rounds: 2 }); assert.equal(w.hp(), 49);
  w.c.advanceRounds(1); assert.deepEqual(w.c.remaining('clock'), { ms: 10 }); assert.equal(w.hp(), 48);
  assert.equal(w.c.remaining('curse'), null); assert.equal(w.c.has('curse'), true);
  w.clock.advance(100); w.c.settle(); assert.equal(w.c.has('curse'), true); assert.equal(w.c.isPrevented('act'), true);
  w.c.remove('curse'); assert.equal(w.c.isPrevented('act'), false);
});

test('conditions reapplication resets clock settlement anchor and may replace an elapsed reject entry', () => {
  const w = world(); w.add('timed', { duration: { ms: 20 }, effects: { poolPerTick: [{ pool: 'hp', amount: -1 }] } });
  w.c.apply('timed'); w.clock.advance(15); w.c.apply('timed'); w.c.settle(); assert.equal(w.hp(), 50);
  assert.deepEqual(w.c.remaining('timed'), { ms: 20 }); w.clock.advance(10); w.c.settle(); assert.equal(w.hp(), 49);
  w.add('reject-timed', { stacking: 'reject', duration: { ms: 1 }, effects: { statModifiers: [{ stat: 'power', value: 1 }] } });
  w.c.apply('reject-timed'); w.clock.advance(1); w.c.apply('reject-timed'); assert.equal(w.stats.get('power'), 11);
});

test('conditions atomic apply rejects late bad stats, overflow and invalid reasons with no entries or recipes', () => {
  const w = world(); w.add('bad', { effects: { statModifiers: [{ stat: 'power', value: 2 }, { stat: 'missing', value: 1 }] } });
  const before = capture(w); assert.throws(() => w.c.apply('bad'), /Unknown/); assert.deepEqual(capture(w), before);
  w.add('huge', { stacking: 'stack', maxStacks: 3, effects: { statModifiers: [{ stat: 'power', value: Number.MAX_VALUE }] } });
  w.c.apply('huge'); const huge = capture(w); assert.throws(() => w.c.apply('huge'), /Finite/); assert.deepEqual(capture(w), huge);
  assert.throws(() => w.c.apply('bad', {}), /reason/); assert.deepEqual(capture(w), huge);
});

test('conditions round transaction rejects a late invalid pool before any dose or countdown', () => {
  const w = world(); w.add('good', { duration: { rounds: 2 }, effects: { poolPerTick: [{ pool: 'hp', amount: -2 }] } });
  w.add('badpool', { duration: { rounds: 1 }, effects: { poolPerTick: [{ pool: 'missing', amount: 1 }] } });
  w.c.apply('good'); w.c.apply('badpool'); const before = capture(w); const seen = [];
  w.events.subscribe('pool.changed', p => seen.push(p));
  assert.throws(() => w.c.advanceRounds(2), /Unknown|not open/); assert.deepEqual(capture(w), before); assert.deepEqual(seen, []);
  assert.throws(() => w.c.advanceRounds(-1)); assert.throws(() => w.c.advanceRounds(0.5)); assert.deepEqual(capture(w), before);
});

test('conditions round-first ordering preserves per-dose clamping and expiry maxima until batch end', () => {
  const w = world(); const deltas = [];
  w.add('hurt', { duration: { rounds: 2 }, effects: { poolPerTick: [{ pool: 'hp', amount: -80 }] } });
  w.add('heal', { duration: { rounds: 2 }, effects: { poolPerTick: [{ pool: 'hp', amount: 60 }] } });
  w.c.apply('hurt'); w.c.apply('heal'); w.events.subscribe('pool.changed', p => deltas.push(p.current));
  w.c.advanceRounds(2); assert.deepEqual(deltas, [0, 60, 0, 60]); assert.equal(w.hp(), 60);
  w.add('max', { duration: { rounds: 1 }, effects: { statModifiers: [{ stat: 'maximum', value: 100 }] } });
  w.add('fill', { duration: { rounds: 2 }, effects: { poolPerTick: [{ pool: 'hp', amount: 80 }] } });
  w.c.apply('max'); w.c.apply('fill'); w.c.advanceRounds(2);
  assert.equal(deltas.at(-1), 200); assert.equal(w.stats.get('maximum'), 100);
  // Pool maximum clamping remains PoolSystem policy, not a second condition rule.
  assert.equal(w.hp(), 100);
});

test('conditions observers see complete batch ledger and cannot reenter or save a mutation', () => {
  const w = world(); w.add('short', { duration: { rounds: 1 }, effects: { poolPerTick: [{ pool: 'hp', amount: -1 }] } });
  w.c.apply('short'); const seen = []; const errors = [];
  w.events.subscribe('pool.changed', () => {
    seen.push(w.c.has('short'));
    // EventBus catches listener exceptions, so assert OUTSIDE the listener.
    for (const operation of [() => w.c.apply('short'), () => w.c.snapshot()]) {
      try { operation(); } catch (error) { errors.push(error.message); }
    }
  });
  w.c.advanceRounds(1); assert.deepEqual(seen, [false]);
  assert.equal(errors.length, 2); assert.ok(errors.every(message => message.includes('progress')));
});

test('conditions snapshot roundtrip rebases pending whole and partial intervals without offline time or reinstall', () => {
  const w = world(); w.add('clock', { duration: { ms: 40 }, effects: { statModifiers: [{ stat: 'power', value: 2 }], poolPerTick: [{ pool: 'hp', amount: -1 }] } });
  w.add('round', { duration: { rounds: 3 }, stacking: 'stack', maxStacks: 2, effects: { statModifiers: [{ stat: 'power', value: 1 }] } });
  w.add('forever'); w.c.apply('clock'); w.c.apply('round'); w.c.apply('round'); w.c.apply('forever'); w.c.advanceRounds(1); w.clock.advance(15);
  const snapshot = w.c.snapshot(); const r = resume(w); assert.deepEqual(r.c.snapshot(), snapshot);
  assert.equal(r.stats.get('power'), 14); assert.deepEqual(r.stats.snapshot(), w.stats.snapshot());
  r.c.settle(); assert.equal(r.pools.read('hero', 'hp').current, 49);
  r.clock.advance(5); r.c.settle(); assert.equal(r.pools.read('hero', 'hp').current, 48);
  r.clock.advance(20); r.c.settle(); assert.equal(r.stats.get('power'), 12);
  r.c.advanceRounds(2); assert.equal(r.stats.get('power'), 10); assert.equal(r.c.has('forever'), true);
  assert.equal(w.stats.get('power'), 14); assert.equal(w.c.has('clock'), true);
});

test('conditions pure expired snapshots retain pending doses and normal post-restore recipe uninstall', () => {
  const w = world(); w.add('late', { duration: { ms: 20 }, effects: { statModifiers: [{ stat: 'power', value: 5 }], poolPerTick: [{ pool: 'hp', amount: -2 }] } });
  w.c.apply('late'); w.clock.advance(100); const state = w.c.snapshot();
  assert.deepEqual(state.entries[0].remaining, { ms: 0 }); assert.equal(state.entries[0].elapsed, 20);
  const r = resume(w); assert.equal(r.c.has('late'), false); assert.equal(r.stats.get('power'), 15);
  r.c.settle(); assert.equal(r.stats.get('power'), 10); assert.equal(r.pools.read('hero', 'hp').current, 46);
  assert.deepEqual(r.c.snapshot().entries, []);
});

test('conditions registration rejects malformed closed vocabulary without inserting', () => {
  const w = world(); const before = capture(w);
  for (const options of [
    { duration: {} }, { duration: { rounds: 1, ms: 1 } }, { duration: { rounds: 0 } }, { duration: { ms: -1 } },
    { stacking: 'extend' }, { stacking: 'stack' }, { stacking: 'stack', maxStacks: 0 }, { maxStacks: 2 },
    { effects: { movement: [] } }, { effects: { prevents: [4] } }, { effects: { statModifiers: [{ stat: 'power', value: Infinity }] } },
    { effects: { poolPerTick: [{ pool: 'hp', amount: 1, trigger: 'hit' }] } }
  ]) {
    assert.throws(() => w.add('invalid', options)); assert.equal(w.registry.has('invalid'), false);
  }
  w.registry.register('generic-bad', { key: 'generic-bad', name: 'Bad', effects: { fear: [] } });
  assert.throws(() => w.c.apply('generic-bad')); assert.throws(() => w.c.apply('unknown')); assert.deepEqual(capture(w), before);
  w.add('valid'); assert.throws(() => w.add('valid'), /Duplicate/);
});

test('conditions restore validates malformed shapes, domains, stacks, keys and recipe consistency', () => {
  const w = world(); w.add('r', { duration: { rounds: 3 } }); w.add('t', { duration: { ms: 20 } }); w.add('i');
  w.c.apply('r'); const valid = w.c.snapshot(); const row = valid.entries[0]; const before = capture(w);
  for (const state of [ {}, { ...valid, version: 1 }, { ...valid, entries: {} },
    { ...valid, entries: [row, row] }, { ...valid, entries: [{ ...row, key: 'unknown' }] },
    { ...valid, entries: [{ ...row, stacks: 0 }] }, { ...valid, entries: [{ ...row, stacks: 2 }] },
    { ...valid, entries: [{ ...row, remaining: { rounds: 0 } }] }, { ...valid, entries: [{ ...row, remaining: { rounds: 4 } }] },
    { ...valid, entries: [{ ...row, remaining: { ms: 2 } }] }, { ...valid, entries: [{ ...row, elapsed: 1 }] },
    { ...valid, entries: [{ ...row, key: 'i', remaining: { ms: 1 } }] },
    { ...valid, entries: [{ ...row, key: 't', remaining: { ms: 19 }, elapsed: 2 }] },
    { ...valid, tickMs: 0 }
  ]) assert.throws(() => ConditionSystem.restore(state, { registry: w.registry, events: w.events, clock: w.clock }));
  assert.deepEqual(capture(w), before);
  w.add('buff', { effects: { statModifiers: [{ stat: 'power', value: 1 }] } }); w.c.apply('buff');
  const r = ConditionSystem.restore(w.c.snapshot(), w.services); w.stats.removeSource('condition:buff');
  assert.throws(() => r.bind({ stats: w.stats, pools: w.pools }), /Conflicting/);
});

test('conditions bad settlement preflight and backward clock leave live state untouched', () => {
  const w = world(); w.add('bad', { duration: { ms: 20 }, effects: { poolPerTick: [{ pool: 'missing', amount: -1 }] } });
  w.c.apply('bad'); w.clock.advance(10); const before = capture(w);
  assert.throws(() => w.c.settle()); assert.deepEqual(capture(w), before);
  let now = 100; const c = new ConditionSystem({ ...w.services, clock: { now: () => now } });
  w.add('indefinite'); c.apply('indefinite'); now = 99;
  assert.throws(() => c.settle(), /backward/); now = 100; assert.equal(c.has('indefinite'), true);
});

/** Frozen views are safe to hand directly to game policy without sharing ledger objects. */
test('conditions detached frozen reads and reserved recipe collisions cannot mutate the ledger', () => {
  const w = world(); w.add('buff', { duration: { rounds: 2 }, effects: { statModifiers: [{ stat: 'power', value: 1 }] } });
  w.c.apply('buff'); const before = capture(w); const active = w.c.active();
  assert.ok(Object.isFrozen(active)); assert.ok(Object.isFrozen(active[0])); assert.ok(Object.isFrozen(active[0].remaining));
  assert.throws(() => active.push({})); assert.throws(() => { active[0].remaining.rounds = 100; });
  assert.deepEqual(capture(w), before); w.c.remove('buff');
  w.stats.applyModifier({ id: 'condition:buff', source: 'foreign', effects: [{ key: 'power', type: 'flat', value: 9 }] });
  const collision = capture(w); assert.throws(() => w.c.apply('buff'), /Duplicate/); assert.deepEqual(capture(w), collision);
});
