/**
 * Owner-authorized ledger amendments, tested independently of banking.
 * Each rejection compares complete snapshots AND event counts. Identity generators
 * are deterministic and independent; no test depends on ambient time or randomness.
 * @module tests/items-banking
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';

/** Independent owners may share definitions and a bus, never their ledger state. */
function world(capacity = null) {
  const registry = new DefinitionRegistry(); const events = new EventBus(); const seen = [];
  registerItem(registry, { key: 'ore', name: 'Ore', stackable: true, maxStack: 10 });
  registerItem(registry, { key: 'relic', name: 'Relic', stackable: false });
  const make = prefix => new InventoryLedger({ registry, events, ids: new SerialIdGenerator(prefix), capacity });
  const a = make('hero'); const b = make('vault');
  for (const topic of ['item.added', 'item.removed', 'currency.changed', 'ledger.restored']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  return { registry, events, seen, a, b };
}
/** A failure may not even leave a zero counter, changed generator or notification. */
function unchanged(w, run, pattern = /./) {
  const before = [w.a.snapshot(), w.b.snapshot()]; const count = w.seen.length;
  assert.throws(run, pattern);
  assert.deepEqual([w.a.snapshot(), w.b.snapshot()], before);
  assert.equal(w.seen.length, count);
}

test('import preserves explicit identity and data without advancing either issuer', () => {
  const w = world(); const original = w.a.create('relic', { inscription: { text: 'home' } });
  const identities = [w.a.snapshot().identity, w.b.snapshot().identity];
  const imported = w.b.importInstance(w.a.removeInstance(original.serial));
  assert.deepEqual(imported, original); assert.notEqual(imported, original);
  assert.ok(Object.isFrozen(imported)); assert.ok(Object.isFrozen(imported.data.inscription));
  assert.deepEqual([w.a.snapshot().identity, w.b.snapshot().identity], identities);
  assert.equal(w.b.create('relic').serial, 'vault:1');
  const removed = w.b.removeInstance(original.serial);
  w.a.importInstance(removed); assert.deepEqual(w.a.getInstance(original.serial), original);
  assert.equal(w.a.create('relic').serial, 'hero:2');
});

test('foreign-prefix snapshots persist provenance and retain mixed insertion order', () => {
  const w = world(); w.b.create('relic');
  const original = w.a.create('relic'); w.b.importInstance(w.a.removeInstance(original.serial));
  w.b.create('relic'); const saved = w.b.snapshot();
  assert.equal(saved.instances[1].foreign, true);
  assert.equal(Object.hasOwn(saved.instances[0], 'foreign'), false);
  const r = InventoryLedger.restore(JSON.parse(JSON.stringify(saved)), w);
  assert.deepEqual(r.snapshot(), saved); assert.deepEqual(r.list(), w.b.list());
  assert.equal(r.getInstance(original.serial).serial, original.serial);
  assert.equal(r.create('relic').serial, 'vault:3');
  // Provenance is a persisted integrity declaration, not an in-memory second map.
  const bad = structuredClone(saved); delete bad.instances[1].foreign;
  unchanged(w, () => InventoryLedger.restore(bad, w), /serial/);
  const local = structuredClone(saved); local.instances[0].foreign = true;
  unchanged(w, () => InventoryLedger.restore(local, w), /foreign serial/);
});

test('remove/import retires exemptions without rewinding identity or resurrecting them', () => {
  const w = world(1); const original = w.a.create('relic');
  w.a.setCapacityExemptions('equipment', [original.serial]);
  const removed = w.a.removeInstance(original.serial);
  assert.deepEqual(w.a.capacityExemptions('equipment'), []);
  w.a.importInstance(removed);
  assert.deepEqual(w.a.capacityExemptions('equipment'), []);
  assert.equal(w.a.usedCapacity, 1); assert.equal(w.a.snapshot().identity.nextSerial, 2);
});

for (const serial of ['', 'foreign', 'foreign:0', 'foreign:-1', 'foreign:01', 'a:b:1', 'foreign:1\n', 'foreign:9007199254740992']) {
  test('import rejects malformed serial without mutation: ' + JSON.stringify(serial), () => {
    const w = world(); unchanged(w, () => w.b.importInstance({ key: 'relic', serial, data: {} }));
  });
}
for (const instance of [null, [], {}, { key: 'missing', serial: 'other:1', data: {} },
  { key: 'ore', serial: 'other:1', data: {} }, { key: 'relic', serial: 'other:1', data: [] },
  { key: 'relic', serial: 'other:1', data: null }, { key: 'relic', serial: 'other:1', data: { bad: undefined } },
  { key: 'relic', serial: 'other:1', data: {}, surprise: true }]) {
  test('import rejects invalid record case ' + JSON.stringify(instance), () => {
    const w = world(); unchanged(w, () => w.b.importInstance(instance));
  });
}

test('import rejects collisions, unissued own serials and capacity independently', () => {
  const w = world(1); const original = w.a.create('relic');
  unchanged(w, () => w.a.importInstance(original), /Duplicate/);
  unchanged(w, () => w.b.importInstance({ key: 'relic', serial: 'vault:1', data: {} }), /Unissued/);
  w.b.create('relic'); unchanged(w, () => w.b.importInstance(original), /capacity/);
});

test('two-ledger seam installs every final map before any event, preserving generators', () => {
  const w = world(); w.a.add('ore', 3); w.a.setCurrency('gold', 7);
  const original = w.a.create('relic'); w.a.setCapacityExemptions('gear', [original.serial]);
  const ids = [w.a.snapshot().identity, w.b.snapshot().identity]; const views = [];
  for (const topic of ['item.added', 'item.removed', 'currency.changed']) w.events.subscribe(topic, () => {
    views.push([w.a.count('ore'), w.b.count('ore'), w.a.currency('gold'), w.b.currency('gold'),
      !!w.a.getInstance(original.serial), !!w.b.getInstance(original.serial)]);
  });
  InventoryLedger.transact(w.a, w.b, { source: [{ type: 'remove', item: 'ore', count: 2 },
    { type: 'removeInstance', serial: original.serial }, { type: 'changeCurrency', name: 'gold', delta: -5 }],
    destination: [{ type: 'add', item: 'ore', count: 2 }, { type: 'importInstance', instance: original },
      { type: 'changeCurrency', name: 'gold', delta: 5 }] });
  assert.equal(views.length, 6);
  for (const view of views) assert.deepEqual(view, [1, 2, 2, 5, false, true]);
  assert.deepEqual([w.a.snapshot().identity, w.b.snapshot().identity], ids);
  assert.deepEqual(w.a.capacityExemptions('gear'), []); assert.deepEqual(w.b.capacityExemptions('gear'), []);
});

for (const side of ['source', 'destination']) {
  test('two-ledger seam discards both drafts on late ' + side + ' failure', () => {
    const w = world(); w.a.add('ore', 2); w.b.setCurrency('gold', 1);
    const plan = { source: [{ type: 'remove', item: 'ore', count: 1 }],
      destination: [{ type: 'add', item: 'ore', count: 1 }] };
    plan[side].push({ type: 'changeCurrency', name: 'missing', delta: -1 });
    unchanged(w, () => InventoryLedger.transact(w.a, w.b, plan), new RegExp(side));
  });
}

test('two-ledger seam validateOnly is pure and accepts no exposed draft callbacks', () => {
  const w = world(); w.a.add('ore', 2);
  const before = [w.a.snapshot(), w.b.snapshot()]; const count = w.seen.length;
  const plan = { source: [{ type: 'remove', item: 'ore', count: 1 }], destination: [{ type: 'add', item: 'ore', count: 1 }] };
  assert.equal(InventoryLedger.transact(w.a, w.b, plan, { validateOnly: true }), undefined);
  assert.deepEqual([w.a.snapshot(), w.b.snapshot()], before); assert.equal(w.seen.length, count);
  unchanged(w, () => InventoryLedger.transact(w.a, w.a, plan), /Self/);
  unchanged(w, () => InventoryLedger.transact(w.a, {}, plan), /ledgers/);
  unchanged(w, () => InventoryLedger.transact(w.a, w.b, () => {}));
  unchanged(w, () => InventoryLedger.transact(w.a, w.b, plan, { validateOnly: 1 }));
  unchanged(w, () => InventoryLedger.transact(w.a, w.b, { source: [], destination: [{ type: 'create', item: 'relic' }] }));
});

test('transaction guards reentry during publication; throwing listeners cannot undo commit', () => {
  const w = world(); w.a.add('ore', 2); let guarded = false;
  w.events.subscribe('item.removed', () => {
    assert.throws(() => InventoryLedger.transact(w.a, w.b, { source: [], destination: [] }), /progress/);
    guarded = true; throw new Error('observer failed');
  });
  InventoryLedger.transact(w.a, w.b, { source: [{ type: 'remove', item: 'ore', count: 1 }],
    destination: [{ type: 'add', item: 'ore', count: 1 }] });
  assert.equal(guarded, true); assert.equal(w.a.count('ore'), 1); assert.equal(w.b.count('ore'), 1);
  // Guards clear even after listeners throw; the next ordinary transfer works.
  InventoryLedger.transact(w.a, w.b, { source: [{ type: 'remove', item: 'ore', count: 1 }],
    destination: [{ type: 'add', item: 'ore', count: 1 }] });
  assert.equal(w.b.count('ore'), 2);
});
