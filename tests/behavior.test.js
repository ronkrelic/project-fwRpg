/**
 * Behavior leg: real movement/combat/pool/mind/target/UI proofs. CI's unchanged
 * tests/*.test.js glob executes these tests under Node 24. Observer assertions
 * are checked outside EventBus callbacks so listener isolation cannot hide them.
 * @module tests/behavior
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { MovementSystem, withMovement } from '../src/systems/movement.js';
import { CombatIntentSystem, withCombat } from '../src/systems/combat-intents.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { MindSystem, registerBehavior } from '../src/systems/minds.js';
import { TargetingSystem } from '../src/systems/targeting.js';
import { BehaviorSystem, withBehavior } from '../src/systems/behavior.js';
import { UISystem, withUI } from '../src/systems/ui.js';
import { InventoryLedger } from '../src/systems/items.js';
import { LearnedSystem } from '../src/systems/learned.js';
import { SaveGame, DEFAULT_MANIFEST } from '../src/systems/savegame.js';
import { LocalHost } from '../src/hosts/local-host.js';
import { ServerHost } from '../src/hosts/server-host.js';

const p = (x = 0, y = 0, z = 0) => ({ x, y, z });
/** This graph is TEST-authored content, not a production catalog or named AI preset. */
function graph() {
  const exits = [
    { next: 'escape', conditions: [{ type: 'statAtMost', stat: 'poolFraction', value: 0.3 }] },
    { next: 'observe', conditions: [{ type: 'flag', flag: 'hasTarget', value: false }] },
    { next: 'strike', conditions: [{ type: 'statAtMost', stat: 'targetDistance', value: 1 }] },
    { next: 'approach', conditions: [{ type: 'flag', flag: 'hasTarget' }] }
  ];
  return { key: 'npc', entry: 'observe', states: [
    { key: 'observe', intent: { type: 'wait' }, transitions: exits },
    { key: 'approach', intent: { type: 'follow', stopDistance: 1 }, transitions: exits },
    { key: 'strike', intent: { type: 'attack', attackKey: 'hit' }, transitions: exits },
    { key: 'escape', intent: { type: 'retreat', distance: 4 }, transitions: [
      { next: 'observe', conditions: [{ type: 'statAtLeast', stat: 'poolFraction', value: 0.6 }] }
    ] }
  ] };
}
function one(intent) { return { key: 'npc', entry: 'only', states: [{ key: 'only', intent }] }; }
/** Fresh authorities; one thinking NPC and two possible targets, all with real pools. */
function world({ data = graph(), positions = [p(), p(3), p(6)], sight = true, radius = 10 } = {}) {
  const events = new EventBus(), clock = new ManualClock(), entities = new EntityRegistry({ events });
  const movement = new MovementSystem({ entities, events, clock });
  const registry = new DefinitionRegistry(), statRegistry = new DefinitionRegistry(), mindRegistry = new DefinitionRegistry();
  registerStat(statRegistry, { key: 'capacity', name: 'Capacity', base: 10 });
  registerPool(registry, { key: 'vital', name: 'Vital', stat: 'capacity' });
  registerBehavior(mindRegistry, data);
  const targets = new Map();
  const ids = positions.map((position, i) => {
    const id = entities.spawn(i === 0 ? 'npc' : 'candidate');
    movement.register(id, { controller: 'controller-' + i, position, maxSpeed: 2 });
    targets.set(id, new StatBlock({ registry: statRegistry, events, keys: ['capacity'], ids: new SerialIdGenerator('stat-' + i) }));
    return id;
  });
  const pools = new PoolSystem({ registry, targets, events, clock });
  ids.forEach(id => pools.open(id, 'vital'));
  const minds = new MindSystem({ registry: mindRegistry, entities, events });
  const targeting = new TargetingSystem({ events });
  if (sight) ids.slice(1).forEach(id => targeting.declareSight(ids[0], id));
  const combat = new CombatIntentSystem({ entities, movement, pools, events, clock,
    healthPool: 'vital', attacks: { hit: { damage: 4, range: 1, cooldown: 1000 } } });
  const profiles = { npc: { radius, targetKinds: ['candidate'], poolKey: 'vital' } };
  const services = { entities, movement, pools, minds, targeting, combat, events, profiles };
  const behavior = new BehaviorSystem(services);
  behavior.register(ids[0], { controller: 'controller-0' });
  const items = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('item') });
  const learned = new Map(ids.map(id => [id, new LearnedSystem({ registry, events })]));
  const ui = new UISystem({ slotCount: 4, ledger: items, learned, events });
  const trace = [];
  for (const topic of ['mind.transitioned', 'behavior.started', 'behavior.changed', 'behavior.targetAcquired',
    'behavior.targetLost', 'behavior.decided', 'combat.landed', 'movement.started']) events.subscribe(topic, payload => trace.push({ topic, payload }));
  return { ...services, behavior, clock, registry, statRegistry, mindRegistry, targets, ids, items, learned, ui, trace };
}
/** Explicit authority order matches both hosts: time, movement, combat, decisions. */
function advance(w, ms) { w.clock.advance(ms); w.movement.tick(); w.combat.tick(); return w.behavior.tick(); }
function picture(w) { return { movement: w.movement.snapshot(), combat: w.combat.snapshot(),
  pools: w.pools.snapshot(), minds: w.minds.snapshot(), behavior: w.behavior.snapshot(), ui: w.ui.snapshot() }; }
