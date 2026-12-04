/**
 * Headless lesson-layer regression coverage. Native-control seams model events
 * and focus, not browser layout or GPU pixels; live browser checks cover those.
 * @module tests/creator-revision.test
 */
// Keep canon, compatibility and authority assertions independent of presentation.
/** Owner revision proofs: plain bodies, authored shelves, legacy JSON and sleeping audio. */
import test from 'node:test';import assert from 'node:assert/strict';import {readFile} from 'node:fs/promises';
import {canon} from '../src/storage/default-canon.js';import {loadCanon} from '../src/storage/canon.js';
import {COLOR_PARTS,appearanceOptions,randomizeLook,historicalAppearance} from '../docs/play/appearance.js';
import {composeFigure} from '../docs/play/figure.js';import {createCharacters,CHARACTER_KEY} from '../docs/play/characters.js';
import {createCreator} from '../docs/play/creator-ui.js';import {CREATOR_STEPS} from '../docs/play/creator-flow.js';
import {pages} from '../docs/play/menu.js';import {nativeDocument,descendants,figureStub} from './creator-dom-helper.js';
const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');const memory=()=>{let raw=null;return {getItem:()=>raw,setItem:(_k,v)=>{raw=v;}};};
async function edited(t,sql){const c=await loadCanon([{name:'schema.sql',sql:await read('canon/schema.sql')+'\n'+sql}]);t.after(()=>c.close());return c;}
test('Creator revision: every race and class wears only body hair shirt pants and shoes',()=>{
 for(const race of canon.ids('birth-race'))for(const job of canon.ids('birth-class')){const look=appearanceOptions(canon,race),d=composeFigure({race,class:job,appearance:look.initial},canon);assert.deepEqual(d.kit,[]);assert.ok(!d.pieces.some(p=>/sword|shield|bow|hood|staff|robe|helmet|boot|hair-cap/.test(p.id)));for(const id of ['shirt','leg-1','shoe-1','head','hand-1'])assert.ok(d.pieces.some(p=>p.id===id));assert.equal(d.pieces.find(p=>p.id==='head').color,look.initial.colors.skin);}
 assert.match(CREATOR_STEPS[0].copy,/Class changes birth stats, not equipment/);
});
test('Creator revision: skin is first and every shipped race shelf and rainbow chip is authored',()=>{
 assert.deepEqual(COLOR_PARTS,['skin','hair','shirt','pants','shoes']);const expected={"human":["#f6dfcc","#eac4a6","#d8a37f","#c58b64","#ad714b","#8d5536","#693d29","#45291f"],"elf":["#f6dfcc","#eac4a6","#d8a37f","#c58b64","#ad714b","#8d5536","#693d29","#45291f"],"dwarf":["#f6dfcc","#eac4a6","#d8a37f","#c58b64","#ad714b","#8d5536","#693d29","#45291f"],"orc":["#b1c88d","#8dac70","#668954","#426b4b","#2b5144","#75b6ad","#4b929c","#326a8c"]};
 for(const race of Object.keys(expected))assert.deepEqual(appearanceOptions(canon,race).skinSwatches,expected[race]);
 assert.deepEqual(appearanceOptions(canon,'human').swatches,["#111111","#3b2417","#70452b","#a66a3f","#d9b382","#fff2d5","#ffffff","#b8bec7","#646b78","#3b263f","#6f2545","#b8393f","#e05a35","#ee8b32","#f3c84b","#b8c94a","#6b9b45","#2f6e50","#2c9b8f","#55c4c6","#3979b8","#304c86","#6652a3","#a367b1"]);assert.equal(appearanceOptions(canon,'orc').swatches.length,24);
});
test('Creator revision: SQL edits change skin shelves and malformed selected policies fail closed',async t=>{
 const c=await edited(t,"UPDATE canon_definition SET data=json_object('colors',json_array('#123456'),'default','#123456') WHERE kind='creator-skin' AND id='orc';");assert.deepEqual(appearanceOptions(c,'orc').skinSwatches,['#123456']);assert.equal(appearanceOptions(c,'orc').initial.colors.skin,'#123456');
 for(const sql of ["DELETE FROM canon_definition WHERE kind='creator-skin' AND id='orc';","UPDATE canon_definition SET data='{}' WHERE kind='creator-skin' AND id='orc';","UPDATE canon_definition SET data=json_object('colors',json_array('green'),'default','green') WHERE kind='creator-skin' AND id='orc';","UPDATE canon_definition SET data=json_set(data,'$.default','#123456') WHERE kind='creator-skin' AND id='orc';"]){const p=await edited(t,sql),s=memory();assert.throws(()=>appearanceOptions(p,'orc'),/Canon appearance/);assert.throws(()=>createCharacters({canon:p,storage:s}).create('Aster','orc','mage'),/Canon appearance/);assert.equal(s.getItem(CHARACTER_KEY),null);}
});
test('Creator revision: randomize includes race skin and shoes without touching identity or stats',()=>{
 for(const race of canon.ids('birth-race')){const d={name:'Aster',race,class:'mage',birthStats:{intelligence:15},appearance:appearanceOptions(canon,race).initial},before=JSON.stringify(d);for(const n of [0,.5,.999]){const r=randomizeLook(d,canon,()=>n);for(const k of ['name','race','class','birthStats'])assert.deepEqual(r[k],d[k]);assert.ok(appearanceOptions(canon,race).skinSwatches.includes(r.appearance.colors.skin));assert.ok(appearanceOptions(canon,race).swatches.includes(r.appearance.colors.shoes));}assert.equal(JSON.stringify(d),before);}
});
test('Creator revision: all three legacy versions remain untouched and coexist in version four',()=>{
 const one={id:'one',name:'Elder',createdAt:'2026-12-03T00:00:00.000Z'},two={...one,id:'two',name:'Briar',race:'elf',class:'mage',birthStats:{intelligence:15}},three={...two,id:'three',name:'Cedar',appearance:{hair:'short',colors:{hair:'#383838',shirt:'#8d8d8d',pants:'#555555',boots:'#1c1c1c'}}};
 for(const [version,r]of [[1,one],[2,two],[3,three]]){const s=memory(),raw=JSON.stringify({version,characters:[r]});s.setItem(CHARACTER_KEY,raw);const store=createCharacters({canon,storage:s});assert.deepEqual(store.select(r.id),r.race?{...r,form:'male'}:r);assert.equal(s.getItem(CHARACTER_KEY),raw);const fresh=store.create('Aster','human','warrior');assert.ok(fresh.appearance.colors.skin);assert.ok(fresh.appearance.colors.shoes);assert.ok(!('boots' in fresh.appearance.colors));assert.deepEqual(JSON.parse(s.getItem(CHARACTER_KEY)),{version:4,characters:[r.race?{...r,form:'male'}:r,fresh]});assert.deepEqual(createCharacters({canon,storage:s}).select(r.id),r.race?{...r,form:'male'}:r);}
 assert.deepEqual(historicalAppearance(three.appearance),three.appearance);
});
test('Creator revision: native shelves follow race skin first and retain accessible native gear choosers',t=>{
 const prior=globalThis.document;t.after(()=>{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;});const doc=nativeDocument();globalThis.document=doc;const area=doc.createElement('div'),view=figureStub(),store=createCharacters({canon,storage:memory()});
 const creator=createCreator({store,area,title:doc.createElement('h2'),copy:doc.createElement('p'),decoratePanel:(b,_i,s)=>{b.textContent=s;},onBirth(){},ready:()=>true,createFigure:()=>view,onBack(){}});const nodes=()=>descendants(area),next=()=>nodes().find(n=>n.attributes['aria-label']==='Next: Dressing room').click();let race=nodes().find(n=>n.id==='character-race');race.value='orc';race.listeners.change();const name=nodes().find(n=>n.id==='character-name');name.value='Aster';name.listeners.input();const job=nodes().find(n=>n.id==='character-class');job.value='warrior';job.listeners.change();next();
 const fields=nodes().filter(n=>n.className==='creator-colors');assert.deepEqual(fields.map(f=>f.children[0].textContent),['Skin color','Hair color','Shirt color','Pants color','Shoes color']);assert.equal(nodes().filter(n=>n.className==='swatch').length,104);assert.deepEqual(fields[0].children[1].children.filter(b=>b.className==='swatch').map(b=>b.dataset.color),appearanceOptions(canon,'orc').skinSwatches);assert.ok(!nodes().some(n=>n.id==='hex-skin'));assert.ok(nodes().some(n=>n.attributes['aria-label']==='Custom skin color'));assert.ok(nodes().some(n=>n.id==='color-shoes'&&n.type==='color'));creator.dispose();
});
test('Creator revision: sleeping pad cannot construct audio through gestures and Settings is honest',async()=>{
 const app=await read('docs/play/app.js');assert.ok(app.includes('const AMBIENT_PAD_ENABLED = false'));assert.ok(app.includes("if (!AMBIENT_PAD_ENABLED) return; await audio.toggle()"));assert.ok(app.includes("Audio: off for now (unavailable)"));assert.match(pages.settings.copy,/off for now.*retained, not enabled/);
 const body=app.slice(app.indexOf('async function sound() {'),app.indexOf('/** Restart the real local authority'));let started=0,status={textContent:''};const sound=new Function('AMBIENT_PAD_ENABLED','audio','document',body+';return sound;')(false,{interact(){started++;},enabled:true},{querySelector:()=>status});await sound();await sound();assert.equal(started,0);assert.equal(status.textContent,'Background sound is off for now.');
 const css=await read('docs/play/style.css');assert.match(css,/repeat\(8,minmax/);assert.match(css,/width:20px;height:20px;min-height:20px/);assert.match(css,/:focus-visible/);
});
