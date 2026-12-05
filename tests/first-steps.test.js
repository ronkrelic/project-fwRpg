/** First-sense contracts: real scene authorities, public reads, and native final-arrow events. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canon } from '../src/storage/default-canon.js';
import { FIRST_LEVEL, FIRST_LEVEL_ID } from '../docs/admin/first-level.js';
import { loadFirstLevel, firstStepsURL, NO_SCENE } from '../docs/admin/first-level-client.js';
import { validateScene } from '../docs/admin/scene-model.js';
import { createSceneWorld } from '../docs/admin/scene-world.js';
import { createCharacters, CHARACTER_KEY } from '../docs/play/characters.js';
import { composeFigure } from '../docs/play/figure.js';
import { loadTravelers } from '../docs/play/night-grove/logic.js';
import { createCreator } from '../docs/play/creator-ui.js';
import { nativeDocument, descendants, figureStub } from './creator-dom-helper.js';
const clone=x=>JSON.parse(JSON.stringify(x));
const response=(status,value)=>({ok:status===200,status,json:async()=>value});
function births(){let raw=null;const storage={getItem:()=>raw,setItem:(_k,v)=>raw=v};return {storage,store:createCharacters({canon,storage})};}
test('First Steps: shipped room is detached valid plain data and every primitive is renderable',()=>{
 const s=validateScene(FIRST_LEVEL);assert.deepEqual(s,FIRST_LEVEL);s.name='Edited';assert.equal(FIRST_LEVEL.name,'First Steps');assert.equal(FIRST_LEVEL.entities.length,7);assert.equal(FIRST_LEVEL.entities.filter(e=>e.behavior!==null).length,0);assert.ok(FIRST_LEVEL.recipes.lamp.pieces.length);assert.ok(FIRST_LEVEL.entities.some(e=>e.id==='floor'));assert.ok(FIRST_LEVEL.entities.some(e=>e.id==='back-wall'));
});
test('First Steps: unconfigured static list 404 alone permits genesis fallback',async()=>{
 const seen=[];const r=await loadFirstLevel({base:'https://static.invalid/app/',fetcher:async(u,o)=>{seen.push([String(u),o]);return response(404);}});assert.equal(r.source,'static genesis');assert.deepEqual(r.scene,FIRST_LEVEL);assert.equal(seen.length,1);assert.equal(seen[0][1].credentials,'omit');assert.equal(seen[0][1].cache,'no-store');
});
test('First Steps: public list then detail adopts current edited spawn and recipes on each load',async()=>{
 const scene=clone(FIRST_LEVEL);scene.spawn={x:3,y:0,z:-1};scene.recipes.bench.pieces[0].color='#123456';const seen=[];const fetcher=async u=>{seen.push(String(u));return response(200,seen.length%2?{scenes:[{id:FIRST_LEVEL_ID,scene}]}:{id:FIRST_LEVEL_ID,revision:4,scene});};
 const r=await loadFirstLevel({origin:'http://127.0.0.1:8787',fetcher});assert.deepEqual(seen,['http://127.0.0.1:8787/canon/scenes','http://127.0.0.1:8787/canon/scenes/first-steps']);assert.equal(r.revision,4);assert.deepEqual(r.scene,scene);scene.spawn.x=4;assert.equal((await loadFirstLevel({origin:'http://127.0.0.1:8787',fetcher})).scene.spawn.x,4);assert.equal(r.scene.spawn.x,3);
});
test('First Steps: deleted row and row deleted between reads show restoration message without fallback',async()=>{
 await assert.rejects(loadFirstLevel({fetcher:async()=>response(200,{scenes:[]})}),e=>e.message===NO_SCENE);
 let n=0;await assert.rejects(loadFirstLevel({fetcher:async()=>++n===1?response(200,{scenes:[{id:FIRST_LEVEL_ID,scene:FIRST_LEVEL}]}):response(404)}),e=>e.message===NO_SCENE);assert.equal(n,2);
});
test('First Steps: configured API errors and malformed scene never silently serve genesis',async()=>{
 for(const status of [404,403,500])await assert.rejects(loadFirstLevel({origin:'http://127.0.0.1:8787',fetcher:async()=>response(status)}),/unavailable/);
 await assert.rejects(loadFirstLevel({origin:'file:///tmp'}),/Invalid public canon origin/);
 let n=0;await assert.rejects(loadFirstLevel({fetcher:async()=>response(200,++n===1?{scenes:[{id:FIRST_LEVEL_ID,scene:FIRST_LEVEL}]}:{scene:{bad:true}})}));
});
test('First Steps: editor-recreated First Steps is playable without resurrecting its deleted id',async()=>{
 let n=0;const r=await loadFirstLevel({fetcher:async()=>response(200,++n===1?{scenes:[{id:'replacement',scene:FIRST_LEVEL}]}:{id:'replacement',revision:1,scene:FIRST_LEVEL})});assert.equal(r.id,'replacement');
});
test('First Steps: scene world spawns actual traveler at authored spawn with composed recipe pieces',()=>{
 const {store}=births(),traveler=store.create('Aster','human','warrior'),s=clone(FIRST_LEVEL);s.spawn={x:2,y:0,z:1};const w=createSceneWorld(s,traveler,canon),snapshot=w.snapshot(),player=snapshot.entities.find(e=>e.identity===w.player);assert.deepEqual(player.position,s.spawn);assert.deepEqual(player.appearance,composeFigure(traveler,canon));for(const entity of s.entities){const actual=snapshot.entities.find(e=>e.identity===w.authored.get(entity.id));assert.deepEqual(actual.appearance,s.recipes[entity.appearance]);assert.deepEqual(actual.position,entity.position);}assert.equal(snapshot.entities.length,s.entities.length+1);
});
test('First Steps: movement and fresh restart do not write saved traveler or gameplay progress',()=>{
 const {store,storage}=births();store.create('Briar','elf','mage');const raw=storage.getItem(CHARACTER_KEY),readOnly={getItem:k=>storage.getItem(k)},traveler=loadTravelers(canon,readOnly)[0],w=createSceneWorld(FIRST_LEVEL,traveler,canon);for(let i=0;i<10;i++)w.step(new Set(['d']));assert.ok(w.snapshot().entities.find(e=>e.identity===w.player).position.x>FIRST_LEVEL.spawn.x);assert.equal(storage.getItem(CHARACTER_KEY),raw);const fresh=createSceneWorld(FIRST_LEVEL,traveler,canon);assert.deepEqual(fresh.snapshot().entities.find(e=>e.identity===fresh.player).position,FIRST_LEVEL.spawn);assert.deepEqual(loadTravelers(canon,{getItem:()=>null}),[]);assert.equal(storage.getItem(CHARACTER_KEY),raw);
});
test('First Steps: final door preserves only same-origin birth and canon origin routing',()=>{
 const url=new URL(firstStepsURL({id:'birth one'},'https://maker.invalid/repo/play/?canonOrigin=http%3A%2F%2F127.0.0.1%3A8787&other=not-forwarded'));assert.equal(url.pathname,'/repo/play/first-steps/');assert.equal(url.searchParams.get('traveler'),'birth one');assert.equal(url.searchParams.get('canonOrigin'),'http://127.0.0.1:8787');assert.equal(url.searchParams.has('other'),false);assert.equal(firstStepsURL(null,'https://maker.invalid/play/'),null);
});
function creator(t,mode){
 const prior={document:globalThis.document,location:globalThis.location};t.after(()=>{for(const [k,v] of Object.entries(prior))if(v===undefined)delete globalThis[k];else globalThis[k]=v;});
 const doc=nativeDocument();globalThis.document=doc;const area=doc.createElement('div'),b=births(),sent=[];globalThis.location={href:'https://maker.invalid/play/?canonOrigin=http%3A%2F%2F127.0.0.1%3A8787',assign:url=>sent.push(url)};
 const store=mode?{...b.store,create:()=>{if(mode==='throw')throw Error('Save failed');return null;}}:b.store;
 createCreator({store,area,title:doc.createElement('h2'),copy:doc.createElement('p'),decoratePanel:(b,_i,s)=>b.textContent=s,onBirth(){},ready:()=>true,createFigure:()=>figureStub(),onBack(){}});
 const nodes=()=>descendants(area);const input=nodes().find(n=>n.id==='character-name');input.value='Aster';input.listeners.input();for(const [id,value] of [['character-race','human'],['character-class','warrior']]){const n=nodes().find(n=>n.id===id);n.value=value;n.listeners.change();}nodes().find(n=>n.attributes['aria-label']==='Next: Dressing room').click();assert.equal(sent.length,0);nodes().find(n=>n.attributes['aria-label']==='Create Character').click();return {...b,sent,nodes};
}
test('First Steps: native final arrow saves actual birth before transitioning directly into room',t=>{
 const c=creator(t),saved=c.store.list()[0];assert.ok(saved.appearance);assert.equal(c.sent.length,1);assert.equal(new URL(c.sent[0]).searchParams.get('traveler'),saved.id);assert.equal(c.nodes().some(n=>n.tag==='dialog'),false);
});
test('First Steps: absent birth keeps old completion behavior and never enters game',t=>{const c=creator(t,'null');assert.equal(c.sent.length,0);assert.equal(c.store.list().length,0);assert.equal(c.nodes().find(n=>n.tag==='dialog').open,true);});
test('First Steps: failed save reports error without navigating',t=>{const c=creator(t,'throw');assert.equal(c.sent.length,0);assert.equal(c.store.list().length,0);assert.ok(c.nodes().some(n=>n.textContent==='Save failed'));});
test('First Steps: page capability remains read-only and renderer consumes generic scene snapshots',async()=>{
 const app=await readFile(new URL('../docs/play/first-steps/app.js',import.meta.url),'utf8');assert.doesNotMatch(app,/setItem|removeItem|storage\.clear/);assert.match(app,/createSceneWorld\(record.scene,traveler,canon\)/);assert.match(app,/createRoomView/);const view=await readFile(new URL('../docs/play/first-steps/view.js',import.meta.url),'utf8');assert.match(view,/preserveDrawingBuffer:true/);assert.match(view,/g.rotation.set/);assert.match(app,/world.snapshot/);assert.match(app,/loadFirstLevel/);
});
