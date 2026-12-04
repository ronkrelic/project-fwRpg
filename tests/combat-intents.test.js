/** Combat leg proofs. The standard CI tests/*.test.js glob executes this file. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { MovementSystem, withMovement } from '../src/systems/movement.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { CombatIntentSystem, ATTACK_DEFAULTS, withCombat } from '../src/systems/combat-intents.js';
import { SaveGame } from '../src/systems/savegame.js';
import { LocalHost } from '../src/hosts/local-host.js';
import { ServerHost } from '../src/hosts/server-host.js';

const p = (x = 0, y = 0, z = 0) => ({ x, y, z });
/** Four independent population identities, real placement, real stats and pools. */
function world({ healthPool = 'health', attacks = { hit: { damage: 4, range: 1, cooldown: 1000 },
  finish: { damage: 6, range: 1, cooldown: 1000 } } } = {}) {
  const events = new EventBus(), clock = new ManualClock();
  const entities = new EntityRegistry({ events });
  const movement = new MovementSystem({ events, clock, entities });
  const statRegistry = new DefinitionRegistry(), registry = new DefinitionRegistry();
  registerStat(statRegistry, { key: 'capacity', name: 'Authored capacity', base: 10 });
  registerPool(registry, { key: healthPool, name: 'Authored vital', stat: 'capacity' });
  const targets = new Map();
  const ids = ['alice', 'bob', 'chris', 'dana'].map((controller, index) => {
    const id = entities.spawn('actor');
    movement.register(id, { controller, position: p([0, 3, 10, 10.5][index]), maxSpeed: 2 });
    targets.set(id, new StatBlock({ registry: statRegistry, events,
      ids: new SerialIdGenerator('stats-' + index), keys: ['capacity'] }));
    return id;
  });
  const pools = new PoolSystem({ registry, targets, events, clock });
  for (const id of ids) pools.open(id, healthPool);
  const services = { events, clock, entities, movement, pools, attacks, healthPool };
  const combat = new CombatIntentSystem(services), trace = [];
  for (const topic of ['pool.changed', 'pool.depleted', 'pool.revived', 'combat.accepted',
    'combat.landed', 'combat.damageDealt', 'combat.defeated', 'combat.rejected',
    'combat.cooldownStarted', 'combat.cooldownReady']) events.subscribe(topic, data => trace.push({ topic, data }));
  const advance = ms => { clock.advance(ms); movement.tick(); combat.tick(); };
  const near = () => { movement.move('alice', { identity: ids[0], id: 'approach', destination: p(2) }); advance(1000); };
  return { ...services, combat, statRegistry, registry, targets, ids, trace, advance, near };
}
const intent = (w, id = 'one', identity = w.ids[0], target = w.ids[1], attackKey = 'hit') => ({ identity, target, id, attackKey });
/** Opt-in adapters restore fresh authorities, not live references or HP copies. */
function saving(w) {
  const manifest = { entries: [
    { key: 'entities', system: w.entities, restore: (s, c) => EntityRegistry.restore(s, { events: c.events }) },
    { key: 'stats', snapshot: () => [...w.targets].map(([id, block]) => [id, block.snapshot()]),
      restore: (s, c) => new Map(s.map(([id, state]) => [id, StatBlock.restore(state, { registry: w.statRegistry, events: c.events })])) },
    { key: 'pools', system: w.pools, restore: (s, c) => PoolSystem.restore(s, { registry: w.registry,
      targets: c.restored.stats, events: c.events, clock: c.services.combat.clock }) }
  ], saveOrder: ['entities', 'stats', 'pools'], restoreOrder: ['entities', 'stats', 'pools'] };
  return new SaveGame({ events: w.events, manifest: withCombat(withMovement(manifest, w.movement), w.combat) });
}

