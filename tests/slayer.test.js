/**
 * Slayer's explicit lifecycle and real cross-authority transaction proofs.
 * No mocks replace the item authority or event bus. Assertions on observations
 * run outside listeners because the event core deliberately isolates failures.
 * @module tests/slayer
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { SlayerSystem } from '../src/systems/slayer.js';
import { EventBus } from '../src/core/events.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { runTransaction } from '../src/core/transactions.js';

/** Independent real authorities: slayer never receives an inventory reference. */
function world() {
  const events = new EventBus(); const registry = new DefinitionRegistry();
  registerItem(registry, { key: 'token', name: 'Token', stackable: true, maxStack: 100 });
  const items = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('slayer-test') });
  const slayer = new SlayerSystem({ events }); const seen = [];
  for (const topic of ['slayer.assigned', 'slayer.progressed', 'slayer.completed', 'slayer.claimed', 'slayer.cancelled', 'item.added']) {
    events.subscribe(topic, payload => seen.push([topic, payload]));
  }
  return { events, slayer, items, seen };
}
/** Authored rewards are opaque JSON, not formulas or inventory commands. */
const task = () => ({ kind: 'rat', required: 2, reward: { item: 'token', count: 3 } });
/** Complete without claiming; the exact same assignment occupies the slot. */
function complete(slayer) { slayer.assign(task()); slayer.recordKill('rat'); slayer.recordKill('rat'); }
const op = (name, authority, request) => ({ name, authority, request });

test('slayer: assign record complete deferred claim opens the slot', () => {
  const { slayer, items, seen } = world();
  slayer.assign(task()); assert.equal(slayer.task.status, 'live');
  slayer.recordKill('rat'); assert.equal(slayer.task.count, 1);
  slayer.recordKill('rat'); assert.equal(slayer.task.status, 'completed-unclaimed');
  assert.equal(slayer.streak, 0); assert.equal(items.count('token'), 0);
  assert.deepEqual(slayer.claim(), task().reward);
  assert.equal(slayer.task, null); assert.equal(slayer.streak, 1);
  assert.equal(items.count('token'), 0); // Payout remains the game's responsibility.
  assert.deepEqual(seen.map(([topic]) => topic), ['slayer.assigned', 'slayer.progressed', 'slayer.progressed', 'slayer.completed', 'slayer.claimed']);
  slayer.assign(task()); assert.equal(slayer.task.count, 0);
});

test('slayer: occupied live and completed slots refuse assign by operation name', () => {
  const { slayer, seen } = world(); slayer.assign(task()); const before = slayer.snapshot();
  assert.throws(() => slayer.assign(task()), /slayer.assign/);
  assert.deepEqual(slayer.snapshot(), before); assert.equal(seen.length, 1);
  slayer.recordKill('rat'); slayer.recordKill('rat');
  assert.throws(() => slayer.assign(task()), /slayer.assign/);
});

test('slayer: thin kills without a matching live task leave no history or events', () => {
  const { slayer, seen } = world(); assert.equal(slayer.recordKill('rat'), false);
  assert.deepEqual(seen, []); slayer.assign(task());
  assert.equal(slayer.recordKill('bat'), false); assert.equal(slayer.task.count, 0);
  slayer.recordKill('rat'); slayer.recordKill('rat'); const before = slayer.snapshot(); const n = seen.length;
  assert.equal(slayer.recordKill('rat'), false); assert.deepEqual(slayer.snapshot(), before);
  assert.equal(seen.length, n);
});

test('slayer: streak increments only on claim and cancel resets it', () => {
  const { slayer } = world(); complete(slayer); assert.equal(slayer.streak, 0);
  slayer.claim(); complete(slayer); assert.equal(slayer.streak, 1); slayer.claim();
  assert.equal(slayer.streak, 2); slayer.assign(task()); slayer.recordKill('rat');
  slayer.cancel(); assert.equal(slayer.task, null); assert.equal(slayer.streak, 0);
  complete(slayer); slayer.cancel(); assert.equal(slayer.streak, 0);
});

