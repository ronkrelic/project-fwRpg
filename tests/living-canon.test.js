/** Generic browser/read-facade proofs independent of authored game contents. */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {canonFromRows} from '../src/storage/canon.js';
import {loadPublicCanon,genesisSources} from '../src/storage/default-canon.js';
const rows=[{kind:'new-vocabulary',id:'stable',data:{nested:{value:2}},revision:7,genesis:false}];
test('living canon facade: detached frozen generic identities and missing content',()=>{
 const input=structuredClone(rows),canon=canonFromRows(input);input[0].data.nested.value=99;
 assert.equal(canon.get('new-vocabulary','stable').nested.value,2);assert.deepEqual(canon.ids('new-vocabulary'),['stable']);assert.deepEqual(canon.kinds(),['new-vocabulary']);assert.equal(canon.has('new-vocabulary','missing'),false);assert.throws(()=>canon.get('new-vocabulary','missing'),/Missing canon content/);assert.ok(Object.isFrozen(canon.get('new-vocabulary','stable').nested));assert.equal(canon.save,undefined);canon.close();assert.throws(()=>canon.kinds(),/closed/);
});
test('living canon facade: malformed duplicate and nonfinite definitions fail closed',()=>{
 for(const input of [null,[...rows,...rows],[{kind:'',id:'x',data:{}}],[{kind:'k',id:'x',data:[]}],[{kind:'k',id:'x',data:{value:Infinity}}]])assert.throws(()=>canonFromRows(input),TypeError);
});
test('living canon browser: same-origin public snapshot is pulled with no credentials or cache',async()=>{
 let request;const canon=await loadPublicCanon({base:'https://maker.invalid/runtime/storage/default-canon.js',fetcher:async(url,options)=>{request={url:String(url),options};return {ok:true,json:async()=>({rows})};},sources:()=>{throw Error('Never read genesis after successful public read');}});
 assert.equal(request.url,'https://maker.invalid/canon/definitions');assert.equal(request.options.credentials,'omit');assert.equal(request.options.cache,'no-store');assert.equal(request.options.redirect,'error');assert.equal(canon.get(rows[0].kind,rows[0].id).nested.value,2);canon.close();
});
test('living canon browser: static 404 loads fresh genesis while explicit API errors never fall back',async()=>{
 const canon=await loadPublicCanon({base:'https://static.invalid/',fetcher:async()=>({ok:false,status:404}),sources:genesisSources});assert.equal(canon.kinds().flatMap(k=>canon.ids(k)).length,29);canon.close();
 let reads=0;for(const status of [400,401,403,404,500])await assert.rejects(()=>loadPublicCanon({origin:'http://127.0.0.1:8787',fetcher:async()=>({ok:false,status}),sources:()=>{reads++;return genesisSources();}}),/Public canon unavailable/);assert.equal(reads,0);
 await assert.rejects(()=>loadPublicCanon({base:'https://static.invalid/',fetcher:async()=>{throw Error('offline');}}),/offline/);
});
test('living canon browser: invalid API origins are refused before fetch',async()=>{
 for(const origin of ['https://maker.invalid/path','https://maker.invalid/','file:///tmp','https://user:secret@maker.invalid'])await assert.rejects(()=>loadPublicCanon({origin,fetcher:()=>{throw Error('Must not fetch');}}),TypeError);
});
test('living canon editor: 28th tab is generic, identity-locked and disposed on logout',async()=>{
 const ui=await readFile(new URL('../docs/admin/ui.js',import.meta.url),'utf8'),editor=await readFile(new URL('../docs/admin/canon-editor.js',import.meta.url),'utf8');
 for(const text of ["id:'canon',title:'Canon'",'mountCanonEditor(screen,api)','canonEditor?.dispose()'])assert.ok(ui.includes(text),text);
 for(const text of ['JSON.parse(json.value)','kind.disabled=id.disabled=!!row','current?.revision??0','confirm:true','row.genesis','dispose(){dead=true'])assert.ok(editor.includes(text),text);
 assert.ok(editor.includes("api('/admin/canon/definitions'"));assert.equal(editor.includes('innerHTML'),false);
});
