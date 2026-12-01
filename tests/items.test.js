/**
 * Deterministic ledger contract tests: run with node --test, without fixtures or installs.
 * Each test owns its registry, event bus and identity namespace so execution order
 * cannot change results. Add boundary cases here before changing ledger rules.
 * @module tests/items
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { MemoryStorage } from '../src/core/storage.js';

/** Build an isolated game boundary; captured events also prove failure atomicity. */
function setup(capacity = null) {
  const registry = new DefinitionRegistry();
  registerItem(registry, { key: 'potion', name: 'Potion', stackable: true, maxStack: 3, tags: ['heal'], value: 5 });
  registerItem(registry, { key: 'sword', name: 'Sword', stackable: false, description: 'Plain blade' });
  registerItem(registry, { key: 'arrow', name: 'Arrow', stackable: true, maxStack: 1 });
  const events = new EventBus(); const seen = [];
  for (const topic of ['item.added', 'item.removed', 'currency.changed', 'ledger.restored']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  const ids = new SerialIdGenerator('bag');
  const ledger = new InventoryLedger({ registry, events, ids, capacity });
  return { registry, events, ids, ledger, seen };
}

/** Compare before/after state as well as events, not merely the error message. */
function unchanged(context, operation, error) {
  const before = context.ledger.snapshot(); const count = context.seen.length;
  assert.throws(operation, error);
  assert.deepEqual(context.ledger.snapshot(), before);
  assert.equal(context.seen.length, count);
}

test('definitions preserve arbitrary fields through the existing immutable registry', () => {
  const { registry } = setup();
  assert.equal(registry.get('potion').value, 5);
  assert.deepEqual(registry.get('potion').tags, ['heal']);
  assert.equal(registry.get('sword').description, 'Plain blade');
  assert.throws(() => registerItem(registry, { key: 'potion', name: 'Again', stackable: false }), /Duplicate definition/);
  for (const patch of [{ name: '' }, { stackable: 1 }, { maxStack: 0 }, { maxStack: 1.5 }, { tags: [1] }]) {
    assert.throws(() => registerItem(registry, { key: 'bad', name: 'Bad', stackable: true, maxStack: 3, ...patch }));
    assert.equal(registry.has('bad'), false);
  }
});

test('counts pack across max-stack boundaries; maxStack one works', () => {
  const { ledger } = setup();
  assert.equal(ledger.count('potion'), 0);
  assert.equal(ledger.add('potion', 2), 2); assert.equal(ledger.usedCapacity, 1);
  assert.equal(ledger.add('potion'), 3); assert.equal(ledger.usedCapacity, 1);
  assert.equal(ledger.add('potion', 4), 7); assert.equal(ledger.usedCapacity, 3);
  assert.deepEqual(ledger.list().stacks, [{ key: 'potion', count: 7 }]);
  assert.equal(ledger.remove('potion', 4), 3); assert.equal(ledger.usedCapacity, 1);
  assert.equal(ledger.remove('potion', 3), 0); assert.deepEqual(ledger.list().stacks, []);
  ledger.add('arrow', 4); assert.equal(ledger.usedCapacity, 4);
});

test('unique instances keep identity and isolated data; removal is by exact serial', () => {
  const context = setup(); const { ledger } = context;
  const data = { durability: 10, sockets: ['ruby'] };
  const first = ledger.create('sword', data); const second = ledger.create('sword');
 * Deterministic ledger contract tests: run with node --test, without fixtures or installs.
 * Each test owns its registry, event bus and identity namespace so execution order
 * cannot change results. Add boundary cases here before changing ledger rules.
 * @module tests/items
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { MemoryStorage } from '../src/core/storage.js';

/** Build an isolated game boundary; captured events also prove failure atomicity. */
function setup(capacity = null) {
  const registry = new DefinitionRegistry();
  registerItem(registry, { key: 'potion', name: 'Potion', stackable: true, maxStack: 3, tags: ['heal'], value: 5 });
  registerItem(registry, { key: 'sword', name: 'Sword', stackable: false, description: 'Plain blade' });
  registerItem(registry, { key: 'arrow', name: 'Arrow', stackable: true, maxStack: 1 });
  const events = new EventBus(); const seen = [];
  for (const topic of ['item.added', 'item.removed', 'currency.changed', 'ledger.restored']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  const ids = new SerialIdGenerator('bag');
  const ledger = new InventoryLedger({ registry, events, ids, capacity });
  return { registry, events, ids, ledger, seen };
}

/** Compare before/after state as well as events, not merely the error message. */
function unchanged(context, operation, error) {
  const before = context.ledger.snapshot(); const count = context.seen.length;
  assert.throws(operation, error);
  assert.deepEqual(context.ledger.snapshot(), before);
  assert.equal(context.seen.length, count);
}

test('definitions preserve arbitrary fields through the existing immutable registry', () => {
  const { registry } = setup();
  assert.equal(registry.get('potion').value, 5);
  assert.deepEqual(registry.get('potion').tags, ['heal']);
  assert.equal(registry.get('sword').description, 'Plain blade');
  assert.throws(() => registerItem(registry, { key: 'potion', name: 'Again', stackable: false }), /Duplicate definition/);
  for (const patch of [{ name: '' }, { stackable: 1 }, { maxStack: 0 }, { maxStack: 1.5 }, { tags: [1] }]) {
    assert.throws(() => registerItem(registry, { key: 'bad', name: 'Bad', stackable: true, maxStack: 3, ...patch }));
    assert.equal(registry.has('bad'), false);
  }
});

test('counts pack across max-stack boundaries; maxStack one works', () => {
  const { ledger } = setup();
  assert.equal(ledger.count('potion'), 0);
  assert.equal(ledger.add('potion', 2), 2); assert.equal(ledger.usedCapacity, 1);
  assert.equal(ledger.add('potion'), 3); assert.equal(ledger.usedCapacity, 1);
  assert.equal(ledger.add('potion', 4), 7); assert.equal(ledger.usedCapacity, 3);
  assert.deepEqual(ledger.list().stacks, [{ key: 'potion', count: 7 }]);
  assert.equal(ledger.remove('potion', 4), 3); assert.equal(ledger.usedCapacity, 1);
  assert.equal(ledger.remove('potion', 3), 0); assert.deepEqual(ledger.list().stacks, []);
  ledger.add('arrow', 4); assert.equal(ledger.usedCapacity, 4);
});

test('unique instances keep identity and isolated data; removal is by exact serial', () => {
  const context = setup(); const { ledger } = context;
  const data = { durability: 10, sockets: ['ruby'] };
  const first = ledger.create('sword', data); const second = ledger.create('sword');
  data.sockets.push('changed');
  assert.equal(first.serial, 'bag:1'); assert.equal(second.serial, 'bag:2');
  assert.deepEqual(first.data, { durability: 10, sockets: ['ruby'] });
  assert.equal(ledger.getInstance(first.serial), first); assert.equal(ledger.count('sword'), 2);
  assert.equal(ledger.removeInstance(first.serial), first);
  assert.equal(ledger.getInstance(first.serial), undefined); assert.equal(ledger.count('sword'), 1);
  unchanged(context, () => ledger.removeInstance(first.serial), /Unknown instance/);
  assert.equal(ledger.create('sword').serial, 'bag:3');
});

test('invalid quantities, wrong operations and excessive removal fail atomically', () => {
  const context = setup(); const { ledger } = context; ledger.add('potion', 2);
  for (const count of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, '1']) {
    unchanged(context, () => ledger.add('potion', count));
    unchanged(context, () => ledger.remove('potion', count));
    unchanged(context, () => ledger.canAdd('sword', count));
  }
  unchanged(context, () => ledger.remove('potion', 3), /Insufficient item count/);
  unchanged(context, () => ledger.remove('arrow'), /Insufficient item count/);
  unchanged(context, () => ledger.add('sword'), /Use create/);
  unchanged(context, () => ledger.create('potion'), /Use add/);
  unchanged(context, () => ledger.remove('sword'), /Use removeInstance/);
  unchanged(context, () => ledger.create('sword', { bad: undefined }), /JSON/);
  unchanged(context, () => ledger.create('sword', []), /object/);
});

test('unknown keys always use registry errors, including queries', () => {
  const context = setup(); const { ledger } = context;
  for (const operation of [() => ledger.add('typo'), () => ledger.create('typo'), () => ledger.remove('typo'),
    () => ledger.count('typo'), () => ledger.canAdd('typo')]) {
    unchanged(context, operation, /Unknown definition: typo/);
  }
});

test('slot capacity checks the whole operation and never charges currency slots', () => {
  const context = setup(2); const { ledger } = context;
  assert.equal(ledger.capacity, 2); assert.equal(ledger.canAdd('potion', 6), true);
  assert.equal(ledger.canAdd('potion', 7), false);
  ledger.add('potion', 2); ledger.create('sword');
  assert.equal(ledger.canAdd('potion'), true); ledger.add('potion');
  unchanged(context, () => ledger.add('potion'), /capacity/);
  unchanged(context, () => ledger.create('sword'), /capacity/);
  ledger.setCurrency('gold', 100); assert.equal(ledger.usedCapacity, 2);
  ledger.remove('potion', 3); assert.equal(ledger.canAdd('sword'), true);
  const zero = setup(0); assert.equal(zero.ledger.canAdd('arrow'), false);
  unchanged(zero, () => zero.ledger.create('sword'), /capacity/);
  const unlimited = setup(); assert.equal(unlimited.ledger.capacity, null);
  unlimited.ledger.add('potion', 1000); assert.equal(unlimited.ledger.count('potion'), 1000);
  for (const capacity of [-1, 0.5, Infinity]) assert.throws(() => setup(capacity));
});

test('named currency counters support credit, debit, set, zero and safe special names', () => {
  const context = setup(); const { ledger } = context;
  assert.equal(ledger.currency('gold'), 0); assert.equal(ledger.changeCurrency('gold', 12), 12);
  assert.equal(ledger.changeCurrency('gold', -5), 7); assert.equal(ledger.setCurrency('gold', 0), 0);
  ledger.setCurrency('__proto__', 4); ledger.setCurrency('gems', 8);
  assert.equal(ledger.counters.__proto__, 4); assert.equal(ledger.currency('gems'), 8);
  unchanged(context, () => ledger.changeCurrency('gold', -1));
  for (const value of [-1, 0.5, Infinity, NaN, '1']) unchanged(context, () => ledger.setCurrency('gold', value));
  unchanged(context, () => ledger.changeCurrency('gold', 0.5));
  unchanged(context, () => ledger.setCurrency('', 1));
  ledger.setCurrency('gold', Number.MAX_SAFE_INTEGER);
  unchanged(context, () => ledger.changeCurrency('gold', 1));
});

test('views and event payloads cannot mutate authoritative state', () => {
  const { ledger, events } = setup();
  // A hostile observer cannot rewrite a payload or stop the committed operation.
  events.subscribe('item.added', payload => { payload.total = 900; });
  ledger.add('potion'); const instance = ledger.create('sword', { nested: { a: 1 } });
  assert.throws(() => { instance.data.nested.a = 7; }, TypeError);
  assert.throws(() => ledger.list().stacks.push({ key: 'potion', count: 9 }), TypeError);
  assert.throws(() => { ledger.list().stacks[0].count = 9; }, TypeError);
  assert.throws(() => { ledger.counters.gold = 100; }, TypeError);
  assert.throws(() => { ledger.capacity = 99; }, TypeError);
  const snapshot = ledger.snapshot(); snapshot.stacks[0].count = 99;
  assert.equal(ledger.count('potion'), 1); assert.equal(ledger.getInstance(instance.serial).data.nested.a, 1);
});

test('every successful mutation emits committed, sufficient immutable payloads', () => {
  const { ledger, events, seen } = setup();
  events.subscribe('item.added', payload => assert.equal(ledger.count(payload.key), payload.total));
  ledger.add('potion', 2); ledger.remove('potion');
  const instance = ledger.create('sword'); ledger.removeInstance(instance.serial);
  ledger.setCurrency('gold', 4); ledger.changeCurrency('gold', -1); ledger.changeCurrency('gold', 0);
  assert.deepEqual(seen.map(entry => entry.topic), ['item.added', 'item.removed', 'item.added', 'item.removed',
    'currency.changed', 'currency.changed', 'currency.changed']);
  assert.deepEqual(seen[0].payload, { key: 'potion', count: 2, total: 2 });
  assert.deepEqual(seen[1].payload, { key: 'potion', count: 1, total: 1 });
  assert.deepEqual(seen[2].payload, { key: 'sword', count: 1, total: 1, instance });
  assert.deepEqual(seen[3].payload, { key: 'sword', count: 1, total: 0, instance });
  assert.deepEqual(seen[5].payload, { name: 'gold', previous: 4, value: 3, delta: -1 });
  assert.equal(Object.isFrozen(seen[2].payload.instance.data), true);
});

test('storage round-trip is exact and future serials never reuse removed identities', async () => {
  const { ledger, registry, events, seen } = setup(8); const storage = new MemoryStorage();
  ledger.add('potion', 7); ledger.add('arrow');
  const first = ledger.create('sword', { quality: 'rare', stats: [1, 2] });
  const removed = ledger.create('sword'); ledger.removeInstance(removed.serial);
  ledger.setCurrency('gold', 0); ledger.setCurrency('__proto__', 20);
  const snapshot = ledger.snapshot(); await storage.save('bag', snapshot);
  const loaded = JSON.parse(JSON.stringify(await storage.load('bag')));
  const count = seen.length;
  const restored = InventoryLedger.restore(loaded, { registry, events });
  assert.deepEqual(restored.snapshot(), snapshot); assert.deepEqual(restored.list(), ledger.list());
  assert.equal(seen.length, count + 1); assert.equal(seen.at(-1).topic, 'ledger.restored');
  assert.deepEqual(seen.at(-1).payload, snapshot);
  loaded.instances[0].data.stats.push(9);
  assert.deepEqual(restored.getInstance(first.serial).data.stats, [1, 2]);
  assert.equal(restored.create('sword').serial, 'bag:3');
  const again = InventoryLedger.restore(restored.snapshot(), { registry, events });
  assert.equal(again.create('sword').serial, 'bag:4');
});

test('empty restores and all-removed histories preserve the next serial', () => {
  const { ledger, registry, events } = setup();
  assert.deepEqual(InventoryLedger.restore(ledger.snapshot(), { registry, events }).snapshot(), ledger.snapshot());
  ledger.removeInstance(ledger.create('sword').serial);
  const restored = InventoryLedger.restore(ledger.snapshot(), { registry, events });
  assert.equal(restored.create('sword').serial, 'bag:2');
});

test('malformed restores reject without mutation events or damage to a running ledger', () => {
  const context = setup(4); const { ledger, registry, events } = context;
  ledger.add('potion'); ledger.create('sword');
  const mutations = [s => { s.version = 3; }, s => { s.capacity = 0; }, s => { s.stacks[0].count = -1; },
    s => { s.stacks.push(s.stacks[0]); }, s => { s.instances.push(s.instances[0]); },
    s => { s.identity.nextSerial = 1; }, s => { s.identity = {}; }, s => { s.instances[0].serial = 'other:1'; },
    s => { s.instances[0].serial = 'bag:01'; }, s => { s.instances[0].data = []; },
    s => { s.counters.gold = -1; }, s => { s.stacks[0].key = 'missing'; }, s => { delete s.capacity; }];
  for (const mutate of mutations) {
    const snapshot = ledger.snapshot(); mutate(snapshot);
    unchanged(context, () => InventoryLedger.restore(snapshot, { registry, events }));
  }
});

test('safe-integer count and identity exhaustion boundaries reject without clamping', () => {
  const context = setup(); const { ledger, registry, events } = context;
  ledger.add('potion', Number.MAX_SAFE_INTEGER);
  unchanged(context, () => ledger.add('potion'), /quantity/);
  const ids = new SerialIdGenerator('end', Number.MAX_SAFE_INTEGER);
  const exhausted = new InventoryLedger({ registry, events, ids });
  assert.throws(() => exhausted.create('sword'), /exhausted/);
  assert.equal(exhausted.count('sword'), 0);
});


test('source-owned exemptions free only unique slots, persist, and clear safely', () => {
  const c = setup(2); const { ledger } = c;
  ledger.add('potion', 3); const a = ledger.create('sword');
  assert.equal(ledger.canAdd('sword'), false);
  ledger.setCapacityExemptions('quest', [a.serial]);
  assert.equal(ledger.usedCapacity, 1); assert.equal(ledger.canAdd('sword'), true);
  const b = ledger.create('sword');
  unchanged(c, () => ledger.setCapacityExemptions('quest', []), /capacity/);
  ledger.setCapacityExemptions('other', [a.serial]);
  ledger.setCapacityExemptions('quest', []);
  assert.equal(ledger.usedCapacity, 2); // Overlapping reasons never free two slots.
  const saved = ledger.snapshot();
  const restored = InventoryLedger.restore(saved, c);
  assert.deepEqual(restored.snapshot(), saved); assert.equal(restored.usedCapacity, 2);
  restored.removeInstance(b.serial); restored.setCapacityExemptions('other', []);
  assert.equal(restored.usedCapacity, 2);
  ledger.removeInstance(a.serial);
  assert.deepEqual(ledger.capacityExemptions('other'), []);
  for (const serials of [['missing'], [b.serial, b.serial], ['potion']]) {
    unchanged(c, () => ledger.setCapacityExemptions('bad', serials));
  }
  // Legacy v1 had no exemption field. Migration must not silently invent one.
  const legacy = setup().ledger.snapshot(); legacy.version = 1; delete legacy.exemptions;
  assert.deepEqual(InventoryLedger.restore(legacy, c).snapshot().exemptions, []);
});

test('malformed persisted exemption owners and serials reject atomically', () => {
  const c = setup(); const a = c.ledger.create('sword');
  for (const exemptions of [null, [['x', []]], [['x', ['missing']]], [['x', [a.serial, a.serial]]],
    [['x', [a.serial]], ['x', [a.serial]]], [['x']], [['', [a.serial]]]]) {
    unchanged(c, () => InventoryLedger.restore({ ...c.ledger.snapshot(), exemptions }, c));
  }
});
  
