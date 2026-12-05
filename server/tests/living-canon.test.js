/** Executable public living-canon proofs: mechanism, security, persistence and fences. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openLivingCanon} from '../../src/storage/living-canon.js';
import {canonFromRows} from '../../src/storage/canon.js';
import {genesisSources} from '../../src/storage/default-canon.js';
import {CANON_FILES} from '../../src/storage/canon-files.js';
import {openServer} from '../index.js';
import {openHttpServer} from '../http.js';
import {composition} from '../local-admin.js';
const origin='https://thefoundationsofgaming.github.io';
const scratch=t=>{const dir=mkdtempSync(join(tmpdir(),'living-canon-'));t.after(()=>rmSync(dir,{recursive:true,force:true}));return dir;};
const seeds=()=>CANON_FILES.flatMap(name=>['../../canon/','../../docs/runtime/canon/'].map(prefix=>readFileSync(new URL(prefix+name,import.meta.url))));
async function store(t){const path=join(scratch(t),'living.sqlite'),db=await openLivingCanon({path,sources:genesisSources});t.after(()=>db.close());return {db,path};}
async function fixture(t,{lifetime=43200000}={}){
 const prior={NODE_ENV:process.env.NODE_ENV,RPG_DEV_ADMIN:process.env.RPG_DEV_ADMIN};Object.assign(process.env,{NODE_ENV:'test',RPG_DEV_ADMIN:'1'});
 const filename='living-'+randomUUID()+'.sqlite',privatePath=new URL('../data/'+filename,import.meta.url),canonPath=join(scratch(t),'living.sqlite');
 const server=openServer(filename),clock={time:1000};
 const wire=await openHttpServer(server,{world:await composition(),terminal:{interactive:false},canonPath,scenePath:join(scratch(t),'scenes.sqlite'),allowedOrigins:[origin],now:()=>clock.time,sessionLifetimeMs:lifetime});
 t.after(async()=>{await wire.close();for(const [key,value]of Object.entries(prior)){if(value===undefined)delete process.env[key];else process.env[key]=value;}for(const suffix of ['','-wal','-shm'])rmSync(new URL(privatePath.href+suffix),{force:true});});
 const base='http://127.0.0.1:'+wire.address.port;
 async function api(path,method='GET',data,token,from=origin){const response=await fetch(base+path,{method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(from?{Origin:from}:{}),...(data!==undefined?{'Content-Type':'application/json'}:{})},body:data!==undefined?JSON.stringify(data):undefined});return {status:response.status,data:response.status===204?null:await response.json()};}
 const login=await api('/admin/login','POST',{username:'tAdmin',password:'admin'});assert.equal(login.status,200);
 return {api,token:login.data.token,canonPath,privatePath,clock,base,listener:wire.listener};
}
const endpoint='/admin/canon/definitions';
const fresh=(id='row')=>({kind:'fixture-new-kind',id,revision:0,data:{label:'Maker test',nested:[true,null,{value:2}]}});
test('living canon genesis: first run seeds exactly 29 rows and never changes either SQL tree',async t=>{
 const before=seeds(),{db}=await store(t);assert.equal(db.list().length,29);assert.ok(db.list().every(r=>r.genesis&&r.revision===1));assert.deepEqual(seeds(),before);
});
test('living canon genesis: subsequent open uses living DB without reading genesis again',async t=>{
 const {db,path}=await store(t),row=db.list()[0];db.save({...row,data:{...row.data,fixture:'persisted'}});db.close();
 const reopened=await openLivingCanon({path,sources:()=>{throw Error('Genesis must not be read');}});t.after(()=>reopened.close());assert.equal(reopened.get(row.kind,row.id).data.fixture,'persisted');assert.equal(reopened.get(row.kind,row.id).revision,2);
});
test('living canon identity: genesis can edit data but cannot delete or rename',async t=>{
 const {db}=await store(t),row=db.list()[0];assert.equal(db.save({...row,data:{value:5}}).revision,2);assert.throws(()=>db.remove(row.kind,row.id,2,true),TypeError);assert.throws(()=>db.save({...row,id:'renamed'}),RangeError);assert.ok(db.get(row.kind,row.id));
});
test('living canon CRUD: generic new kind, detached JSON, pinned updates and guarded deletes',async t=>{
 const {db}=await store(t),row=db.save(fresh());assert.equal(row.genesis,false);row.data.nested[2].value=99;assert.equal(db.get(row.kind,row.id).data.nested[2].value,2);
 const next=db.save({...row,data:{value:3}});assert.equal(next.revision,2);assert.throws(()=>db.save(row),RangeError);assert.throws(()=>db.remove(row.kind,row.id,1,true),RangeError);assert.throws(()=>db.remove(row.kind,row.id,2,false),TypeError);assert.deepEqual(db.remove(row.kind,row.id,2,true),{ok:true});assert.equal(db.get(row.kind,row.id),null);
});
test('living canon validation: invalid object, finite JSON, identity and revision fail closed',async t=>{
 const {db}=await store(t);for(const data of [null,[],3,'text',{value:Infinity}])assert.throws(()=>db.save({...fresh(),data}),TypeError);
 for(const revision of [undefined,-1,0.5,Infinity])assert.throws(()=>db.save({...fresh(),revision}),TypeError);
 for(const id of ['',String.fromCharCode(0),'x'.repeat(129)])assert.throws(()=>db.save({...fresh(),id}),TypeError);assert.equal(db.list().length,29);
});
test('living canon snapshot: frozen compatible reads adopt writes only on a fresh load',async t=>{
 const {db}=await store(t),row=db.save(fresh()),before=db.snapshot();t.after(()=>before.close());db.save({...row,data:{changed:true}});assert.equal(before.get(row.kind,row.id).changed,undefined);
 const after=db.snapshot();t.after(()=>after.close());assert.ok(after.get(row.kind,row.id).changed);assert.ok(Object.isFrozen(after));assert.ok(Object.isFrozen(after.get(row.kind,row.id)));assert.ok(Object.isFrozen(after.ids(row.kind)));assert.ok(after.kinds().includes(row.kind));assert.equal(after.run,undefined);
});
test('living canon fencing: public DB contains no private tables and rejects symlink targets',async t=>{
 const {db,path}=await store(t);db.close();const sql=new DatabaseSync(path);const tables=sql.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map(r=>r.name);sql.close();assert.deepEqual(tables,['canon_definition','canon_genesis']);
 const link=join(scratch(t),'link.sqlite');symlinkSync(path,link);await assert.rejects(()=>openLivingCanon({path:link,sources:genesisSources}),/Unsafe public canon path/);
});
test('living canon API: public list/kinds/kind/read expose only public detached definitions',async t=>{
 const {api}=await fixture(t),all=await api('/canon/definitions');assert.equal(all.status,200);assert.equal(all.data.rows.length,29);assert.ok(all.data.kinds.length>0);assert.ok(all.data.rows.every(r=>Object.keys(r).sort().join()==='data,genesis,id,kind,revision'));
 const row=all.data.rows[0],path='/canon/definitions/'+encodeURIComponent(row.kind);assert.equal((await api(path)).data.rows.every(r=>r.kind===row.kind),true);assert.deepEqual((await api(path+'/'+encodeURIComponent(row.id))).data,row);assert.equal((await api(path+'/absent')).status,404);
});
test('living canon API: admin CRUD, new kinds and revisions use 201/200/409',async t=>{
 const {api,token}=await fixture(t);let response=await api(endpoint,'POST',fresh(),token);assert.equal(response.status,201);let row=response.data;assert.equal((await api(endpoint,'POST',fresh(),token)).status,409);
 assert.equal((await api(endpoint+'/'+row.kind+'/'+row.id,'GET',undefined,token)).status,200);assert.ok((await api(endpoint,'GET',undefined,token)).data.kinds.includes(row.kind));
 response=await api(endpoint,'POST',{kind:row.kind,id:row.id,data:{edited:true},revision:1},token);assert.equal(response.status,200);assert.equal(response.data.revision,2);assert.equal((await api(endpoint,'POST',{...fresh(),revision:1},token)).status,409);
 const path=endpoint+'/'+row.kind+'/'+row.id;assert.equal((await api(path,'DELETE',{revision:2,confirm:false},token)).status,400);assert.equal((await api(path,'DELETE',{revision:1,confirm:true},token)).status,409);assert.equal((await api(path,'DELETE',{revision:2,confirm:true},token)).status,200);
});
test('living canon API: malformed JSON/envelopes and genesis deletion return 400',async t=>{
 const {api,token,base}=await fixture(t);for(const input of [{},{...fresh(),extra:true},{...fresh(),data:[]},{...fresh(),data:null},{...fresh(),revision:-1}])assert.equal((await api(endpoint,'POST',input,token)).status,400);
 const invalid=await fetch(base+endpoint,{method:'POST',headers:{Authorization:'Bearer '+token,Origin:origin,'Content-Type':'application/json'},body:'{broken'});assert.equal(invalid.status,400);
 const seed=(await api('/canon/definitions')).data.rows[0];assert.equal((await api(endpoint+'/'+seed.kind+'/'+seed.id,'DELETE',{revision:1,confirm:true},token)).status,400);
});
test('living canon API: anonymous, player and unlisted origin cannot mutate definitions',async t=>{
 const {api,token}=await fixture(t);assert.equal((await api(endpoint,'POST',fresh())).status,401);await api('/register','POST',{username:'canonplayer',password:'long-test-password'});const login=await api('/login','POST',{username:'canonplayer',password:'long-test-password'});
 for(const path of [endpoint,endpoint+'/fixture-new-kind/row']){assert.equal((await api(path,'POST',fresh(),login.data.token)).status,403);assert.equal((await api(path,'DELETE',{revision:1,confirm:true},login.data.token)).status,403);}
 assert.equal((await api(endpoint,'POST',fresh(),token,'https://untrusted.invalid')).status,403);assert.equal((await api('/canon/definitions')).data.rows.length,29);
});
test('living canon API: expired sessions cannot write and public reads stay available',async t=>{
 const {api,token,clock}=await fixture(t,{lifetime:50});clock.time+=51;assert.equal((await api(endpoint,'POST',fresh(),token)).status,401);assert.equal((await api('/canon/definitions')).status,200);
});
test('living canon round trip: API edit survives reopen and fresh public canon load, not old snapshot',async t=>{
 const {api,token,canonPath,privatePath}=await fixture(t),beforeSeeds=seeds(),beforePrivate=readFileSync(privatePath),row=(await api('/canon/definitions')).data.rows[0];
 const previous=canonFromRows([row]);t.after(()=>previous.close());const data={...row.data,makerProof:'persistent'};
 assert.equal((await api(endpoint,'POST',{kind:row.kind,id:row.id,revision:row.revision,data},token)).status,200);
 const publicRows=(await api('/canon/definitions')).data.rows,loaded=canonFromRows(publicRows);t.after(()=>loaded.close());assert.equal(loaded.get(row.kind,row.id).makerProof,'persistent');assert.equal(previous.get(row.kind,row.id).makerProof,undefined);
 const reopened=await openLivingCanon({path:canonPath,sources:()=>{throw Error('Must not reseed');}});t.after(()=>reopened.close());assert.equal(reopened.snapshot().get(row.kind,row.id).makerProof,'persistent');assert.deepEqual(seeds(),beforeSeeds);assert.deepEqual(readFileSync(privatePath),beforePrivate);
});
test('living canon API: origin preflight allows only existing credential and JSON headers',async t=>{
 const {base}=await fixture(t);const response=await fetch(base+endpoint,{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Headers':'authorization,content-type'}});assert.equal(response.status,204);assert.equal(response.headers.get('access-control-allow-origin'),origin);assert.equal(response.headers.get('access-control-allow-credentials'),null);
 const rejected=await fetch(base+endpoint,{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'PUT'}});assert.equal(rejected.status,403);
});

test('living canon API: session is rechecked after a streamed JSON body before mutation',async t=>{
 const {request}=await import('node:http');
 const {api,token,clock,base,listener}=await fixture(t,{lifetime:50});await api('/canon/definitions');
 const status=await new Promise((resolve,reject)=>{
  const req=request(base+endpoint,{method:'POST',headers:{Authorization:'Bearer '+token,Origin:origin,'Content-Type':'application/json'}},res=>{res.resume();res.on('end',()=>resolve(res.statusCode));});req.on('error',reject);
  listener.once('request',()=>setImmediate(()=>{clock.time+=51;req.end(JSON.stringify(fresh()).slice(1));}));req.write('{');
 });
 assert.equal(status,401);assert.equal((await api('/canon/definitions')).data.rows.length,29);
});
