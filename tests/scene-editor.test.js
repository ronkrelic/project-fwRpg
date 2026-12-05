/** Executing scene-editor contracts: plain-data authoring and real player harness. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canon } from '../src/storage/default-canon.js';
import { createCharacters,CHARACTER_KEY } from '../docs/play/characters.js';
import { composeFigure } from '../docs/play/figure.js';
import { loadTravelers } from '../docs/play/night-grove/logic.js';
import { snap,placement,newScene,validateScene,addEntity,editorSnapshot,VERBS } from '../docs/admin/scene-model.js';
import { createSceneWorld } from '../docs/admin/scene-world.js';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
function saved(){const map=new Map(),storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,v)};const store=createCharacters({canon,storage,id:()=> 'editor-traveler',now:()=> '2026-12-04T00:00:00Z'});return {storage,traveler:store.create('Editor Test','human','warrior',undefined,'female')};}
test('scene-editor: ground placement snaps positive and negative world coordinates',()=>{
 assert.equal(snap(1.26),1.5);assert.equal(snap(-1.26),-1.5);assert.equal(snap(1.26,.25),1.25);assert.deepEqual(placement({x:1.26,y:99,z:-1.26}),{x:1.5,y:0,z:-1.5});
});
test('scene-editor: invalid grids and non-finite positions refuse instead of poisoning transforms',()=>{
 for(const size of [0,-1,NaN,Infinity])assert.throws(()=>snap(1,size));assert.throws(()=>snap(NaN));assert.throws(()=>placement({x:Infinity,z:0}));
});
test('scene-editor: entities get unique stable authoring ids and independent recipes',()=>{
 const a=newScene(),b=newScene(),one=addEntity(a,{x:0,z:0}),two=addEntity(a,{x:1,z:1});assert.notEqual(one.id,two.id);a.recipes.authored.pieces[0].color='#abcdef';assert.notEqual(a.recipes.authored.pieces[0].color,b.recipes.authored.pieces[0].color);assert.equal(validateScene(a).entities.length,2);
});
test('scene-editor: scene JSON round-trip preserves spawn, rotations, appearances and wiring',()=>{
 const s=newScene('A place'),e=addEntity(s,{x:2,z:3});s.spawn={x:7,y:0,z:8};e.rotation={x:.1,y:1.2,z:.3};e.behavior='follow';const loaded=validateScene(JSON.parse(JSON.stringify(s)));assert.deepEqual(loaded,s);loaded.entities[0].position.x=99;assert.equal(s.entities[0].position.x,2);
});
test('scene-editor: closed envelopes reject private fields, missing ids and unknown appearance refs',()=>{
 const s=newScene();addEntity(s,{x:0,z:0});assert.throws(()=>validateScene({...s,privateAccounts:[]}));const bad=structuredClone(s);bad.entities[0].appearance='absent';assert.throws(()=>validateScene(bad));delete bad.entities[0].id;assert.throws(()=>validateScene(bad));
});
test('scene-editor: behavior wiring requires its actual authored pool',()=>{
 const s=newScene(),e=addEntity(s,{x:0,z:0});e.behavior='attack';e.poolKeys=[];assert.throws(()=>validateScene(s));e.poolKeys=['vital'];assert.equal(validateScene(s).entities[0].behavior,'attack');e.poolKeys=['unknown'];assert.throws(()=>validateScene(s));
});
test('scene-editor: all six existing behavior verbs are data, never new semantics',()=>{
 const s=newScene();assert.deepEqual(VERBS,['wait','move','follow','retreat','attack','patrol']);for(const verb of VERBS)assert.equal(s.behaviors[verb].graph.states[0].intent.type,verb);s.behaviors.wait.graph.states[0].intent.type='invented';assert.throws(()=>validateScene(s));
});
test('scene-editor: renderer snapshots preserve assigned recipe and authored rotation only',()=>{
 const s=newScene(),e=addEntity(s,{x:2,z:-3});e.rotation.y=.75;const picture=editorSnapshot(s).entities[0];assert.equal(picture.identity,e.id);assert.deepEqual(picture.appearance,s.recipes.authored);assert.equal(picture.rotation.y,.75);assert.equal(picture.position.z,-3);
});
test('scene-editor: real playtest uses the saved creator figure without writing traveler storage',()=>{
 const f=saved(),raw=f.storage.getItem(CHARACTER_KEY),traveler=loadTravelers(canon,{getItem:k=>f.storage.getItem(k),setItem:()=>assert.fail('write')} )[0],w=createSceneWorld(newScene(),traveler,canon);assert.deepEqual(w.snapshot().entities.find(e=>e.identity===w.player).appearance,composeFigure(traveler,canon));for(let i=0;i<5;i++)w.step(new Set(['w']));assert.equal(f.storage.getItem(CHARACTER_KEY),raw);
});
test('scene-editor: WASD travels through LocalHost and MovementSystem from authored spawn',()=>{
 const f=saved(),s=newScene();s.spawn={x:4,y:0,z:6};const w=createSceneWorld(s,f.traveler,canon);const p=w.step(new Set(['d'])).entities.find(e=>e.identity===w.player);assert.ok(p.position.x>4);assert.deepEqual(p.position,w.movement.lookup(w.player).position);assert.equal(p.pools.vital.max,s.stats[0].base);
});
test('scene-editor: multiple entities enroll assigned behavior graphs and preserve placement rotation',()=>{
 const f=saved(),s=newScene();for(const verb of VERBS){const e=addEntity(s,{x:20+s.entities.length*2,z:20});e.behavior=verb;e.rotation.y=.2;}const w=createSceneWorld(s,f.traveler,canon);assert.equal(w.snapshot().entities.length,7);w.step(new Set());for(const e of s.entities)assert.equal(w.snapshot().entities.find(p=>p.identity===w.authored.get(e.id)).rotation.y,.2);
});
test('scene-editor: assigned attack behavior spends the real player vital pool',()=>{
 const f=saved(),s=newScene(),e=addEntity(s,{x:0,z:2});e.behavior='attack';const w=createSceneWorld(s,f.traveler,canon);w.step(new Set());assert.equal(w.pools.read(w.player,'vital').current,s.stats[0].base-s.attacks.touch.damage);
});
test('scene-editor: next playtest reloads plain data without hot-mutating a running world',()=>{
 const f=saved(),s=newScene(),w=createSceneWorld(s,f.traveler,canon);s.spawn.x=8;s.stats[0].base=37;assert.equal(w.movement.lookup(w.player).position.x,0);assert.equal(w.pools.read(w.player,'vital').max,20);const next=createSceneWorld(s,f.traveler,canon);assert.equal(next.movement.lookup(next.player).position.x,8);assert.equal(next.pools.read(next.player,'vital').max,37);
});
test('scene-editor: admin integration keeps 26 base tabs, adds editor and confines renderer',()=>{
 const ui=read('docs/admin/ui.js'),app=read('docs/admin/scene-editor.js'),view=read('docs/admin/scene-view.js');assert.ok(ui.includes('...CORE_TABS'));assert.ok(ui.includes("id:'scenes'"));assert.ok(ui.includes('sceneEditor?.dispose()'));assert.ok(app.includes('No undo'));assert.ok(app.includes("e.key==='Escape'"));assert.ok(app.includes('No saved traveler'));assert.ok(!app.includes('.setItem('));assert.match(view,/PerspectiveCamera/);assert.doesNotMatch(read('docs/admin/scene-world.js'),/import .*three/);
});

test('scene-editor: invalid graph transitions, action fields and prototype ids refuse before saving',()=>{
 for(const mutate of [s=>s.behaviors.follow.graph.states[0].intent.stopDistance=undefined,s=>s.behaviors.wait.graph.states[0].intent.unowned=1,s=>s.behaviors.wait.graph.states[0].transitions.push({next:'missing',conditions:[]}),s=>s.stats[0].base='invalid',s=>s.pools[0].unowned=1,s=>{const e=addEntity(s,{x:0,z:0});e.id='__proto__';}]){const s=newScene();mutate(s);assert.throws(()=>validateScene(s));}
});
test('scene-editor: canon-backed admin shell permits only scoped WebAssembly compilation',()=>{
 const html=read('docs/admin/index.html');assert.ok(html.includes("'wasm-unsafe-eval'"));assert.ok(!html.includes("'unsafe-eval'"));
});
