/**
 * Universal dressing panel. DOM lives only in the admin adapter; edits are
 * detached plain recipes. The parent owns renderer, camera and scene assignment.
 * @module admin/appearance-editor
 */
import { GEOMETRIES,validateRecipe,editPiece } from './appearance-model.js';
const el=(tag,text)=>{const n=document.createElement(tag);if(text!==undefined)n.textContent=text;return n;};
/** One transient panel per opening. Late HTTP responses cannot revive a logout. */
export function mountAppearanceEditor(root,api,{recipe={pieces:[]},preview,assign,close}){
 let draft=validateRecipe(recipe),record=null,dirty=false,busy=false,dead=false,selected=draft.pieces[0]?.id??null;
 const panel=el('fieldset'),status=el('p'),tools=el('div'),fields=el('div'),shelf=el('select'),title=el('input');
 panel.append(el('legend','Appearance dressing room'),status,tools,fields);tools.className='workshop-bar';fields.className='dial-grid';status.setAttribute('aria-live','polite');title.maxLength=100;title.value='Untitled appearance';
 const say=text=>{if(!dead)status.textContent=text;};
 const label=(text,n)=>{const l=el('label',text);l.append(n);return l;};
 const option=(s,v,text)=>{const o=el('option',text);o.value=v;s.append(o);};
 const guard=()=>{if(dead||busy)throw Error('Wait for the current appearance request.');};
 const leave=()=>!dirty||globalThis.confirm('Discard unsaved appearance edits?');
 const button=(text,fn,parent=tools)=>{const b=el('button',text);b.type='button';b.onclick=async()=>{try{guard();await fn();}catch(e){say(e.message);}};parent.append(b);return b;};
 async function work(fn){guard();busy=true;try{await fn();}finally{busy=false;}}
 async function reload(){const r=await api('/canon/appearances');if(dead)return;shelf.replaceChildren();option(shelf,'','Choose a library appearance');for(const a of r.appearances)option(shelf,a.id,a.name+' · revision '+a.revision);if(record)shelf.value=record.id;}
 function change(fn){guard();draft=fn();dirty=true;preview(draft);draw();}
 function update(patch){change(()=>editPiece(draft,'update',{id:selected,patch}));}
 function draw(){
  if(dead)return;fields.replaceChildren();const pieces=el('select');pieces.size=Math.min(8,Math.max(2,draft.pieces.length));for(const p of draft.pieces)option(pieces,p.id,p.id+' · '+p.geometry);pieces.value=selected??'';pieces.onchange=()=>{selected=pieces.value;draw();};fields.append(label('Pieces (ordered)',pieces));
  const add=el('select');for(const v of GEOMETRIES)option(add,v,v);fields.append(label('New primitive',add));
  button('Add piece',()=>change(()=>{const r=editPiece(draft,'add',{geometry:add.value});selected=r.pieces.at(-1).id;return r;}),fields);
  const p=draft.pieces.find(p=>p.id===selected);if(!p)return;
  const box=el('fieldset');box.append(el('legend','Piece '+p.id));fields.append(box);
  const input=(text,value,fn,type='text')=>{const n=el('input');n.type=type;n.value=value;if(type==='number')n.step='.05';n.onchange=()=>{try{guard();fn(n.value);}catch(e){say(e.message);draw();}};box.append(label(text,n));return n;};
  const kind=el('select');for(const v of GEOMETRIES)option(kind,v,v);kind.value=p.geometry;kind.onchange=()=>{try{update({geometry:kind.value});}catch(e){say(e.message);draw();}};box.append(label('Geometry',kind));
  input('Arguments (JSON array; numbers and true/false)',JSON.stringify(p.args),v=>update({args:JSON.parse(v)}));
  for(const field of ['position','rotation','scale'])for(let i=0;i<3;i++)input(field+' '+['x','y','z'][i]+(field==='rotation'?' (radians)':''),p[field][i],v=>{const vector=[...p[field]];vector[i]=Number(v);update({[field]:vector});},'number');
  input('Color',p.color,v=>update({color:v}),'color');input('Hex color',p.color,v=>update({color:v}));
  const palette=el('div');for(const color of new Set(draft.pieces.map(p=>p.color)))button(color,()=>update({color}),palette);box.append(palette);
  button('Remove piece',()=>change(()=>{const r=editPiece(draft,'remove',{id:selected});selected=r.pieces[0]?.id??null;return r;}),box);
  const i=draft.pieces.findIndex(p=>p.id===selected);for(const [text,to] of [['Move piece up',i-1],['Move piece down',i+1]]){const b=button(text,()=>change(()=>editPiece(draft,'move',{id:selected,to})),box);b.disabled=to<0||to>=draft.pieces.length;}
 }
 title.onchange=()=>{dirty=true;};tools.append(label('Library',shelf),label('Appearance name',title));
 button('Reload appearance library',()=>work(reload));
 button('New empty appearance',()=>{if(!leave())return;record=null;draft={pieces:[]};selected=null;dirty=true;title.value='Untitled appearance';preview(draft);draw();});
 button('Open library appearance',()=>work(async()=>{if(!shelf.value||!leave())return;const r=await api('/canon/appearances/'+encodeURIComponent(shelf.value));if(dead)return;record=r;draft=validateRecipe(r.recipe);selected=draft.pieces[0]?.id??null;title.value=r.name;dirty=false;preview(draft);draw();say('Opened revision '+r.revision+'. Save updates this reusable library record.');}));
 button('Edit as new copy',()=>{record=null;dirty=true;title.value=title.value+' copy';say('Detached copy. Save creates a new library record.');});
 button('Save appearance / rename',()=>work(async()=>{const r=await api('/admin/appearances','POST',{id:record?.id??null,revision:record?.revision??0,name:title.value,recipe:validateRecipe(draft)});if(dead)return;record=r;draft=validateRecipe(r.recipe);dirty=false;await reload();say('Saved '+r.name+' · revision '+r.revision+'. Assign explicitly; existing scenes keep their pinned look.');}));
 button('Assign saved appearance to selected entity',()=>{if(!record||dirty)throw Error('Save the appearance before assigning it.');assign(record);say('Assigned revision '+record.revision+'. Close dressing room, then save the scene.');});
 button('Delete library appearance',()=>work(async()=>{if(!record)throw Error('Open a library record first.');if(!globalThis.confirm('Delete this library record? Placed scenes retain their pinned recipes.'))return;await api('/admin/appearances/'+encodeURIComponent(record.id),'DELETE',{revision:record.revision});if(dead)return;record=null;dirty=true;await reload();say('Deleted library record. Current draft remains as an unsaved copy.');}));
 button('Close dressing room',()=>{if(leave()){dead=true;root.replaceChildren();close();}});
 root.replaceChildren(panel);preview(draft);draw();reload().catch(e=>say(e.message));say('Detached recipe preview. Save explicitly; arguments preserve boolean geometry flags.');
 return {dispose(){dead=true;root.replaceChildren();}};
}
