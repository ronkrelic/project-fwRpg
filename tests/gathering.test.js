/**
 * Gathering contracts against real authorities and manual time. Compare complete
 * snapshots AND notifications on failure: final counts alone hide partial grants.
 * Fixtures never share mutable character state. Keep explicit edge tests so a
 * green runner proves discovery, not merely that a new module can be imported.
 * @module tests/gathering
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';
import { TalentSystem, registerTalent } from '../src/systems/talents.js';
import { AbilitySystem, registerAbility, registerEffect } from '../src/systems/abilities.js';
import { GatheringSystem, registerNode } from '../src/systems/gathering.js';

/** Fresh deterministic node data for each authoring/mutation probe. */
function node(key = 'grove') {
  return { key, name: key, yields: [{ item: 'wood', quantity: 2 }, { item: 'sap', quantity: 1 }], cooldownMs: 100 };
}
/** One character's real inventory, gates, clock and notification history. */
function world(capacity = null) {
  const registry = new DefinitionRegistry(); const events = new EventBus(); const clock = new ManualClock(1000);
  for (const key of ['wood', 'sap']) registerItem(registry, { key, name: key, stackable: true, maxStack: 10 });
  registerItem(registry, { key: 'unique', name: 'Unique', stackable: false });
  registerStat(registry, { key: 'power', name: 'Power', base: 2 });
  registerCurve(registry, { key: 'curve', name: 'Curve', thresholds: [0, 10], growth: [[], []] });
  registerTalent(registry, { key: 'forester', name: 'Forester', prerequisites: {}, effects: [] });
  const items = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('items'), capacity });
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('stats'), keys: ['power'] });
  const leveling = new LevelState({ registry, stats, events, curve: 'curve' });
  const talents = new TalentSystem({ registry, stats, leveling, events });
  registerNode(registry, node());
  const options = { registry, items, events, clock, stats, leveling, talents };
  const gathering = new GatheringSystem(options); const seen = [];
  for (const topic of ['item.added', 'item.removed', 'ledger.restored', 'gathering.gathered']) events.subscribe(topic, payload => seen.push({ topic, payload }));
  return { ...options, gathering, seen };
}
/** Capture every authority a failed harvest could accidentally modify. */
function state(w) {
  return { items: w.items.snapshot(), gathering: w.gathering.snapshot(), stats: w.stats.snapshot(), leveling: w.leveling.snapshot(), talents: w.talents.snapshot() };
}
/** Require failure atomicity including timestamps, IDs, counters and notifications. */
function unchanged(w, operation, pattern = /./) {
  const before = state(w); const count = w.seen.length;
  assert.throws(operation, pattern); assert.deepEqual(state(w), before); assert.equal(w.seen.length, count);
}

test('gathering: two characters have independent interleaved harvest lifecycles', () => {
  const a = world(); const b = world(); const before = state(a);
  assert.deepEqual(a.gathering.canHarvest('grove'), { key: 'grove', available: true, unmet: [], remainingMs: 0 });
  assert.deepEqual(state(a), before); assert.equal(a.seen.length, 0);
  const observed = [];
  a.events.subscribe('item.added', () => observed.push([a.items.count('wood'), a.items.count('sap'), a.gathering.canHarvest('grove').remainingMs]));
  const receipt = a.gathering.harvest('grove');
  assert.deepEqual(receipt, { key: 'grove', yields: node().yields, cooldownExpiresAt: 1100 });
  assert.ok(Object.isFrozen(receipt)); assert.ok(Object.isFrozen(receipt.yields[0]));
  assert.deepEqual(observed, [[2, 1, 100], [2, 1, 100]]);
  assert.deepEqual(a.seen.map(x => x.topic), ['item.added', 'item.added', 'gathering.gathered']);
  assert.equal(a.seen.at(-1).payload, receipt);
  assert.equal(b.items.count('wood'), 0); assert.equal(b.gathering.canHarvest('grove').available, true);
  b.clock.advance(20); b.gathering.harvest('grove');
  a.clock.advance(100); a.gathering.harvest('grove');
  assert.equal(a.items.count('wood'), 4); assert.equal(b.items.count('wood'), 2);
  unchanged(b, () => b.gathering.harvest('grove'), /100ms remaining/);
});

