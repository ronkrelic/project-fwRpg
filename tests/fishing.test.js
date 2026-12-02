/**
 * Fishing is gathering in waders: these are authored nodes, not a new system.
 * Real equipment supplies a live stat gate; there is no cached has-rod flag.
 * Fixed yields are catch bundles, NOT weighted tables or per-cast bait costs.
 * Exercise the evening's catch -> cook -> eat against the existing authorities.
 * @module tests/fishing
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { EquipmentLoadout, registerSlot } from '../src/systems/equipment.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { GatheringSystem, registerNode } from '../src/systems/gathering.js';
import { CraftingSystem, registerRecipe } from '../src/systems/crafting.js';
import { ConsumptionSystem, registerConsumable } from '../src/systems/consumption.js';

/** Fresh plain data lets registration isolation be tested without shared fixtures. */
function spots() {
  return [
    { key: 'river', name: 'River shallows', yields: [{ item: 'trout', quantity: 1 }],
      prerequisites: { statAtLeast: { stat: 'rodReady', value: 1 } }, cooldownMs: 100 },
    { key: 'lake', name: 'Deep lake', yields: [{ item: 'perch', quantity: 2 }, { item: 'roe', quantity: 1 }],
      prerequisites: { statAtLeast: { stat: 'rodReady', value: 1 } }, cooldownMs: 300 }
  ];
}

/** Build one angler with sole live authorities and an actually equipped rod. */
function world(capacity = null) {
  const registry = new DefinitionRegistry(); const packages = new DefinitionRegistry();
  const events = new EventBus(); const clock = new ManualClock(1000); const seen = [];
  for (const key of ['trout', 'perch', 'roe', 'grilled-fish', 'bait']) {
    registerItem(registry, { key, name: key, stackable: true, maxStack: 10 });
  }
  registerStat(registry, { key: 'rodReady', name: 'Equipped fishing tool', base: 0 });
  registerStat(registry, { key: 'maximum', name: 'Maximum health', base: 100 });
  registerSlot(registry, { key: 'hand', name: 'Hand' });
  // Only rod equipment authors this capability in this fixture. It is not XP or
  // a second inventory: unequip removes the modifier through EquipmentLoadout.
  registerItem(registry, { key: 'rod', name: 'Fishing rod', stackable: false,
    equipment: { slot: 'hand', effects: [{ key: 'rodReady', type: 'flat', value: 1 }] } });
  const items = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('items'), capacity });
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('stats'), keys: ['rodReady', 'maximum'] });
  const loadout = new EquipmentLoadout({ registry, items: registry, ledger: items, stats, events, slots: ['hand'] });
  const rod = items.create('rod'); loadout.equip('hand', rod.serial);
  for (const data of spots()) registerNode(registry, data);
  const services = { registry, items, events, clock, stats };
  const gathering = new GatheringSystem(services);
  // Cooking is an ordinary exchange; edible effects live in their own registry.
  registerRecipe(registry, { key: 'grill', name: 'Grilled fish', inputs: [{ item: 'trout', quantity: 1 }],
    output: { item: 'grilled-fish', quantity: 1 } });
  const crafting = new CraftingSystem({ registry, items, events });
  registerConsumable(packages, { key: 'grilled-fish', effects: { pools: [{ pool: 'hp', amount: 25 }] } });
  const consumption = new ConsumptionSystem({ registry: packages, events });
  registerPool(registry, { key: 'hp', name: 'Health', stat: 'maximum' });
  const pools = new PoolSystem({ registry, events, clock, targets: new Map([['angler', stats]]) });
  pools.open('angler', 'hp', 50);
  // Setup is not evidence of a cast; observe only subsequent operations.
  for (const topic of ['item.added', 'item.removed', 'gathering.gathered', 'crafting.succeeded',
    'consumption.consumed', 'stat.changed', 'equipment.equipped', 'equipment.unequipped', 'pool.changed']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  return { ...services, packages, loadout, rod, gathering, crafting, consumption, pools, seen };
}

/** Compare all linked state, including serials and clock, not just fish totals. */
function state(w) {
  return { items: w.items.snapshot(), stats: w.stats.snapshot(), loadout: w.loadout.snapshot(),
    gathering: w.gathering.snapshot(), pools: w.pools.snapshot(), now: w.clock.now() };
}

