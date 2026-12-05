/**
 * Rendering-leg proofs: pure descriptions, real live authorities, optional saves.
 * No renderer or DOM is imported. CI's unchanged tests glob executes every proof.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { SceneSystem, withScene } from '../src/systems/scene.js';
import { SaveGame, DEFAULT_MANIFEST } from '../src/systems/savegame.js';
import { ServerHost } from '../src/hosts/server-host.js';
import { canon } from '../src/storage/default-canon.js';
import { createCharacters } from '../docs/play/characters.js';
import { createGrove } from '../docs/play/night-grove/world.js';
const look=()=>({pieces:[{id:'part',geometry:'box',args:[1,2,1],position:[0,1,0],color:'#abcdef',scale:[1,1,1],rotation:[0,0,0]}]});
function simple(){const events=new EventBus(),entities=new EntityRegistry({events});const a=entities.spawn('a'),b=entities.spawn('b');const scene=new SceneSystem({entities});return {events,entities,a,b,scene};}
function grove(){let raw=null;const storage={getItem:()=>raw,setItem:(_k,v)=>{raw=v;}};
  const traveler=createCharacters({canon,storage,id:()=> 'scene-test',now:()=> '2026-12-04T00:00:00Z'}).create('Scene Test','human','warrior',undefined,'female');
  return createGrove(traveler,canon);
}
const player=w=>w.host.sceneSnapshot().entities.find(e=>e.identity===w.player);
const npc=w=>w.host.sceneSnapshot().entities.find(e=>e.identity===w.npc);
test('scene: recipes are detached immutable data, sorted by draw order then identity',()=>{
  const w=simple(),appearance=look();w.scene.register(w.b,{appearance,drawOrder:2});w.scene.register(w.a,{appearance,drawOrder:1});
  appearance.pieces[0].color='#000000';const picture=w.scene.pull();
  assert.deepEqual(picture.entities.map(e=>e.identity),[w.a,w.b]);
  assert.equal(picture.entities[0].appearance.pieces[0].color,'#abcdef');
  assert.equal(picture.entities[0].position,null);assert.equal(picture.entities[0].mind,null);
  assert.throws(()=>{picture.entities[0].appearance.pieces[0].args[0]=8;},TypeError);
  assert.deepEqual(JSON.parse(JSON.stringify(picture)),picture);
});
test('scene: draw ties are deterministic and appearance changes never change population',()=>{
  const w=simple();w.scene.register(w.b,{appearance:look()});w.scene.register(w.a,{appearance:look()});
  assert.deepEqual(w.scene.pull().entities.map(e=>e.identity),[w.a,w.b].sort());
  w.scene.setAppearance(w.a,{pieces:[]});assert.equal(w.scene.pull().entities[0].appearance.pieces.length,0);
  assert.equal(w.entities.count(),2);assert.equal(w.scene.unregister(w.a),true);assert.equal(w.scene.unregister(w.a),false);
  assert.equal(w.entities.count(),2);
});
test('scene: rejects missing peers, unknown or duplicate enrollment and malformed recipes',()=>{
  const w=simple();assert.throws(()=>new SceneSystem());assert.throws(()=>new SceneSystem({entities:w.entities,movement:{}}));
  assert.throws(()=>w.scene.register('missing',{appearance:look()}));
  assert.throws(()=>w.scene.register(w.a,{appearance:look(),drawOrder:Infinity}));
  assert.throws(()=>w.scene.register(w.a,{appearance:look(),poolKeys:['x']}));
  const broken=look();broken.pieces[0].position=[0,0];assert.throws(()=>w.scene.register(w.a,{appearance:broken}));
  const duplicate=look();duplicate.pieces.push({...duplicate.pieces[0]});assert.throws(()=>w.scene.register(w.a,{appearance:duplicate}));
  w.scene.register(w.a,{appearance:look()});assert.throws(()=>w.scene.register(w.a,{appearance:look()}));
  assert.throws(()=>w.scene.setAppearance(w.b,look()));
});
test('scene: static round-trip owns no live state and rebinds fresh population',()=>{
  const w=simple();w.scene.register(w.a,{appearance:look(),drawOrder:7});const saved=w.scene.snapshot();
  assert.deepEqual(Object.keys(saved),['records']);assert.deepEqual(Object.keys(saved.records[0]),['identity','appearance','drawOrder','poolKeys']);
  const entities=EntityRegistry.restore(w.entities.snapshot(),{events:new EventBus()});
  const restored=SceneSystem.restore(JSON.parse(JSON.stringify(saved)),{entities});
  assert.notEqual(restored,w.scene);assert.deepEqual(restored.snapshot(),saved);assert.deepEqual(restored.pull(),w.scene.pull());
});
test('scene: restore refuses injected state, duplicate records and broken recipes atomically',()=>{
  const w=simple();w.scene.register(w.a,{appearance:look()});const saved=w.scene.snapshot();
  assert.throws(()=>SceneSystem.restore({...saved,position:{}},w));
  assert.throws(()=>SceneSystem.restore({records:[...saved.records,...saved.records]},w));
  assert.throws(()=>SceneSystem.restore({records:[{...saved.records[0],health:3}]},w));
  assert.deepEqual(w.scene.snapshot(),saved);
});
test('scene: optional SaveGame adapter round-trips only its own enrollment',()=>{
  const w=simple();w.scene.register(w.a,{appearance:look()});
  const manifest={entries:[{key:'entities',system:w.entities,restore:(s,c)=>EntityRegistry.restore(s,{events:c.events})}],saveOrder:['entities'],restoreOrder:['entities']};
  const sg=new SaveGame({events:w.events,manifest:withScene(manifest,w.scene)}),saved=sg.save();
  const restored=sg.restore(saved);assert.deepEqual(restored.scene.snapshot(),w.scene.snapshot());assert.deepEqual(restored.scene.pull(),w.scene.pull());
  assert.ok(!DEFAULT_MANIFEST.entries.some(e=>e.key==='scene'));assert.equal(DEFAULT_MANIFEST.entries.length,25);
  assert.throws(()=>withScene({entries:[]},w.scene));assert.throws(()=>withScene(withScene(manifest,w.scene),w.scene));
});
test('scene: real position and pool fractions are live reads, not render-owned state',()=>{
  const w=grove(),before=w.scene.snapshot(),first=player(w);assert.equal(first.pools.vital.fraction,1);
  w.step(new Set(['d']));const moved=player(w);assert.ok(moved.position.x>first.position.x);
  w.pools.damage(w.player,'vital',5,'test');const damaged=player(w);
  assert.equal(damaged.pools.vital.current,15);assert.equal(damaged.pools.vital.fraction,.75);
  assert.equal(first.pools.vital.current,20);assert.deepEqual(w.scene.snapshot(),before);
});
test('scene: full host tick chain exposes acquisition, approach, strike and depletion',()=>{
  const w=grove(),initial=npc(w);assert.equal(w.targeting.currentTarget(w.npc),null);
  w.step(new Set());assert.equal(w.targeting.currentTarget(w.npc),w.player);assert.equal(npc(w).mind,'approach');
  assert.ok(npc(w).transit);w.step(new Set());assert.ok(npc(w).position.z>initial.position.z);
  let steps=0;while(w.hits===0 && steps++<200)w.step(new Set());
  assert.ok(w.hits>0);assert.equal(player(w).pools.vital.current,17);assert.equal(npc(w).mind,'strike');assert.ok(npc(w).combat.remaining>0);
  assert.ok(npc(w).behavior.sequence>0);assert.equal(player(w).pools.vital.fraction,.85);
  while(player(w).pools.vital.current>0 && steps++<400)w.step(new Set());
  assert.equal(player(w).pools.vital.current,0);w.step(new Set());assert.equal(w.targeting.currentTarget(w.npc),null);
  const hits=w.hits;for(let i=0;i<40;i++)w.step(new Set());assert.equal(w.hits,hits);assert.equal(npc(w).mind,'watch');
});
test('scene: LocalHost pull does not tick time or decisions and absent scene is optional',()=>{
  const w=grove(),before=w.behavior.snapshot();const time=w.clock.now();
  assert.deepEqual(w.host.sceneSnapshot(),w.scene.pull());assert.equal(w.clock.now(),time);assert.deepEqual(w.behavior.snapshot(),before);
});
test('scene: ServerHost validates the untimed opt-in and pulls without scheduling',()=>{
  const w=grove(),options={events:new EventBus(),savegame:{save:()=>({})},clock:w.clock,entities:w.entities,
    applyWish:()=>{},validateWish:()=>true,snapshotRecords:()=>[],view:r=>r,scene:w.scene};
  const host=new ServerHost(options);assert.deepEqual(host.sceneSnapshot(),w.scene.pull());
  assert.equal(w.clock.now(),0);assert.equal(new ServerHost({...options,scene:null}).sceneSnapshot(),null);
  assert.throws(()=>new ServerHost({...options,scene:{}}),/Scene/);
});
test('scene: retired population disappears from pulls and static saves',()=>{
  const w=simple();w.scene.register(w.a,{appearance:look()});w.entities.retire(w.a);
  assert.deepEqual(w.scene.pull(),{entities:[]});assert.deepEqual(w.scene.snapshot(),{records:[]});
  assert.deepEqual(SceneSystem.restore(w.scene.snapshot(),w).pull(),{entities:[]});
});
test('scene: creator primitive arguments preserve boolean geometry flags',()=>{
  const w=simple(),appearance=look();appearance.pieces[0].geometry='cylinder';appearance.pieces[0].args=[1,1,2,4,1,false,Math.PI/4];
  w.scene.register(w.a,{appearance});assert.deepEqual(w.scene.pull().entities[0].appearance,appearance);
  const malformed=look();malformed.pieces[0].args=[Infinity];assert.throws(()=>w.scene.setAppearance(w.a,malformed));
});
