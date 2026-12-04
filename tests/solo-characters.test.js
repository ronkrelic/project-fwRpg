/**
 * Headless lesson-layer regression coverage. Native-control seams model events
 * and focus, not browser layout or GPU pixels; live browser checks cover those.
 * @module tests/solo-characters.test
 */
// Keep canon, compatibility and authority assertions independent of presentation.
/** Real SQL policy, plain JSON persistence and actual LocalHost birth contracts. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { canon } from '../src/storage/default-canon.js';
import { loadCanon } from '../src/storage/canon.js';
import { characterCap, characterName, characterRecord, createCharacters, CHARACTER_KEY } from '../docs/play/characters.js';
import { CHARACTER_COPY } from '../docs/play/character-ui.js';
import { pages } from '../docs/play/menu.js';
import { createWorld } from '../docs/play/world.js';
const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path,root),'utf8');
const memory = () => { const values = new Map(); return { getItem:key=>values.get(key)??null, setItem:(key,value)=>values.set(key,value) }; };
function store(storage = memory(), policy = canon) {
  let serial = 0;
  const service = createCharacters({canon:policy,storage,id:()=> 'test-character-' + ++serial,now:()=> '2026-12-04T02:00:00.000Z'});
  // Existing lifecycle proofs explicitly choose the first authored options.
  return {...service,create:(name)=>service.create(name,policy.ids?.('birth-race')?.[0],policy.ids?.('birth-class')?.[0])};
}
test('Solo characters: names reject empty and digit spellings and match existing server grammar', async () => {
  for (const value of ['', '   ', 'Aster2', '2Aster', 'A', 'a'.repeat(33), 'Aster_Leaf', 'Aster ２']) assert.throws(()=>characterName(value));
  assert.equal(characterName('  Aster   Leaf  '),'Aster Leaf');
  assert.equal(characterName("O'Neil-Rose"),"O'Neil-Rose");
  const server = await read('server/characters.js');
  assert.ok(server.includes('/^[A-Za-z]+(?:[ \'-][A-Za-z]+)*$/'));
});
test('Solo characters: duplicate names are browser-local and case-insensitive after normalization', () => {
  const records = store(); records.create('  Aster   Leaf ');
  assert.throws(()=>records.create('aster leaf'),/already exists in this browser/);
  assert.equal(records.list().length,1);
  assert.equal(store().create('Aster Leaf').name,'Aster Leaf');
});
test('Solo characters: production cap is authored SQL and mirror is identical', async () => {
  assert.equal(characterCap(canon),3);
  assert.deepEqual(canon.get('character-slots','default'),{default:3});
  assert.equal(await read('canon/schema.sql'),await read('docs/runtime/canon/schema.sql'));
  const records = store(); for (const name of ['Aster','Briar','Cedar']) records.create(name);
  assert.throws(()=>records.create('Dawn'),/canon limit of 3 characters/);
});
test('Solo characters: changing the loaded SQL policy changes enforcement without a client default', async t => {
  const schema = await read('canon/schema.sql');
  const changed = await loadCanon([{name:'schema.sql',sql:schema.replace('{"default":3}','{"default":1}')}]);
  t.after(()=>changed.close());
  const records = store(memory(),changed); assert.equal(records.limit(),1);
  records.create('Aster'); assert.throws(()=>records.create('Briar'),/canon limit of 1 characters/);
  const increased = await loadCanon([{name:'schema.sql',sql:schema.replace('{"default":3}','{"default":4}')}]);
  t.after(()=>increased.close()); const more = store(memory(),increased);
  for (const name of ['Aster','Briar','Cedar','Dawn']) more.create(name);
  assert.equal(more.list().length,4);
});
test('Solo characters: zero, missing and malformed policies fail closed with no invented cap', () => {
  const zero = {get:()=>({default:0})}; assert.throws(()=>store(memory(),zero).create('Aster'),/canon limit of 0 characters/);
  for (const value of [-1,1.5,'3',null,Infinity]) assert.throws(()=>characterCap({get:()=>({default:value})}),/invalid/);
  assert.throws(()=>characterCap({get:()=>{throw new Error('Missing canon');}}),/Missing canon/);
});
test('Solo characters: versioned JSON records survive reload, select and explicit remove without progress', () => {
  const storage = memory(), records = store(storage), saved = records.create('Aster');
  assert.deepEqual(saved,{id:'test-character-1',name:'Aster',createdAt:'2026-12-04T02:00:00.000Z',race:'dwarf',class:'hunter',form:'male',birthStats:{agility:11,endurance:13,intelligence:10,strength:11,vitality:12,wisdom:12},appearance:{hair:'short',colors:{skin:'#ad714b',hair:'#3b2417',shirt:'#3979b8',pants:'#646b78',shoes:'#70452b'}}});
  assert.deepEqual(JSON.parse(storage.getItem(CHARACTER_KEY)),{version:4,characters:[saved]});
  assert.match(CHARACTER_KEY,/^the-rpg-foundation:solo-characters:v1$/);
  const reloaded = store(storage); assert.deepEqual(reloaded.select(saved.id),saved);
  assert.ok(Object.isFrozen(reloaded.list()[0]));
  assert.equal(reloaded.remove(saved.id),true); assert.equal(reloaded.remove(saved.id),false);
  assert.deepEqual(store(storage).list(),[]);
  assert.throws(()=>reloaded.select(saved.id),/no longer saved/);
  assert.throws(()=>characterRecord({...saved,progress:{}}),/Invalid/);
});
test('Solo characters: unavailable, corrupt and failed-write storage never silently overwrites records', () => {
  const denied={getItem(){throw new Error();},setItem(){throw new Error();}};
  assert.throws(()=>store(denied).list(),/unavailable/);
  let raw='{bad';const damaged={getItem:()=>raw,setItem:value=>{raw=value;}};
  assert.throws(()=>store(damaged).create('Aster'),/invalid/); assert.equal(raw,'{bad');
  const storage=memory(), records=store(storage);records.create('Aster');const before=storage.getItem(CHARACTER_KEY);
  storage.setItem=()=>{throw new Error('quota');};
  assert.throws(()=>records.create('Briar'),/could not be written/);assert.equal(storage.getItem(CHARACTER_KEY),before);
  assert.throws(()=>records.remove('test-character-1'),/could not be written/);assert.equal(storage.getItem(CHARACTER_KEY),before);
});
test('Solo characters: selected name is detached birth context over the real queued entity authority', () => {
  const saved = {...store().create('Aster')}, world=createWorld(saved);saved.name='Changed';
  assert.equal(world.character.name,'Aster');assert.ok(Object.isFrozen(world.character));
  assert.equal(world.entities.count(),0);const seen=[];world.host.subscribe('entity.spawned',record=>seen.push(record));
  world.host.submit({operation:'spawn',kind:'traveler'});world.host.tick(0);
  assert.equal(world.entities.count(),1);assert.deepEqual(Object.keys(seen[0]).sort(),['identity','kind']);
  world.host.tick(1000);const fresh=createWorld(world.character);assert.equal(fresh.clock.now(),0);assert.equal(fresh.entities.count(),0);
  assert.equal(fresh.character.name,'Aster');assert.equal(createWorld().character,null);
});
test('Solo characters: native form, saved list and removal confirmation tell the plain-data truth', async () => {
  assert.equal(pages.create.copy,CHARACTER_COPY.create);assert.equal(pages.continue.copy,CHARACTER_COPY.select);
  assert.match(CHARACTER_COPY.create,/browser only.*No gameplay or progress is saved/);
  assert.match(CHARACTER_COPY.empty,/No characters.*Create Character now saves a name/);
  assert.match(CHARACTER_COPY.remove,/cannot be undone/);
  const ui=await read('docs/play/character-ui.js')+await read('docs/play/creator-ui.js'),app=await read('docs/play/app.js');
  for(const fragment of ["el('form')","el('label'","el('input')","input.focus()","event.preventDefault()","store.create(draft.name,draft.race,draft.class,draft.appearance,draft.form)","store.select(record.id)","store.remove(record.id)","'Cancel'","'role', 'alert'","time.dateTime = record.createdAt"])assert.ok(ui.includes(fragment),fragment);
  assert.ok(app.includes("if (action === 'new-game') { if (world) menu('create'); return; }"));
  assert.ok(app.includes('restart(record)'));assert.ok(app.includes("import('../runtime/src/storage/default-canon.js')"));
  assert.doesNotMatch(ui,/innerHTML|localStorage/);
});
