/**
 * Maker's desk: portable menu, draft rehearsal and theme state.
 * The server alone validates approval and writes SQL; this module owns only
 * portable draft and connection state. All choices come from snapshots.
 * Drafts live in memory and are discarded on logout/reload, never auto-applied.
 * @module admin-ui/model
 */
export const THEME_KEY = 'the-rpg-foundation:admin-theme:v1';
/** Screen definitions are navigation, never authored game choices. */
export const TABS = Object.freeze([
 ['desk','The maker’s desk','Start',null,'An overview of the local workshop and its boundaries.'],
 ['stats','Stat bases','Character birth','birth-stat','Preview labels and base values. Birth still adds base, race and class.'],
 ['races','Races & adjustments','Character birth','birth-race','Preview race labels and their additive stat tables. Adding or removing races is not wired yet.'],
 ['classes','Classes & adjustments','Character birth','birth-class','Preview class labels and their additive stat tables. Adding or removing classes is not wired yet.'],
 ['slots','Character slots','Character birth','character-slots','Preview the authored character cap. This does not delete existing characters.'],
 ['swatches','Curated swatches','Appearance','creator-palette','Preview the shared color shelf, in authored order.'],
 ['skin','Race skin palettes','Appearance','creator-skin','Preview each race’s skin shelf and its explicit suggested color.'],
 ['hair','Hair styles','Appearance','creator-hair','Preview hair labels and shape recipe IDs. New geometry recipes are not wired yet.'],
 ['look','Initial clothing colors','Appearance','creator-look','Inspect the authored initial hair and plain-clothing suggestions.'],
 ['review','Review drafts','Approval',null,'Compare old and proposed values before explicit local approval.'],
 ['accounts','Accounts & access','Operations',null,'The existing account view and founder-only account creation. These operations are real, not drafts.'],
 ['names','Name rules','Operations',null,'Name-rule editing is not wired yet. Existing validation remains authoritative.'],
 ['sessions','Sessions & origins','Operations',null,'Session lifetime, capacity and origin-allowlist editing are not wired yet.'],
 ['server','Server & storage','Operations',null,'Server settings and database operations are not wired yet. Public canon and private runtime data stay separate.'],
 ['abilities','Abilities','World canon','abilities','Inspect authored ability rows. Editing is not wired yet.'],
 ['factions','Factions','World canon','factions','Inspect ranks and standings. Editing is not wired yet.'],
 ['items','Items','World canon','items','Inspect item definitions. Editing is not wired yet.'],
 ['mounts','Mounts','World canon','mounts','Inspect mount definitions. Editing is not wired yet.'],
 ['npcs','NPCs','World canon','npcs','Inspect NPC definitions. Editing is not wired yet.'],
 ['pets','Pets','World canon','pets','Inspect pet definitions. Editing is not wired yet.'],
 ['skills','Skills','World canon','skills','Inspect skill definitions. Editing is not wired yet.'],
 ['talents','Talents','World canon','talents','Inspect talent policy. Editing is not wired yet.'],
 ['systems','Framework systems','Foundation',null,'The headless system inventory. System-policy controls are not wired yet.'],
 ['saves','World & saved state','Foundation',null,'Save inspection, migration and world controls are not wired yet. No live world is started by this workshop.'],
 ['presentation','First Light & sound','Foundation',null,'Client layout, rendering and audio controls are not wired yet. Background sound remains off.'],
 ['settings','Panel preferences','Foundation',null,'Light and dark themes work now. Only the theme preference is stored in this browser.']
].map(([id,title,group,kind,description])=>Object.freeze({id,title,group,kind,description})));
export const PREVIEW_KINDS = Object.freeze(['birth-stat','birth-race','birth-class','character-slots','creator-palette','creator-skin','creator-hair']);
const clone = value => JSON.parse(JSON.stringify(value));
const plain = v => v && typeof v === 'object' && !Array.isArray(v);
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
/** Leaf paths make old/new review explicit; arrays keep their authored order. */
export function leaves(value, path = []) {
 if (!value || typeof value !== 'object') return [{path,value}];
 return Object.entries(value).flatMap(([key,v])=>leaves(v,[...path,key]));
}
/** No omitted keys, resized lists, coerced numbers or invented defaults. */
export function validatePreview(before, after, kind) {
 const walk = (a,b) => {
  if(Array.isArray(a)) { if(!Array.isArray(b)||a.length!==b.length)throw Error('List entries cannot be added or removed in this preview.'); a.forEach((v,i)=>walk(v,b[i])); }
  else if(plain(a)) { if(!plain(b)||!same(Object.keys(a).sort(),Object.keys(b).sort()))throw Error('Every authored field must remain present.'); Object.keys(a).forEach(k=>walk(a[k],b[k])); }
  else if(typeof a==='number') { if(!Number.isSafeInteger(b))throw Error('Use a whole, safe integer.'); }
  else if(typeof a==='string') { if(typeof b!=='string'||!b.trim())throw Error('Text cannot be empty.'); if(/^#[0-9a-f]{6}$/i.test(a)&&!/^#[0-9a-f]{6}$/i.test(b))throw Error('Use a six-digit hex color.'); }
  else if(!same(a,b))throw Error('This field is read-only.');
 };
 walk(before,after);
 if(kind==='character-slots'&&(after.default<1||after.default>3))throw Error('Character slots must be between 1 and 3.');
 if(kind==='creator-palette'||kind==='creator-skin') {
  if(new Set(after.colors.map(c=>c.toLowerCase())).size!==after.colors.length)throw Error('Palette colors must be distinct.');
  if(kind==='creator-skin'&&!after.colors.some(c=>c.toLowerCase()===after.default.toLowerCase()))throw Error('The suggested skin color must be on this shelf.');
 }
}
/** A batch is a rehearsal, not an approval capability. Caller receives copies. */
export function createDraftBook() {
 const drafts = new Map();
 return Object.freeze({
  stage(row, value) {
   if(!PREVIEW_KINDS.includes(row.kind))throw Error('This area is not wired for draft previews.');
   validatePreview(row.data,value,row.kind);
   const key=JSON.stringify([row.kind,row.id]);
   if(same(row.data,value)){drafts.delete(key);return;}
   drafts.set(key,{...clone(row),proposed:clone(value)});
  },
  list:()=>clone([...drafts.values()]),
  clear:()=>drafts.clear()
 });
}
/** Manual tab activation: arrows move focus; Enter/Space activates natively. */
export function nextTab(index,key,count) {
 if(key==='Home')return 0;if(key==='End')return count-1;
 if(['ArrowDown','ArrowRight'].includes(key))return (index+1)%count;
 if(['ArrowUp','ArrowLeft'].includes(key))return (index+count-1)%count;
 return index;
}
/** DOM adapter is injected so the same theme switch executes in headless tests. */
export function createTheme(root, storage, button) {
 let theme='dark';try{if(storage?.getItem(THEME_KEY)==='light')theme='light';}catch{}
 const paint=()=>{root.dataset.theme=theme;button.textContent=theme==='dark'?'Switch to light theme':'Switch to dark theme';button.setAttribute('aria-label',button.textContent);};
 paint();
 return ()=>{theme=theme==='dark'?'light':'dark';try{storage?.setItem(THEME_KEY,theme);}catch{}paint();};
}

/** No credentials here: reuse the existing authenticated, no-store API closure. */
export function createApproval(client,changed=()=>{},now=Date.now) {
 let live=false,busy=false,checkedAt=0,reason='Approval requires a connected trusted server (local development).';
 const notify=()=>changed();
 const genuine=rows=>Array.isArray(rows)&&rows.length>0&&rows.every(r=>PREVIEW_KINDS.includes(r.kind)&&!same(r.data,r.proposed));
 const status=rows=>{const fresh=live&&now()-checkedAt<10000;return {enabled:fresh&&!busy&&genuine(rows),busy,live:fresh,reason:busy?'Approval in progress.':!fresh?(reason||'Trusted development server connection needs rechecking.'):!genuine(rows)?'No changed drafts to approve.':'Ready: writes local SQL and mirror only; never commits or pushes.'};};
 return Object.freeze({status,
  disconnect(){live=false;reason='Trusted development server disconnected. Reconnect before approval.';notify();},
  async check(){notify();try{const result=await client('/admin/canon');if(result.approval!==true)throw Error('The connected server has not enabled the guarded canon writer.');live=true;checkedAt=now();reason='';notify();return result;}catch(error){live=false;reason=error.message==='Request failed'?'Trusted development server unavailable or guard refused.':error.message;notify();throw error;}},
  async submit(rows){
   const state=status(rows);if(!state.enabled)throw Error(state.reason);
   const drafts=clone(rows);busy=true;notify();
   try {
    const current=await client('/admin/canon');if(current.approval!==true)throw Error('Trusted development server guard refused approval.');
    await client('/admin/canon/draft','POST',{drafts});
    return await client('/admin/canon/approve','POST',{drafts});
   }catch(error){live=false;reason=error.message;throw error;}
   finally{busy=false;notify();}
  }
 });
}
