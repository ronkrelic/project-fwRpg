/**
 * Fenced PUBLIC canon extension. Seed SQL's readonly SQL.js facade has no write
 * handle, so scenes live in canon/scenes.sqlite, never server/data private DBs.
 * Only editor_scene is writable here; no SQL/path/table capability escapes.
 * Public GETs pull current definitions; running worlds adopt on next load only.
 * @module server/scene-store
 */
import { DatabaseSync } from 'node:sqlite';
import { lstatSync,realpathSync } from 'node:fs';
import { dirname,resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { validateScene } from '../docs/admin/scene-model.js';
/** Fixed composition-owned path. Tests inject a temporary path, never HTTP input. */
export function openSceneStore(path=fileURLToPath(new URL('../canon/scenes.sqlite',import.meta.url))){
 if(path!==':memory:'){
  path=resolve(path);const dir=dirname(path),stat=lstatSync(path,{throwIfNoEntry:false});
  if(realpathSync(dir)!==dir||stat&&(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1))throw Error('Unsafe public canon path');
 }
 const db=new DatabaseSync(path);let closed=false;
 try{db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS editor_scene (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, definition TEXT NOT NULL CHECK(json_valid(definition))) STRICT;');}catch(e){db.close();throw e;}
 const ready=()=>{if(closed)throw Error('Scene store closed');};
 const row=id=>{ready();return db.prepare('SELECT * FROM editor_scene WHERE id=?').get(id);};
 const result=r=>r?{id:r.id,revision:r.revision,scene:validateScene(JSON.parse(r.definition))}:null;
 return Object.freeze({
  list(){ready();return db.prepare('SELECT * FROM editor_scene ORDER BY id').all().map(result);},
  get(id){return result(row(id));},
  /** Null id creates; revision comparison refuses silent multi-admin clobbers. */
  save({id=null,revision=0,scene}={}){
   ready();const data=JSON.stringify(validateScene(scene));
   if(!Number.isSafeInteger(revision)||revision<0)throw new TypeError('Invalid revision');
   if(id===null){id=randomUUID();db.prepare('INSERT INTO editor_scene VALUES (?,1,?)').run(id,data);}
   else{if(typeof id!=='string')throw new TypeError('Invalid scene id');const r=db.prepare('UPDATE editor_scene SET definition=?,revision=revision+1 WHERE id=? AND revision=?').run(data,id,revision);if(!r.changes)throw new RangeError('Scene changed or was deleted; reopen before saving');}
   return result(row(id));
  },
  remove(id,revision){ready();if(!Number.isSafeInteger(revision)||revision<1)throw new TypeError('Invalid revision');if(!db.prepare('DELETE FROM editor_scene WHERE id=? AND revision=?').run(id,revision).changes)throw new RangeError('Scene changed or was deleted; reopen before deleting');return {ok:true};},
  close(){if(!closed){closed=true;db.close();}}
 });
}