/** Every rejected operation must preserve authorities AND notification history. */
function unchanged(w, operation, pattern) {
  const before = state(w); const seen = [...w.seen];
  assert.throws(operation, pattern);
  assert.deepEqual(state(w), before); assert.deepEqual(w.seen, seen);
}

test('fishing: an owned but unequipped rod cannot satisfy the live gathering gate', () => {
  const w = world(); w.loadout.unequip('hand');
  assert.equal(w.items.count('rod'), 1); assert.equal(w.stats.get('rodReady'), 0);
  assert.deepEqual(w.gathering.canHarvest('river').unmet.map(x => x.type), ['statAtLeast']);
  unchanged(w, () => w.gathering.harvest('river'), /rodReady/);
  w.loadout.equip('hand', w.rod.serial);
  assert.equal(w.gathering.canHarvest('river').available, true);
  w.gathering.harvest('river'); w.clock.advance(100); w.loadout.unequip('hand');
  unchanged(w, () => w.gathering.harvest('river'), /rodReady/);
});

test('fishing: deterministic spots have independent cooldowns and exact expiry', () => {
  const w = world();
  assert.deepEqual(w.gathering.harvest('river').yields, [{ item: 'trout', quantity: 1 }]);
  assert.equal(w.gathering.canHarvest('lake').available, true);
  const lake = w.gathering.harvest('lake');
  assert.deepEqual(lake.yields, [{ item: 'perch', quantity: 2 }, { item: 'roe', quantity: 1 }]);
  assert.equal(lake.cooldownExpiresAt, 1300);
  w.clock.advance(99); unchanged(w, () => w.gathering.harvest('river'), /1ms remaining/);
  w.clock.advance(1); w.gathering.harvest('river');
  assert.equal(w.items.count('trout'), 2); assert.equal(w.items.count('perch'), 2);
  assert.equal(w.gathering.canHarvest('lake').remainingMs, 200);
  w.clock.advance(200); w.gathering.harvest('lake');
  assert.equal(w.items.count('perch'), 4); assert.equal(w.items.count('roe'), 2);
});

test('fishing: cooldown restore rebases remaining durations onto a new manual clock', () => {
  const w = world(); w.gathering.harvest('river'); w.gathering.harvest('lake'); w.clock.advance(40);
  const saved = w.gathering.snapshot(); const clock = new ManualClock(90000);
  const before = state(w); const seen = [...w.seen];
  const restored = GatheringSystem.restore(saved, { ...w, clock });
  assert.deepEqual(restored.snapshot(), saved); assert.deepEqual(state(w), before); assert.deepEqual(w.seen, seen);
  saved.cooldowns[0][1] = 1;
  assert.equal(restored.canHarvest('river').remainingMs, 60);
  assert.equal(restored.canHarvest('lake').remainingMs, 260);
  clock.advance(59); assert.equal(restored.canHarvest('river').remainingMs, 1);
  // A fresh cast starts at load epoch + remaining time, then adds its duration.
  clock.advance(1); assert.equal(restored.harvest('river').cooldownExpiresAt, 90160);
  assert.equal(restored.canHarvest('lake').remainingMs, 200);
  clock.advance(200); assert.equal(restored.canHarvest('lake').available, true);
});

test('fishing: availability and catalogs are pure and authored catches are isolated', () => {
  const w = world(); const before = state(w); const seen = [...w.seen];
  const status = w.gathering.canHarvest('lake'); const nodes = w.gathering.nodes();
  assert.equal(status.available, true); assert.ok(Object.isFrozen(status));
  assert.ok(Object.isFrozen(nodes[1].yields[0]));
  assert.throws(() => { nodes[1].yields[0].quantity = 99; }, TypeError);
  const saved = w.gathering.snapshot(); saved.cooldowns.push(['river', 1]);
  assert.deepEqual(state(w), before); assert.deepEqual(w.seen, seen);
  const data = { ...spots()[0], key: 'brook' }; registerNode(w.registry, data);
  data.yields[0].quantity = 99;
  assert.deepEqual(w.gathering.harvest('brook').yields, [{ item: 'trout', quantity: 1 }]);
});

test('fishing: a late catch capacity failure grants no fish and starts no cooldown', () => {
  const w = world(1);
  // Worn rod is capacity-free. Perch fits alone; the roe needs a second slot.
  assert.equal(w.items.usedCapacity, 0); assert.equal(w.items.canAdd('perch', 2), true);
  unchanged(w, () => w.gathering.harvest('lake'), /capacity/);
  assert.equal(w.items.count('perch'), 0); assert.equal(w.items.count('roe'), 0);
  assert.deepEqual(w.gathering.snapshot(), { cooldowns: [] });
  w.gathering.harvest('river'); assert.equal(w.items.count('trout'), 1);
});

