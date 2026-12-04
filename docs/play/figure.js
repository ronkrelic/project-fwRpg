/**
 * Pure procedural lesson: choices -> a plain scene description, never meshes.
 * Recipe dimensions are visual design, not STAT values or framework body data.
 * Race IDs select geometry recipes, not menu offerings (those remain in canon).
 * Add a recipe here when authoring a new silhouette; unsupported recipes refuse
 * honestly rather than silently painting another race. Units are arbitrary.
 * @module play/figure
 */
import { formsFor, offeredForm } from './creator-flow.js';
import { appearanceOptions, offeredAppearance } from './appearance.js';
export const BODY_RECIPES = Object.freeze({
  human: Object.freeze({ height:1.8, width:0.58, feature:'plain' }),
  orc: Object.freeze({ height:2.15, width:0.85, feature:'jaw-and-tusks' }),
  elf: Object.freeze({ height:1.95, width:0.43, feature:'long-ears' }),
  dwarf: Object.freeze({ height:1.45, width:0.70, feature:'beard' })
});
export const KIT_RECIPES = Object.freeze({warrior:[],hunter:[],rogue:[],mage:[]});
/** No easing or idle motion: a front snap is exact and drag deltas stay put. */
export function figureYaw(yaw, delta = 0, front = false) {
  if (![yaw,delta].every(Number.isFinite)) throw new Error('Finite figure rotation required');
  return front ? 0 : yaw + delta;
}
/**
 * @param {object} draft race, optional class, appearance (hair ID + four hex colors).
 * @param {object} canon Read-only production facade, no rendering dependencies.
 * @returns {object} Detached dimensions, kit names, hair recipe and primitive parts.
 */
export function composeFigure(draft, canon) {
  const body = BODY_RECIPES[draft.race];
  if (!body) throw new Error('This race has no procedural body recipe yet.');
  const kit = draft.class === null ? [] : KIT_RECIPES[draft.class];
  if (!kit) throw new Error('This class has no procedural kit recipe yet.');
  const appearance = offeredAppearance(canon,draft.appearance,draft.race);
  const hair = appearanceOptions(canon,draft.race).hair.find(row=>row.id===appearance.hair);
  const forms=formsFor(canon,draft.race), form=offeredForm(forms,draft.form), hints=forms.find(r=>r.id===form)??{};
  const h=body.height*(hints.height??1), w=body.width, shoulders=hints.shoulders??1, hips=hints.hips??1;
  const c=appearance.colors, skin=c.skin, pieces=[];
  const add=(id,geometry,args,position,color,scale=[1,1,1],rotation=[0,0,0])=>pieces.push({id,geometry,args,position,color,scale,rotation});
  const box=(id,size,position,color,rotation)=>add(id,'box',size,position,color,[1,1,1],rotation);
  for(const side of [-1,1]) {
    const x=side*w*.23*hips;
    add('leg-'+side,'cylinder',[w*.17,w*.15,h*.30,6],[x,h*.28,0],c.pants);
    box('shoe-'+side,[w*.36,h*.13,w*.59],[x,h*.075,w*.07],c.shoes);
    add('arm-'+side,'cylinder',[w*.14,w*.12,h*.30,6],[side*w*.66*shoulders,h*.54,0],c.shirt,[1,1,1],[0,0,side*.12]);
    add('hand-'+side,'sphere',[w*.145,6,4],[side*w*.70*shoulders,h*.37,0],skin);
  }
  add('shirt','cylinder',[w*shoulders/Math.SQRT2,w*hips/Math.SQRT2,h*.29,4,1,false,Math.PI/4],[0,h*.57,0],c.shirt,[1,1,.49]);
  add('neck','cylinder',[w*.15,w*.17,h*.08,6],[0,h*.755,0],skin);
  add('head','sphere',[1,8,6],[0,h*.86,0],skin,[w*.36,h*.105,w*.33]);
  for(const side of [-1,1]) add('eye-'+side,'sphere',[w*.035,5,4],[side*w*.12,h*.88,w*.30],'#111111');
  if(body.feature==='jaw-and-tusks') {
    box('jutting-jaw',[w*.58,h*.075,w*.50],[0,h*.80,w*.14],skin);
    for(const side of [-1,1])add('tusk-'+side,'cone',[w*.055,h*.075,5],[side*w*.19,h*.825,w*.42],'#e5d9b8');
  }
  if(body.feature==='long-ears')for(const side of [-1,1])add('ear-'+side,'cone',[w*.13,h*.17,4],[side*w*.50,h*.875,0],skin,[1,1,1],[0,0,-side*Math.PI/2.6]);
  if(body.feature==='beard')add('beard','cone',[w*.32,h*.18,6],[0,h*.765,w*.24],c.hair,[1,1,.6],[0,0,Math.PI]);
  // Small overlapping hair tufts, not a helmet-like cap.
  if(hair.shape!=='bald')for(const side of [-1,0,1])add('hair-tuft-'+side,'sphere',[1,6,4],[side*w*.19,h*.95,-w*.015],c.hair,[w*.22,h*.045,w*.32]);
  if(hair.shape==='long')box('long-hair',[w*.66,h*.24,w*.15],[0,h*.83,-w*.29],c.hair);
  if(hair.shape==='topknot')add('topknot','sphere',[w*.14,6,4],[0,h*1.015,-w*.08],c.hair);
  // Class affects the open stat ledger only. No kit exists in creation.
  return {race:draft.race,class:draft.class,form,proportions:{shoulders,hips,height:hints.height??1},body:{...body,height:h},kit:[...kit],hair:{id:hair.id,shape:hair.shape,color:c.hair},appearance,pieces};
}
