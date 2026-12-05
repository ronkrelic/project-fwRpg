/**
 * Detached figure-recipe editing. Same primitive envelope as composeFigure;
 * no form, hair, entity-kind, DOM or renderer assumptions. Angles are radians.
 * @module admin/appearance-model
 */
export const GEOMETRIES=Object.freeze(['box','sphere','cylinder','cone','torus']);
const clone=v=>JSON.parse(JSON.stringify(v));
const key=v=>typeof v==='string'&&!['__proto__','constructor','prototype'].includes(v)&&/^[a-zA-Z0-9_:-]{1,80}$/.test(v);
const refuse=()=>{throw new TypeError('Invalid appearance recipe');};
/** Validate before cloning so NaN and undefined cannot be silently normalized. */
export function validateRecipe(input){
 if(!input||!Array.isArray(input.pieces)||input.pieces.length>200)refuse();
 const ids=new Set();for(const p of input.pieces){
  if(!p||Object.keys(p).sort().join()!=='args,color,geometry,id,position,rotation,scale'||!key(p.id)||ids.has(p.id)||!GEOMETRIES.includes(p.geometry)||typeof p.color!=='string'||!/^#[0-9a-f]{6}$/i.test(p.color))refuse();ids.add(p.id);
  if(!Array.isArray(p.args)||p.args.length>12)refuse();
  for(const v of p.args)if(typeof v!=='boolean'&&(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>256))refuse();
  for(const field of ['position','rotation','scale']){if(!Array.isArray(p[field])||p[field].length!==3)refuse();for(const v of p[field])if(typeof v!=='number'||!Number.isFinite(v)||Math.abs(v)>10000)refuse();}
 }
 const recipe={pieces:clone(input.pieces)};if(JSON.stringify(recipe).length>12000)refuse();return recipe;
}
/** Each operation is atomic and detached: invalid edits never poison a preview. */
export function editPiece(input,operation,{id,patch={},to,geometry='box'}={}){
 const r=validateRecipe(input),i=r.pieces.findIndex(p=>p.id===id);
 if(operation==='add'){
  let n=1;while(r.pieces.some(p=>p.id==='piece-'+n))n++;
  r.pieces.push({id:'piece-'+n,geometry,args:geometry==='box'?[1,1,1]:geometry==='sphere'?[.5,8,6]:geometry==='torus'?[.5,.15,6,12]:geometry==='cone'?[.5,1,8]:[.5,.5,1,8],position:[0,.5,0],rotation:[0,0,0],scale:[1,1,1],color:'#8d9072'});
 }else{
  if(i<0)refuse();
  if(operation==='remove')r.pieces.splice(i,1);
  else if(operation==='update')r.pieces[i]={...r.pieces[i],...patch};
  else if(operation==='move'){if(!Number.isInteger(to)||to<0||to>=r.pieces.length)refuse();r.pieces.splice(to,0,r.pieces.splice(i,1)[0]);}
  else refuse();
 }
 return validateRecipe(r);
}
/** Library identity is provenance outside the intact recipe vocabulary.
 * Scenes pin both a revision and a detached recipe, so deletion never breaks play.
 */
export function assignAppearance(scene,entityId,record){
 if(!record||typeof record.id!=='string'||!/^[-a-zA-Z0-9]+$/.test(record.id)||!Number.isSafeInteger(record.revision)||record.revision<1)refuse();
 const next=clone(scene),e=next.entities.find(e=>e.id===entityId);if(!e)refuse();
 const slot='library-'+record.id;next.recipes[slot]=validateRecipe(record.recipe);next.libraryRefs??={};next.libraryRefs[slot]={id:record.id,revision:record.revision};e.appearance=slot;return next;
}
