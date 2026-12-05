/** Site logic proofs use real creator records/canon, never fake meshes or pools. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canon } from '../src/storage/default-canon.js';
import { createCharacters, CHARACTER_KEY } from '../docs/play/characters.js';
import { composeFigure } from '../docs/play/figure.js';
import { loadTravelers, NO_TRAVELER, controlVector, controlIntent } from '../docs/play/night-grove/logic.js';
import { createGrove } from '../docs/play/night-grove/world.js';
import { GROVE } from '../docs/play/night-grove/data.js';
function saved(){const values=new Map();let serial=0;const storage={getItem:key=>values.get(key)??null,setItem:(k,v)=>values.set(k,v)};
  const store=createCharacters({canon,storage,id:()=> 'grove-test-'+ ++serial,now:()=> '2026-12-04T00:00:00Z'});
  const traveler=store.create('Grove Test','human','warrior',undefined,'female');return {storage,store,traveler};}
test('night-grove: reads actual creator records including form and appearance without writes',()=>{
  const f=saved(),raw=f.storage.getItem(CHARACTER_KEY);let reads=0;
  const records=loadTravelers(canon,{getItem:key=>{reads++;assert.equal(key,CHARACTER_KEY);return f.storage.getItem(key);},setItem:()=>assert.fail('read-only')});
  assert.equal(reads,1);assert.deepEqual(records,[f.traveler]);assert.equal(records[0].form,'female');assert.equal(f.storage.getItem(CHARACTER_KEY),raw);
});
test('night-grove: empty storage gives honest no-traveler guidance, never a substitute',()=>{
  assert.deepEqual(loadTravelers(canon,{getItem:()=>null}),[]);assert.match(NO_TRAVELER,/No saved traveler/);assert.match(NO_TRAVELER,/creator/);
});
test('night-grove: malformed and unavailable storage fail without a repair write',()=>{
  let writes=0;assert.throws(()=>loadTravelers(canon,{getItem:()=>'{bad',setItem:()=>writes++}),/invalid/);
  assert.throws(()=>loadTravelers(canon,{getItem:()=>{throw Error();}}),/unavailable/);assert.equal(writes,0);
});
test('night-grove: multiple saved travelers retain identities for the picker',()=>{
  const f=saved(),second=f.store.create('Second Grove','elf','mage',undefined,'male');const records=loadTravelers(canon,f.storage);
  assert.deepEqual(records.map(r=>r.id),[f.traveler.id,second.id]);assert.equal(records[1].appearance.hair,second.appearance.hair);
});
test('night-grove: WASD controls use world axes and normalize diagonals',()=>{
  assert.deepEqual(controlVector(new Set(['w'])),{x:0,y:0,z:-1});assert.deepEqual(controlVector(new Set(['a','d','w','s'])),{x:0,y:0,z:0});
  const vector=controlVector(new Set(['w','d']));assert.ok(Math.abs(Math.hypot(vector.x,vector.z)-1)<1e-12);
  assert.equal(controlIntent(new Set(),{x:0,y:0,z:0},'id','move',1),null);
  assert.deepEqual(controlIntent(new Set(['d']),{x:2,y:0,z:4},'id','serial',.5),{identity:'id',id:'serial',destination:{x:2.5,y:0,z:4}});
});
test('night-grove: a saved traveler renders the identical creator primitive recipe and proportions',()=>{
  const f=saved(),w=createGrove(f.traveler,canon),p=w.scene.pull().entities.find(e=>e.identity===w.player);
  assert.deepEqual(p.appearance,composeFigure(f.traveler,canon));assert.equal(p.appearance.form,'female');
  assert.equal(p.appearance.proportions.shoulders,.94);assert.equal(p.appearance.proportions.hips,1.08);
});
test('night-grove: keyboard intent traverses host and movement, not presentation state',()=>{
  const f=saved(),w=createGrove(f.traveler,canon),before=w.movement.lookup(w.player).position;
  const result=w.step(new Set(['a'])),p=result.entities.find(e=>e.identity===w.player);
  assert.ok(p.position.x<before.x);assert.deepEqual(p.position,w.movement.lookup(w.player).position);
  assert.equal(w.clock.now(),GROVE.tick);
});
test('night-grove: restart creates fresh encounter authorities and preserves saved character bytes',()=>{
  const f=saved(),raw=f.storage.getItem(CHARACTER_KEY),w=createGrove(f.traveler,canon);
  for(let i=0;i<80;i++)w.step(new Set());assert.ok(w.hits>0);
  const restarted=createGrove(loadTravelers(canon,f.storage)[0],canon);
  assert.equal(restarted.hits,0);assert.equal(restarted.clock.now(),0);assert.equal(restarted.pools.read(restarted.player,'vital').current,20);
  assert.equal(f.storage.getItem(CHARACTER_KEY),raw);
});
test('night-grove: maker-authored data changes population appearance and attack tuning',()=>{
  const f=saved(),data=structuredClone(GROVE);data.capacity.base=40;data.npc.appearance.pieces[0].color='#123456';
  data.attacks.touch.damage=5;data.npc.position={x:0,y:0,z:2};const w=createGrove(f.traveler,canon,data);
  w.step(new Set());const picture=w.scene.pull();assert.equal(picture.entities.find(e=>e.identity===w.player).pools.vital.current,35);
  assert.equal(picture.entities.find(e=>e.identity===w.npc).appearance.pieces[0].color,'#123456');
});
test('night-grove: page offers creator guidance, native controls, restart and vital readout',async()=>{
  const html=await readFile(new URL('../docs/play/night-grove/index.html',import.meta.url),'utf8');
  for(const id of ['travelers','start','restart','pause','pool','health','readback'])assert.ok(html.includes('id="'+id+'"'));
  assert.ok(html.includes('href="../"'));assert.match(html,/No click-to-move/);
  const app=await readFile(new URL('../docs/play/night-grove/app.js',import.meta.url),'utf8');assert.ok(!app.includes('.setItem('));
  const world=await readFile(new URL('../docs/play/night-grove/world.js',import.meta.url),'utf8');assert.doesNotMatch(world,/camera|Raycaster|three/);
});