test('gathering: cooldown rejects at one millisecond and allows exactly at expiry', () => {
  const w = world(); w.gathering.harvest('grove'); w.clock.advance(99);
  const status = w.gathering.canHarvest('grove');
  assert.deepEqual(status.unmet, [{ type: 'cooldown', remainingMs: 1, reason: 'Node on cooldown: 1ms remaining' }]);
  assert.equal(status.remainingMs, 1); assert.ok(Object.isFrozen(status.unmet[0]));
  unchanged(w, () => w.gathering.harvest('grove'), /1ms remaining/);
  w.clock.advance(1); assert.deepEqual(w.gathering.snapshot(), { cooldowns: [] });
  assert.equal(w.gathering.canHarvest('grove').available, true);
  w.gathering.harvest('grove'); assert.equal(w.items.count('sap'), 2);
});

test('gathering: every prerequisite reports its own reason and reads live authorities', () => {
  const w = world(); registerNode(w.registry, { ...node('gated'), prerequisites: { minLevel: 2, statAtLeast: { stat: 'power', value: 5 }, talents: ['forester'] } });
  const status = w.gathering.canHarvest('gated');
  assert.deepEqual(status.unmet, [
    { type: 'minLevel', reason: 'Requires level 2' },
    { type: 'statAtLeast', reason: 'Requires power at least 5' },
    { type: 'talents', key: 'forester', reason: 'Requires talent forester' }
  ]);
  unchanged(w, () => w.gathering.harvest('gated'), /Requires level 2.*power.*forester/);
  w.leveling.grantXp(10); w.stats.setBase('power', 5); w.talents.awardPoints(1, 'test'); w.talents.choose('forester');
  assert.equal(w.gathering.canHarvest('gated').available, true); w.gathering.harvest('gated');
  w.stats.setBase('power', 1);
  assert.deepEqual(w.gathering.canHarvest('gated').unmet.map(x => x.type), ['statAtLeast', 'cooldown']);
});

test('gathering: late-yield capacity failure grants nothing and records no cooldown', () => {
  const w = world(1); assert.equal(w.items.canAdd('wood', 2), true);
  assert.deepEqual(w.gathering.canHarvest('grove').unmet.map(x => x.type), ['exchange']);
  unchanged(w, () => w.gathering.harvest('grove'), /capacity/);
  assert.deepEqual(w.gathering.snapshot(), { cooldowns: [] });
  assert.equal(w.items.count('wood'), 0); assert.equal(w.items.count('sap'), 0);
  // The failed attempt must not prevent a later whole success on a larger ledger.
  const roomy = world(2); roomy.gathering.harvest('grove'); assert.equal(roomy.items.usedCapacity, 2);
});

test('gathering: late safe-integer overflow is atomic even when the first yield fits', () => {
  const w = world(); w.items.add('sap', Number.MAX_SAFE_INTEGER);
  unchanged(w, () => w.gathering.harvest('grove'), /quantity|count/i);
  assert.equal(w.items.count('wood'), 0); assert.deepEqual(w.gathering.snapshot(), { cooldowns: [] });
});

