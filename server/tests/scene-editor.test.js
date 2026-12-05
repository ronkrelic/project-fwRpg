/** Real SQLite/HTTP proofs for fenced public canon and editor-to-player round trips. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync,rmSync,readFileSync,readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID,createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { openSceneStore } from '../scene-store.js';
import { openServer } from '../index.js';
import { openHttpServer } from '../http.js';
import { composition } from '../local-admin.js';
import { canon } from '../../src/storage/default-canon.js';
import { newScene,addEntity,validateScene } from '../../docs/admin/scene-model.js';
import { createSceneWorld } from '../../docs/admin/scene-world.js';
import { createCharacters } from '../../docs/play/characters.js';
function scratch(t){const dir=mkdtempSync(join(tmpdir(),'rpg-scene-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;}
function store(t){const path=join(scratch(t),'public.sqlite'),db=openSceneStore(path);t.after(()=>db.close());return {db,path};}
const seedBytes=()=>Object.fromEntries(readdirSync(new URL('../../canon/',import.meta.url)).filter(p=>p.endsWith('.sql')).map(p=>[p,createHash('sha256').update(readFileSync(new URL('../../canon/'+p,import.meta.url))).digest('hex')]));
async function wire(t){
 const prior={NODE_ENV:process.env.NODE_ENV,RPG_DEV_ADMIN:process.env.RPG_DEV_ADMIN};Object.assign(process.env,{NODE_ENV:'test',RPG_DEV_ADMIN:'1'});
 t.after(()=>{for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;});
 const filename='scene-test-'+randomUUID()+'.sqlite',server=openServer(filename),scenePath=join(scratch(t),'public.sqlite');
 const live=await openHttpServer(server,{world:await composition(),terminal:{interactive:false},scenePath,allowedOrigins:['https://thefoundationsofgaming.github.io']});
 t.after(async()=>{await live.close();for(const suffix of ['','-wal','-shm','-journal'])rmSync(new URL('../data/'+filename+suffix,import.meta.url),{force:true});});
 const api=async(path,method='GET',data,token,origin)=>{const r=await fetch('http://127.0.0.1:'+live.address.port+path,{method,headers:{...(data?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{}),...(origin?{Origin:origin}:{})},body:data?JSON.stringify(data):undefined});return {status:r.status,data:r.status===204?null:await r.json()};};
 const login=await api('/admin/login','POST',{username:'tAdmin',password:'admin'});assert.equal(login.status,200);return {api,token:login.data.token,scenePath,privatePath:new URL('../data/'+filename,import.meta.url)};
}
test('scene-store: CRUD creates detached records, renames and deletes by revision',t=>{
 const {db}=store(t),scene=newScene('First'),r=db.save({scene});assert.equal(r.revision,1);assert.equal(db.list().length,2);r.scene.name='Renamed';const next=db.save(r);assert.equal(next.revision,2);assert.equal(db.get(r.id).scene.name,'Renamed');next.scene.name='Not saved';assert.equal(db.get(r.id).scene.name,'Renamed');assert.deepEqual(db.remove(r.id,2),{ok:true});assert.equal(db.get(r.id),null);
});
test('scene-store: persistent public canon survives close and reopen',t=>{
 const {db,path}=store(t),r=db.save({scene:newScene()});db.close();const next=openSceneStore(path);t.after(()=>next.close());assert.deepEqual(next.get(r.id),r);
});
test('scene-store: stale revisions cannot overwrite or delete another admin save',t=>{
 const {db}=store(t),r=db.save({scene:newScene()});db.save(r);assert.throws(()=>db.save(r),RangeError);assert.throws(()=>db.remove(r.id,1),RangeError);assert.equal(db.get(r.id).revision,2);
});
test('scene-store: invalid envelopes and broken vocabulary never reach SQLite',t=>{
 const {db}=store(t),scene=newScene(),e=addEntity(scene,{x:0,z:0});e.appearance='missing';assert.throws(()=>db.save({scene}));assert.equal(db.list().length,1);assert.throws(()=>db.save({scene:{...newScene(),privateDb:'leak'}}));
});
test('scene-store: only fenced editor_scene table exists; seed bytes and private DB stay intact',t=>{
 const before=seedBytes(),dir=scratch(t),privatePath=join(dir,'private.sqlite'),privateDb=new DatabaseSync(privatePath);privateDb.exec("CREATE TABLE secret(value TEXT); INSERT INTO secret VALUES ('private sentinel')");privateDb.close();const privateBefore=readFileSync(privatePath);
 const path=join(dir,'public.sqlite'),db=openSceneStore(path),r=db.save({scene:newScene()});db.save(r);db.remove(r.id,2);db.close();const inspect=new DatabaseSync(path,{readOnly:true});assert.deepEqual(inspect.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name),['editor_scene','editor_appearance','editor_scene_genesis']);inspect.close();assert.deepEqual(seedBytes(),before);assert.deepEqual(readFileSync(privatePath),privateBefore);
});
test('scene-http: anonymous and player populations cannot use any admin CRUD route',async t=>{
 const f=await wire(t);for(const method of ['GET','POST','DELETE'])assert.equal((await f.api('/admin/scenes'+(method==='DELETE'?'/missing':''),method,method==='GET'?undefined:{id:null,revision:0,scene:newScene()})).status,401);
 await f.api('/register','POST',{username:'sceneplayer',password:'test-password-123'});const p=await f.api('/login','POST',{username:'sceneplayer',password:'test-password-123'});assert.equal(p.status,200);assert.equal((await f.api('/admin/scenes','POST',{id:null,revision:0,scene:newScene()},p.data.token)).status,403);
});
test('scene-http: admin create, public fresh read, rename, conflict and delete execute',async t=>{
 const f=await wire(t),made=await f.api('/admin/scenes','POST',{id:null,revision:0,scene:newScene('Before')},f.token);assert.equal(made.status,201);const r=made.data;assert.equal((await f.api('/canon/scenes')).data.scenes.length,2);r.scene.name='After';const saved=await f.api('/admin/scenes','POST',r,f.token);assert.equal(saved.status,200);assert.equal((await f.api('/canon/scenes/'+r.id)).data.scene.name,'After');assert.equal((await f.api('/admin/scenes','POST',r,f.token)).status,409);assert.equal((await f.api('/admin/scenes/'+r.id,'DELETE',{revision:2},f.token)).status,200);assert.equal((await f.api('/canon/scenes/'+r.id)).status,404);
});
test('scene-http: invalid data and unlisted browser origins are refused',async t=>{
 const f=await wire(t);assert.equal((await f.api('/admin/scenes','POST',{id:null,revision:0,scene:{name:'bad'}},f.token)).status,400);assert.equal((await f.api('/canon/scenes','GET',undefined,undefined,'https://untrusted.invalid')).status,403);assert.equal((await f.api('/canon/scenes','GET',undefined,undefined,'https://thefoundationsofgaming.github.io')).status,200);
});
test('scene-http: editor save to canon to playtest loads identical data and real pools',async t=>{
 const f=await wire(t),draft=newScene('Round trip'),entity=addEntity(draft,{x:0,z:2});entity.rotation.y=.6;entity.behavior='attack';draft.spawn={x:0,y:0,z:3};const result=await f.api('/admin/scenes','POST',{id:null,revision:0,scene:validateScene(draft)},f.token);assert.equal(result.status,201);const loaded=(await f.api('/canon/scenes/'+result.data.id)).data.scene;assert.deepEqual(loaded,draft);
 const values=new Map(),characters=createCharacters({canon,storage:{getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)},id:()=> 'round-trip-traveler',now:()=> '2026-12-04T00:00:00Z'}),traveler=characters.create('Round Trip','human','warrior',undefined,'female'),before=JSON.stringify([...values]);const world=createSceneWorld(loaded,traveler,canon);world.step(new Set());assert.equal(world.pools.read(world.player,'vital').current,17);assert.equal(world.snapshot().entities.find(e=>e.identity===world.authored.get(entity.id)).rotation.y,.6);assert.equal(JSON.stringify([...values]),before);
});
test('scene-http: public payload contains authored scene content, never private accounts or credentials',async t=>{
 const f=await wire(t),privateBefore=readFileSync(f.privatePath);await f.api('/admin/scenes','POST',{id:null,revision:0,scene:newScene()},f.token);const r=await f.api('/canon/scenes');assert.deepEqual(Object.keys(r.data),['scenes']);assert.deepEqual(Object.keys(r.data.scenes[0]).sort(),['id','revision','scene']);assert.doesNotMatch(JSON.stringify(r.data),/credential_|password|tadmin|token|characterId/);assert.deepEqual(readFileSync(f.privatePath),privateBefore);
});
