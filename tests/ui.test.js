/** UI section, clean-save and real host-composition proofs. @module tests/ui */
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

import { UISystem, withUI } from '../src/systems/ui.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { LearnedSystem } from '../src/systems/learned.js';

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

/** Independent UI peers join real movement and combat without duplicating either. */
function interfaceWorld() {
  const w = world();
  registerItem(w.registry, { key: 'token', name: 'Token', stackable: false });
  const items = new InventoryLedger({ registry: w.registry, events: w.events, ids: new SerialIdGenerator('ui-item') });
  const learned = new Map(w.ids.map(id => [id, new LearnedSystem({ registry: w.registry, events: w.events })]));
  const ui = new UISystem({ slotCount: 4, ledger: items, learned, events: w.events });
  return { ...w, items, learned, ui };
}
/** Only item/knowledge snapshots belong in these adapters, never service objects. */
function saveInterface(w) {
  const manifest = { entries: [
    { key: 'entities', system: w.entities, restore: (s,c) => EntityRegistry.restore(s, { events: c.events }) },
    { key: 'stats', snapshot: () => [...w.targets].map(([id,block]) => [id,block.snapshot()]),
      restore: (s,c) => new Map(s.map(([id,state]) => [id,StatBlock.restore(state, { registry: w.statRegistry, events: c.events })])) },
    { key: 'pools', system: w.pools, restore: (s,c) => PoolSystem.restore(s, { registry: w.registry, targets: c.restored.stats, events: c.events, clock: w.clock }) },
    { key: 'items', system: w.items, restore: (s,c) => InventoryLedger.restore(s, { registry: w.registry, events: c.events }) },
    { key: 'learned', snapshot: () => [...w.learned].map(([id,authority]) => [id,authority.snapshot()]),
      restore: (s,c) => new Map(s.map(([id,state]) => [id,LearnedSystem.restore(state, { registry: w.registry, events: c.events })])) }
  ], saveOrder: ['entities','stats','pools','items','learned'], restoreOrder: ['entities','stats','pools','items','learned'] };
  return new SaveGame({ events: w.events, manifest: withUI(withCombat(withMovement(manifest,w.movement),w.combat),w.ui) });
}

test('ui: section capabilities are stable, frozen and share the one interface authority', () => {
  const w = interfaceWorld(), hero = w.ids[0], token = w.items.create('token');
  assert.deepEqual(Object.keys(w.ui.sections), ['hotbar']);
  assert.strictEqual(w.ui.section('hotbar'), w.ui.hotbar);
  assert.ok(Object.isFrozen(w.ui.sections)); assert.ok(Object.isFrozen(w.ui.hotbar));
  assert.throws(() => w.ui.section('menu'), /Unknown UI section/);
  assert.throws(() => { w.ui.sections.menu = {}; }, TypeError);
  const notices = []; w.events.subscribe('hotbar.bound', p => notices.push(p));
  w.ui.hotbar.bind(hero, 0, { kind: 'item', serial: token.serial });
  w.ui.select(hero,0); assert.deepEqual(w.ui.hotbar.ready(hero), w.ui.ready(hero));
  assert.equal(notices.length,1); assert.equal(w.ui.occupied(hero).length,1);
  const save = w.ui.snapshot(); assert.deepEqual(Object.keys(save),['sections']);
  assert.deepEqual(Object.keys(save.sections),['hotbar']); assert.ok(Object.isFrozen(save.sections.hotbar.characters));
  assert.equal(Object.hasOwn(save.sections.hotbar,'selected'),false);
});

test('ui: restore rejects old or unknown envelopes without subscriptions or events', () => {
  const w = interfaceWorld(); let subscriptions = 0, publications = 0;
  const services = { ledger:w.items, learned:w.learned, events:{ subscribe(){ subscriptions++; }, publish(){ publications++; } } };
  for (const bad of [w.ui.snapshot().sections.hotbar, {sections:{}}, {sections:{hotbar:w.ui.snapshot().sections.hotbar,menu:{}}},
    {...w.ui.snapshot(),version:1}]) assert.throws(() => UISystem.restore(bad,services));
  assert.equal(subscriptions,0); assert.equal(publications,0);
});

test('ui: custom SaveGame composition restores all three authorities and fresh serial links', () => {
  const w = interfaceWorld(), hero = w.ids[0], token = w.items.create('token');
  w.ui.hotbar.bind(hero,2,{kind:'item',serial:token.serial}); w.ui.hotbar.select(hero,2);
  w.near(); w.combat.attack('alice',{identity:hero,target:w.ids[1],id:'saved-hit',attackKey:'hit'});
  const coordinator = saveInterface(w), saved = JSON.parse(JSON.stringify(coordinator.save()));
  assert.ok(saved.movement); assert.ok(saved.combat); assert.ok(saved.ui.sections.hotbar);
  const r = coordinator.restore(saved, { movement:{clock:w.clock}, combat:{clock:w.clock},
    ui: restored => ({ learned:restored.learned, events:w.events, ledger:w.items }) });
  assert.deepEqual(r.ui.snapshot(),saved.ui); assert.equal(r.ui.hotbar.ready(hero),null);
  assert.deepEqual(r.movement.snapshot(),saved.movement); assert.deepEqual(r.combat.snapshot(),saved.combat);
  r.items.removeInstance(token.serial); assert.equal(r.ui.hotbar.list(hero)[2].binding,null);
  assert.ok(w.items.getInstance(token.serial)); assert.equal(w.ui.hotbar.occupied(hero).length,1);
});

for (const Host of [LocalHost,ServerHost]) test('ui: '+Host.name+' composes real UI movement and combat without rendering', () => {
  const w=interfaceWorld(), hero=w.ids[0], token=w.items.create('token'), savegame=saveInterface(w);
  const host=new Host({...w,savegame, snapshotRecords:()=>[],view:record=>record,validateWish:()=>true,
    applyWish:wish=>{
      if(wish.operation==='bind') w.ui.hotbar.bind(hero,0,wish.payload);
      if(wish.operation==='move') w.movement.move('alice',wish.payload);
      if(wish.operation==='attack') w.combat.attack('alice',wish.payload);
    }});
  host.submit({controller:'alice',operation:'bind',payload:{kind:'item',serial:token.serial}});
  host.submit({controller:'alice',operation:'move',payload:{identity:hero,id:'host-move',destination:p(2)}});
  host.tick(1000); assert.equal(w.ui.hotbar.list(hero)[0].binding.serial,token.serial);
  assert.equal(w.movement.lookup(hero).position.x,2);
  host.submit({controller:'alice',operation:'attack',payload:{identity:hero,target:w.ids[1],id:'host-hit',attackKey:'hit'}});
  host.tick(0); assert.equal(w.pools.read(w.ids[1],'health').current,6);
  assert.deepEqual(host.snapshot().ui,w.ui.snapshot());
  if(host.stop) host.stop();
});

test('ui: opt-in adapter rejects duplicates and missing dependencies without mutating manifest',()=>{
  const w=interfaceWorld(), empty={entries:[],saveOrder:[],restoreOrder:[]};
  assert.throws(()=>withUI(empty,w.ui),/requires/); assert.deepEqual(empty,{entries:[],saveOrder:[],restoreOrder:[]});
  const duplicate={entries:[{key:'items'},{key:'learned'},{key:'ui'}],saveOrder:[],restoreOrder:[]};
  assert.throws(()=>withUI(duplicate,w.ui),/unique/);
});
