/**
 * Stage-one scene authoring data, shared by browser and server validation.
 * One scene is one playable place. No DOM, renderer, savegame or new authority.
 * Existing recipes are assigned, never edited here. Angles are radians.
 * @module admin/scene-model
 */
import { DefinitionRegistry } from '../runtime/src/core/registry.js';
import { registerStat } from '../runtime/src/systems/stats.js';
import { registerPool } from '../runtime/src/systems/pools.js';
import { registerBehavior } from '../runtime/src/systems/minds.js';
import { GROVE } from '../play/night-grove/data.js';
export const VERBS=Object.freeze(['wait','move','follow','retreat','attack','patrol']);
export const copy=value=>JSON.parse(JSON.stringify(value));
const refuse=message=>{throw new TypeError(message);};
const key=value=>typeof value==='string' && !['__proto__','constructor','prototype'].includes(value) && /^[a-zA-Z0-9_:-]{1,80}$/.test(value);
const point=value=>value && Object.keys(value).sort().join()==='x,y,z' && ['x','y','z'].every(k=>Number.isFinite(value[k]) && Math.abs(value[k])<=10000);
/** Half-unit default; explicit finite positive snap prevents NaN placement. */
export function snap(value,size=.5){if(!Number.isFinite(value)||!Number.isFinite(size)||size<=0)refuse('Finite positive grid required');return Math.round(value/size)*size;}
export function placement(point,size=.5){return {x:snap(point.x,size),y:0,z:snap(point.z,size)};}
/** Authored vocabulary, not new execution semantics; graphs remain plain data. */
export function newScene(name='Untitled place'){
 const intents={wait:{type:'wait'},move:{type:'move',destination:{x:3,y:0,z:0}},follow:{type:'follow',stopDistance:1.1},retreat:{type:'retreat',distance:3},attack:{type:'attack',attackKey:'touch'},patrol:{type:'patrol',waypoints:[{x:3,y:0,z:0},{x:-3,y:0,z:0}]}};
 return {version:1,name,spawn:{x:0,y:0,z:3},tick:100,stride:.28,speed:2.8,
  recipes:{authored:copy(GROVE.npc.appearance)},stats:[copy(GROVE.capacity)],pools:[copy(GROVE.vital)],healthPool:GROVE.vital.key,
  attacks:copy(GROVE.attacks),behaviors:Object.fromEntries(VERBS.map(verb=>[verb,{graph:{entry:'active',states:[{key:'active',intent:intents[verb],transitions:[]}]},profile:{radius:12,targetKinds:['traveler'],poolKey:GROVE.vital.key}}])),entities:[]};
}
/** Detached, bounded, closed envelope; seed SQL and private data are not fields. */
export function validateScene(input){
 const text=JSON.stringify(input);if(!text||text.length>14000)refuse('Scene exceeds 14000 characters');
 const s=JSON.parse(text),expected=Object.keys(newScene()).sort().join();
 if(!s||Object.keys(s).sort().join()!==expected||s.version!==1)refuse('Unknown scene fields or version');
 if(typeof s.name!=='string'||!s.name.trim()||s.name.length>100||!point(s.spawn))refuse('Scene name and finite spawn required');
 for(const field of ['tick','stride','speed'])if(!Number.isFinite(s[field])||s[field]<=0||s[field]>1000)refuse('Invalid timing or speed');
 if(!s.recipes||Array.isArray(s.recipes)||!Object.keys(s.recipes).length)refuse('Appearance shelf required');
 for(const [id,r] of Object.entries(s.recipes)){
  if(!key(id)||!Array.isArray(r?.pieces)||r.pieces.length>200)refuse('Invalid recipe');
  const ids=new Set();for(const p of r.pieces){
   if(!key(p.id)||ids.has(p.id)||!['box','sphere','cylinder','cone','torus'].includes(p.geometry)||!/^#[0-9a-f]{6}$/i.test(p.color))refuse('Invalid recipe piece');ids.add(p.id);
   if(Object.keys(p).sort().join()!=='args,color,geometry,id,position,rotation,scale'||!Array.isArray(p.args)||p.args.length>12||p.args.some(v=>typeof v!=='boolean'&&(!Number.isFinite(v)||Math.abs(v)>256)))refuse('Invalid primitive arguments');
   for(const k of ['position','rotation','scale'])if(!Array.isArray(p[k])||p[k].length!==3||p[k].some(v=>!Number.isFinite(v)||Math.abs(v)>10000))refuse('Invalid primitive vector');
  }
 }
 if(!Array.isArray(s.stats)||!Array.isArray(s.pools)||!s.pools.length||s.pools.length>16||s.stats.length>32)refuse('Pool vocabulary required');
 const statKeys=new Set();for(const p of s.stats){if(!key(p.key)||statKeys.has(p.key)||typeof p.name!=='string'||!Number.isFinite(p.base)||p.base<0)refuse('Invalid stat definition');statKeys.add(p.key);}
 const poolKeys=new Set();for(const p of s.pools){if(!key(p.key)||poolKeys.has(p.key)||!statKeys.has(p.stat)||typeof p.name!=='string'||(p.regen!==undefined&&(!Number.isFinite(p.regen)||p.regen<0)))refuse('Invalid pool definition');poolKeys.add(p.key);}
 if(!poolKeys.has(s.healthPool))refuse('Health pool required');
 if(!s.attacks||Array.isArray(s.attacks))refuse('Attack vocabulary required');
 for(const [id,a] of Object.entries(s.attacks))if(!key(id)||!['damage','range','cooldown'].every(k=>Number.isFinite(a[k])&&a[k]>=0))refuse('Invalid attack');
 if(!s.behaviors||Array.isArray(s.behaviors)||Object.keys(s.behaviors).length>32)refuse('Behavior shelf required');
 for(const [id,b] of Object.entries(s.behaviors)){
  if(!key(id)||!b.graph||!Array.isArray(b.graph.states)||!b.graph.states.length||b.graph.states.length>32||!b.graph.states.some(v=>v.key===b.graph.entry)||!poolKeys.has(b.profile?.poolKey)||!Number.isFinite(b.profile.radius)||b.profile.radius<0||!Array.isArray(b.profile.targetKinds)||!b.profile.targetKinds.every(key))refuse('Invalid behavior profile');
  for(const state of b.graph.states){const a=state.intent;if(!key(state.key)||!VERBS.includes(a?.type)||!Array.isArray(state.transitions))refuse('Invalid behavior verb');
   if(a.type==='move'&&!point(a.destination)||a.type==='patrol'&&(!Array.isArray(a.waypoints)||!a.waypoints.length||!a.waypoints.every(point))||a.type==='attack'&&!Object.hasOwn(s.attacks,a.attackKey))refuse('Invalid behavior wiring');
   for(const k of ['stopDistance','distance'])if(a[k]!==undefined&&(!Number.isFinite(a[k])||a[k]<0))refuse('Invalid behavior distance');
  }
 }
 if(!Array.isArray(s.entities)||s.entities.length>64)refuse('At most 64 entities');
 const ids=new Set();for(const e of s.entities){
  if(Object.keys(e).sort().join()!=='appearance,behavior,id,name,poolKeys,position,rotation,speed'||!key(e.id)||ids.has(e.id)||typeof e.name!=='string'||e.name.length>100||!point(e.position)||!point(e.rotation)||!Number.isFinite(e.speed)||e.speed<0||e.speed>100)refuse('Invalid entity');ids.add(e.id);
  if(!(typeof e.appearance==='string'&&Object.hasOwn(s.recipes,e.appearance))||e.behavior!==null&&!Object.hasOwn(s.behaviors,e.behavior)||!Array.isArray(e.poolKeys)||new Set(e.poolKeys).size!==e.poolKeys.length||!e.poolKeys.every(k=>poolKeys.has(k)))refuse('Invalid entity wiring');
  if(e.behavior!==null&&!e.poolKeys.includes(s.behaviors[e.behavior].profile.poolKey))refuse('Behavior requires its pool');
 }
 // Delegate graph/stat/pool grammar to the existing authored vocabulary.
 // The temporary registries validate data only; no runtime world is created.
 try{
  const stats=new DefinitionRegistry(),pools=new DefinitionRegistry();
  s.stats.forEach(d=>registerStat(stats,d));s.pools.forEach(d=>registerPool(pools,d));
  for(const b of Object.values(s.behaviors)){
   if(Object.keys(b).sort().join()!=='graph,profile'||Object.keys(b.profile).sort().join()!=='poolKey,radius,targetKinds'||new Set(b.profile.targetKinds).size!==b.profile.targetKinds.length)refuse('Invalid profile fields');
   registerBehavior(new DefinitionRegistry(),{...b.graph,key:'validation'});
   for(const state of b.graph.states){
    const a=state.intent,fields={wait:['type'],move:['destination','type'],follow:['stopDistance','type'],retreat:['distance','type'],attack:['attackKey','type'],patrol:['type','waypoints']}[a.type];
    if(Object.keys(a).sort().join()!==fields.join())refuse('Invalid action fields');
    if(a.type==='follow'&&(!Number.isFinite(a.stopDistance)||a.stopDistance<0)||a.type==='retreat'&&(!Number.isFinite(a.distance)||a.distance<0))refuse('Invalid action amount');
   }
  }
 }catch{refuse('Invalid authored stat, pool or behavior grammar');}
 return s;
}
/** Placement identity is authored content, not a runtime EntityRegistry identity. */
export function addEntity(scene,point,size=.5){
 let n=1;while(scene.entities.some(e=>e.id==='entity-'+n))n++;
 const e={id:'entity-'+n,name:'Entity '+n,appearance:Object.keys(scene.recipes)[0],position:placement(point,size),rotation:{x:0,y:0,z:0},speed:1.4,behavior:null,poolKeys:scene.pools.map(p=>p.key)};
 scene.entities.push(e);return e;
}
/** Rotation is renderer data; movement remains the position authority at runtime. */
export function editorSnapshot(s){return {entities:s.entities.map(e=>({identity:e.id,appearance:s.recipes[e.appearance],position:e.position,rotation:e.rotation,drawOrder:0}))};}
