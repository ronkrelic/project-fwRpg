/**
 * Banking contracts exercise real ledgers, not a parallel fake inventory.
 * A rejection compares both complete snapshots and every observed event. Named
 * fixture owners are only game wiring; BankingSystem has no ownership catalog.
 * @module tests/banking
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { BankingSystem } from '../src/systems/banking.js';
import { DEFAULT_MANIFEST } from '../src/systems/savegame.js';

/** Separate private vault and guild owners deliberately have unrelated prefixes. */
function world(capacity = null) {
  const registry = new DefinitionRegistry(); const events = new EventBus(); const seen = [];
  registerItem(registry, { key: 'ore', name: 'Ore', stackable: true, maxStack: 10 });
  registerItem(registry, { key: 'wood', name: 'Wood', stackable: true, maxStack: 5 });
  registerItem(registry, { key: 'relic', name: 'Relic', stackable: false });
  const make = (prefix, limit = null) => new InventoryLedger({ registry, events, ids: new SerialIdGenerator(prefix), capacity: limit });
  const source = make('hero'); const destination = make('private', capacity); const guild = make('guild', 3);
  const bank = new BankingSystem({ events });
  for (const topic of ['item.added', 'item.removed', 'currency.changed', 'ledger.restored', 'bank.transferred']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  source.add('ore', 5); source.add('wood', 3); source.setCurrency('gold', 10);
  const relic = source.create('relic', { engraving: { message: 'original' } });
  return { registry, events, source, destination, guild, bank, seen, relic };
}
/** Include the untouched third owner to catch any accidental shared-pot behavior. */
function snapshots(w) { return [w.source.snapshot(), w.destination.snapshot(), w.guild.snapshot()]; }
/** Check both mutation and publication atomicity, including hidden identity counters. */
function rejected(w, request, pattern = /./, from = w.source, to = w.destination) {
  const before = snapshots(w); const count = w.seen.length;
  assert.throws(() => w.bank.transfer(from, to, request), pattern);
  assert.deepEqual(snapshots(w), before); assert.equal(w.seen.length, count);
}
/** One standard mixed move is reused so changing a later component proves rollback. */
function mixed(w) {
  return { stacks: [{ item: 'ore', count: 2 }, { item: 'wood', count: 1 }],
    instances: [w.relic.serial], currencies: [{ name: 'gold', amount: 7 }] };
}

test('banking full lifecycle deposits mixed loot and coin, then withdraws by direction', () => {
  const w = world(); const identity = [w.source.snapshot().identity, w.destination.snapshot().identity];
  const before = w.source.list(); const request = mixed(w);
  const receipt = w.bank.transfer(w.source, w.destination, request);
  assert.equal(w.source.count('ore'), 3); assert.equal(w.destination.count('ore'), 2);
  assert.equal(w.source.currency('gold'), 3); assert.equal(w.destination.currency('gold'), 7);
  assert.equal(w.source.getInstance(w.relic.serial), undefined);
  assert.deepEqual(w.destination.getInstance(w.relic.serial), w.relic);
  assert.deepEqual(receipt, { stacks: request.stacks, instances: [w.relic], currencies: request.currencies });
  w.bank.transfer(w.destination, w.source, request);
  assert.deepEqual(w.source.list(), before); assert.equal(w.source.currency('gold'), 10);
  assert.equal(w.destination.count('ore'), 0); assert.equal(w.destination.currency('gold'), 0);
  assert.deepEqual([w.source.snapshot().identity, w.destination.snapshot().identity], identity);
});

test('banking uses explicit serials, never an arbitrary instance with the same key', () => {
  const w = world(); const second = w.source.create('relic', { engraving: { message: 'second' } });
  w.bank.transfer(w.source, w.destination, { instances: [second.serial] });
  assert.deepEqual(w.source.getInstance(w.relic.serial), w.relic);
  assert.equal(w.source.getInstance(second.serial), undefined);
  assert.deepEqual(w.destination.getInstance(second.serial), second);
  rejected(w, { instances: ['relic'] }, /Unknown source instance/);
  rejected(w, { instances: [{ item: 'relic' }] });
});

test('banking currency-only moves use named counters, no item definition or slot', () => {
  const w = world(0); w.source.setCurrency('tokens', 2);
  w.bank.transfer(w.source, w.destination, { currencies: [{ name: 'tokens', amount: 2 }] });
  assert.equal(w.destination.currency('tokens'), 2); assert.equal(w.destination.usedCapacity, 0);
  assert.equal(w.source.currency('tokens'), 0);
  // Absent counters read as zero but a failed debit must not create that name.
  rejected(w, { currencies: [{ name: 'unseen', amount: 1 }] }, /source/);
  assert.equal(Object.hasOwn(w.source.counters, 'unseen'), false);
  assert.equal(Object.hasOwn(w.destination.counters, 'unseen'), false);
});

test('banking insufficient source stack leaves destination and all coin untouched', () => {
  const w = world(); const request = mixed(w); request.stacks[0].count = 6;
  rejected(w, request, /source.*Insufficient item count/);
});
test('banking late source stack failure discards earlier draft removals', () => {
  const w = world(); const request = mixed(w); request.stacks[1].count = 4;
  rejected(w, request, /source.*Insufficient item count/);
});
test('banking insufficient source counter discards mixed stacks and serial removal', () => {
  const w = world(); const request = mixed(w); request.currencies[0].amount = 11;
  rejected(w, request, /source/);
});
test('banking destination capacity failure discards all source drafts', () => {
  const w = world(2); rejected(w, mixed(w), /destination.*capacity/);
});
test('banking bad explicit serial is rejected before either ledger changes', () => {
  const w = world(); const request = mixed(w); request.instances[0] = 'hero:999';
  rejected(w, request, /Unknown source instance/);
});
test('banking receiving serial collision cannot remove the source instance', () => {
  const w = world(); w.destination.importInstance(w.relic);
  rejected(w, mixed(w), /destination.*Duplicate instance serial/);
});
test('banking destination currency overflow discards every earlier mixed draft mutation', () => {
  const w = world(); w.destination.setCurrency('gold', Number.MAX_SAFE_INTEGER);
  rejected(w, mixed(w), /destination/);
});
test('banking destination stack overflow leaves source stock and coin unchanged', () => {
  const w = world(); w.destination.add('ore', Number.MAX_SAFE_INTEGER);
  rejected(w, mixed(w), /destination.*quantity/);
});
test('banking source unknown item is not treated as absent stock', () => {
  const w = world(); const request = mixed(w); request.stacks[1].item = 'missing';
  rejected(w, request, /source/);
});
test('banking destination independently validates definitions after source preflight', () => {
  const w = world(); const registry = new DefinitionRegistry();
  const other = new InventoryLedger({ registry, events: w.events, ids: new SerialIdGenerator('empty') });
  const before = other.snapshot(); rejected(w, mixed(w), /destination/, w.source, other);
  assert.deepEqual(other.snapshot(), before);
});
test('banking destination wrong item kind also fails atomically', () => {
  const w = world(); const registry = new DefinitionRegistry();
  registerItem(registry, { key: 'ore', name: 'Ore', stackable: false });
  const other = new InventoryLedger({ registry, events: w.events, ids: new SerialIdGenerator('wrong') });
  const before = other.snapshot();
  rejected(w, { stacks: [{ item: 'ore', count: 1 }] }, /destination/, w.source, other);
  assert.deepEqual(other.snapshot(), before);
});

test('banking inverse direction failures are equally atomic for both owners', () => {
  const w = world(); w.bank.transfer(w.source, w.destination, mixed(w));
  rejected(w, { stacks: [{ item: 'ore', count: 3 }] }, /source/, w.destination, w.source);
  rejected(w, { currencies: [{ name: 'gold', amount: 8 }] }, /source/, w.destination, w.source);
  w.source.setCurrency('gold', Number.MAX_SAFE_INTEGER);
  rejected(w, { currencies: [{ name: 'gold', amount: 1 }] }, /destination/, w.destination, w.source);
});

for (const count of [0, -1, 0.5, Number.MAX_SAFE_INTEGER + 1]) {
  test('banking rejects non-positive or unsafe stack/counter quantity ' + count, () => {
    const w = world();
    rejected(w, { stacks: [{ item: 'ore', count }] }, /quantity/);
    rejected(w, { currencies: [{ name: 'gold', amount: count }] }, /quantity/);
  });
}
for (const request of [{}, { stacks: [] }, { stacks: null }, { coins: [] },
  { stacks: [{ item: 'ore', count: 1, price: 2 }] },
  { stacks: [{ item: 'ore', count: 1 }, { item: 'ore', count: 1 }] },
  { currencies: [{ name: 'gold', amount: 1 }, { name: 'gold', amount: 1 }] }]) {
  test('banking rejects ambiguous request ' + JSON.stringify(request), () => {
    const w = world(); rejected(w, request);
  });
}
test('banking rejects self-transfer and repeated explicit serial without side effects', () => {
  const w = world(); rejected(w, mixed(w), /Self/, w.source, w.source);
  rejected(w, { instances: [w.relic.serial, w.relic.serial] }, /Duplicate/);
});

test('banking previews are deeply frozen, repeatable, event-free and consume no identities', () => {
  const w = world(); const before = snapshots(w); const count = w.seen.length;
  const preview = w.bank.preview(w.source, w.destination, mixed(w));
  assert.deepEqual(w.bank.preview(w.source, w.destination, mixed(w)), preview);
  assert.deepEqual(snapshots(w), before); assert.equal(w.seen.length, count);
  assert.ok(Object.isFrozen(preview)); assert.ok(Object.isFrozen(preview.instances[0].data.engraving));
  assert.throws(() => preview.stacks[0].count++, TypeError);
  assert.throws(() => w.bank.preview(w.source, w.destination, { currencies: [{ name: 'absent', amount: 1 }] }));
  assert.deepEqual(snapshots(w), before); assert.equal(w.seen.length, count);
  assert.equal(typeof w.bank.snapshot, 'undefined'); assert.equal(DEFAULT_MANIFEST.entries.length, 24);
});

test('banking publishes frozen correct events and receipts only after both commits', () => {
  const w = world(); const views = []; const errors = [];
  for (const topic of ['item.added', 'item.removed', 'currency.changed', 'bank.transferred']) {
    w.events.subscribe(topic, payload => {
      try {
        assert.ok(Object.isFrozen(payload));
        assert.equal(w.source.count('ore'), 3); assert.equal(w.destination.count('ore'), 2);
        assert.equal(w.source.currency('gold'), 3); assert.equal(w.destination.currency('gold'), 7);
        assert.equal(w.source.getInstance(w.relic.serial), undefined);
        assert.equal(w.destination.getInstance(w.relic.serial).serial, w.relic.serial);
        views.push(topic);
      } catch (error) { errors.push(error); }
    });
  }
  const request = mixed(w); const before = w.seen.length;
  const receipt = w.bank.transfer(w.source, w.destination, request);
  assert.deepEqual(errors, []); assert.equal(views.length, 9);
  assert.equal(w.seen.length - before, 9);
  assert.deepEqual(views, ['item.removed', 'item.removed', 'item.removed', 'currency.changed',
    'item.added', 'item.added', 'item.added', 'currency.changed', 'bank.transferred']);
  assert.equal(w.seen.at(-1).payload, receipt);
  for (const array of Object.values(receipt)) {
    assert.ok(Object.isFrozen(array)); for (const row of array) assert.ok(Object.isFrozen(row));
  }
  assert.ok(Object.isFrozen(receipt.instances[0].data.engraving));
  assert.throws(() => receipt.currencies[0].amount++, TypeError);
  request.stacks[0].count = 999; request.instances.length = 0;
  assert.equal(receipt.stacks[0].count, 2); assert.equal(receipt.instances.length, 1);
});

test('banking throwing observers do not undo commits and reentry is rejected', () => {
  const w = world(); let reached = false; let guard = false;
  w.events.subscribe('item.removed', () => { throw new Error('ledger observer'); });
  w.events.subscribe('bank.transferred', () => {
    try { w.bank.transfer(w.destination, w.source, { currencies: [{ name: 'gold', amount: 1 }] }); }
    catch (error) { guard = /progress/.test(error.message); }
    throw new Error('bank observer');
  });
  w.events.subscribe('bank.transferred', () => { reached = true; });
  const receipt = w.bank.transfer(w.source, w.destination, mixed(w));
  assert.equal(guard, true); assert.equal(reached, true); assert.ok(Object.isFrozen(receipt));
  assert.equal(w.destination.currency('gold'), 7); assert.equal(w.source.currency('gold'), 3);
  w.bank.transfer(w.destination, w.source, { currencies: [{ name: 'gold', amount: 1 }] });
  assert.equal(w.source.currency('gold'), 4);
});

test('banking interleaves two owners and vault-to-vault without a shared pot', () => {
  const w = world(); const guildBefore = w.guild.snapshot();
  w.bank.transfer(w.source, w.destination, mixed(w));
  assert.deepEqual(w.guild.snapshot(), guildBefore);
  const privateBefore = w.destination.snapshot();
  w.bank.transfer(w.source, w.guild, { currencies: [{ name: 'gold', amount: 2 }] });
  assert.deepEqual(w.destination.snapshot(), privateBefore);
  w.bank.transfer(w.destination, w.guild, { instances: [w.relic.serial] });
  w.bank.transfer(w.guild, w.source, { instances: [w.relic.serial], currencies: [{ name: 'gold', amount: 1 }] });
  assert.deepEqual(w.source.getInstance(w.relic.serial), w.relic);
  assert.equal(w.guild.currency('gold'), 1); assert.equal(w.destination.currency('gold'), 7);
  assert.equal(w.source.currency('gold'), 2); assert.equal(w.guild.capacity, 3); assert.equal(w.destination.capacity, null);
});


for (const failingSide of ['source', 'destination']) {
  test('banking late second counter failure is atomic on ' + failingSide, () => {
    const w = world(); w.source.setCurrency('silver', 4);
    if (failingSide === 'destination') w.destination.setCurrency('silver', Number.MAX_SAFE_INTEGER);
    const request = mixed(w);
    request.currencies.push({ name: 'silver', amount: failingSide === 'source' ? 5 : 1 });
    rejected(w, request, new RegExp(failingSide + '.*changeCurrency silver'));
  });
}

test('banking total-slot overflow rejects even with unlimited destination capacity', () => {
  const w = world();
  registerItem(w.registry, { key: 'grain', name: 'Grain', stackable: true, maxStack: 1 });
  w.destination.add('grain', Number.MAX_SAFE_INTEGER);
  rejected(w, { stacks: [{ item: 'ore', count: 1 }] }, /destination.*Capacity arithmetic overflow/);
});

test('banking destination validates unique definitions without changing source or identity', () => {
  const w = world(); const registry = new DefinitionRegistry();
  const other = new InventoryLedger({ registry, events: w.events, ids: new SerialIdGenerator('other') });
  const before = other.snapshot();
  rejected(w, { instances: [w.relic.serial] }, /destination.*importInstance/, w.source, other);
  assert.deepEqual(other.snapshot(), before);
});

test('banking reverse transfer into a full inventory leaves its vault untouched', () => {
  const w = world(1); w.bank.transfer(w.source, w.destination, { instances: [w.relic.serial] });
  const packed = new InventoryLedger({ registry: w.registry, events: w.events, ids: new SerialIdGenerator('packed'), capacity: 0 });
  const before = packed.snapshot();
  rejected(w, { instances: [w.relic.serial] }, /destination.*capacity/, w.destination, packed);
  assert.deepEqual(packed.snapshot(), before);
});
