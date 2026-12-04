/**
 * Real loopback HTTP proofs for Pages-to-local sign-in and dev-only canon reads.
 * The browser page remains a public visual shell, not an access boundary.
 * No approval/write route is added; snapshots must leave both SQL trees intact.
 * @module server/tests/canon-workshop
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,rmSync,mkdtempSync,mkdirSync,cpSync,writeFileSync,symlinkSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {workshopEnabled,workshopSnapshot,workshopPeer,validateDraft,approveDraft,writeCanonFiles} from '../canon-workshop.js';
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
async function fixture(t,dev=true,workshopRoot=undefined){const prior={NODE_ENV:process.env.NODE_ENV,RPG_DEV_ADMIN:process.env.RPG_DEV_ADMIN};process.env.NODE_ENV=dev?'development':'production';if(dev)process.env.RPG_DEV_ADMIN='1';else delete process.env.RPG_DEV_ADMIN;const filename='workshop-'+randomUUID()+'.sqlite';const server=openServer(filename);let wire;try{wire=await openHttpServer(server,{world:composition(),terminal:{interactive:false},allowedOrigins:[origin],workshopRoot});}catch(e){server.close();throw e;}t.after(async()=>{await wire.close();for(const [key,value] of Object.entries(prior)){if(value===undefined)delete process.env[key];else process.env[key]=value;}for(const suffix of ['','-wal','-shm'])rmSync(new URL('../data/'+filename+suffix,import.meta.url),{force:true});});const base='http://127.0.0.1:'+wire.address.port;return{base,async request(path,method='GET',data,token,from=origin){const response=await fetch(base+path,{method,headers:{...(from?{Origin:from}:{}),...(data?{'Content-Type':'application/json'}:{}),...(token?{Authorization:'Bearer '+token}:{})},body:data?JSON.stringify(data):undefined});return{status:response.status,headers:response.headers,data:await response.json()};}};}
test('workshop dev guard: double opt-in and local bind required in every mode',()=>{
 for(const env of [{},{NODE_ENV:'development'},{RPG_DEV_ADMIN:'1'},{NODE_ENV:'production',RPG_DEV_ADMIN:'1'}])assert.equal(workshopEnabled(env),false);
 for(const NODE_ENV of ['development','test']){assert.equal(workshopEnabled({NODE_ENV,RPG_DEV_ADMIN:'1'}),true);assert.equal(workshopEnabled({NODE_ENV,RPG_DEV_ADMIN:'1'},'0.0.0.0'),false);}
});
test('workshop snapshot: every real SQL row and mirror is read with no canon writes',async()=>{
 const before=readFileSync(new URL('../../canon/schema.sql',import.meta.url));const data=await workshopSnapshot();assert.ok(data.rows.some(r=>r.kind==='birth-stat'));assert.ok(data.rows.some(r=>r.kind==='creator-skin'));assert.equal(data.files.length,9);assert.ok(data.files.every(f=>f.mirrorMatches));assert.equal(data.systems.length,35); // UI replaces hotbar: still 35, no compatibility module.
assert.deepEqual(readFileSync(new URL('../../canon/schema.sql',import.meta.url)),before);assert.match(data.mode,/owner reviews and commits/);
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
test('workshop malformed approval: authenticated invalid requests never change SQL or mirror',async t=>{
 const f=await fixture(t),login=await f.request('/admin/login','POST',{username:'tAdmin',password:'admin'}),token=login.data.token;const paths=['../../canon/schema.sql','../../docs/runtime/canon/schema.sql'],before=paths.map(p=>readFileSync(new URL(p,import.meta.url)));for(const path of ['/admin/canon','/admin/canon/draft','/admin/canon/approve'])assert.equal((await f.request(path,'POST',{approved:true,value:99},token)).status,path==='/admin/canon'?404:400);paths.forEach((p,i)=>assert.deepEqual(readFileSync(new URL(p,import.meta.url)),before[i]));
});

/** Disposable full startup tree, never the checked-out canonical sources. */
function tree(t){
 const base=pathToFileURL(mkdtempSync(tmpdir()+'/rpg-wiring-')+'/');
 for(const path of ['canon','src','vendor/sqlite','docs/runtime/canon','docs/admin','server/sql']){mkdirSync(new URL(path+'/',base),{recursive:true});cpSync(new URL('../../'+path+'/',import.meta.url),new URL(path+'/',base),{recursive:true});}
 mkdirSync(new URL('docs/play/',base),{recursive:true});
 for(const path of ['package.json','server/package.json',...['index','http','canon-workshop','character-policy','characters','accounts','admin','dev-admin','ledger','sqlite-ledger'].map(n=>'server/'+n+'.js'),'docs/play/birth.js','docs/play/appearance.js'])cpSync(new URL('../../'+path,import.meta.url),new URL(path,base));
 t.after(()=>rmSync(base,{recursive:true,force:true}));return base;
}
async function draft(base,kind='birth-stat',edit=v=>{v.base+=2;}){const snap=await workshopSnapshot(base),row=snap.rows.find(r=>r.kind===kind),proposed=structuredClone(row.data);edit(proposed);return{drafts:[{...row,proposed}]};}
test('wiring validation: all seven dial kinds accept genuine safe changed drafts',async t=>{
 const base=tree(t);
 for(const [kind,edit] of [['birth-stat',v=>v.base++],['birth-race',v=>v.label+=' revised'],['birth-class',v=>v.label+=' revised'],['character-slots',v=>v.default=2],['creator-palette',v=>v.colors[0]='#123456'],['creator-skin',v=>v.colors[v.colors.findIndex(c=>c!==v.default)]='#123456'],['creator-hair',v=>v.shape=v.shape==='short'?'long':'short']])assert.ok((await validateDraft(await draft(base,kind,edit),base)).updates['schema.sql']);
});
test('wiring validation: malformed stale unknown duplicate and unsafe drafts fail closed',async t=>{
 const base=tree(t),good=await draft(base);
 const cases=[{}, {drafts:[]}, {...good,path:'../README.md'}, {drafts:[{...good.drafts[0],id:'../README.md'}]}, {drafts:[good.drafts[0],good.drafts[0]]}];
 const bad=(kind,edit)=>draft(base,kind,edit);
 cases.push(await bad('birth-stat',v=>v.base=1.5),await bad('birth-stat',v=>v.base=Number.MAX_SAFE_INTEGER),await bad('birth-stat',v=>delete v.label),await bad('birth-race',v=>v.adjustments={}),await bad('birth-class',v=>v.label=''),await bad('creator-palette',v=>v.colors[0]='red'),await bad('creator-skin',v=>v.default='#000000'),await bad('creator-hair',v=>v.shape='invented'),await bad('character-slots',v=>v.default=4),await bad('character-slots',v=>v.default=0));
 const stale=structuredClone(good);stale.drafts[0].data.base=-1;cases.push(stale);
 const unchanged=structuredClone(good);unchanged.drafts[0].proposed=unchanged.drafts[0].data;cases.push(unchanged);
 for(const value of cases)await assert.rejects(()=>validateDraft(value,base));
});
test('wiring approval: literal SQL and mirror bytes match and fresh server startup reads approved canon',async t=>{
 const base=tree(t),stats=await draft(base),slots=await draft(base,'character-slots',v=>v.default=2);stats.drafts.push(...slots.drafts);
 const result=await approveDraft(stats,base);assert.deepEqual(result.files,['canon/schema.sql','docs/runtime/canon/schema.sql']);
 const bytes=readFileSync(new URL('canon/schema.sql',base));assert.deepEqual(bytes,readFileSync(new URL('docs/runtime/canon/schema.sql',base)));
 const row=stats.drafts[0];assert.equal((await workshopSnapshot(base)).rows.find(r=>r.kind===row.kind&&r.id===row.id).data.base,row.proposed.base);
 const code="import {openServer} from './server/index.js';import {characterCap,publicCanon} from './server/character-policy.js';const s=openServer('startup-proof.sqlite');if(characterCap()!==2||publicCanon.get('birth-stat',"+JSON.stringify(row.id)+").base!=="+row.proposed.base+")throw Error('startup did not read approved SQL');s.close();console.log('approved canon loaded at server startup');";
 assert.match(execFileSync(process.execPath,['--input-type=module','-e',code],{cwd:base,encoding:'utf8'}),/approved canon loaded at server startup/);
 await assert.rejects(()=>approveDraft(stats,base),/Canon changed/);
});
test('wiring writer: paths symlinks and mismatched mirrors are refused before any write',async t=>{
 const base=tree(t),before=readFileSync(new URL('canon/schema.sql',base));
 for(const name of ['../README.md','/tmp/out.sql','docs/runtime/canon/schema.sql','schema.sql/../../README.md'])assert.throws(()=>writeCanonFiles(base,{[name]:'bad'}),/allowlisted/);
 writeFileSync(new URL('docs/runtime/canon/schema.sql',base),'mismatch');assert.throws(()=>writeCanonFiles(base,{'schema.sql':'bad'}),/mirror mismatch/);assert.deepEqual(readFileSync(new URL('canon/schema.sql',base)),before);
 rmSync(new URL('docs/runtime/canon/schema.sql',base));symlinkSync(new URL('canon/schema.sql',base),new URL('docs/runtime/canon/schema.sql',base));assert.throws(()=>writeCanonFiles(base,{'schema.sql':'bad'}),/Symlink/);assert.deepEqual(readFileSync(new URL('canon/schema.sql',base)),before);
});
test('wiring guard: all canon paths are 404 outside dev and loopback peers fail closed',async t=>{
 for(const ip of [undefined,'','192.168.1.1','::ffff:10.0.0.1'])assert.equal(workshopPeer(ip),false);
 for(const ip of ['127.0.0.1','::1','::ffff:127.0.0.1'])assert.equal(workshopPeer(ip),true);
 const f=await fixture(t,false);for(const path of ['/admin/canon','/admin/canon/draft','/admin/canon/approve'])for(const method of ['GET','POST'])assert.equal((await f.request(path,method,method==='POST'?{drafts:[]}:undefined)).status,404);
});
test('wiring HTTP: admin session required and validated approval writes only the temp tree',async t=>{
 const base=tree(t),f=await fixture(t,true,base),data=await draft(base),before=readFileSync(new URL('canon/schema.sql',base));
 for(const path of ['/admin/canon/draft','/admin/canon/approve'])assert.equal((await f.request(path,'POST',data)).status,401);
 const login=await f.request('/admin/login','POST',{username:'tAdmin',password:'admin'}),token=login.data.token;
 assert.equal((await f.request('/admin/canon/draft','POST',data,token)).data.valid,true);assert.deepEqual(readFileSync(new URL('canon/schema.sql',base)),before);
 const no=await f.request('/admin/canon/approve','POST',await draft(base,'creator-hair',v=>v.shape='not-a-recipe'),token);assert.equal(no.status,400);assert.match(no.data.error,/appearance/);
 assert.equal((await f.request('/register','POST',{username:'wiringplayer',password:'long-test-password'})).status,201);const player=await f.request('/login','POST',{username:'wiringplayer',password:'long-test-password'});assert.equal(player.status,200);
 assert.equal((await f.request('/admin/canon/approve','POST',data,player.data.token)).status,403);
 assert.equal((await f.request('/admin/canon/approve','POST',data,token,'https://untrusted.invalid')).status,403);
 const yes=await f.request('/admin/canon/approve','POST',data,token);assert.equal(yes.status,200);assert.deepEqual(yes.data.files,['canon/schema.sql','docs/runtime/canon/schema.sql']);
 assert.deepEqual(readFileSync(new URL('canon/schema.sql',base)),readFileSync(new URL('docs/runtime/canon/schema.sql',base)));
 await f.request('/admin/logout','POST',undefined,token);assert.equal((await f.request('/admin/canon/approve','POST',data,token)).status,401);
});

test('wiring SQL: apostrophes stay JSON data and concurrent stale approvals never overwrite',async t=>{
 const base=tree(t),value=await draft(base,'birth-stat',v=>v.label="Maker's literal label; -- not SQL");
 const results=await Promise.allSettled([approveDraft(value,base),approveDraft(value,base)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.match(results.find(r=>r.status==='rejected').reason.message,/Canon changed/);
 const row=(await workshopSnapshot(base)).rows.find(r=>r.kind===value.drafts[0].kind&&r.id===value.drafts[0].id);assert.equal(row.data.label,value.drafts[0].proposed.label);
 assert.deepEqual(readFileSync(new URL('canon/schema.sql',base)),readFileSync(new URL('docs/runtime/canon/schema.sql',base)));
});