test('slayer: premature repeated claim and absent cancel refuse without events', () => {
  const { slayer, seen } = world();
  assert.throws(() => slayer.claim(), /slayer.claim/);
  assert.throws(() => slayer.cancel(), /slayer.cancel/);
  slayer.assign(task()); assert.throws(() => slayer.claim(), /slayer.claim/);
  slayer.recordKill('rat'); slayer.recordKill('rat'); slayer.claim();
  const n = seen.length; assert.throws(() => slayer.claim(), /slayer.claim/);
  assert.equal(slayer.streak, 1); assert.equal(seen.length, n);
});

test('slayer: transaction claim and items install together before either notification', () => {
  const { slayer, items, events } = world(); complete(slayer); const views = [];
  for (const topic of ['slayer.claimed', 'item.added']) events.subscribe(topic, () => views.push([slayer.task, slayer.streak, items.count('token')]));
  const reward = slayer.task.reward;
  runTransaction([op('claim', slayer, { type: 'claim' }), op('reward', items, [{ type: 'add', ...reward }])]);
  assert.deepEqual(views, [[null, 1, 3], [null, 1, 3]]);
  assert.equal(slayer.task, null); assert.equal(items.count('token'), 3);
});

test('slayer: later item plan refusal installs and publishes neither authority', () => {
  const { slayer, items, seen } = world(); complete(slayer); seen.length = 0;
  const before = slayer.snapshot(); const inventory = items.snapshot();
  assert.throws(() => runTransaction([op('claim', slayer, { type: 'claim' }), op('bad reward', items, [{ type: 'add', item: 'missing', count: 3 }])]), /bad reward/);
  assert.deepEqual(slayer.snapshot(), before); assert.deepEqual(items.snapshot(), inventory); assert.deepEqual(seen, []);
});

test('slayer: earlier item plan is untouched when slayer claim refuses', () => {
  const { slayer, items, seen } = world(); const before = items.snapshot();
  assert.throws(() => runTransaction([op('reward', items, [{ type: 'add', item: 'token', count: 3 }]), op('claim', slayer, { type: 'claim' })]), /claim.*slayer.claim/);
  assert.deepEqual(items.snapshot(), before); assert.deepEqual(slayer.snapshot(), { task: null, streak: 0 }); assert.deepEqual(seen, []);
});

test('slayer: validateOnly and opaque cumulative plans never edit earlier tokens', () => {
  const { slayer, seen } = world(); const a = slayer.planTransaction({ type: 'assign', task: task() });
  const b = slayer.planTransaction({ type: 'recordKill', kind: 'rat' }, a);
  assert.ok(Object.isFrozen(a)); assert.deepEqual(Object.keys(a), []); assert.ok(Object.isFrozen(b));
  assert.deepEqual(slayer.snapshot(), { task: null, streak: 0 }); assert.deepEqual(seen, []);
  assert.throws(() => slayer.planTransaction({ type: 'claim' }, {}), /Unknown slayer plan/);
  runTransaction([op('assign', slayer, { type: 'assign', task: task() })], { validateOnly: true });
  assert.equal(slayer.task, null); assert.deepEqual(seen, []);
  runTransaction([op('assign', slayer, { type: 'assign', task: task() }), op('kill', slayer, { type: 'recordKill', kind: 'rat' }), op('kill', slayer, { type: 'recordKill', kind: 'rat' }), op('claim', slayer, { type: 'claim' })]);
  assert.equal(slayer.streak, 1); assert.equal(slayer.task, null);
  // Forking the earlier token still starts at count zero, not the later plan.
  const fork = slayer.planTransaction({ type: 'recordKill', kind: 'rat' }, a);
  assert.throws(() => slayer.planTransaction({ type: 'claim' }, fork), /slayer.claim/);
});