/** Full custom manifest: fresh peer rebinding, including existing minds and UI adapters. */
function saving(w) {
  const keys = ['entities', 'stats', 'pools', 'minds', 'items', 'learned'];
  const manifest = { entries: [
    { key: 'entities', system: w.entities, restore: (s,c) => EntityRegistry.restore(s, { events: c.events }) },
    { key: 'stats', snapshot: () => [...w.targets].map(([id,b]) => [id,b.snapshot()]),
      restore: (s,c) => new Map(s.map(([id,b]) => [id,StatBlock.restore(b, { registry: w.statRegistry, events: c.events })])) },
    { key: 'pools', system: w.pools, restore: (s,c) => PoolSystem.restore(s, { registry: w.registry,
      targets: c.restored.stats, clock: c.services.movement.clock, events: c.events }) },
    { key: 'minds', system: w.minds, restore: (s,c) => MindSystem.restore(s, { registry: w.mindRegistry,
      entities: c.restored.entities, events: { publish: c.events.publish, subscribe: w.events.subscribe.bind(w.events) } }) },
    { key: 'items', system: w.items, restore: (s,c) => InventoryLedger.restore(s, { registry: w.registry, events: c.events }) },
    { key: 'learned', snapshot: () => [...w.learned].map(([id,l]) => [id,l.snapshot()]),
      restore: (s,c) => new Map(s.map(([id,l]) => [id,LearnedSystem.restore(l, { registry: w.registry, events: c.events })])) }
  ], saveOrder: keys, restoreOrder: keys };
  return new SaveGame({ events: w.events, manifest: withBehavior(withUI(withCombat(withMovement(manifest,w.movement),w.combat),w.ui),w.behavior) });
}
/** Target/sight is intentionally not saved. Re-declare the same game-owned facts. */
function reload(w, savegame, state) {
  const clock = new ManualClock(w.clock.now()), targeting = new TargetingSystem({ events: w.events });
  const restored = savegame.restore(state, { movement: { clock }, combat: { clock },
    ui: r => ({ learned: r.learned, events: w.events }), behavior: () => ({ targeting }) });
  assert.equal(targeting.currentTarget(w.ids[0]), null);
  w.targeting.sightLines().forEach(({observer,target}) => targeting.declareSight(observer,target));
  return { ...w, ...restored, clock, targeting };
}

