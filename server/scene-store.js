/**
 * Fenced PUBLIC canon extension. Seed SQL's readonly SQL.js facade has no write
 * handle, so scenes live in canon/scenes.sqlite, never server/data private DBs.
 * Only editor_scene, editor_appearance and the genesis receipt are writable here; no SQL/path/table capability escapes.
 * Public GETs pull current definitions; running worlds adopt on next load only.
 * @module server/scene-store
 */
import { FIRST_LEVEL, FIRST_LEVEL_ID } from '../docs/admin/first-level.js';
import { DatabaseSync } from 'node:sqlite';
import { lstatSync,realpathSync } from 'node:fs';
import { dirname,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { validateRecipe } from '../docs/admin/appearance-model.js';
import { validateScene } from '../docs/admin/scene-model.js';
/** Fixed composition-owned path. Tests inject a temporary path, never HTTP input. */
export function openSceneStore(path=fileURLToPath(new URL('../canon/scenes.sqlite',import.meta.url))){
 if(path!==':memory:'){
  path=resolve(path);const dir=dirname(path),stat=lstatSync(path,{throwIfNoEntry:false});
  if(realpathSync(dir)!==dir||stat&&(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1))throw Error('Unsafe public canon path');
 }
 const db=new DatabaseSync(path);let closed=false;
 try{db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS editor_scene (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, definition TEXT NOT NULL CHECK(json_valid(definition))) STRICT; CREATE TABLE IF NOT EXISTS editor_appearance (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, name TEXT NOT NULL, recipe TEXT NOT NULL CHECK(json_valid(recipe))) STRICT;');}catch(e){db.close();throw e;}
 // One durable genesis receipt records consideration, including a pre-existing row.
 // The transaction prevents a crash or concurrent startup from resurrecting deletion.
 try{
  db.exec('BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS editor_scene_genesis (id TEXT PRIMARY KEY) STRICT;');
  if(!db.prepare('SELECT id FROM editor_scene_genesis WHERE id=?').get(FIRST_LEVEL_ID)){
   db.prepare('INSERT OR IGNORE INTO editor_scene VALUES (?,1,?)').run(FIRST_LEVEL_ID,JSON.stringify(validateScene(FIRST_LEVEL)));
   db.prepare('INSERT INTO editor_scene_genesis VALUES (?)').run(FIRST_LEVEL_ID);
  }
  db.exec('COMMIT');
 }catch(e){db.exec('ROLLBACK');db.close();throw e;}
 const ready=()=>{if(closed)throw Error('Scene store closed');};
 const row=id=>{ready();return db.prepare('SELECT * FROM editor_scene WHERE id=?').get(id);};
 const result=r=>r?{id:r.id,revision:r.revision,scene:validateScene(JSON.parse(r.definition))}:null;
 const appearanceRow=id=>{ready();return db.prepare('SELECT * FROM editor_appearance WHERE id=?').get(id);};
 const appearanceResult=r=>r?{id:r.id,revision:r.revision,name:r.name,recipe:validateRecipe(JSON.parse(r.recipe))}:null;
 return Object.freeze({
  appearances(){ready();return db.prepare('SELECT * FROM editor_appearance ORDER BY name,id').all().map(appearanceResult);},
  appearance(id){return appearanceResult(appearanceRow(id));},
  /** Names and recipe revisions form one atomic record; no dynamic SQL capability. */
  saveAppearance({id=null,revision=0,name,recipe}={}){
   ready();if(typeof name!=='string'||!name.trim()||name.length>100||!Number.isSafeInteger(revision)||revision<0)throw new TypeError('Invalid appearance record');
   const text=JSON.stringify(validateRecipe(recipe));
   if(id===null){if(revision!==0)throw new TypeError('New revision must be zero');id=randomUUID();db.prepare('INSERT INTO editor_appearance VALUES (?,1,?,?)').run(id,name.trim(),text);}
   else{if(typeof id!=='string')throw new TypeError('Invalid appearance id');if(!db.prepare('UPDATE editor_appearance SET name=?,recipe=?,revision=revision+1 WHERE id=? AND revision=?').run(name.trim(),text,id,revision).changes)throw new RangeError('Appearance changed or deleted');}
   return appearanceResult(appearanceRow(id));
  },
  removeAppearance(id,revision){ready();if(typeof id!=='string'||!Number.isSafeInteger(revision)||revision<1)throw new TypeError('Invalid appearance revision');if(!db.prepare('DELETE FROM editor_appearance WHERE id=? AND revision=?').run(id,revision).changes)throw new RangeError('Appearance changed or deleted');return {ok:true};},
  list(){ready();return db.prepare('SELECT * FROM editor_scene ORDER BY id').all().map(result);},
  get(id){return result(row(id));},
  /** Null id creates; revision comparison refuses silent multi-admin clobbers. */
  save({id=null,revision=0,scene}={}){
   ready();const valid=validateScene(scene),prior=id===null?null:result(row(id));
   // New references must match a current library revision. Existing pins survive
   // library updates/deletion, but cannot be relabeled around a different recipe.
   for(const [slot,ref] of Object.entries(valid.libraryRefs??{})){
    const same=JSON.stringify(prior?.scene.libraryRefs?.[slot])===JSON.stringify(ref)&&JSON.stringify(prior?.scene.recipes[slot])===JSON.stringify(valid.recipes[slot]);
    if(!same){const r=appearanceResult(appearanceRow(ref.id));if(!r||r.revision!==ref.revision)throw new RangeError('Appearance changed or deleted');if(JSON.stringify(r.recipe)!==JSON.stringify(validateRecipe(valid.recipes[slot])))throw new TypeError('Appearance snapshot differs from library');}
   }
   const data=JSON.stringify(valid);
   if(!Number.isSafeInteger(revision)||revision<0)throw new TypeError('Invalid revision');
   if(id===null){id=randomUUID();db.prepare('INSERT INTO editor_scene VALUES (?,1,?)').run(id,data);}
   else{if(typeof id!=='string')throw new TypeError('Invalid scene id');const r=db.prepare('UPDATE editor_scene SET definition=?,revision=revision+1 WHERE id=? AND revision=?').run(data,id,revision);if(!r.changes)throw new RangeError('Scene changed or was deleted; reopen before saving');}
   return result(row(id));
  },
  remove(id,revision){ready();if(!Number.isSafeInteger(revision)||revision<1)throw new TypeError('Invalid revision');if(!db.prepare('DELETE FROM editor_scene WHERE id=? AND revision=?').run(id,revision).changes)throw new RangeError('Scene changed or was deleted; reopen before deleting');return {ok:true};},
  close(){if(!closed){closed=true;db.close();}}
 });
}