test('slayer: transaction cancel resets streak and rolls back on plan refusal', () => {
  const { slayer, items, seen } = world(); complete(slayer); slayer.claim(); slayer.assign(task());
  const before = slayer.snapshot(); seen.length = 0;
  assert.throws(() => runTransaction([op('cancel', slayer, { type: 'cancel' }), op('cost', items, [{ type: 'remove', item: 'token', count: 1 }])]), /cost/);
  assert.deepEqual(slayer.snapshot(), before); assert.deepEqual(seen, []);
  runTransaction([op('cancel', slayer, { type: 'cancel' }), op('items', items, [])]);
  assert.equal(slayer.streak, 0); assert.equal(slayer.task, null); assert.equal(seen[0][0], 'slayer.cancelled');
});

test('slayer: linked observers cannot mutate slayer or items during publication', () => {
  const { slayer, items, events } = world(); complete(slayer); const results = [];
  events.subscribe('slayer.claimed', () => {
    for (const change of [() => slayer.assign(task()), () => slayer.recordKill('rat'), () => slayer.claim(), () => slayer.cancel(), () => items.add('token', 1)]) {
      try { change(); results.push(false); } catch { results.push(true); }
    }
  });
  runTransaction([op('claim', slayer, { type: 'claim' }), op('reward', items, [{ type: 'add', item: 'token', count: 3 }])]);
  assert.deepEqual(results, Array(5).fill(true)); assert.equal(items.count('token'), 3);
});

test('slayer: authored input reads snapshots and receipts cannot alias state', () => {
  const { slayer, seen } = world(); const input = task(); slayer.assign(input); input.reward.count = 999;
  assert.equal(slayer.task.reward.count, 3); assert.ok(Object.isFrozen(slayer.task.reward));
  assert.ok(Object.isFrozen(seen[0][1])); const saved = slayer.snapshot(); saved.task.count = 1;
  assert.equal(slayer.task.count, 0);
});

test('slayer: save restore preserves live completed and empty task plus streak silently', () => {
  const { slayer, events, seen } = world(); complete(slayer); slayer.claim(); slayer.assign(task());
  for (const status of ['live', 'completed-unclaimed', 'empty']) {
    if (status === 'completed-unclaimed') { slayer.recordKill('rat'); slayer.recordKill('rat'); }
    if (status === 'empty') slayer.claim();
    const saved = JSON.parse(JSON.stringify(slayer.snapshot())); const n = seen.length;
    const restored = SlayerSystem.restore(saved, { events });
    assert.notEqual(restored, slayer); assert.deepEqual(restored.snapshot(), saved); assert.equal(seen.length, n);
    saved.streak = 100; assert.notEqual(restored.streak, 100);
  }
});

test('slayer: invalid assignment and malformed snapshots refuse atomically', () => {
  const { slayer, events, seen } = world();
  for (const value of [{ ...task(), required: 0 }, { ...task(), required: 1.5 }, { ...task(), kind: '' }, { ...task(), extra: 1 }, { ...task(), reward: undefined }]) assert.throws(() => slayer.assign(value));
  assert.deepEqual(seen, []); assert.equal(slayer.task, null);
  for (const value of [{ task: null, streak: -1 }, { task: null, streak: 1.5 }, { task: null, streak: 0, extra: 1 }, { task: { ...task(), count: 2, status: 'live' }, streak: 0 }, { task: { ...task(), count: 3, status: 'completed-unclaimed' }, streak: 0 }]) assert.throws(() => SlayerSystem.restore(value, { events }));
  assert.deepEqual(seen, []);
});

test('slayer: streak overflow refuses claim without losing completed task', () => {
  const { events } = world(); const slayer = SlayerSystem.restore({ task: { ...task(), count: 2, status: 'completed-unclaimed' }, streak: Number.MAX_SAFE_INTEGER }, { events });
  const before = slayer.snapshot(); assert.throws(() => slayer.claim(), /slayer.claim/); assert.deepEqual(slayer.snapshot(), before);
});