test('behavior: proximity acquires through targeting and real movement lookup advances', () => {
  const w = world(), npc = w.ids[0];
  const receipt = w.behavior.tick()[0];
  assert.equal(w.targeting.currentTarget(npc),w.ids[1]);
  assert.equal(receipt.state,'approach'); assert.equal(receipt.accepted,true);
  assert.deepEqual(w.movement.lookup(npc).position,p());
  assert.deepEqual(w.movement.lookup(npc).transit.waypoints,[p(2)]);
  advance(w,500); assert.deepEqual(w.movement.lookup(npc).position,p(1));
});
test('behavior: the same approaching NPC issues a real combat attack and pool drops', () => {
  const w = world(); w.behavior.tick(); const receipts = advance(w,1000);
  assert.deepEqual(w.movement.lookup(w.ids[0]).position,p(2));
  assert.equal(receipts[0].state,'strike'); assert.equal(receipts[0].accepted,true);
  assert.equal(w.pools.read(w.ids[1],'vital').current,6);
  assert.equal(w.combat.lookup(w.ids[0]).lastAttack.target,w.ids[1]);
  assert.ok(w.trace.some(e => e.topic === 'combat.landed'));
});
test('behavior: authored vital threshold switches the sole mind cursor and flees', () => {
  const w = world(); w.behavior.tick(); advance(w,500);
  w.pools.damage(w.ids[0],'vital',8,'test');
  const result = w.behavior.tick()[0];
  assert.equal(result.state,'escape');
  assert.deepEqual(w.minds.snapshot().states,[[w.ids[0],'escape']]);
  assert.deepEqual(w.movement.lookup(w.ids[0]).transit.waypoints,[p(-3)]);
  advance(w,1000); assert.deepEqual(w.movement.lookup(w.ids[0]).position,p(-1));
});
test('behavior: identical authored inputs yield identical decisions state and event order', () => {
  function replay() { const w=world(); w.behavior.tick(); advance(w,1000); advance(w,500);
    w.pools.damage(w.ids[0],'vital',8,'test'); advance(w,0); return { state:picture(w),trace:w.trace }; }
  assert.deepEqual(replay(),replay());
});
test('behavior: SaveGame mid-approach resumes exact route serials decisions and cooldowns', () => {
  const w=world(); w.behavior.tick(); advance(w,250);
  const savegame=saving(w), saved=JSON.parse(JSON.stringify(savegame.save()));
  const restored=reload(w,savegame,saved);
  assert.notEqual(restored.behavior,w.behavior); assert.notEqual(restored.minds,w.minds);
  assert.deepEqual(picture(restored),picture(w));
  for (const ms of [250,500,300,700]) {
    assert.deepEqual(advance(restored,ms),advance(w,ms));
    assert.deepEqual(picture(restored),picture(w));
  }
});
test('behavior: SaveGame mid-patrol preserves waypoint progress without a second mind cursor', () => {
  const w=world({data:one({type:'patrol',waypoints:[p(2),p(-2)]})});
  w.behavior.tick(); advance(w,250);
  const sg=saving(w), restored=reload(w,sg,sg.save());
  assert.equal(restored.behavior.snapshot().records[0].waypoint,1);
  for (const ms of [750,1000,1000]) { assert.deepEqual(advance(restored,ms),advance(w,ms)); assert.deepEqual(picture(restored),picture(w)); }
});
test('behavior: proximity never invents sight and directed revocation loses the target', () => {
  const w=world({sight:false});
  assert.equal(w.behavior.tick()[0].state,'observe'); assert.equal(w.targeting.currentTarget(w.ids[0]),null);
  w.targeting.declareSight(w.ids[0],w.ids[1]); w.behavior.tick();
  w.targeting.revokeSight(w.ids[0],w.ids[1]); w.behavior.tick();
  assert.equal(w.targeting.currentTarget(w.ids[0]),null); assert.equal(w.movement.lookup(w.ids[0]).transit,null);
  assert.ok(w.trace.some(e => e.topic==='behavior.targetLost' && typeof e.payload.reason==='string'));
});
test('behavior: radius is inclusive and equal-distance ties use identity not sight order', () => {
  const w=world({positions:[p(),p(3),p(-3)],radius:3,sight:false});
  w.targeting.declareSight(w.ids[0],w.ids[2]); w.targeting.declareSight(w.ids[0],w.ids[1]);
  w.behavior.tick(); assert.equal(w.targeting.currentTarget(w.ids[0]),[w.ids[1],w.ids[2]].sort()[0]);
  const far=world({radius:2.99}); far.behavior.tick(); assert.equal(far.targeting.currentTarget(far.ids[0]),null);
});
test('behavior: depleted targets are ineligible and dead actors cancel without attacking', () => {
  const w=world(); w.pools.damage(w.ids[1],'vital',10,'test');
  w.behavior.tick(); assert.equal(w.targeting.currentTarget(w.ids[0]),w.ids[2]);
  w.pools.damage(w.ids[0],'vital',10,'test'); const before=w.minds.snapshot();
  assert.deepEqual(w.behavior.tick(),[]); assert.deepEqual(w.minds.snapshot(),before);
  assert.equal(w.movement.lookup(w.ids[0]).transit,null); assert.equal(w.targeting.currentTarget(w.ids[0]),null);
});
test('behavior: cooldown waits consume no intent serial and never apply duplicate damage', () => {
  const w=world(); w.behavior.tick(); advance(w,1000);
  const serial=w.behavior.snapshot().records[0].sequence;
  assert.equal(advance(w,999)[0].reason,'Cooldown active');
  assert.equal(w.behavior.snapshot().records[0].sequence,serial);
  assert.equal(w.pools.read(w.ids[1],'vital').current,6);
  assert.equal(advance(w,1)[0].accepted,true); assert.equal(w.pools.read(w.ids[1],'vital').current,2);
});
test('behavior: static move and wait submit or cancel only through movement authority', () => {
  const w=world({data:one({type:'move',destination:p(-2)})});
  w.behavior.tick(); advance(w,1000); assert.deepEqual(w.movement.lookup(w.ids[0]).position,p(-2));
  assert.equal(w.behavior.tick()[0].reason,'Already at destination');
  const idle=world({data:one({type:'wait'})});
  idle.movement.move('controller-0',{identity:idle.ids[0],id:'manual',destination:p(9)});
  idle.behavior.tick(); assert.equal(idle.movement.lookup(idle.ids[0]).transit,null);
});
test('behavior: overlapping retreat uses documented deterministic positive x direction', () => {
  const w=world({data:one({type:'retreat',distance:4}),positions:[p(),p(),p(6)]});
  w.behavior.tick(); assert.deepEqual(w.movement.lookup(w.ids[0]).transit.waypoints,[p(4)]);
});
test('behavior: snapshots contain decision progress only and reject reentrant mutation', () => {
  const w=world(), errors=[];
  w.events.subscribe('behavior.started',()=>{
    for (const f of [()=>w.behavior.tick(),()=>w.behavior.snapshot(),()=>w.behavior.unregister(w.ids[0])]) {
      try { f(); } catch (e) { errors.push(e.message); }
    }
  });
  w.behavior.tick(); assert.deepEqual(errors,['Behavior busy','Behavior busy','Behavior busy']);
  assert.deepEqual(Object.keys(w.behavior.snapshot()).sort(),['profiles','records']);
  assert.deepEqual(Object.keys(w.behavior.snapshot().records[0]).sort(),['controller','identity','sequence','waypoint']);
});
test('behavior: enrollment rejects wrong controllers duplicate identities and missing profiles', () => {
  const w=world(), before=w.behavior.snapshot();
  assert.throws(()=>w.behavior.register(w.ids[0],{controller:'controller-0'}),/duplicate/);
  assert.throws(()=>new BehaviorSystem(w).register(w.ids[0],{controller:'wrong'}),/controller/);
  assert.throws(()=>w.behavior.register(w.ids[1],{controller:'controller-1'}),/profile/);
  assert.deepEqual(w.behavior.snapshot(),before);
});
test('behavior: malformed authoring and unknown verbs refuse loudly', () => {
  const w=world();
  for (const profile of [{radius:-1,targetKinds:[],poolKey:'vital'}, {radius:1,targetKinds:['x','x'],poolKey:'vital'},
    {radius:1,targetKinds:[],poolKey:'vital',hp:10}]) assert.throws(()=>new BehaviorSystem({...w,profiles:{npc:profile}}));
  for (const intent of [{type:'teleport'}, {type:'wait',position:p()}, {type:'patrol',waypoints:[]},
    {type:'follow',stopDistance:-1}, {type:'move',destination:{x:0,y:0}}]) assert.throws(()=>world({data:one(intent)}).behavior.tick());
});
test('behavior: restore rejects unknown fields duplicate progress and dirty target authority', () => {
  const w=world(); w.behavior.tick(); const saved=w.behavior.snapshot();
  const fresh=()=>({...w,targeting:new TargetingSystem({events:w.events})});
  assert.throws(()=>BehaviorSystem.restore({...saved,hp:10},fresh()));
  assert.throws(()=>BehaviorSystem.restore({...saved,records:[...saved.records,...saved.records]},fresh()));
  assert.throws(()=>BehaviorSystem.restore({...saved,records:[{...saved.records[0],sequence:-1}]},fresh()));
  assert.throws(()=>BehaviorSystem.restore(saved,w),/fresh empty targeting/);
  assert.deepEqual(w.behavior.snapshot(),saved);
});
test('behavior: explicit release and retired cleanup never retire another population', () => {
  const w=world(); w.behavior.tick(); w.behavior.unregister(w.ids[0]);
  assert.equal(w.entities.count(),3); assert.equal(w.behavior.snapshot().records.length,0);
  assert.equal(w.movement.lookup(w.ids[0]).transit,null); assert.equal(w.targeting.currentTarget(w.ids[0]),null);
  w.behavior.register(w.ids[0],{controller:'controller-0'}); w.behavior.tick(); w.entities.retire(w.ids[0]);
  assert.deepEqual(w.behavior.tick(),[]); assert.equal(w.behavior.snapshot().records.length,0);
});
test('behavior: opt-in manifest validates dependencies and leaves DEFAULT_MANIFEST unchanged', () => {
  const w=world(), before=JSON.stringify(DEFAULT_MANIFEST), empty={entries:[],saveOrder:[],restoreOrder:[]};
  assert.throws(()=>withBehavior(empty,w.behavior),/requires/);
  assert.deepEqual(empty,{entries:[],saveOrder:[],restoreOrder:[]});
  const saved=saving(w).save(); assert.ok(saved.authorities.behavior); assert.ok(saved.authorities.minds); assert.ok(saved.authorities.ui);
  assert.equal(JSON.stringify(DEFAULT_MANIFEST),before); assert.equal(DEFAULT_MANIFEST.entries.some(e=>e.key==='behavior'),false);
});
for (const Host of [LocalHost,ServerHost]) test('behavior: '+Host.name+' composes real movement combat ui and minds', () => {
  const w=world(), savegame=saving(w), belt=w.ui.snapshot();
  const host=new Host({...w,savegame,applyWish:()=>{},validateWish:()=>true,snapshotRecords:()=>[],view:r=>r});
  host.tick(0); assert.equal(w.movement.lookup(w.ids[0]).position.x,0);
  host.tick(1000); assert.equal(w.movement.lookup(w.ids[0]).position.x,2);
  assert.equal(w.pools.read(w.ids[1],'vital').current,6); assert.deepEqual(w.ui.snapshot(),belt);
  const save=host.snapshot(); assert.equal(save.authorities.minds.states[0][1],'strike'); assert.ok(save.authorities.behavior); assert.ok(save.authorities.ui);
});