test('combat intents: ownership comes from real movement enrollment', () => {
  const w = world(); w.near();
  assert.match(w.combat.attack('mallory', intent(w)).reason, /controller/);
  assert.equal(w.pools.read(w.ids[1], 'health').current, 10);
  assert.equal(w.combat.lookup(w.ids[0]), null);
  assert.equal(w.trace.at(-1).topic, 'combat.rejected');
});
test('combat intents: missing and dead targets and dead attacker have plain reasons', () => {
  const w = world(); w.near();
  assert.match(w.combat.attack('alice', intent(w, 'missing', w.ids[0], 'missing')).reason, /Unknown target/);
  w.pools.damage(w.ids[1], 'health', 10, 'test');
  assert.match(w.combat.attack('alice', intent(w)).reason, /Target defeated/);
  w.pools.heal(w.ids[1], 'health', 10, 'test'); w.pools.damage(w.ids[0], 'health', 10, 'test');
  assert.match(w.combat.attack('alice', intent(w)).reason, /Attacker defeated/);
});
test('combat intents: real movement positions reject range then allow a headless approach', () => {
  const w = world();
  assert.match(w.combat.attack('alice', intent(w)).reason, /Out of range/);
  w.near(); const result = w.combat.attack('alice', intent(w));
  assert.equal(result.accepted, true); assert.equal(result.applied, 4);
  assert.deepEqual(result.attackerPosition, p(2)); assert.deepEqual(result.targetPosition, p(3));
  assert.equal(w.pools.read(w.ids[1], 'health').current, 6);
});
test('combat intents: per-attacker cooldown allows exact deadline, never early', () => {
  const w = world(); w.near(); w.combat.attack('alice', intent(w));
  assert.match(w.combat.attack('alice', intent(w, 'two')).reason, /Cooldown/);
  w.advance(999); assert.match(w.combat.attack('alice', intent(w, 'two')).reason, /Cooldown/);
  w.advance(1); assert.equal(w.combat.attack('alice', intent(w, 'two')).accepted, true);
});
test('combat intents: attack history blocks old IDs after later attacks and restore', () => {
  const w = world(); w.near(); w.combat.attack('alice', intent(w)); w.advance(1000);
  w.combat.attack('alice', intent(w, 'two')); w.advance(1000);
  const restored = CombatIntentSystem.restore(w.combat.snapshot(), w);
  for (const id of ['one', 'two']) assert.match(restored.attack('alice', intent(w, id)).reason, /Duplicate/);
});
test('combat intents: identical inputs produce identical damage and complete event sequences', () => {
  function replay() { const w = world(); w.near(); w.combat.attack('alice', intent(w));
    w.advance(1000); w.combat.attack('alice', intent(w, 'two', w.ids[0], w.ids[1], 'finish'));
    return { state: w.combat.snapshot(), pools: w.pools.snapshot(), trace: w.trace }; }
  assert.deepEqual(replay(), replay());
});
test('combat intents: existing vitals changed/depleted seams precede observed defeat and healing works', () => {
  const w = world(); w.near(); w.combat.attack('alice', intent(w)); w.advance(1000); w.trace.length = 0;
  w.combat.attack('alice', intent(w, 'two', w.ids[0], w.ids[1], 'finish'));
  assert.deepEqual(w.trace.map(e => e.topic), ['pool.changed', 'pool.depleted', 'combat.accepted',
    'combat.landed', 'combat.damageDealt', 'combat.cooldownStarted', 'combat.defeated']);
  assert.equal(w.trace.filter(e => e.topic === 'combat.defeated').length, 1);
  assert.equal(w.pools.read(w.ids[1], 'health').current, 0);
  w.pools.heal(w.ids[1], 'health', 3, 'test');
  assert.equal(w.pools.read(w.ids[1], 'health').current, 3);
  assert.equal(w.trace.at(-1).topic, 'pool.revived');
});
test('combat intents: damage can reach HP only through the injected pool API', () => {
  const w = world(); w.near(); const calls = [];
  const pools = { read: (...args) => w.pools.read(...args), damage: (...args) => {
    calls.push(args); return w.pools.damage(...args); } };
  const combat = new CombatIntentSystem({ ...w, pools });
  combat.attack('alice', intent(w));
  assert.equal(calls.length, 1); assert.deepEqual(calls[0].slice(0, 3), [w.ids[1], 'health', 4]);
  assert.equal(w.pools.read(w.ids[1], 'health').current, 6);
  assert.deepEqual(w.targets.get(w.ids[1]).snapshot().bases, [['capacity', 10]]);
});
test('combat intents: strike payloads and public views are detached and deeply frozen', () => {
  const w = world(); w.near(); const result = w.combat.attack('alice', intent(w));
  assert.throws(() => { result.attackerPosition.x = 99; }, TypeError);
  assert.throws(() => w.combat.lookup(w.ids[0]).intentIds.push('fake'), TypeError);
  assert.throws(() => { w.trace.find(e => e.topic === 'combat.landed').data.amount = 99; }, TypeError);
  assert.deepEqual(w.movement.lookup(w.ids[0]).position, p(2));
});
test('combat intents: synchronous pool and combat listeners cannot reenter mutation', () => {
  const w = world(); w.near(); let checks = 0;
  for (const topic of ['pool.changed', 'combat.accepted']) w.events.subscribe(topic, () => {
    assert.match(w.combat.attack('alice', intent(w, 'nested')).reason, /busy/);
    assert.throws(() => w.combat.tick(), /busy/); assert.throws(() => w.combat.snapshot(), /busy/); checks++;
  });
  assert.equal(w.combat.attack('alice', intent(w)).accepted, true); assert.equal(checks, 2);
  assert.equal(w.pools.read(w.ids[1], 'health').current, 6);
});
test('combat intents: SaveGame mid-cooldown HP roundtrip rebases then permits attack at deadline', () => {
  const w = world(); w.near(); w.combat.attack('alice', intent(w)); w.advance(400);
  const savegame = saving(w), save = JSON.parse(JSON.stringify(savegame.save()));
  assert.equal(save.authorities.combat.records[0].remaining, 600);
  const clock = new ManualClock(90000), count = w.trace.length;
  const restored = savegame.restore(save, { movement: { clock }, combat: { clock } });
  assert.equal(w.trace.length, count); assert.notEqual(restored.pools, w.pools);
  assert.deepEqual(restored.combat.snapshot(), save.authorities.combat);
  assert.deepEqual(restored.movement.snapshot(), save.authorities.movement);
  assert.equal(restored.pools.read(w.ids[1], 'health').current, 6);
  assert.match(restored.combat.attack('alice', intent(w, 'two')).reason, /Cooldown/);
  clock.advance(599); assert.match(restored.combat.attack('alice', intent(w, 'two')).reason, /Cooldown/);
  clock.advance(1); assert.equal(restored.combat.attack('alice', intent(w, 'two')).accepted, true);
  assert.equal(restored.pools.read(w.ids[1], 'health').current, 2);
  assert.equal(w.pools.read(w.ids[1], 'health').current, 6);
});
test('combat intents: malformed restore fails silently without changing any live authority', () => {
  const w = world(); w.near(); w.combat.attack('alice', intent(w));
  const before = w.combat.snapshot(), hp = w.pools.snapshot(), count = w.trace.length;
  for (const corrupt of [s => { s.extra = true; }, s => { s.records.push(s.records[0]); },
    s => { s.records[0].remaining = -1; }, s => { s.records[0].remaining = 1001; },
    s => { s.records[0].identity = 'missing'; }, s => { s.records[0].intentIds.push('one'); },
    s => { s.records[0].lastAttack.amount = 99; }, s => { s.records[0].lastAttack.targetPosition.x = Infinity; }]) {
    const state = structuredClone(before); corrupt(state);
    assert.throws(() => CombatIntentSystem.restore(state, w));
    assert.deepEqual(w.combat.snapshot(), before); assert.deepEqual(w.pools.snapshot(), hp);
    assert.equal(w.trace.length, count);
  }
});
test('combat intents: default attack values are safe plain data, custom catalogs are isolated', () => {
  assert.deepEqual(ATTACK_DEFAULTS, { damage: 1, range: 1, cooldown: 1000 });
  const attacks = { hit: {} }, w = world({ attacks }); attacks.hit.damage = 100;
  w.near(); assert.equal(w.combat.attack('alice', intent(w)).amount, 1);
});
test('combat intents: snapshots contain combat history, not current HP or authoritative placement', () => {
  const w = world(); w.near(); w.combat.attack('alice', intent(w));
  const save = w.combat.snapshot();
  assert.deepEqual(Object.keys(save).sort(), ['attacks', 'healthPool', 'records']);
  assert.deepEqual(Object.keys(save.records[0]).sort(), ['identity', 'intentIds', 'lastAttack', 'remaining']);
  assert.equal(save.records[0].lastAttack.target, w.ids[1]);
});
test('combat intents: zero damage/range/cooldown work at coincident positions without timers', () => {
  const w = world({ attacks: { hit: { damage: 0, range: 0, cooldown: 0 } } });
  w.movement.move('alice', { identity: w.ids[0], id: 'touch', destination: p(3) }); w.advance(1500);
  assert.equal(w.combat.attack('alice', intent(w)).accepted, true);
  assert.equal(w.combat.attack('alice', intent(w, 'two')).accepted, true);
  assert.equal(w.combat.lookup(w.ids[0]).remaining, null);
  assert.equal(w.pools.read(w.ids[1], 'health').current, 10);
});
test('combat intents: simultaneous fights keep independent cooldowns and damage', () => {
  const w = world(); w.near();
  assert.equal(w.combat.attack('alice', intent(w)).accepted, true);
  assert.equal(w.combat.attack('chris', intent(w, 'one', w.ids[2], w.ids[3])).accepted, true);
  assert.equal(w.pools.read(w.ids[1], 'health').current, 6);
  assert.equal(w.pools.read(w.ids[3], 'health').current, 6);
  assert.match(w.combat.attack('chris', intent(w, 'two', w.ids[2], w.ids[3])).reason, /Cooldown/);
});
test('combat intents: health pool key is maker data, not a hardcoded HP system', () => {
  const w = world({ healthPool: 'structure' }); w.near();
  assert.equal(w.combat.attack('alice', intent(w)).poolKey, 'structure');
  assert.equal(w.pools.read(w.ids[1], 'structure').current, 6);
});
test('combat intents: clock corruption and deadline overflow reject with plain reasons', () => {
  const w = world(); w.near(); let now = 1000;
  const combat = new CombatIntentSystem({ ...w, clock: { now: () => now } });
  for (const value of [999, NaN, Infinity, -1, 1.5, Number.MAX_SAFE_INTEGER]) {
    now = value; const result = combat.attack('alice', intent(w));
    assert.equal(result.accepted, false); assert.match(result.reason, /clock|overflow/);
  }
  assert.equal(w.pools.read(w.ids[1], 'health').current, 10);
});
for (const [name, def] of [['negative damage', { damage: -1 }], ['NaN', { damage: NaN }],
  ['infinity', { range: Infinity }], ['negative range', { range: -1 }], ['string', { damage: '4' }],
  ['negative cooldown', { cooldown: -1 }], ['fractional cooldown', { cooldown: 0.5 }],
  ['unsafe cooldown', { cooldown: Number.MAX_SAFE_INTEGER + 1 }], ['too much damage', { damage: 1e13 }],
  ['injected HP', { current: 10 }]]) test('combat intents: rejects definition ' + name, () => {
  const w = world(); assert.throws(() => new CombatIntentSystem({ ...w, attacks: { hit: def } }));
});
for (const [name, edit] of [['missing ID', i => { delete i.id; }], ['empty ID', i => { i.id = ''; }],
  ['unknown attack', i => { i.attackKey = 'unknown'; }], ['damage injection', i => { i.damage = 100; }],
  ['position injection', i => { i.position = p(3); }], ['HP injection', i => { i.hp = 100; }],
  ['bad target', i => { i.target = null; }]]) test('combat intents: plain rejection for intent ' + name, () => {
  const w = world(); w.near(); const input = intent(w); edit(input);
  const result = w.combat.attack('alice', input);
  assert.equal(result.accepted, false); assert.equal(typeof result.reason, 'string');
  assert.equal(w.pools.read(w.ids[1], 'health').current, 10);
});
test('combat intents: getters never execute while validating intents or definitions', () => {
  const w = world(); let touched = false;
  assert.equal(w.combat.attack('alice', { get identity() { touched = true; return w.ids[0]; } }).accepted, false);
  assert.throws(() => new CombatIntentSystem({ ...w, attacks: { hit: { get damage() { touched = true; return 1; } } } }));
  assert.equal(touched, false);
});
for (const Host of [LocalHost, ServerHost]) test('combat intents: ' + Host.name + ' composes movement spawn wishes and two fights headlessly', () => {
  const events = new EventBus(), clock = new ManualClock(), entities = new EntityRegistry({ events });
  const movement = new MovementSystem({ events, clock, entities });
  const statRegistry = new DefinitionRegistry(), registry = new DefinitionRegistry(), targets = new Map();
  registerStat(statRegistry, { key: 'capacity', name: 'Capacity', base: 10 });
  registerPool(registry, { key: 'health', name: 'Vital', stat: 'capacity' });
  const w = { events, clock, entities, movement, statRegistry, registry, targets, ids: [] };
  const results = [], trace = [];
  for (const topic of ['combat.damageDealt', 'combat.defeated', 'pool.depleted']) events.subscribe(topic, data => trace.push({ topic, data }));
  const host = new Host({ ...w, snapshotRecords: () => [], view: record => record,
    // Scheduling facade holds references only, so spawn-time trusted composition
    // can assemble the real pool target graph before the first combat operation.
    combat: { tick: () => w.combat?.tick() }, savegame: { save: () => saving(w).save() },
    validateWish: wish => ['spawn', 'move', 'attack'].includes(wish.operation),
    applyWish: wish => {
      if (wish.operation === 'spawn') {
        const i = w.ids.length, id = entities.spawn('actor'); w.ids.push(id);
        movement.register(id, { controller: ['alice', 'bob', 'chris', 'dana'][i], position: p([0, 3, 10, 10.5][i]), maxSpeed: 2 });
        targets.set(id, new StatBlock({ registry: statRegistry, events, ids: new SerialIdGenerator('host-stat-' + i), keys: ['capacity'] }));
        if (w.ids.length === 4) {
          w.pools = new PoolSystem({ registry, targets, events, clock });
          for (const identity of w.ids) w.pools.open(identity, 'health');
          w.combat = new CombatIntentSystem({ ...w, attacks: { hit: { damage: 4 }, finish: { damage: 6 } } });
        }
      } else if (wish.operation === 'move') movement.move('alice', { identity: w.ids[0], id: 'approach', destination: p(2) });
      else results.push(w.combat.attack(wish.pair === 2 ? 'chris' : 'alice',
        intent(w, wish.id, w.ids[wish.pair === 2 ? 2 : 0], w.ids[wish.pair === 2 ? 3 : 1], wish.finish ? 'finish' : 'hit')));
    } });
  for (let i = 0; i < 4; i++) host.submit({ operation: 'spawn' }); host.tick(0);
  assert.equal(w.ids.length, 4); assert.ok(w.ids.every(id => entities.exists(id)));
  host.submit({ operation: 'move' }); host.tick(1000);
  assert.deepEqual(movement.lookup(w.ids[0]).position, p(2));
  host.submit({ operation: 'attack', pair: 1, id: 'one' });
  host.submit({ operation: 'attack', pair: 2, id: 'one' }); host.tick(0);
  assert.equal(results.length, 2); assert.ok(results.every(r => r.accepted)); host.tick(1000);
  for (const pair of [1, 2]) host.submit({ operation: 'attack', pair, id: 'two', finish: true });
  host.tick(0); assert.equal(results.length, 4); assert.ok(results.every(r => r.accepted));
  assert.equal(trace.filter(e => e.topic === 'combat.defeated').length, 2);
  assert.equal(trace.filter(e => e.topic === 'pool.depleted').length, 2);
  assert.equal(trace.filter(e => e.topic === 'combat.damageDealt').length, 4);
  assert.deepEqual(host.snapshot().authorities.combat, w.combat.snapshot());
});
test('combat intents: manifest opt-in leaves originals unchanged and refuses missing dependencies', () => {
  const w = world(), empty = { entries: [], saveOrder: [], restoreOrder: [] };
  assert.throws(() => withCombat(empty, w.combat), /requires/);
  assert.deepEqual(empty, { entries: [], saveOrder: [], restoreOrder: [] });
  const base = { entries: ['entities', 'movement', 'pools'].map(key => ({ key })),
    saveOrder: ['entities', 'movement', 'pools'], restoreOrder: ['entities', 'movement', 'pools'] };
  const manifest = withCombat(base, w.combat);
  assert.equal(base.entries.length, 3); assert.equal(manifest.entries.length, 4);
  assert.throws(() => withCombat(manifest, w.combat), /unique/);
});
test('combat intents: explicit cooldown ticks notify readiness once', () => {
  const w = world(); w.near(); w.combat.attack('alice', intent(w));
  w.advance(1000); w.combat.tick(); w.combat.tick();
  assert.equal(w.trace.filter(e => e.topic === 'combat.cooldownReady').length, 1);
});
test('combat intents: missing vital service data rejects instead of creating HP', () => {
  const w = world(); w.near();
  const combat = new CombatIntentSystem({ ...w, healthPool: 'not-open' });
  assert.match(combat.attack('alice', intent(w)).reason, /service failure/);
  assert.equal(combat.lookup(w.ids[0]), null); assert.equal(w.pools.read(w.ids[1], 'health').current, 10);
});

test('combat intents: missing attacker and existing target without movement placement reject plainly', () => {
  const w = world(); w.near();
  assert.match(w.combat.attack('alice', intent(w, 'missing', 'missing')).reason, /Unknown attacker/);
  const target = w.entities.spawn('unplaced');
  assert.match(w.combat.attack('alice', intent(w, 'unplaced', w.ids[0], target)).reason, /position/);
});
test('combat intents: real 3D movement uses inclusive Euclidean range, not one axis', () => {
  const w = world({ attacks: { hit: { damage: 1, range: 5, cooldown: 1000 } } }); w.near();
  w.movement.move('bob', { identity: w.ids[1], id: 'three-d', destination: p(2, 3, 4) }); w.advance(3000);
  assert.equal(w.combat.attack('alice', intent(w)).accepted, true);
  w.movement.move('bob', { identity: w.ids[1], id: 'beyond', destination: p(2, 3, 4.01) }); w.advance(1000);
  assert.match(w.combat.attack('alice', intent(w, 'two')).reason, /Out of range/);
});
