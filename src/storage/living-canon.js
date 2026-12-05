/**
 * Node-only PUBLIC definition persistence. Immutable SQL is genesis only.
 * Fixed composition-owned path: never a URL/body/path capability from HTTP.
 * Reads are detached snapshots; writes compare revisions inside SQLite.
 * @module storage/living-canon
 */
import { loadCanon,canonData,canonFromRows } from './canon.js';
/** Bound identity bytes, not game vocabulary; existing identities cannot rename. */
function key(value){if(typeof value!=='string'||!value||value.length>128||/[\u0000-\u001f\u007f]/.test(value))throw new TypeError('Invalid canon identity');return value;}
function revision(value,min=0){if(!Number.isSafeInteger(value)||value<min)throw new TypeError('Invalid canon revision');}
/** Lazily read genesis only when the persistent initialization marker is absent. */
export async function openLivingCanon({path=new URL('../../canon/living.sqlite',import.meta.url),sources}={}){
 const {DatabaseSync}=await import('node:sqlite');
 const {lstatSync,realpathSync}=await import('node:fs');
 const {resolve,dirname}=await import('node:path');
 const {fileURLToPath}=await import('node:url');
 if(path!==':memory:'){
  path=resolve(path instanceof URL?fileURLToPath(path):path);
  const dir=dirname(path),stat=lstatSync(path,{throwIfNoEntry:false});
  if(realpathSync(dir)!==dir||stat&&(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1))throw Error('Unsafe public canon path');
 }
 const db=new DatabaseSync(path);let closed=false;
 try{
  db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS canon_genesis (singleton INTEGER PRIMARY KEY CHECK(singleton=1)) STRICT; CREATE TABLE IF NOT EXISTS canon_definition (kind TEXT NOT NULL,id TEXT NOT NULL,data TEXT NOT NULL CHECK(json_valid(data)),revision INTEGER NOT NULL CHECK(revision>0),genesis INTEGER NOT NULL CHECK(genesis IN (0,1)),PRIMARY KEY(kind,id)) STRICT;');
  if(!db.prepare('SELECT 1 FROM canon_genesis').get()){
   const seed=await loadCanon(typeof sources==='function'?await sources():sources);
   try{
    // Do asynchronous WASM/file work BEFORE acquiring the write transaction.
    const rows=seed.kinds().flatMap(kind=>seed.ids(kind).map(id=>({kind,id,data:seed.get(kind,id)})));
    db.exec('BEGIN IMMEDIATE');
    try{
     if(!db.prepare('SELECT 1 FROM canon_genesis').get()){
      const insert=db.prepare('INSERT INTO canon_definition VALUES (?,?,?,1,1)');
      for(const row of rows)insert.run(key(row.kind),key(row.id),JSON.stringify(canonData(row.data)));
      db.prepare('INSERT INTO canon_genesis VALUES (1)').run();
     }
     db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
   }finally{seed.close();}
  }
 }catch(error){db.close();throw error;}
 const ready=()=>{if(closed)throw Error('Canon store closed');};
 const result=row=>row?{kind:row.kind,id:row.id,data:canonData(JSON.parse(row.data)),revision:row.revision,genesis:row.genesis===1}:null;
 const get=(kind,id)=>{ready();return result(db.prepare('SELECT * FROM canon_definition WHERE kind=? AND id=?').get(key(kind),key(id)));};
 const list=(kind)=>{ready();if(kind!==undefined)key(kind);return (kind===undefined?db.prepare('SELECT * FROM canon_definition ORDER BY kind,id').all():db.prepare('SELECT * FROM canon_definition WHERE kind=? ORDER BY id').all(kind)).map(result);};
 return Object.freeze({
  get,list,kinds(){return [...new Set(list().map(row=>row.kind))];},snapshot(){return canonFromRows(list());},
  /** Revision zero creates, positive revision updates DATA only; no identity rename. */
  save({kind,id,data,revision:rev}={}){
   ready();key(kind);key(id);revision(rev);const text=JSON.stringify(canonData(data));
   if(rev===0){const changed=db.prepare('INSERT INTO canon_definition VALUES (?,?,?,1,0) ON CONFLICT(kind,id) DO NOTHING').run(kind,id,text).changes;if(!changed)throw new RangeError('Canon identity already exists');}
   else if(!db.prepare('UPDATE canon_definition SET data=?,revision=revision+1 WHERE kind=? AND id=? AND revision=?').run(text,kind,id,rev).changes)throw new RangeError('Canon changed or deleted');
   return get(kind,id);
  },
  /** Genesis identities survive forever. New identities require explicit confirmation. */
  remove(kind,id,rev,confirm){
   ready();key(kind);key(id);revision(rev,1);if(confirm!==true)throw new TypeError('Deletion confirmation required');
   if(get(kind,id)?.genesis)throw new TypeError('Genesis identities cannot be deleted');
   if(!db.prepare('DELETE FROM canon_definition WHERE kind=? AND id=? AND revision=? AND genesis=0').run(kind,id,rev).changes)throw new RangeError('Canon changed or deleted');
   return {ok:true};
  },
  close(){if(!closed){db.close();closed=true;}}
 });
}
