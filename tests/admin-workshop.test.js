/**
 * Executing visual-plan contracts: navigation, themes and memory-only previews.
 * These do not claim pixel layout or future SQL approval-writer coverage.
 * Existing tests remain unchanged and browser walks complement this pure seam.
 * @module tests/admin-workshop
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {TABS,PREVIEW_KINDS,THEME_KEY,createDraftBook,leaves,nextTab,createTheme} from '../docs/admin/model.js';
const read=p=>readFileSync(new URL('../'+p,import.meta.url),'utf8');
const ui=read('docs/admin/ui.js'),css=read('docs/admin/style.css'),html=read('docs/admin/index.html');
const has=(text,part)=>assert.ok(text.includes(part),part);
const rows=[...read('canon/schema.sql').matchAll(/\('([^']+)',\s*'([^']+)',\s*'((?:[^']|'')*)'\)/g)].map(m=>({kind:m[1],id:m[2],data:JSON.parse(m[3].replaceAll("''","'"))}));
test('workshop visual plan: all 26 unique areas are real selectable tab definitions',()=>{
 assert.equal(TABS.length,26);assert.equal(new Set(TABS.map(t=>t.id)).size,26);
 for(const id of ['desk','stats','races','classes','slots','swatches','skin','hair','look','review','accounts','names','sessions','server','abilities','factions','items','mounts','npcs','pets','skills','talents','systems','saves','presentation','settings'])assert.ok(TABS.some(t=>t.id===id));
 for(const part of ["setAttribute('role','tab')","setAttribute('role','tabpanel')",'aria-controls','aria-labelledby'])has(ui,part);
});
test('workshop keyboard: arrows wrap focus and Home End reach menu boundaries',()=>{
 assert.equal(nextTab(0,'ArrowUp',26),25);assert.equal(nextTab(25,'ArrowDown',26),0);assert.equal(nextTab(7,'Home',26),0);assert.equal(nextTab(7,'End',26),25);assert.equal(nextTab(7,'Enter',26),7);
 for(const part of ['tabs.get(target).focus()','b.tabIndex=on?0:-1','screens.get(id).focus()'])has(ui,part);
});
test('workshop themes: default dark switches to warm light and persists across remount',()=>{
 const store=new Map(),storage={getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},root={dataset:{}},button={setAttribute(k,v){this[k]=v;}};
 const toggle=createTheme(root,storage,button);assert.equal(root.dataset.theme,'dark');has(button.textContent,'Switch to light');toggle();assert.equal(root.dataset.theme,'light');assert.equal(store.get(THEME_KEY),'light');has(button.textContent,'Switch to dark');
 createTheme(root,storage,button);assert.equal(root.dataset.theme,'light');toggle();assert.equal(root.dataset.theme,'dark');
 for(const part of ['data-theme=light','--page:#f4efe4','--page:#111315'])has(css,part);
});
test('workshop themes: unavailable browser storage never blocks theme changes',()=>{
 const root={dataset:{}},button={setAttribute(){}};const toggle=createTheme(root,{getItem(){throw Error();},setItem(){throw Error();}},button);toggle();assert.equal(root.dataset.theme,'light');
});
test('workshop accessibility: visible focus, small screens and reduced motion in both themes',()=>{
 for(const part of ['focus-visible','outline:3px solid var(--focus)','prefers-reduced-motion:reduce','@media(max-width:560px)'])has(css,part);has(ui,'event.preventDefault()');has(html,'aria-live="polite"');
});
test('workshop honest doors: no approval capability, SQL writer or mutation transport',()=>{
 for(const part of ['Approve & write canon — not wired yet','approve.disabled=true','No canon or mirror bytes can change','LIVE ACCOUNT OPERATIONS','Not wired yet',"api('/admin/canon')"])has(ui,part);
 for(const part of ["'POST'",'writeFile','innerHTML','fetch('])assert.equal(ui.includes(part),false,part);
});
test('workshop login: existing session closure opens surface and logout clears previews',()=>{
 for(const part of ['globalThis.canonWorkshop?.open(api)','globalThis.canonWorkshop?.clear()',"credentials: 'omit'","redirect: 'error'"])has(html,part);has(ui,"document.body.classList.add('logged-in')");has(ui,'book.clear()');
});
test('workshop canon-driven: unknown authored IDs and labels need no client choices',()=>{
 const book=createDraftBook(),row={kind:'birth-stat',id:'new-maker-stat',data:{label:'Maker authored stat',base:5}};book.stage(row,{label:'A different authored label',base:7});assert.equal(book.list()[0].id,'new-maker-stat');assert.equal(book.list()[0].proposed.base,7);
 has(ui,'snapshot?.rows');has(ui,'for(const row of rows)');assert.doesNotMatch(ui,/\b(?:strength|intelligence|wisdom|endurance|agility|vitality|human|orc|elf|dwarf|warrior|hunter|rogue|mage)\b/);
});
for(const kind of PREVIEW_KINDS)test('workshop draft preview: '+kind+' compares real canon without mutating it',()=>{
 const row=rows.find(r=>r.kind===kind),original=JSON.stringify(row),value=JSON.parse(JSON.stringify(row.data));
 // Change a supported leaf, preserving all authored keys and list entries.
 if(kind==='birth-stat')value.base++;
 else if(kind==='birth-race'||kind==='birth-class')value.adjustments[Object.keys(value.adjustments)[0]]++;
 else if(kind==='character-slots')value.default++;
 else if(kind==='creator-palette')value.colors[0]='#123456';
 else if(kind==='creator-skin'){const i=value.colors.findIndex(c=>c!==value.default);value.colors[i]='#123456';}
 else value.label+=' draft';
 const book=createDraftBook();book.stage(row,value);assert.equal(JSON.stringify(row),original);assert.deepEqual(book.list()[0].proposed,value);assert.deepEqual(book.list()[0].data,row.data);
 const detached=book.list();detached[0].id='not the real ID';assert.equal(book.list()[0].id,row.id);book.clear();assert.deepEqual(book.list(),[]);
});
test('workshop drafts: removed entries, malformed numbers and colors fail closed',()=>{
 const book=createDraftBook();for(const [kind,change] of [['birth-stat',v=>{delete v.base;}],['birth-stat',v=>{v.base='12';}],['character-slots',v=>{v.default=0;}],['creator-palette',v=>{v.colors.pop();}],['creator-skin',v=>{v.default='#000000';}],['creator-palette',v=>{v.colors[0]='red';}]]){
 const row=rows.find(r=>r.kind===kind),value=JSON.parse(JSON.stringify(row.data));change(value);assert.throws(()=>book.stage(row,value));assert.deepEqual(book.list(),[]);
 }
});
test('workshop review: exact leaf old/new and stable row identity remain available',()=>{
 const row=rows.find(r=>r.kind==='birth-stat'),value={...row.data,base:row.data.base+1},book=createDraftBook();book.stage(row,value);const draft=book.list()[0];assert.deepEqual(leaves(draft.data).find(l=>l.path[0]==='base'),{path:['base'],value:row.data.base});assert.equal(draft.kind,row.kind);assert.equal(draft.id,row.id);book.stage(row,row.data);assert.deepEqual(book.list(),[]);
});

test('workshop visual polish: grouped native mobile navigation and readable authored fields',()=>{
 has(ui,'Choose control area');has(ui,"el('optgroup')");has(ui,'areaSelect.value=id');has(ui,"el('dl',undefined,'read-grid')");has(ui,'Session & connection details');has(css,'.area-picker{display:block');has(css,'.workshop-nav{display:none}');
});

test('workshop theme integration: legacy account cards share light and dark surface tokens',()=>{
 has(css,'--bg:var(--page);--panel:var(--surface)');has(css,'.dial{margin:0}');has(css,'scroll-margin-top:100px');has(ui,"form.classList.add('adjustment-grid')");has(ui,"shelf.classList.add('compact-shelf')");
});


test('admin sign-in revision: compact centered frame keeps one quiet local-only line',()=>{
 const frame=html.slice(html.indexOf('<section id="sign-in-frame"'),html.indexOf('<div id="panel"'));
 has(frame,'Sign in to a trusted server to continue.');assert.ok(frame.indexOf('id="notice"')<frame.indexOf('<form id="login"'));
 for(const text of ['Admin sign in','Server API origin','Admin username','Password','Local development access only.'])has(frame,text);
 for(const removed of ['public static content','HTTPS reverse proxy','The Bearer token','workshop-intro','Exact origin only'])assert.equal(html.includes(removed),false,removed);
 has(css,'width:min(420px,100%)');has(css,'align-items:center;justify-content:center');has(css,'.logged-in #sign-in-frame{display:contents}');has(css,':not(#sign-in-frame)');
});
test('admin surface rebrand: full Foundation name replaces legacy visible branding',()=>{
 for(const source of [html,ui,css,read('docs/admin/model.js')])assert.doesNotMatch(source,/fwrpg|fw<span>Rpg/i);
 has(html,'<title>Admin panel | The RPG Foundation</title>');has(html,'class="brand" href="../">The RPG Foundation</a>');has(ui,'The RPG Foundation / BEHIND THE WORLD');
});