test('fishing: late catch overflow is atomic even when the first fish fits', () => {
  const w = world(); w.items.add('roe', Number.MAX_SAFE_INTEGER);
  unchanged(w, () => w.gathering.harvest('lake'), /quantity|count/i);
  assert.equal(w.items.count('perch'), 0); assert.deepEqual(w.gathering.snapshot(), { cooldowns: [] });
});

test('fishing: catch notifications observe the complete bundle and active cooldown', () => {
  const w = world(); const observations = [];
  w.events.subscribe('item.added', () => observations.push({ perch: w.items.count('perch'),
    roe: w.items.count('roe'), remaining: w.gathering.canHarvest('lake').remainingMs }));
  const receipt = w.gathering.harvest('lake');
  assert.deepEqual(observations, [{ perch: 2, roe: 1, remaining: 300 }, { perch: 2, roe: 1, remaining: 300 }]);
  assert.deepEqual(w.seen.map(x => x.topic), ['item.added', 'item.added', 'gathering.gathered']);
  assert.equal(w.seen.at(-1).payload, receipt); assert.ok(Object.isFrozen(receipt.yields[0]));
});

test('fishing: two anglers do not share inventory or cooldown state', () => {
  const a = world(); const b = world(); a.gathering.harvest('lake');
  assert.equal(b.gathering.canHarvest('lake').available, true); assert.equal(b.items.count('perch'), 0);
  b.gathering.harvest('river'); assert.equal(a.items.count('trout'), 0);
});

test('fishing: catch then cook then eat uses one ledger and restores health', () => {
  const w = world();
  unchanged(w, () => w.crafting.craft('grill'), /trout/);
  w.gathering.harvest('river'); assert.equal(w.items.count('trout'), 1);
  w.crafting.craft('grill');
  assert.equal(w.items.count('trout'), 0); assert.equal(w.items.count('grilled-fish'), 1);
  const receipt = w.consumption.consume(w.items, 'grilled-fish', { pools: w.pools, self: 'angler',
    stats: w.stats, poolRegistry: w.registry, clock: w.clock });
  assert.equal(w.items.count('grilled-fish'), 0); assert.equal(w.pools.read('angler', 'hp').current, 75);
  assert.deepEqual(receipt.effects.pools, [{ pool: 'hp', amount: 25, current: 75 }]);
  assert.deepEqual(w.seen.filter(x => ['gathering.gathered', 'crafting.succeeded', 'consumption.consumed'].includes(x.topic))
    .map(x => x.topic), ['gathering.gathered', 'crafting.succeeded', 'consumption.consumed']);
  assert.equal(w.gathering.canHarvest('river').remainingMs, 100);
  unchanged(w, () => w.consumption.consume(w.items, 'grilled-fish'), /Insufficient/);
});

test('fishing: bait exchange is crafting data but not a cooldown protected cast', () => {
  const w = world(); w.items.add('bait', 2);
  // This is a boundary proof, not a workaround claiming an atomic cast. Neither
  // node checks nor node harvests consume bait; crafting owns a separate exchange.
  w.gathering.canHarvest('river'); w.gathering.harvest('river'); assert.equal(w.items.count('bait'), 2);
  registerRecipe(w.registry, { key: 'bait-for-fish', name: 'Bait exchange', inputs: [{ item: 'bait', quantity: 1 }],
    output: { item: 'trout', quantity: 1 } });
  w.crafting.craft('bait-for-fish'); w.crafting.craft('bait-for-fish');
  assert.equal(w.items.count('bait'), 0); assert.equal(w.items.count('trout'), 3);
  assert.equal(w.gathering.canHarvest('river').remainingMs, 100);
  unchanged(w, () => w.crafting.craft('bait-for-fish'), /bait/);
});


// The original gathering-only proofs above remain unchanged. Bait is game policy,
// not a new node field, fish identity policy, or second cooldown authority.
import { runTransaction } from '../src/core/transactions.js';

/** Authored spot policy; omitting baitKey deliberately keeps plain harvest. */
function castSpots() {
  return [{ nodeKey: 'river', baitKey: 'bait' }, { nodeKey: 'lake' }];
}

