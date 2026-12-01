/**
 * Resource/cost contracts use the real five systems, no surrogate stat arithmetic.
 * Manual time and exact event payloads make seams reproducible for hand-editors.
 * Keep complete failure snapshots: equal currents alone cannot prove atomic casts.
 * @module tests/pools
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { AbilitySystem, registerEffect, registerAbility } from '../src/systems/abilities.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { EquipmentLoadout, registerSlot } from '../src/systems/equipment.js';

/** Separate registries and stable targets reproduce ordinary game composition. */
function setup(regen = 0) {
  const registry = new DefinitionRegistry(); const statRegistry = new DefinitionRegistry();
  const effects = new DefinitionRegistry(); const abilities = new DefinitionRegistry();
  const events = new EventBus(); const clock = new ManualClock(100); const seen = [];
  for (const topic of ['pool.changed', 'pool.depleted', 'pool.revived', 'cost.paid', 'ability.activated', 'effect.applied', 'effect.expired']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  registerStat(statRegistry, { key: 'maxHealth', name: 'Max health', base: 100 });
  registerStat(statRegistry, { key: 'maxMana', name: 'Max mana', base: 50 });
  const targets = new Map(['hero', 'friend'].map(identity => [identity, new StatBlock({ registry: statRegistry,
    events, ids: new SerialIdGenerator('stat-' + identity), keys: ['maxHealth', 'maxMana'] })]));
  registerPool(registry, { key: 'health', name: 'Health', stat: 'maxHealth', regen });
  registerPool(registry, { key: 'mana', name: 'Mana', stat: 'maxMana' });
  const services = { registry, targets, events, clock };
  const pools = new PoolSystem(services);
  for (const identity of targets.keys()) for (const key of ['health', 'mana']) pools.open(identity, key);
  const abilityServices = { effects, abilities, targets, events, clock, self: 'hero', ids: new SerialIdGenerator('status'), pools };
  const system = new AbilitySystem(abilityServices);
  return { ...services, ...abilityServices, services, abilityServices, statRegistry, pools, system, seen, hero: targets.get('hero') };
}
/** A single authored effect can target a friend while SELF pays two resources. */
function spell(c, costs = [{ pool: 'mana', amount: 10 }], stat = 'maxHealth') {
  registerEffect(c.effects, { key: 'boost', name: 'Boost', effects: [{ key: stat, type: 'flat', value: 20 }], stacking: 'refresh', duration: 10 });
  registerAbility(c.abilities, { key: 'cast', name: 'Cast', cooldown: 10, costs, applications: [{ effect: 'boost', to: 'targets' }] });
}
/** Save every mutable authority and emitted log before attempting a rejection. */
function state(c) {
  return { pools: c.pools.snapshot(), ability: c.system.snapshot(), stats: [...c.targets].map(([id, block]) => [id, block.snapshot()]), seen: [...c.seen] };
}

test('definitions reject malformed/unknown fields, defer stat resolution and isolate metadata', () => {
  const registry = new DefinitionRegistry(); const good = { key: 'future', name: 'Future', stat: 'later', regen: 0.1, metadata: { icon: 'heart' } };
  const saved = registerPool(registry, good); good.metadata.icon = 'changed';
  assert.equal(saved.metadata.icon, 'heart'); assert.ok(Object.isFrozen(saved.metadata));
  assert.throws(() => registerPool(registry, good), /Duplicate/);
  for (const patch of [{ key: '' }, { name: '' }, { stat: '' }, { stat: 4 }, { regen: -1 }, { regen: Infinity }, { regen: NaN }, { regen: {} }, { typo: 1 }, { metadata: () => {} }]) {
    assert.throws(() => registerPool(new DefinitionRegistry(), { ...good, ...patch }));
  }
  for (const invalid of [null, [], {}, { key: 'a', name: 'A' }]) assert.throws(() => registerPool(registry, invalid));
  const c = setup(); registerPool(c.registry, { key: 'future', name: 'Future', stat: 'later' });
  assert.throws(() => c.pools.open('hero', 'future'), /Unknown definition/);
  assert.throws(() => c.pools.read('stranger', 'health'), /identity/);
  assert.throws(() => c.pools.open('hero', 'health'), /already open/);
  assert.throws(() => c.pools.open('hero', 'mana', -1));
});

test('direct operations clamp, reject negative/nonfinite amounts and derive views', () => {
  const c = setup(); const p = c.pools;
  assert.equal(p.damage('hero', 'health', 30, 'sword').current, 70);
  assert.deepEqual(p.read('hero', 'health'), { identity: 'hero', poolKey: 'health', current: 70, max: 100, missing: 30, percentage: 0.7 });
  assert.equal(p.heal('hero', 'health', 30, 'potion').current, 100);
  p.damage('hero', 'health', 1000, 'fall'); p.damage('hero', 'health', 0, 'noop');
  assert.equal(p.read('hero', 'health').current, 0);
  assert.equal(p.heal('hero', 'health', Number.MAX_VALUE, 'well').current, 100);
  p.drain('hero', 'mana', 'empty'); assert.equal(p.read('hero', 'mana').current, 0);
  p.fill('hero', 'mana', 'rest'); assert.equal(p.read('hero', 'mana').current, 50);
  const before = state(c);
  for (const value of [-1, Infinity, NaN, '2']) for (const method of ['damage', 'heal']) assert.throws(() => p[method]('hero', 'health', value, 'bad'));
  assert.throws(() => p.damage('hero', 'health', 1, ''));
  assert.deepEqual(state(c), before);
  c.hero.setBase('maxHealth', 0); assert.equal(p.read('hero', 'health').percentage, 0);
  c.hero.setBase('maxHealth', -1); assert.throws(() => p.read('hero', 'health'), /nonnegative/);
});

test('depletion/revival publish once with exact source-attributed payloads', () => {
  const c = setup(); c.pools.drain('hero', 'health', 'finisher'); c.pools.drain('hero', 'health', 'again');
  c.pools.heal('hero', 'health', 5, 'rescue'); c.pools.heal('hero', 'health', 0, 'noop');
  const depleted = { identity: 'hero', poolKey: 'health', previous: 100, current: 0, delta: -100, source: 'finisher' };
  const revived = { identity: 'hero', poolKey: 'health', previous: 0, current: 5, delta: 5, source: 'rescue' };
  assert.deepEqual(c.seen, [{ topic: 'pool.changed', payload: depleted }, { topic: 'pool.depleted', payload: depleted },
    { topic: 'pool.changed', payload: revived }, { topic: 'pool.revived', payload: revived }]);
  assert.ok(Object.isFrozen(c.seen[0].payload));
});

test('growth default holds current; explicit entity-bound delta following raises it', () => {
  const c = setup(); c.pools.damage('hero', 'health', 40, 'hit');
  c.hero.setBase('maxHealth', 110); assert.equal(c.pools.read('hero', 'health').current, 60);
  const curves = new DefinitionRegistry();
  registerCurve(curves, { key: 'growth', name: 'Growth', thresholds: [0, 10], growth: [[], [{ key: 'maxHealth', amount: 20 }]] });
  // This bus is entity-bound by the fixture; a multi-entity game must bind its own
  // stat bus/listener to an identity. Filter cause so gear need not grant healing.
  const stop = c.events.subscribe('stat.changed', event => {
    if (event.key === 'maxHealth' && event.cause === 'base.changed') c.pools.followMaxChange('hero', 'health', event.previous, 'level.growth');
  });
  const level = new LevelState({ registry: curves, stats: c.hero, events: c.events, curve: 'growth' });
  level.grantXp(10); stop();
  assert.equal(c.hero.get('maxHealth'), 130); assert.equal(c.pools.read('hero', 'health').current, 80);
  assert.equal(c.seen.filter(e => e.payload.source === 'level.growth')[0].payload.delta, 20);
  c.hero.setBase('maxHealth', 50); assert.equal(c.pools.read('hero', 'health').current, 50);
  assert.equal(c.seen.at(-1).payload.source, 'pool.max');
});

test('real gear raises maximum without healing; expiring buff clamps current on interaction', () => {
  const c = setup(); const slots = new DefinitionRegistry(); const items = new DefinitionRegistry();
  registerSlot(slots, { key: 'head', name: 'Head' });
  registerItem(items, { key: 'hat', name: 'Hat', stackable: false, equipment: { slot: 'head', effects: [{ key: 'maxHealth', type: 'flat', value: 20 }] } });
  const ledger = new InventoryLedger({ registry: items, events: c.events, ids: new SerialIdGenerator('item') });
  const gear = new EquipmentLoadout({ registry: slots, items, ledger, stats: c.hero, events: c.events, slots: ['head'] });
  gear.equip('head', ledger.create('hat').serial);
  assert.equal(c.pools.read('hero', 'health').max, 120); assert.equal(c.pools.read('hero', 'health').current, 100);
  spell(c, []); c.system.apply('boost'); c.pools.fill('hero', 'health', 'well');
  assert.equal(c.pools.read('hero', 'health').current, 140);
  c.clock.advance(10); c.system.tick(); c.pools.tick();
  assert.equal(c.pools.read('hero', 'health').max, 120); assert.equal(c.pools.read('hero', 'health').current, 120);
  gear.unequip('head'); assert.equal(c.pools.read('hero', 'health').current, 100);
});

test('regen is explicit, fractional, clock-driven, capped and consumes full-pool time', () => {
  const c = setup(0.5); c.pools.damage('hero', 'health', 10, 'hit');
  c.clock.advance(3); assert.equal(c.pools.read('hero', 'health').current, 90);
  assert.equal(c.pools.tick(), 1); assert.equal(c.pools.read('hero', 'health').current, 91.5);
  assert.equal(c.seen.at(-1).payload.source, 'pool.regen');
  assert.equal(c.pools.tick(), 0); c.clock.advance(100); c.pools.tick();
  assert.equal(c.pools.read('hero', 'health').current, 100);
  c.pools.damage('hero', 'health', 10, 'new-hit'); c.pools.tick();
  assert.equal(c.pools.read('hero', 'health').current, 90);
  c.pools.drain('hero', 'health', 'drain'); c.clock.advance(2); c.pools.tick();
  assert.equal(c.seen.filter(e => e.topic === 'pool.revived').at(-1).payload.source, 'pool.regen');
});

test('cost definitions validate complete lists, unknown fields, duplicates and optional empty costs', () => {
  const c = setup(); const base = { key: 'cast', name: 'Cast', cooldown: 0, applications: [{ effect: 'later', to: 'self' }] };
  registerAbility(c.abilities, { ...base, costs: [] });
  for (const costs of [null, {}, [{ pool: '', amount: 1 }], [{ pool: 'mana', amount: -1 }], [{ pool: 'mana', amount: Infinity }],
    [{ pool: 'mana', amount: 1, typo: true }], [{ pool: 'mana' }], [{ pool: 'mana', amount: 1 }, { pool: 'mana', amount: 2 }]]) {
    assert.throws(() => registerAbility(new DefinitionRegistry(), { ...base, costs }));
  }
});

test('multi-pool costs are paid by self, effects target friend and cooldown failure pays nothing', () => {
  const c = setup(); spell(c, [{ pool: 'mana', amount: 10 }, { pool: 'health', amount: 5 }]);
  const observed = []; c.events.subscribe('effect.applied', () => observed.push(c.pools.read('hero', 'mana').current));
  c.system.activate('cast', ['friend']);
  assert.deepEqual(observed, [40]);
  assert.equal(c.pools.read('hero', 'mana').current, 40); assert.equal(c.pools.read('hero', 'health').current, 95);
  assert.equal(c.pools.read('friend', 'mana').current, 50); assert.equal(c.targets.get('friend').get('maxHealth'), 120);
  assert.deepEqual(c.seen.filter(e => e.topic === 'cost.paid').map(e => e.payload), [
    { identity: 'hero', poolKey: 'mana', amount: 10, source: 'ability:cast' },
    { identity: 'hero', poolKey: 'health', amount: 5, source: 'ability:cast' }
  ]);
  const before = state(c); assert.throws(() => c.system.activate('cast', ['friend']), /cooldown/); assert.deepEqual(state(c), before);
});

test('insufficient second pool, unknown pool and effect failure leave every authority untouched', () => {
  for (const scenario of ['insufficient', 'effect', 'unknown', 'overflow', 'missing-service']) {
    const c = setup();
    const costs = scenario === 'insufficient' ? [{ pool: 'mana', amount: 5 }, { pool: 'health', amount: 101 }]
      : [{ pool: scenario === 'unknown' ? 'missing' : 'mana', amount: 10 }];
    spell(c, costs, scenario === 'effect' ? 'typo' : 'maxHealth');
    if (scenario === 'overflow') {
      registerEffect(c.effects, { key: 'huge', name: 'Huge', stacking: 'refresh', effects: [{ key: 'maxHealth', type: 'percent', value: Number.MAX_VALUE }] });
      registerAbility(c.abilities, { key: 'overflow', name: 'Overflow', cooldown: 10, costs, applications: [{ effect: 'huge', to: 'self' }] });
      c.hero.setBase('maxHealth', Number.MAX_VALUE);
    }
    if (scenario === 'missing-service') c.system = new AbilitySystem({ ...c.abilityServices, pools: undefined });
    const before = state(c);
    assert.throws(() => c.system.activate(scenario === 'overflow' ? 'overflow' : 'cast', ['friend']));
    assert.deepEqual(state(c), before, scenario);
  }
});

test('payment callback failure rolls back currents without publishing costs', () => {
  const c = setup(); const before = state(c);
  assert.throws(() => c.pools.pay('hero', [{ pool: 'mana', amount: 10 }], 'test.cast', () => { throw new Error('rejected'); }), /rejected/);
  assert.deepEqual(state(c), before);
  assert.throws(() => c.pools.pay('hero', [{ pool: 'mana', amount: 1 }, { pool: 'mana', amount: 1 }], 'test.cast', () => {}), /Duplicate/);
  assert.deepEqual(state(c), before);
});

test('plain snapshots restore after stats, retain pending regen at another epoch and clamp excess', () => {
  const c = setup(0.5); c.pools.damage('hero', 'health', 30, 'hit'); c.clock.advance(4);
  const saved = JSON.parse(JSON.stringify(c.pools.snapshot()));
  const restoredTargets = new Map([...c.targets].map(([id, block]) => [id, StatBlock.restore(block.snapshot(), { registry: c.statRegistry, events: new EventBus() })]));
  const services = { ...c.services, targets: restoredTargets, clock: new ManualClock(1000) };
  const before = [...c.seen]; const restored = PoolSystem.restore(saved, services);
  assert.deepEqual(restored.snapshot(), saved); assert.deepEqual(c.seen, before);
  restored.tick(); assert.equal(restored.read('hero', 'health').current, 72);
  restoredTargets.get('hero').setBase('maxHealth', 10);
  const clamped = PoolSystem.restore(saved, services);
  assert.equal(clamped.read('hero', 'health').current, 10); assert.deepEqual(c.seen, before.concat(c.seen.slice(before.length)));
  assert.equal(JSON.stringify(saved).includes('version'), false);
  assert.equal(JSON.stringify(saved).includes('maxHealth'), false);
});

test('malformed snapshots reject duplicate, negative, unknown and nonfinite state silently', () => {
  const c = setup(); const entry = c.pools.snapshot().pools[0]; const before = state(c);
  for (const bad of [null, {}, { pools: {} }, { pools: [], version: 1 }, { pools: [entry, entry] },
    ...[{ current: -1 }, { current: Infinity }, { elapsed: -1 }, { elapsed: NaN }, { poolKey: 'missing' },
      { identity: 'stranger' }, { extra: 1 }, { current: undefined }].map(patch => ({ pools: [{ ...entry, ...patch }] }))]) {
    assert.throws(() => PoolSystem.restore(bad, c.services));
  }
  assert.deepEqual(state(c), before);
});