/** The envelope must not change any peer's mid-operation continuation policy. */
test('save versioning: version one resumes real behavior movement combat UI and minds exactly', () => {
  const w = world(); w.behavior.tick(); advance(w, 250);
  const sg = saving(w), saved = JSON.parse(JSON.stringify(sg.save()));
  assert.equal(saved.version, 1); assert.deepEqual(Object.keys(saved), ['version', 'authorities']);
  assert.ok(saved.authorities.movement.records[0].transit);
  assert.ok(saved.authorities.behavior.records[0].sequence > 0);
  for (const key of ['ui', 'behavior', 'minds', 'movement', 'combat']) {
    assert.deepEqual(saved.authorities[key], w[key].snapshot());
  }
  const r = reload(w, sg, saved); assert.deepEqual(picture(r), picture(w));
  for (const ms of [250, 500]) { assert.deepEqual(advance(r, ms), advance(w, ms)); assert.deepEqual(picture(r), picture(w)); }
  const cooldownSave = saving(r).save();
  assert.ok(cooldownSave.authorities.combat.records[0].remaining > 0);
  const again = reload(r, saving(r), cooldownSave);
  for (const ms of [300, 700]) { assert.deepEqual(advance(again, ms), advance(r, ms)); assert.deepEqual(picture(again), picture(r)); }
});
