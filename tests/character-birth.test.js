/**
 * Headless lesson-layer regression coverage. Native-control seams model events
 * and focus, not browser layout or GPU pixels; live browser checks cover those.
 * @module tests/character-birth.test
 */
// Keep canon, compatibility and authority assertions independent of presentation.
/** Canon-authored choices, open arithmetic, portable legacy data and native forms. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canon } from '../src/storage/default-canon.js';
import { loadCanon } from '../src/storage/canon.js';
import { birthOptions, birthComposition, birthStats } from '../docs/play/birth.js';
import { createCharacters, characterRecord, CHARACTER_KEY } from '../docs/play/characters.js';
import { createCharacterUI, CHARACTER_COPY } from '../docs/play/character-ui.js';
import { createWorld } from '../docs/play/world.js';
const read = path => readFile(new URL('../'+path,import.meta.url),'utf8');
const memory = () => {let raw=null;return {getItem:()=>raw,setItem:(_key,value)=>{raw=value;}};};
const store = (storage=memory(),policy=canon) => createCharacters({canon:policy,storage});
async function edited(t,sql) {const c=await loadCanon([{name:'schema.sql',sql:await read('canon/schema.sql')+'\n'+sql}]);t.after(()=>c.close());return c;}

test('Character birth: exact default lists and complete additive SQL tables are public and mirrored',async()=>{
  const model=birthOptions(canon);
  assert.deepEqual(model.stats.map(r=>r.id),['agility','endurance','intelligence','strength','vitality','wisdom']);
  assert.deepEqual(model.races.map(r=>r.id),['dwarf','elf','human','orc']);
  assert.deepEqual(model.classes.map(r=>r.id),['hunter','mage','rogue','warrior']);
  for(const stat of model.stats)assert.equal(stat.base,10);
  const ids=['strength','intelligence','wisdom','endurance','agility','vitality'];
  const expected={human:[0,0,0,0,0,0],orc:[3,-2,-1,2,0,0],elf:[0,2,0,-1,2,-1],dwarf:[1,0,0,2,-1,2],warrior:[2,0,0,2,0,1],hunter:[0,0,2,1,2,0],rogue:[0,1,1,0,3,0],mage:[-1,3,2,0,0,0]};
  for(const row of [...model.races,...model.classes])assert.deepEqual(ids.map(id=>row.adjustments[id]),expected[row.id]);
  assert.equal(await read('canon/schema.sql'),await read('docs/runtime/canon/schema.sql'));
});
test('Character birth: every displayed result exposes base plus race plus class with no roll',()=>{
  for(const race of birthOptions(canon).races)for(const job of birthOptions(canon).classes){
    const rows=birthComposition(canon,race.id,job.id),stats=birthStats(canon,race.id,job.id);
    for(const row of rows){assert.equal(row.total,row.base+row.raceAdjustment+row.classAdjustment);assert.equal(stats[row.id],row.total);}
  }
  assert.equal(birthStats(canon,'orc','warrior').strength,15);
  assert.equal(birthStats(canon,'elf','mage').intelligence,15);
  assert.equal(birthStats(canon,'human','rogue').agility,13);
});
test('Character birth: independently flipped SQL base race and class values change the sum',async t=>{
  const c=await edited(t,"UPDATE canon_definition SET data=json_set(data,'$.base',20) WHERE kind='birth-stat' AND id='strength'; UPDATE canon_definition SET data=json_set(data,'$.adjustments.strength',5) WHERE kind='birth-race' AND id='human'; UPDATE canon_definition SET data=json_set(data,'$.adjustments.strength',7) WHERE kind='birth-class' AND id='warrior';");
  assert.deepEqual(birthComposition(c,'human','warrior').find(r=>r.id==='strength'),{id:'strength',label:'Strength',base:20,raceAdjustment:5,classAdjustment:7,total:32});
});
test('Character birth: canon removals renames and additions author every choice without client edits',async t=>{
  const c=await edited(t,"DELETE FROM canon_definition WHERE (kind='birth-stat' AND id='wisdom') OR (kind='birth-race' AND id='orc') OR (kind='birth-class' AND id='mage'); UPDATE canon_definition SET data=json_set(data,'$.label','Riverfolk') WHERE kind='birth-race' AND id='human'; INSERT INTO canon_definition VALUES('birth-stat','luck',json_object('label','Luck','base',7)); UPDATE canon_definition SET data=json_set(data,'$.adjustments.luck',2) WHERE kind='birth-race'; UPDATE canon_definition SET data=json_set(data,'$.adjustments.luck',4) WHERE kind='birth-class';");
  const m=birthOptions(c);assert.ok(!m.stats.some(r=>r.id==='wisdom'));assert.ok(!m.races.some(r=>r.id==='orc'));assert.ok(!m.classes.some(r=>r.id==='mage'));
  assert.equal(m.races.find(r=>r.id==='human').label,'Riverfolk');assert.equal(birthStats(c,'human','warrior').luck,13);
  assert.throws(()=>birthStats(c,'orc','mage'),/Choose a race and class/);
});
test('Character birth: missing malformed and unsafe tables refuse creation without overwrites',async t=>{
  for(const sql of ["DELETE FROM canon_definition WHERE kind='birth-race';","UPDATE canon_definition SET data='{}' WHERE kind='birth-stat' AND id='strength';","UPDATE canon_definition SET data=json_remove(data,'$.adjustments.strength') WHERE kind='birth-class' AND id='mage';","UPDATE canon_definition SET data=json_set(data,'$.base','10') WHERE kind='birth-stat' AND id='strength';"]){
    const c=await edited(t,sql),storage=memory();assert.throws(()=>store(storage,c).create('Aster','human','warrior'),/Canon birth tables/);assert.equal(storage.getItem(CHARACTER_KEY),null);
  }
});
test('Character birth: version one names remain selectable without invented race class or stats',()=>{
  const storage=memory(),legacy={id:'old',name:'Elder',createdAt:'2026-12-03T00:00:00.000Z'};
  const before=JSON.stringify({version:1,characters:[legacy]});storage.setItem(CHARACTER_KEY,before);
  const s=store(storage);assert.deepEqual(s.select('old'),legacy);assert.equal(storage.getItem(CHARACTER_KEY),before);
  assert.deepEqual(createWorld(s.select('old')).character,legacy);
  const fresh=s.create('Aster','human','mage');const data=JSON.parse(storage.getItem(CHARACTER_KEY));
  assert.equal(data.version,4);assert.deepEqual(data.characters,[legacy,fresh]);assert.deepEqual(store(storage).select('old'),legacy);
  s.remove(fresh.id);assert.deepEqual(store(storage).list(),[legacy]);
});
test('Character birth: version two snapshots are plain detached JSON and survive canon removal',async t=>{
  const storage=memory(),record={id:'historical',name:'Aster',createdAt:'2026-12-03T00:00:00.000Z',race:'orc',class:'warrior',birthStats:birthStats(canon,'orc','warrior')};
  storage.setItem(CHARACTER_KEY,JSON.stringify({version:2,characters:[record]}));
  assert.deepEqual(Object.keys(record).sort(),['birthStats','class','createdAt','id','name','race']);
  assert.ok(Object.isFrozen(record.birthStats));assert.deepEqual(JSON.parse(JSON.stringify(record)),record);
  const c=await edited(t,"DELETE FROM canon_definition WHERE kind IN ('birth-stat','birth-race','birth-class');");
  assert.deepEqual(store(storage,c).select(record.id),record);assert.deepEqual(createWorld(record).character,record);
  assert.throws(()=>characterRecord({...record,birthStats:{strength:'15'}}),/Invalid/);
  assert.equal(store(storage,c).remove(record.id),true);
});
import {nativeDocument,descendants,figureStub} from './creator-dom-helper.js';
function renderCreate(policy){
 const doc=nativeDocument();globalThis.document=doc;const choices=doc.createElement('div'),copy=doc.createElement('p'),title=doc.createElement('h2');
 let born;createCharacterUI({store:store(memory(),policy),choices,copy,title,decoratePanel:(b,_i,label)=>{b.textContent=label;},onBirth:r=>{born=r;},ready:()=>true,createFigure:()=>figureStub(),onBack:()=>{}}).render('create');
 return {doc,choices,copy,get nodes(){return descendants(choices);},born:()=>born,next(){this.nodes.find(n=>n.attributes['aria-label']==='Next: Dressing room').click();}};
}
test('Character birth: native form reads edited canon options and displays changed arithmetic',async t=>{
  const prior=globalThis.document;t.after(()=>{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;});
  const c=await edited(t,"DELETE FROM canon_definition WHERE (kind='birth-stat' AND id='wisdom') OR (kind='birth-race' AND id='orc') OR (kind='birth-class' AND id='mage');");
  const ui=renderCreate(c),race=ui.nodes.find(n=>n.tag==='select');
  assert.deepEqual(race.children.filter(o=>o.value).map(o=>o.value),c.ids('birth-race'));race.value='elf';race.listeners.change();
  const job=ui.nodes.find(n=>n.id==='character-class');assert.deepEqual(job.children.filter(o=>o.value).map(o=>o.value),c.ids('birth-class'));job.value='rogue';job.listeners.change();
  const table=ui.nodes.find(n=>n.tag==='tbody');assert.equal(table.children.length,5);assert.equal(table.children.find(r=>r.children[0].textContent==='Agility').children.at(-1).textContent,'15');
});
test('Character birth: native labels focus and Enter submission preserve accessible keyboard behavior',()=>{
  const prior=globalThis.document;try{
    const ui=renderCreate(canon);const input=ui.nodes.find(n=>n.id==='character-name');assert.equal(ui.doc.activeElement,input);input.value='Aster';input.listeners.input();for(const [id,value]of [['race','human'],['class','mage']]){const pick=ui.nodes.find(n=>n.id==='character-'+id);pick.value=value;pick.listeners.change();}ui.next();const form=ui.nodes.find(n=>n.tag==='form');
    assert.equal(ui.doc.activeElement.id,'character-hair');let prevented=false;form.listeners.submit({preventDefault(){prevented=true;}});
    assert.equal(prevented,true);assert.equal(ui.born(),undefined);ui.nodes.find(n=>n.tag==='button'&&n.textContent==='Return to Solo').click();assert.ok(ui.born().birthStats);
    for(const control of ui.nodes.filter(n=>['input','select'].includes(n.tag))){assert.ok(control.attributes['aria-label']||ui.nodes.some(n=>n.tag==='label'&&n.htmlFor===control.id));if(control.tag==='select'||control.id==='character-name')assert.equal(control.required,true);}
  }finally{if(prior===undefined)delete globalThis.document;else globalThis.document=prior;}
});
test('Character birth: wording and focus skin state browser-only deterministic labels not gameplay',async()=>{
  assert.match(CHARACTER_COPY.create,/name, race, class and birth stats.*browser only.*No gameplay or progress is saved/);
  const ui=await read('docs/play/character-ui.js')+await read('docs/play/creator-ui.js'),css=await read('docs/play/style.css');
  assert.match(ui,/Nothing in the demo consumes these stats yet/);assert.match(ui,/Legacy name-only character/);
  assert.match(css,/select:focus-visible/);assert.ok(ui.includes("select.addEventListener('change',()=>change(select.value))"));
  const client=await read('docs/play/birth.js');for(const id of ['human','orc','elf','dwarf','warrior','hunter','rogue','mage','strength','intelligence','wisdom','endurance','agility','vitality'])assert.ok(!client.includes("'"+id+"'"));
});
