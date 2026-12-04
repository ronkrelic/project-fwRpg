/**
 * Headless lesson-layer regression coverage. Native-control seams model events
 * and focus, not browser layout or GPU pixels; live browser checks cover those.
 * @module tests/creator.test
 */
// Keep canon, compatibility and authority assertions independent of presentation.
/** Stepped creator contracts: real SQL, portable data, pure primitives and native controls. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {canon} from '../src/storage/default-canon.js';
import {loadCanon} from '../src/storage/canon.js';
import {appearanceOptions,appearanceRecord,hexColor,randomizeLook} from '../docs/play/appearance.js';
import {composeFigure,BODY_RECIPES,KIT_RECIPES,figureYaw} from '../docs/play/figure.js';
import {CREATOR_STEPS,CREATOR_SUCCESS,creatorStep,adjustmentWords} from '../docs/play/creator-flow.js';
import {createCharacters,CHARACTER_KEY} from '../docs/play/characters.js';
import {createCreator} from '../docs/play/creator-ui.js';
import {nativeDocument,descendants,figureStub} from './creator-dom-helper.js';
const read=p=>readFile(new URL('../'+p,import.meta.url),'utf8');
const memory=()=>{let raw=null;return {getItem:()=>raw,setItem:(_k,v)=>{raw=v;}};};
async function edited(t,sql){const c=await loadCanon([{name:'schema.sql',sql:await read('canon/schema.sql')+'\n'+sql}]);t.after(()=>c.close());return c;}
const draft=()=>({name:'Aster',race:'human',class:'warrior',birthStats:{strength:12},appearance:appearanceOptions(canon,'human').initial});
function ui(policy=canon){const doc=nativeDocument();globalThis.document=doc;const area=doc.createElement('div'),title=doc.createElement('h2'),copy=doc.createElement('p'),view=figureStub(),storage=memory();let born,back=false;
 const store=createCharacters({canon:policy,storage});const creator=createCreator({store,area,title,copy,decoratePanel:(b,_i,s)=>{b.textContent=s;},onBirth:r=>{born=r;},ready:()=>true,createFigure:()=>view,onBack:()=>{back=true;}});
 return {doc,area,title,copy,view,storage,store,creator,get nodes(){return descendants(area);},button(s){return this.nodes.find(n=>n.tag==='button'&&n.textContent===s);},next(){const input=this.nodes.find(n=>n.id==='character-name');if(!input)return;if(!input.value){input.value='Aster';input.listeners.input();}for(const id of ['race','class']){const pick=this.nodes.find(n=>n.id==='character-'+id);if(!pick.value){pick.value=pick.children[1].value;pick.listeners.change();}}this.nodes.find(n=>n.attributes['aria-label']==='Next: Dressing room').click();},born:()=>born,back:()=>back};}
function restore(t){const prior=globalThis.document;t.after(()=>{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;});}
test('Creator: default hair recipes and twenty-four shared rainbow swatches are authored SQL',async()=>{
 const o=appearanceOptions(canon,'human');assert.deepEqual(o.hair.map(r=>r.id),['bald','long','short','topknot']);assert.deepEqual(o.hair.map(r=>r.shape),['bald','long','short','topknot']);
 assert.deepEqual(o.swatches,["#111111","#3b2417","#70452b","#a66a3f","#d9b382","#fff2d5","#ffffff","#b8bec7","#646b78","#3b263f","#6f2545","#b8393f","#e05a35","#ee8b32","#f3c84b","#b8c94a","#6b9b45","#2f6e50","#2c9b8f","#55c4c6","#3979b8","#304c86","#6652a3","#a367b1"]);assert.equal(o.initial.hair,'short');
 assert.equal(await read('canon/schema.sql'),await read('docs/runtime/canon/schema.sql'));
});
test('Creator: canon edits remove rename and add hair offerings and replace palette without code changes',async t=>{
 const c=await edited(t,"DELETE FROM canon_definition WHERE kind='creator-hair' AND id='long'; UPDATE canon_definition SET id='cropped',data=json_set(data,'$.label','Cropped') WHERE kind='creator-hair' AND id='short'; UPDATE canon_definition SET data=json_set(data,'$.hair','cropped') WHERE kind='creator-look'; UPDATE canon_definition SET data=json_object('colors',json_array('#123456','#abcdef')) WHERE kind='creator-palette';");
 const o=appearanceOptions(c,'human');assert.deepEqual(o.hair.map(r=>r.id),['bald','cropped','topknot']);assert.equal(o.hair[1].label,'Cropped');assert.deepEqual(o.swatches,['#123456','#abcdef']);assert.equal(composeFigure({...draft(),appearance:o.initial},c).hair.shape,'short');
 restore(t);const page=ui(c);page.next();page.next();assert.deepEqual(page.nodes.find(n=>n.id==='character-hair').children.map(n=>n.value),['bald','cropped','topknot']);assert.equal(page.nodes.filter(n=>n.className==='swatch').length,16);
});
test('Creator: missing malformed appearance tables fail closed without overwriting storage',async t=>{
 for(const sql of ["DELETE FROM canon_definition WHERE kind='creator-hair';","UPDATE canon_definition SET data='{}' WHERE kind='creator-palette';","UPDATE canon_definition SET data=json_object('colors',json_array('red')) WHERE kind='creator-palette';","UPDATE canon_definition SET data=json_set(data,'$.shape','unknown') WHERE kind='creator-hair' AND id='bald';","DELETE FROM canon_definition WHERE kind='creator-look';"]){const c=await edited(t,sql),s=memory();assert.throws(()=>appearanceOptions(c,'human'),/Canon appearance/);assert.throws(()=>createCharacters({canon:c,storage:s}).create('Aster','human','warrior'),/Canon appearance/);assert.equal(s.getItem(CHARACTER_KEY),null);}
});
test('Creator: hex colors are exact portable six-digit values and malformed records refuse',()=>{
 assert.equal(hexColor('#Aa00FF'),'#aa00ff');for(const v of ['red','#fff','ffffff','#12345g',null,7])assert.throws(()=>hexColor(v),/six-digit/);
 const look=appearanceRecord(draft().appearance);assert.ok(Object.isFrozen(look.colors));assert.deepEqual(JSON.parse(JSON.stringify(look)),look);assert.throws(()=>appearanceRecord({...look,cloak:'#000000'}),/Invalid/);assert.throws(()=>appearanceRecord({hair:'short',colors:{hair:'#000000'}}),/Invalid/);
});
test('Creator: randomize changes appearance only with every result still adjustable',()=>{
 const d=draft(),before=JSON.stringify(d),result=randomizeLook(d,canon,()=>.99);assert.equal(JSON.stringify(d),before);for(const key of ['name','race','class','birthStats'])assert.deepEqual(result[key],d[key]);assert.equal(result.appearance.hair,'topknot');assert.equal(result.appearance.colors.skin,'#45291f');for(const p of ['hair','shirt','pants','shoes'])assert.equal(result.appearance.colors[p],'#a367b1');
 const adjusted=appearanceRecord({...result.appearance,colors:{...result.appearance.colors,hair:'#123456'}});assert.equal(adjusted.colors.hair,'#123456');assert.throws(()=>randomizeLook(d,canon,()=>1),/sample/);
});
test('Creator: version four appearance snapshots preserve untouched version one and two records',()=>{
 const one={id:'one',name:'Elder',createdAt:'2026-12-03T00:00:00.000Z'},two={...one,id:'two',name:'Briar',race:'elf',class:'mage',birthStats:{intelligence:15}},s=memory();
 for(const [version,record]of [[1,one],[2,two]]){const raw=JSON.stringify({version,characters:[record]});s.setItem(CHARACTER_KEY,raw);const service=createCharacters({canon,storage:s});assert.deepEqual(service.select(record.id),record);assert.equal(s.getItem(CHARACTER_KEY),raw);}
 s.setItem(CHARACTER_KEY,JSON.stringify({version:2,characters:[one,two]}));const service=createCharacters({canon,storage:s}),fresh=service.create('Aster','orc','warrior',draft().appearance),saved=JSON.parse(s.getItem(CHARACTER_KEY));assert.equal(saved.version,4);assert.deepEqual(saved.characters,[one,two,fresh]);assert.deepEqual(Object.keys(fresh).sort(),['appearance','birthStats','class','createdAt','id','name','race']);assert.deepEqual(createCharacters({canon,storage:s}).select(fresh.id),fresh);
});
test('Creator: pure body and class recipes compose exact scaled primitive descriptions',()=>{
 assert.deepEqual(Object.fromEntries(Object.entries(BODY_RECIPES).map(([k,v])=>[k,[v.height,v.width]])),{human:[1.8,.58],orc:[2.15,.85],elf:[1.95,.43],dwarf:[1.45,.70]});
 for(const race of Object.keys(BODY_RECIPES))for(const job of Object.keys(KIT_RECIPES)){const d=composeFigure({...draft(),race,class:job},canon),h=BODY_RECIPES[race].height,w=BODY_RECIPES[race].width;assert.deepEqual(d.kit,[]);assert.deepEqual(d.kit,KIT_RECIPES[job]);assert.ok(!d.pieces.some(p=>/sword|shield|bow|hood|staff|robe|helmet|hair-cap/.test(p.id)));assert.deepEqual(d.pieces.find(p=>p.id==='shirt').args,[w,h*.29,w*.49]);assert.equal(d.pieces.find(p=>p.id==='shirt').color,draft().appearance.colors.shirt);assert.ok(d.pieces.every(p=>['box','sphere','cylinder','cone','torus'].includes(p.geometry)));assert.deepEqual(JSON.parse(JSON.stringify(d)),d);}
 assert.ok(composeFigure({...draft(),race:'orc'},canon).pieces.some(p=>p.id==='tusk-1'));assert.ok(composeFigure({...draft(),race:'elf'},canon).pieces.some(p=>p.id==='ear-1'));assert.ok(composeFigure({...draft(),race:'dwarf'},canon).pieces.some(p=>p.id==='beard'));
 assert.deepEqual(composeFigure({...draft(),class:null},canon).kit,[]);assert.throws(()=>composeFigure({...draft(),race:'unknown'},canon),/no procedural/);assert.throws(()=>composeFigure({...draft(),class:'unknown'},canon),/no procedural/);
});
test('Creator: every hair shape and clothing channel becomes the selected primitive color',()=>{
 for(const hair of ['short','long','topknot','bald']){const appearance={hair,colors:{skin:'#c58b64',hair:'#123456',shirt:'#234567',pants:'#345678',shoes:'#456789'}},d=composeFigure({...draft(),appearance},canon);assert.equal(d.hair.shape,hair);assert.equal(d.pieces.some(p=>p.id==='hair-tuft-0'),hair!=='bald');if(hair==='long')assert.equal(d.pieces.find(p=>p.id==='long-hair').color,'#123456');if(hair==='topknot')assert.equal(d.pieces.find(p=>p.id==='topknot').color,'#123456');assert.equal(d.pieces.find(p=>p.id==='leg-1').color,'#345678');assert.equal(d.pieces.find(p=>p.id==='shoe-1').color,'#456789');}
});
test('Creator: steps and adjustment words expose actual benefits costs and honest entry placeholder',()=>{
 assert.deepEqual(CREATOR_STEPS.map(s=>s.id),['choices','dress']);assert.equal(creatorStep(0,-1),-1);assert.equal(creatorStep(0,1),1);assert.equal(creatorStep(1,1),1);assert.equal(creatorStep(1,-1),0);assert.throws(()=>creatorStep(3,1));assert.deepEqual(adjustmentWords([{id:'a',label:'A'},{id:'b',label:'B'},{id:'c',label:'C'}],{a:3,b:-2,c:0}),['A: +3 (higher birth A).','B: -2 (lower birth B).','C: 0 (unchanged birth C).']);assert.match(CREATOR_SUCCESS,/browser only.*placeholder.*does not show this person yet.*No gameplay or progress/);
});
test('Creator: native two-screen controls preserve focus Back input and success confirmation',t=>{
 restore(t);const p=ui();assert.equal(p.doc.activeElement.id,'character-name');assert.equal(p.title.textContent,CREATOR_STEPS[0].title);assert.equal(p.nodes.find(n=>n.tag==='tbody').children.length,6);p.next();assert.equal(p.doc.activeElement.id,'character-hair');p.nodes.find(n=>n.attributes['aria-label']==='Back to choices').click();assert.equal(p.doc.activeElement.id,'character-name');assert.equal(p.doc.activeElement.value,'Aster');p.next();assert.equal(p.nodes.filter(n=>n.className==='swatch').length,104);
 const f=p.nodes.find(n=>n.tag==='form');let prevented=false;f.listeners.submit({preventDefault(){prevented=true;}});assert.ok(prevented);assert.equal(p.born(),undefined);assert.equal(p.nodes.find(n=>n.tag==='dialog').open,true);p.button('Return to Solo').click();assert.equal(p.born().name,'Aster');assert.ok(p.born().appearance);p.creator.dispose();assert.ok(p.view.disposed);
 const q=ui();q.nodes.find(n=>n.attributes['aria-label']==='Back to Solo').click();assert.equal(q.back(),true);
});
test('Creator: native color focus snaps front custom picker validates and randomize retains choices',t=>{
 restore(t);const p=ui();p.next();const field=p.nodes.find(n=>n.className==='creator-colors');field.listeners.focusin();assert.equal(p.view.fronts.at(-1),true);field.listeners.focusout({relatedTarget:null});assert.equal(p.view.unlocks,1);
 const picker=p.nodes.find(n=>n.id==='color-hair');picker.value='#Ab1234';picker.listeners.input();assert.equal(p.view.updates.at(-1).appearance.colors.hair,'#ab1234');picker.value='red';picker.listeners.input();assert.match(p.nodes.find(n=>n.className==='character-feedback').textContent,/six-digit/);p.button('Randomize look').click();assert.equal(p.view.updates.at(-1).race,'dwarf');assert.equal(p.view.updates.at(-1).class,'hunter');p.nodes.find(n=>n.attributes['aria-label']==='Back to choices').click();assert.equal(p.nodes.find(n=>n.id==='character-name').value,'Aster');
});
test('Creator: right arrow requires every explicit choice and name while native buttons expose focus labels',t=>{
 restore(t);const p=ui(),arrow=p.nodes.find(n=>n.attributes['aria-label']==='Next: Dressing room'),name=p.nodes.find(n=>n.id==='character-name');assert.equal(arrow.type,'button');assert.equal(arrow.disabled,true);arrow.click();assert.equal(p.title.textContent,CREATOR_STEPS[0].title);name.value='Aster';name.listeners.input();assert.equal(arrow.disabled,true);const race=p.nodes.find(n=>n.id==='character-race');race.value='elf';race.listeners.change();assert.equal(arrow.disabled,true);const job=p.nodes.find(n=>n.id==='character-class');job.value='mage';job.listeners.change();assert.equal(arrow.disabled,false);assert.equal(p.nodes.find(n=>n.tag==='tbody').children.find(n=>n.children[0].textContent==='Intelligence').children.at(-1).textContent,'15');arrow.focus();assert.equal(p.doc.activeElement,arrow);arrow.click();assert.equal(p.title.textContent,CREATOR_STEPS[1].title);
});
test('Creator: slim shelves end in keyboard gear chips opening native choosers without hex fields',t=>{
 restore(t);const p=ui();p.next();assert.ok(!p.nodes.some(n=>n.id?.startsWith('hex-')));for(const field of p.nodes.filter(n=>n.className==='creator-colors')){const row=field.children[1],gear=row.children.at(-1),picker=field.children[2];assert.equal(gear.className,'custom-swatch');assert.equal(gear.type,'button');assert.match(gear.attributes['aria-label'],/^Custom /);assert.equal(picker.type,'color');assert.equal(picker.hidden,true);gear.focus();gear.click();assert.equal(picker.clicked,true);assert.equal(p.view.fronts.at(-1),true);}
});
test('Creator: renderer has no idle or authority loop and front rotation is exact keyboard-accessible',async()=>{
 assert.equal(figureYaw(.2,.3),.5);assert.equal(figureYaw(2,0,true),0);assert.throws(()=>figureYaw(NaN));const renderer=await read('docs/play/figure-view.js');assert.match(renderer,/preserveDrawingBuffer:true/);assert.doesNotMatch(renderer,/requestAnimationFrame|setInterval|Date.now|host\.tick|entities\./);for(const s of ['ArrowLeft','ArrowRight','Home','pointerdown','pointermove','pointerup','setPointerCapture','ResizeObserver','dispose()'])assert.ok(renderer.includes(s));
 for(const path of ['appearance.js','figure.js','creator-flow.js'])assert.doesNotMatch(await read('docs/play/'+path),/from ['"]three|document\.|window\.|localStorage/);const app=await read('docs/play/app.js');assert.ok(app.includes("if (page !== 'create') view.render();"));assert.ok(app.includes('world.host.tick(frameDelta(now, previous))'));const css=await read('docs/play/style.css');assert.match(css,/creator-open/);assert.match(css,/700px/);assert.match(css,/:focus-visible/);assert.ok(css.includes('#choices button.creator-arrow{display:block'));assert.ok(css.includes('#choices .creator-colors button.swatch,#choices .creator-colors button.custom-swatch'));assert.ok(css.includes('flex:0 0 54px;width:54px')); 
});