test('gathering: no-cooldown nodes require no clock and retain no timestamp history', () => {
  const w = world(); const data = node('free'); delete data.cooldownMs; registerNode(w.registry, data);
  const g = new GatheringSystem({ registry: w.registry, items: w.items, events: w.events });
  for (let i = 0; i < 3; i++) assert.equal(g.harvest('free').cooldownExpiresAt, null);
  assert.equal(w.items.count('wood'), 6); assert.deepEqual(g.snapshot(), { cooldowns: [] });
  assert.deepEqual(GatheringSystem.restore(g.snapshot(), { registry: w.registry, items: w.items, events: w.events }).snapshot(), g.snapshot());
  assert.throws(() => g.harvest('grove'), /Clock required/);
  registerNode(w.registry, { ...node('zero'), cooldownMs: 0 });
  assert.throws(() => g.harvest('zero'), /Clock required/);
  assert.equal(w.gathering.harvest('zero').cooldownExpiresAt, 1000);
  assert.equal(w.gathering.canHarvest('zero').available, true);
});

test('gathering: optional services reject only when a node actually needs them', () => {
  const w = world(); const g = new GatheringSystem({ registry: w.registry, items: w.items, events: w.events, clock: w.clock });
  for (const [key, prerequisites, reason] of [
    ['level', { minLevel: 2 }, /Leveling service/],
    ['stat', { statAtLeast: { stat: 'power', value: 1 } }, /Stats service/],
    ['talent', { talents: ['forester'] }, /Talents service/]
  ]) {
    registerNode(w.registry, { ...node(key), prerequisites });
    unchanged(w, () => g.harvest(key), reason);
  }
  g.harvest('grove');
});

test('gathering: registration rejects malformed data and never pollutes the catalog', () => {
  const w = world(); const bad = [
    { ...node(), key: '' }, { ...node(), name: '' }, { ...node(), description: 3 },
    { ...node(), yields: [] }, { ...node(), yields: null }, { ...node(), yields: [{ item: 'wood', quantity: 0 }] },
    { ...node(), yields: [{ item: 'wood', quantity: 1.5 }] }, { ...node(), yields: [{ item: 'wood', quantity: Number.MAX_SAFE_INTEGER + 1 }] },
    { ...node(), yields: [{ item: 'wood', quantity: 1 }, { item: 'wood', quantity: 2 }] },
    { ...node(), yields: [{ item: 'wood', quantity: 1, rare: true }] },
    { ...node(), cooldownMs: -1 }, { ...node(), cooldownMs: Infinity }, { ...node(), cooldownMs: '1' },
    { ...node(), prerequisites: null }, { ...node(), prerequisites: { minLevel: 0 } },
    { ...node(), prerequisites: { statAtLeast: { stat: '', value: 1 } } },
    { ...node(), prerequisites: { statAtLeast: { stat: 'power', value: NaN } } },
    { ...node(), prerequisites: { talents: ['forester', 'forester'] } },
    { ...node(), prerequisites: { talents: 'forester' } }, { ...node(), prerequisites: { weather: 'rain' } },
    { ...node(), tool: 'axe' }, { ...node(), skill: 1 }, { ...node(), respawns: 3 }
  ];
  const before = w.gathering.nodes();
  for (let i = 0; i < bad.length; i++) {
    const data = { ...bad[i], key: bad[i].key === '' ? '' : 'bad' + i };
    unchanged(w, () => registerNode(w.registry, data));
    if (data.key) assert.equal(w.registry.has(data.key), false);
    assert.deepEqual(w.gathering.nodes(), before);
  }
  unchanged(w, () => registerNode(w.registry, node()), /Duplicate|already/i);
  const original = node('isolated'); const stored = registerNode(w.registry, original); original.yields[0].quantity = 999;
  assert.equal(stored.yields[0].quantity, 2); assert.ok(Object.isFrozen(stored.yields[0]));
});