/**
 * One compound cast: ledger owns costs AND ordinary stackable catch grants;
 * gathering owns its cooldown and gathered receipt. Never call harvest as a
 * callback inside a planner. Hand-editors: derive add commands from node data,
 * not a duplicate catch table, and enroll BOTH halves in this one synchronous call.
 * @param {object} w Live authorities. @param {object} spot Authored fishing policy.
 * @returns {void|object} Ordinary receipt only for the unchanged unbaited path.
 */
function cast(w, spot) {
  if (spot.baitKey === undefined) return w.gathering.harvest(spot.nodeKey);
  if (!w.items.isStackable(spot.baitKey)) throw new Error('Cast ' + spot.nodeKey + ': stackable bait required');
  const node = w.gathering.nodes().find(value => value.key === spot.nodeKey);
  runTransaction([
    { name: 'Cast ' + spot.nodeKey + ' inventory', authority: w.items, request: [
      { type: 'remove', item: spot.baitKey, count: 1 },
      ...node.yields.map(value => ({ type: 'add', item: value.item, count: value.quantity }))
    ] },
    { name: 'Cast ' + spot.nodeKey + ' harvest', authority: w.gathering, request: { nodeKey: spot.nodeKey } }
  ]);
}

/** Record rather than assert in callbacks: EventBus isolates observer exceptions. */
function castViews(w) {
  const views = [];
  for (const topic of ['item.removed', 'item.added', 'gathering.gathered']) {
    w.events.subscribe(topic, payload => views.push({ topic, payload, bait: w.items.count('bait'),
      trout: w.items.count('trout'), cooldowns: w.gathering.snapshot().cooldowns }));
  }
  return views;
}

test('fishing atomic cast: one commit exposes only bait gone fish landed and cooldown spent', t => {
  const w = world(); w.items.add('bait', 1); const views = castViews(w);
  const installs = [];
  // Authorities can be frozen by their consumers. Wrap the real prototype
  // methods with node:test's scoped spies; automatic cleanup prevents leakage.
  for (const [name, authority] of [['items', w.items], ['gathering', w.gathering]]) {
    const prototype = Object.getPrototypeOf(authority); const install = prototype.installTransaction;
    t.mock.method(prototype, 'installTransaction', function(plan) {
      if (this === authority) installs.push(name);
      return install.call(this, plan);
    });
  }
  cast(w, castSpots()[0]);
  assert.deepEqual(installs, ['items', 'gathering']);
  assert.deepEqual(views.map(value => value.topic), ['item.removed', 'item.added', 'gathering.gathered']);
  assert.deepEqual(views.map(({ bait, trout, cooldowns }) => ({ bait, trout, cooldowns })),
    Array.from({ length: 3 }, () => ({ bait: 0, trout: 1, cooldowns: [['river', 100]] })));
  assert.equal(views[0].payload.key, 'bait'); assert.equal(views[1].payload.key, 'trout');
  assert.deepEqual(views[2].payload, { key: 'river', yields: [{ item: 'trout', quantity: 1 }], cooldownExpiresAt: 1100 });
  assert.ok(views.every(value => Object.isFrozen(value.payload)));
});

test('fishing atomic cast: missing authored bait refuses by cast name without state or events', () => {
  const w = world(); const views = castViews(w);
  unchanged(w, () => cast(w, castSpots()[0]), /Cast river inventory:.*bait/);
  assert.deepEqual(views, []); assert.deepEqual(w.gathering.snapshot(), { cooldowns: [] });
});

test('fishing atomic cast: rod and cooldown gates discard already planned inventory changes', () => {
  const w = world(); w.items.add('bait', 2); w.loadout.unequip('hand');
  unchanged(w, () => cast(w, castSpots()[0]), /Cast river harvest:.*rodReady/);
  w.loadout.equip('hand', w.rod.serial); cast(w, castSpots()[0]);
  unchanged(w, () => cast(w, castSpots()[0]), /Cast river harvest:.*100ms remaining/);
  w.clock.advance(100); cast(w, castSpots()[0]);
  assert.equal(w.items.count('bait'), 0); assert.equal(w.items.count('trout'), 2);
});

