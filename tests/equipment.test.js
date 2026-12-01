/**
 * Equipment contracts use real injected ledger, registry and stat authorities.
 * Every fixture is independent; no ambient time, randomness or external packages.
 * Keep failure snapshots in new cases: failed swaps/restores must emit nothing
 * and preserve identities as well as numbers, not merely leave a slot looking right.
 * @module tests/equipment
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { EquipmentLoadout, registerSlot } from '../src/systems/equipment.js';

/** Build real authorities, separate definition namespaces and captured notifications. */
function setup(capacity = null) {
  const registry = new DefinitionRegistry();
  for (const key of ['hand', 'head']) registerSlot(registry, { key, name: key });
  const items = new DefinitionRegistry();
  const definitions = [
    ['blade', false, 'hand', [{ key: 'power', type: 'flat', value: 5 }, { key: 'health', type: 'percent', value: 20 }]],
    ['hat', false, 'head', [{ key: 'power', type: 'percent', value: 50 }]],
    ['axe', false, 'hand', [{ key: 'power', type: 'flat', value: 10 }]],
    ['potion', true, 'hand', [{ key: 'power', type: 'flat', value: 1 }]],
    ['unknown', false, 'hand', [{ key: 'typo', type: 'flat', value: 1 }]],
    ['bad', false, 'hand', [{ key: 'power', type: 'bogus', value: 1 }]],
    ['huge', false, 'hand', [{ key: 'power', type: 'flat', value: Number.MAX_VALUE }]]
  ];
  for (const [key, stackable, slot, effects] of definitions) registerItem(items, {
    key, name: key, stackable, ...(stackable ? { maxStack: 10 } : {}), equipment: { slot, effects }
  });
  registerItem(items, { key: 'plain', name: 'Plain', stackable: false });
  const statRegistry = new DefinitionRegistry();
  registerStat(statRegistry, { key: 'power', name: 'Power', base: 10 });
  registerStat(statRegistry, { key: 'health', name: 'Health', base: 50 });
  const events = new EventBus();
  const seen = [];
  for (const topic of ['equipment.equipped', 'equipment.unequipped', 'stat.changed']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  const ledger = new InventoryLedger({ registry: items, events, ids: new SerialIdGenerator('item'), capacity });
  const stats = new StatBlock({ registry: statRegistry, events, ids: new SerialIdGenerator('stat'), keys: ['power', 'health'] });
  const services = { registry, items, ledger, stats, events };
  const loadout = new EquipmentLoadout({ ...services, slots: ['hand', 'head'] });
  return { ...services, statRegistry, loadout, seen };
}

/** Check every authority and event list, including identity continuity, on rejection. */
function unchanged(context, operation, pattern) {
  const before = [context.ledger.snapshot(), context.stats.snapshot(), context.loadout.snapshot(), [...context.seen]];
  assert.throws(operation, pattern);
  assert.deepEqual([context.ledger.snapshot(), context.stats.snapshot(), context.loadout.snapshot(), context.seen], before);
}

test('slot registration and explicit loadout keys reject authoring mistakes', () => {
  const c = setup();
  for (const data of [null, [], {}, { key: '', name: 'x' }, { key: 'x', name: '' }]) assert.throws(() => registerSlot(c.registry, data));
  assert.throws(() => registerSlot(c.registry, { key: 'hand', name: 'Again' }), /Duplicate/);
  for (const slots of [null, ['hand', 'hand'], ['missing']]) assert.throws(() => new EquipmentLoadout({ ...c, slots }));
  assert.throws(() => new EquipmentLoadout({ ...c, items: null, slots: [] }), /registry/);
  assert.throws(() => c.loadout.get('foot'), /Slot/);
  const authored = { key: 'body', name: 'Body', tags: ['armor'] };
  registerSlot(c.registry, authored); authored.tags.push('changed');
  assert.deepEqual(c.registry.get('body').tags, ['armor']);
});

test('equip and unequip preserve unique data while worn gear frees capacity; filtering is only a view', () => {
  const c = setup(1); const { ledger, stats, loadout } = c;
  const blade = ledger.create('blade', { durability: 42, enchantment: { name: 'kept' } });
  const before = ledger.snapshot();
  assert.equal(loadout.equip('hand', blade.serial), undefined);
  assert.equal(loadout.get('hand'), blade.serial);
  assert.equal(stats.get('power'), 15); assert.equal(stats.get('health'), 60);
  assert.equal(ledger.usedCapacity, 0); assert.equal(ledger.canAdd('hat'), true);
  assert.equal(ledger.list().instances.filter(piece => !loadout.isEquipped(piece.serial)).length, 0);
  assert.equal(ledger.getInstance(blade.serial), blade);
  assert.deepEqual(ledger.capacityExemptions('equipment'), [blade.serial]);
  assert.equal(loadout.unequip('hand'), blade.serial);
  assert.equal(loadout.unequip('hand'), undefined);
  assert.equal(stats.get('power'), 10); assert.equal(stats.get('health'), 50);
  assert.deepEqual(ledger.snapshot(), before);
  assert.equal(ledger.list().instances.filter(piece => !loadout.isEquipped(piece.serial)).length, 1);
});

test('wrong slots, missing instances, stackables and unknown effects reject without mutation', () => {
  const c = setup(); const blade = c.ledger.create('blade');
  unchanged(c, () => c.loadout.equip('head', blade.serial), /Wrong/);
  unchanged(c, () => c.loadout.equip('hand', 'item:999'), /not in ledger/);
  unchanged(c, () => c.loadout.equip('hand', 'potion'), /stackable/);
  for (const key of ['unknown', 'bad', 'plain']) {
    const piece = c.ledger.create(key);
    unchanged(c, () => c.loadout.equip('hand', piece.serial), /Unknown|Invalid|Equipment/);
  }
  const other = setup(); const absent = other.ledger.create('blade');
  const empty = setup(); unchanged(empty, () => empty.loadout.equip('hand', absent.serial), /not in ledger/);
});

test('two pieces compose flats and percentages, and remove only their own source', () => {
  const c = setup(); const a = c.ledger.create('blade'); const b = c.ledger.create('hat');
  c.stats.applyModifier({ id: 'buff', source: 'quest', effects: [{ key: 'power', type: 'flat', value: 2 }] });
  c.loadout.equip('hand', a.serial); c.loadout.equip('head', b.serial);
  assert.equal(c.stats.get('power'), 25.5); assert.equal(c.stats.get('health'), 60);
  const mods = c.stats.snapshot().modifiers;
  assert.equal(mods.find(mod => mod.source === 'equipment:' + a.serial).effects.length, 2);
  c.loadout.unequip('hand'); assert.equal(c.stats.get('power'), 18); assert.equal(c.stats.get('health'), 50);
  c.loadout.unequip('head'); assert.equal(c.stats.get('power'), 12);
  assert.deepEqual(c.stats.snapshot().modifiers.map(mod => mod.id), ['buff']);
});

test('swap commits final numbers once and validates failures before publishing', () => {
  const c = setup(); const blade = c.ledger.create('blade'); const axe = c.ledger.create('axe');
  c.loadout.equip('hand', blade.serial); c.seen.length = 0;
  const observed = [];
  c.events.subscribe('stat.changed', () => observed.push([c.loadout.get('hand'), c.stats.get('power')]));
  assert.equal(c.loadout.equip('hand', axe.serial), blade.serial);
  assert.deepEqual(observed, [[axe.serial, 20], [axe.serial, 20]]);
  assert.equal(c.stats.get('health'), 50);
  const bad = c.ledger.create('unknown');
  unchanged(c, () => c.loadout.equip('hand', bad.serial), /Unknown/);
  const huge = c.ledger.create('huge');
  c.stats.setBase('power', Number.MAX_VALUE);
  unchanged(c, () => c.loadout.equip('hand', huge.serial), /finite/);
});

test('atomic replacement can skip an overflowing intermediate unequip state', () => {
  const c = setup(); c.stats.setBase('power', Number.MAX_VALUE);
  for (const key of ['first', 'second']) registerItem(c.items, { key, name: key, stackable: false,
    equipment: { slot: 'hand', effects: [{ key: 'power', type: 'flat', value: -Number.MAX_VALUE }] } });
  const a = c.ledger.create('first'); const b = c.ledger.create('second');
  c.loadout.equip('hand', a.serial);
  c.stats.applyModifier({ id: 'danger', source: 'spell', effects: [{ key: 'power', type: 'percent', value: 100 }] });
  unchanged(c, () => c.loadout.unequip('hand'), /finite/);
  c.loadout.equip('hand', b.serial); assert.equal(c.stats.get('power'), 0);
});

test('equipment events contain exact payloads and are not duplicated by idempotent reads', () => {
  const c = setup(); const a = c.ledger.create('blade'); const b = c.ledger.create('axe');
  c.loadout.equip('hand', a.serial); c.loadout.equip('hand', a.serial);
  c.loadout.equip('hand', b.serial); c.loadout.unequip('hand');
  assert.deepEqual(c.seen.filter(event => event.topic.startsWith('equipment.')), [
    { topic: 'equipment.equipped', payload: { slot: 'hand', key: 'blade', serial: a.serial } },
    { topic: 'equipment.unequipped', payload: { slot: 'hand', key: 'blade', serial: a.serial } },
    { topic: 'equipment.equipped', payload: { slot: 'hand', key: 'axe', serial: b.serial } },
    { topic: 'equipment.unequipped', payload: { slot: 'hand', key: 'axe', serial: b.serial } }
  ]);
  assert.equal(c.seen.filter(event => event.topic === 'stat.changed').length, 5);
});

test('snapshot restores serials, application order, computed values and exact modifier state', () => {
  const c = setup(); const a = c.ledger.create('blade', { wear: 4 }); const b = c.ledger.create('hat');
  c.loadout.equip('head', b.serial); c.loadout.equip('hand', a.serial);
  const state = c.loadout.snapshot(); const statState = c.stats.snapshot();
  const ledger = InventoryLedger.restore(c.ledger.snapshot(), { registry: c.items, events: c.events });
  const stats = StatBlock.restore(statState, { registry: c.statRegistry, events: c.events });
  const restored = EquipmentLoadout.restore(state, { ...c, ledger, stats });
  assert.deepEqual(restored.snapshot(), state); assert.deepEqual(stats.snapshot(), statState);
  assert.deepEqual(stats.values, c.stats.values); assert.deepEqual(ledger.list(), c.ledger.list());
  assert.equal(ledger.create('axe').serial, 'item:3');
  restored.unequip('hand'); assert.equal(stats.get('health'), 50); assert.equal(stats.get('power'), 15);
  // A fresh block gets the same recipes, not merely the same clamped values.
  const fresh = setup(); const rebuilt = EquipmentLoadout.restore(state, { ...fresh, ledger });
  assert.deepEqual(fresh.stats.snapshot(), statState); assert.deepEqual(rebuilt.snapshot(), state);
  state.assignments[0][1] = 'mutated'; assert.equal(c.loadout.get('head'), b.serial);
});

test('malformed or conflicting restores fail without partial stats or equipment events', () => {
  const c = setup(); const a = c.ledger.create('blade'); const b = c.ledger.create('hat');
  const valid = { version: 1, slots: ['hand', 'head'], assignments: [['hand', a.serial]] };
  for (const state of [null, {}, { ...valid, extra: true }, { ...valid, version: 2 },
    { ...valid, slots: ['hand', 'hand'] }, { ...valid, assignments: [null] },
    { ...valid, assignments: [['hand']] }, { ...valid, assignments: [['foot', a.serial]] },
    { ...valid, assignments: [['hand', a.serial], ['hand', a.serial]] },
    { ...valid, assignments: [['hand', a.serial], ['head', a.serial]] },
    { ...valid, assignments: [['hand', a.serial], ['head', 'item:999']] },
    { ...valid, assignments: [['hand', b.serial]] }]) {
    unchanged(c, () => EquipmentLoadout.restore(state, c));
  }
  c.stats.applyModifier({ id: 'equipment:' + a.serial, source: 'intruder', effects: [{ key: 'power', type: 'flat', value: 1 }] });
  unchanged(c, () => EquipmentLoadout.restore(valid, c), /Conflicting/);
  unchanged(c, () => EquipmentLoadout.restore({ ...valid, assignments: [] }, c), /Orphan/);
});

test('normal equip rejects modifier collisions and reentrant observers cannot mutate a batch', () => {
  const c = setup(); const a = c.ledger.create('blade'); const b = c.ledger.create('axe');
  c.stats.applyModifier({ id: 'equipment:' + a.serial, source: 'intruder', effects: [{ key: 'power', type: 'flat', value: 1 }] });
  unchanged(c, () => c.loadout.equip('hand', a.serial), /Duplicate/);
  c.stats.removeModifier('equipment:' + a.serial);
  let attempts = 0;
  c.events.subscribe('stat.changed', () => {
    attempts++;
    assert.throws(() => c.loadout.equip('hand', b.serial), /in progress/);
  });
  c.loadout.equip('hand', a.serial); assert.equal(attempts, 2); assert.equal(c.loadout.get('hand'), a.serial);
});


test('full pack rejects unequip atomically but permits a one-for-one swap', () => {
  const c = setup(1); const a = c.ledger.create('blade');
  c.loadout.equip('hand', a.serial);
  const b = c.ledger.create('axe');
  unchanged(c, () => c.loadout.unequip('hand'), /capacity/);
  c.loadout.equip('hand', b.serial);
  assert.equal(c.ledger.usedCapacity, 1);
  assert.deepEqual(c.ledger.capacityExemptions('equipment'), [b.serial]);
  // The ledger must restore before equipment even though it owns two items in one slot.
  const ledger = InventoryLedger.restore(c.ledger.snapshot(), { registry: c.items, events: c.events });
  const stats = StatBlock.restore(c.stats.snapshot(), { registry: c.statRegistry, events: c.events });
  const loadout = EquipmentLoadout.restore(c.loadout.snapshot(), { ...c, ledger, stats });
  assert.equal(ledger.usedCapacity, 1); assert.equal(loadout.get('hand'), b.serial);
  ledger.removeInstance(a.serial); loadout.unequip('hand');
  assert.equal(ledger.usedCapacity, 1);
});