test('gathering: generic registries validate on use, bad references never mutate', () => {
  const w = world();
  for (const [key, data] of [
    ['malformed', { ...node('malformed'), cooldownMs: -1 }],
    ['mismatch', node('other')], ['unknown-item', { ...node('unknown-item'), yields: [{ item: 'missing', quantity: 1 }] }],
    ['unique-yield', { ...node('unique-yield'), yields: [{ item: 'unique', quantity: 1 }] }],
    ['unknown-talent', { ...node('unknown-talent'), prerequisites: { talents: ['missing'] } }],
    ['unknown-stat', { ...node('unknown-stat'), prerequisites: { statAtLeast: { stat: 'missing', value: 1 } } }]
  ]) {
    w.registry.register(key, data); unchanged(w, () => w.gathering.harvest(key));
  }
  unchanged(w, () => w.gathering.harvest('absent'));
  assert.throws(() => new GatheringSystem(), /registry/);
  for (const options of [{ items: {} }, { events: {} }, { clock: {} }, { leveling: {} }, { stats: {} }, { talents: {} }, { keys: ['grove', 'grove'] }, { keys: ['absent'] }]) {
    unchanged(w, () => new GatheringSystem({ ...w, ...options }));
  }
});

test('gathering: registry-local enumeration and shared-definition characters stay independent', () => {
  const a = world(); const b = world(); registerNode(a.registry, node('only-a'));
  b.registry.register('generic', node('generic'));
  const generic = new GatheringSystem({ ...b, keys: ['generic'] });
  assert.deepEqual(a.gathering.nodes().map(x => x.key), ['grove', 'only-a']);
  assert.deepEqual(b.gathering.nodes().map(x => x.key), ['grove']);
  assert.deepEqual(generic.nodes().map(x => x.key), ['grove', 'generic']);
  generic.harvest('generic'); a.gathering.harvest('only-a');
  const shared = new GatheringSystem({ ...a, items: b.items });
  assert.equal(shared.canHarvest('only-a').available, true);
  shared.harvest('only-a'); assert.equal(b.items.count('wood'), 4);
  assert.equal(a.items.count('wood'), 2);
  assert.ok(Object.isFrozen(a.gathering.nodes()));
});

test('gathering: snapshot round trip rebases remaining time exactly like abilities', () => {
  const a = world();
  registerEffect(a.registry, { key: 'boon', name: 'Boon', stacking: 'refresh', effects: [{ key: 'power', type: 'flat', value: 1 }] });
  registerAbility(a.registry, { key: 'rally', name: 'Rally', cooldown: 100, applications: [{ effect: 'boon', to: 'self' }] });
  const abilities = new AbilitySystem({ effects: a.registry, abilities: a.registry, targets: new Map([['hero', a.stats]]), self: 'hero', clock: a.clock, events: a.events, ids: new SerialIdGenerator('effect') });
  abilities.activate('rally'); a.gathering.harvest('grove'); a.clock.advance(30);
  const saved = a.gathering.snapshot(); assert.deepEqual(saved.cooldowns, abilities.snapshot().cooldowns.map(([, ms]) => ['grove', ms]));
  const b = world(); b.clock.advance(90000); const before = state(b); const seen = b.seen.length;
  const restored = GatheringSystem.restore(saved, b);
  assert.deepEqual(restored.snapshot(), saved); assert.deepEqual(state(b), before); assert.equal(b.seen.length, seen);
  saved.cooldowns[0][1] = 1; assert.equal(restored.canHarvest('grove').remainingMs, 70);
  b.clock.advance(69); assert.equal(restored.canHarvest('grove').remainingMs, 1);
  b.clock.advance(1); assert.equal(restored.canHarvest('grove').available, true); restored.harvest('grove');
  assert.equal(restored.canHarvest('grove').remainingMs, 100);
});

test('gathering: expired entries are omitted without mutation and negative epochs rebase', () => {
  const w = world(); w.gathering.harvest('grove'); w.clock.advance(100);
  assert.deepEqual(w.gathering.snapshot(), { cooldowns: [] });
  const clock = new ManualClock(-500);
  const r = GatheringSystem.restore({ cooldowns: [['grove', 30]] }, { ...w, clock });
  assert.equal(r.canHarvest('grove').remainingMs, 30); clock.advance(30);
  assert.equal(r.harvest('grove').cooldownExpiresAt, -370);
});