test('fishing atomic cast: authored alternate bait and unbaited deterministic bundle coexist', () => {
  const w = world(); w.items.add('roe', 1); w.items.add('bait', 2);
  cast(w, { nodeKey: 'river', baitKey: 'roe' });
  assert.equal(w.items.count('roe'), 0); assert.equal(w.items.count('bait'), 2);
  const receipt = cast(w, castSpots()[1]);
  assert.deepEqual(receipt.yields, spots()[1].yields);
  assert.equal(w.items.count('perch'), 2); assert.equal(w.items.count('roe'), 1);
  assert.equal(w.items.count('bait'), 2);
  assert.equal(w.gathering.nodes().some(node => Object.hasOwn(node, 'baitKey')), false);
});

test('fishing atomic cast: catch and cooldown round-trip without minting fish or spending bait again', () => {
  const w = world(); w.items.add('bait', 2); cast(w, castSpots()[0]); w.clock.advance(40);
  const saved = JSON.parse(JSON.stringify({ items: w.items.snapshot(), gathering: w.gathering.snapshot() }));
  const events = new EventBus(); const clock = new ManualClock(90000);
  const items = InventoryLedger.restore(saved.items, { registry: w.registry, events });
  const gathering = GatheringSystem.restore(saved.gathering, { ...w, items, events, clock });
  assert.deepEqual(items.snapshot(), saved.items); assert.deepEqual(gathering.snapshot(), saved.gathering);
  assert.equal(items.count('trout'), 1); assert.equal(items.count('bait'), 1);
  assert.equal(gathering.canHarvest('river').remainingMs, 60);
});

test('fishing atomic cast: dry run and late ledger refusal discard a planned cooldown', () => {
  const w = world(); const before = state(w); const seen = [...w.seen];
  const operations = [
    { name: 'Cast river harvest', authority: w.gathering, request: { nodeKey: 'river' } },
    { name: 'Cast river inventory', authority: w.items, request: [
      { type: 'remove', item: 'bait', count: 1 }, { type: 'add', item: 'trout', count: 1 }
    ] }
  ];
  assert.throws(() => runTransaction(operations), /Cast river inventory:.*bait/);
  assert.deepEqual(state(w), before); assert.deepEqual(w.seen, seen);
  w.items.add('bait', 1); const funded = state(w); const notices = [...w.seen];
  runTransaction(operations, { validateOnly: true });
  assert.deepEqual(state(w), funded); assert.deepEqual(w.seen, notices);
});

test('fishing atomic cast: repeated gathering enrollment is cumulative and guarded through publication', () => {
  const w = world(); const views = []; const refused = [];
  w.events.subscribe('gathering.gathered', () => {
    views.push(w.gathering.snapshot());
    try { w.gathering.harvest('river'); } catch (error) { refused.push(error.message); }
  });
  const harvest = key => ({ name: 'Cast ' + key, authority: w.gathering, request: { nodeKey: key } });
  const before = state(w); const seen = [...w.seen];
  assert.throws(() => runTransaction([harvest('river'), harvest('river')]), /Cast river:.*100ms remaining/);
  assert.deepEqual(state(w), before); assert.deepEqual(w.seen, seen);
  runTransaction([
    { name: 'Catch bundles', authority: w.items, request: [
      { type: 'add', item: 'trout', count: 1 }, { type: 'add', item: 'perch', count: 2 },
      { type: 'add', item: 'roe', count: 1 }
    ] }, harvest('river'), harvest('lake')
  ]);
  assert.deepEqual(views, Array.from({ length: 2 }, () => ({ cooldowns: [['river', 100], ['lake', 300]] })));
  assert.equal(refused.length, 2); assert.ok(refused.every(message => /progress/.test(message)));
});


test('fishing atomic cast: spent bait frees full-pack capacity for its deterministic catch', () => {
  const w = world(1); w.items.add('bait', 1);
  assert.equal(w.items.usedCapacity, 1);
  cast(w, castSpots()[0]);
  assert.equal(w.items.count('bait'), 0); assert.equal(w.items.count('trout'), 1);
  assert.equal(w.items.usedCapacity, 1); assert.deepEqual(w.gathering.snapshot(), { cooldowns: [['river', 100]] });
});

test('fishing atomic cast: late bundle capacity refusal keeps bait and all cooldowns', () => {
  const w = world(1); w.items.add('bait', 1); const views = castViews(w);
  unchanged(w, () => cast(w, { nodeKey: 'lake', baitKey: 'bait' }), /Cast lake inventory:.*capacity/);
  assert.equal(w.items.count('bait'), 1); assert.equal(w.items.count('perch'), 0);
  assert.equal(w.items.count('roe'), 0); assert.deepEqual(views, []);
});
