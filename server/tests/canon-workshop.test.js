/**
 * Real loopback HTTP proofs for Pages-to-local sign-in and dev-only canon reads.
 * The browser page remains a public visual shell, not an access boundary.
 * No approval/write route is added; snapshots must leave both SQL trees intact.
 * @module server/tests/canon-workshop
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,rmSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {workshopEnabled,workshopSnapshot} from '../canon-workshop.js';
import {openServer} from '../index.js';
import {openHttpServer} from '../http.js';
import {EventBus} from '../../src/core/events.js';
import {ManualClock} from '../../src/core/clock.js';
import {EntityRegistry} from '../../src/systems/entities.js';
import {SaveGame} from '../../src/systems/savegame.js';
const origin='https://ronkrelic.github.io';
/** Deliberately non-playable composition; tests exercise only the real admin wire. */
function composition(){const events=new EventBus(),clock=new ManualClock();let entities;const manifest=()=>({saveOrder:['entities'],restoreOrder:['entities'],entries:[{key:'entities',snapshot:()=>entities.snapshot(),restore:(state,context)=>EntityRegistry.restore(state,{events:context.events})}]});const options=()=>({events,clock,entities,savegame:new SaveGame({events,manifest:manifest()}),validateWish:()=>false,applyWish:()=>{},snapshotRecords:()=>[],view:()=>false});return{savegame:new SaveGame({events,manifest:manifest()}),services:{},fresh(){entities=new EntityRegistry({events});return options();},compose(restored){entities=restored.entities;return options();},entityForCharacter(){throw Error('No world');}};}
/** Each test restores process configuration and deletes only its own private DB. */
async function fixture(t,dev=true){const prior={NODE_ENV:process.env.NODE_ENV,RPG_DEV_ADMIN:process.env.RPG_DEV_ADMIN};process.env.NODE_ENV=dev?'development':'production';if(dev)process.env.RPG_DEV_ADMIN='1';else delete process.env.RPG_DEV_ADMIN;const filename='workshop-'+randomUUID()+'.sqlite';const server=openServer(filename);let wire;try{wire=await openHttpServer(server,{world:composition(),terminal:{interactive:false},allowedOrigins:[origin]});}catch(e){server.close();throw e;}t.after(async()=>{await wire.close();for(const [key,value] of Object.entries(prior)){if(value===undefined)delete process.env[key];else process.env[key]=value;}for(const suffix of ['','-wal','-shm'])rmSync(new URL('../data/'+filename+suffix,import.meta.url),{force:true});});const base='http://127.0.0.1:'+wire.address.port;return{base,async request(path,method='GET',data,token,from=origin){const response=await fetch(base+path,{method,headers:{...(from?{Origin:from}:{}),...(data?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},body:data?JSON.stringify(data):undefined});return{status:response.status,headers:response.headers,data:await response.json()};}};}
test('workshop dev guard: double opt-in and local bind required in every mode',()=>{
 for(const env of [{},{NODE_ENV:'development'},{RPG_DEV_ADMIN:'1'},{NODE_ENV:'production',RPG_DEV_ADMIN:'1'}])assert.equal(workshopEnabled(env),false);
 for(const NODE_ENV of ['development','test']){assert.equal(workshopEnabled({NODE_ENV,RPG_DEV_ADMIN:'1'}),true);assert.equal(workshopEnabled({NODE_ENV,RPG_DEV_ADMIN:'1'},'0.0.0.0'),false);}
});
test('workshop snapshot: every real SQL row and mirror is read with no canon writes',async()=>{
 const before=readFileSync(new URL('../../canon/schema.sql',import.meta.url));const data=await workshopSnapshot();assert.ok(data.rows.some(r=>r.kind==='birth-stat'));assert.ok(data.rows.some(r=>r.kind==='creator-skin'));assert.equal(data.files.length,9);assert.ok(data.files.every(f=>f.mirrorMatches));assert.equal(data.systems.length,33);assert.deepEqual(readFileSync(new URL('../../canon/schema.sql',import.meta.url)),before);assert.match(data.mode,/SQL writing not wired yet/);
});
test('workshop production refusal: public shell grants no canon API or approval route',async t=>{
 const f=await fixture(t,false);for(const method of ['GET','POST'])assert.equal((await f.request('/admin/canon',method,method==='POST'?{}:undefined)).status,404);
});
test('workshop Pages flow: tAdmin signs in, same session reads actual canon with CORS',async t=>{
 const f=await fixture(t);const preflight=await fetch(f.base+'/admin/canon',{method:'OPTIONS',headers:{Origin:origin,'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'authorization'}});assert.equal(preflight.status,204);assert.equal(preflight.headers.get('access-control-allow-origin'),origin);
 const login=await f.request('/admin/login','POST',{username:'tAdmin',password:'admin'});assert.equal(login.status,200);assert.equal(login.data.kind,'admin');const token=login.data.token;
 assert.equal((await f.request('/admin/session','GET',undefined,token)).data.account.username,'tadmin');const result=await f.request('/admin/canon','GET',undefined,token);assert.equal(result.status,200);assert.equal(result.headers.get('access-control-allow-origin'),origin);assert.equal(result.headers.get('access-control-allow-credentials'),null);assert.ok(result.data.rows.some(r=>r.kind==='creator-palette'&&r.data.colors.length===24));assert.equal(result.data.policy.sessionLifetimeMs,43200000);
 await f.request('/admin/logout','POST',undefined,token);assert.equal((await f.request('/admin/canon','GET',undefined,token)).status,401);
});
test('workshop access: anonymous player and unlisted origins cannot read canon editor data',async t=>{
 const f=await fixture(t);assert.equal((await f.request('/admin/canon')).status,401);await f.request('/register','POST',{username:'reader',password:'long-test-password'});const player=await f.request('/login','POST',{username:'reader',password:'long-test-password'});assert.equal((await f.request('/admin/canon','GET',undefined,player.data.token)).status,403);assert.equal((await f.request('/admin/canon','GET',undefined,undefined,'https://untrusted.invalid')).status,403);
});
test('workshop no writer: authenticated draft approval requests never change SQL or mirror',async t=>{
 const f=await fixture(t),login=await f.request('/admin/login','POST',{username:'tAdmin',password:'admin'}),token=login.data.token;const paths=['../../canon/schema.sql','../../docs/runtime/canon/schema.sql'],before=paths.map(p=>readFileSync(new URL(p,import.meta.url)));for(const path of ['/admin/canon','/admin/canon/draft','/admin/canon/approve'])assert.equal((await f.request(path,'POST',{approved:true,value:99},token)).status,404);paths.forEach((p,i)=>assert.deepEqual(readFileSync(new URL(p,import.meta.url)),before[i]));
});