test('gathering: malformed snapshots reject silently without touching any authority', () => {
  const w = world(); const free = node('free'); delete free.cooldownMs; registerNode(w.registry, free);
  const bad = [null, {}, { cooldowns: [], extra: true }, { cooldowns: {} }, { cooldowns: [null] },
    { cooldowns: [['grove']] }, { cooldowns: [['grove', 0]] }, { cooldowns: [['grove', -1]] },
    { cooldowns: [['grove', 101]] }, { cooldowns: [['grove', '1']] }, { cooldowns: [['grove', Infinity]] },
    { cooldowns: [['grove', 10], ['grove', 20]] }, { cooldowns: [['missing', 1]] }, { cooldowns: [['free', 1]] }];
  for (const data of bad) unchanged(w, () => GatheringSystem.restore(data, w));
});

test('gathering: invalid clocks and deadline overflow fail before any grant', () => {
  const w = world();
  const invalid = new GatheringSystem({ ...w, clock: { now: () => NaN } });
  unchanged(w, () => invalid.harvest('grove'), /clock/);
  registerNode(w.registry, { ...node('huge'), cooldownMs: Number.MAX_VALUE });
  const overflow = new GatheringSystem({ ...w, clock: new ManualClock(Number.MAX_VALUE) });
  unchanged(w, () => overflow.harvest('huge'), /overflow/);
  unchanged(w, () => GatheringSystem.restore({ cooldowns: [['huge', Number.MAX_VALUE]] }, { ...w, clock: new ManualClock(Number.MAX_VALUE) }), /overflow/);
});

test('gathering: recursive harvest and mid-operation save reject, listener failures do not undo success', () => {
  const w = world(); const errors = [];
  w.events.subscribe('item.added', () => {
    assert.throws(() => w.gathering.harvest('grove'), /already in progress/);
    assert.throws(() => w.gathering.snapshot(), /already in progress/);
    errors.push(w.gathering.canHarvest('grove').remainingMs);
  });
  w.events.subscribe('gathering.gathered', () => { throw new Error('observer failed'); });
  w.gathering.harvest('grove'); assert.deepEqual(errors, [100, 100]);
  assert.equal(w.gathering.snapshot().cooldowns[0][1], 100);
  assert.equal(w.items.count('wood'), 2);
});

test('gathering: plural ledger validation and late-output failures preserve old exchange contracts', () => {
  const w = world(1); const before = w.items.snapshot(); const count = w.seen.length;
  const grants = { inputs: [], outputs: node().yields };
  for (const options of [undefined, { validateOnly: true }]) {
    assert.throws(() => w.items.exchangeStack(grants, options), /capacity/);
    assert.deepEqual(w.items.snapshot(), before); assert.equal(w.seen.length, count);
  }
  for (const data of [{ inputs: [], output: { item: 'wood', quantity: 1 } }, { inputs: [], outputs: [] },
    { inputs: [], outputs: [{ item: 'wood', quantity: 1 }], output: { item: 'wood', quantity: 1 } }]) {
    unchanged(w, () => w.items.exchangeStack(data));
  }
  w.items.exchangeStack({ inputs: [], outputs: [{ item: 'wood', quantity: 1 }] }, { validateOnly: true });
  assert.deepEqual(w.items.snapshot(), before);
  w.items.exchangeStack({ inputs: [], outputs: [{ item: 'wood', quantity: 1 }] });
  assert.equal(w.items.count('wood'), 1); assert.deepEqual(w.items.counters, {});
  // Existing singular recipe shape still removes inputs then grants its output.
  w.items.exchangeStack({ inputs: [{ item: 'wood', quantity: 1 }], output: { item: 'sap', quantity: 1 } });
  assert.equal(w.items.count('wood'), 0); assert.equal(w.items.count('sap'), 1);
});
