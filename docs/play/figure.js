/**
 * Pure procedural lesson: choices -> a plain scene description, never meshes.
 * Recipe dimensions are visual design, not STAT values or framework body data.
 * Race IDs select geometry recipes, not menu offerings (those remain in canon).
 * Add a recipe here when authoring a new silhouette; unsupported recipes refuse
 * honestly rather than silently painting another race. Units are arbitrary.
 * @module play/figure
 */
import { appearanceOptions, offeredAppearance } from './appearance.js';
export const BODY_RECIPES = Object.freeze({
  human: Object.freeze({ height:1.8, width:0.58, skin:'#bc9275', feature:'plain' }),
  orc: Object.freeze({ height:2.15, width:0.85, skin:'#7a8660', feature:'jaw-and-tusks' }),
  elf: Object.freeze({ height:1.95, width:0.43, skin:'#c9b69b', feature:'long-ears' }),
  dwarf: Object.freeze({ height:1.45, width:0.70, skin:'#bd9c83', feature:'beard' })
});
export const KIT_RECIPES = Object.freeze({warrior:['sword','shield'],hunter:['bow'],rogue:['hood'],mage:['staff','robe']});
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
  const appearance = offeredAppearance(canon,draft.appearance);
  const hair = appearanceOptions(canon).hair.find(row=>row.id===appearance.hair);
  const {height:h,width:w,skin}=body, c=appearance.colors, pieces=[];
  const add=(id,geometry,args,position,color,scale=[1,1,1],rotation=[0,0,0])=>pieces.push({id,geometry,args,position,color,scale,rotation});
  const box=(id,size,position,color,rotation)=>add(id,'box',size,position,color,[1,1,1],rotation);
  for(const side of [-1,1]) {
    const x=side*w*.23;
    add('leg-'+side,'cylinder',[w*.17,w*.15,h*.30,6],[x,h*.28,0],c.pants);
    box('boot-'+side,[w*.36,h*.13,w*.59],[x,h*.075,w*.07],c.boots);
    add('arm-'+side,'cylinder',[w*.14,w*.12,h*.30,6],[side*w*.66,h*.54,0],c.shirt,[1,1,1],[0,0,side*.12]);
    add('hand-'+side,'sphere',[w*.145,6,4],[side*w*.70,h*.37,0],skin);
  }
  box('shirt',[w,h*.29,w*.49],[0,h*.57,0],c.shirt);
  add('neck','cylinder',[w*.15,w*.17,h*.08,6],[0,h*.755,0],skin);
  add('head','sphere',[1,8,6],[0,h*.86,0],skin,[w*.36,h*.105,w*.33]);
  for(const side of [-1,1]) add('eye-'+side,'sphere',[w*.035,5,4],[side*w*.12,h*.88,w*.30],'#111111');
  if(body.feature==='jaw-and-tusks') {
    box('jutting-jaw',[w*.58,h*.075,w*.50],[0,h*.80,w*.14],skin);
    for(const side of [-1,1])add('tusk-'+side,'cone',[w*.055,h*.075,5],[side*w*.19,h*.825,w*.42],'#e5d9b8');
  }
  if(body.feature==='long-ears')for(const side of [-1,1])add('ear-'+side,'cone',[w*.13,h*.17,4],[side*w*.50,h*.875,0],skin,[1,1,1],[0,0,-side*Math.PI/2.6]);
  if(body.feature==='beard')add('beard','cone',[w*.32,h*.18,6],[0,h*.765,w*.24],c.hair,[1,1,.6],[0,0,Math.PI]);
  if(hair.shape!=='bald')add('hair-cap','sphere',[1,8,4,0,Math.PI*2,0,Math.PI/2],[0,h*.90,0],c.hair,[w*.39,h*.09,w*.35]);
  if(hair.shape==='long')box('long-hair',[w*.66,h*.24,w*.15],[0,h*.83,-w*.29],c.hair);
  if(hair.shape==='topknot')add('topknot','sphere',[w*.14,6,4],[0,h*1.015,-w*.08],c.hair);
  if(kit.includes('sword')) {
    box('sword-blade',[w*.10,h*.33,w*.045],[w*.98,h*.42,w*.18],'#adb7ba');
    box('sword-guard',[w*.35,h*.025,w*.09],[w*.98,h*.25,w*.18],'#b7975c');
    box('sword-grip',[w*.08,h*.09,w*.08],[w*.98,h*.19,w*.18],c.boots);
  }
  if(kit.includes('shield'))add('shield','cylinder',[w*.40,w*.40,w*.12,8],[-w*.94,h*.50,w*.23],'#9a8055',[1,1,1],[Math.PI/2,0,0]);
  if(kit.includes('bow')) {
    add('bow','torus',[h*.18,w*.035,4,12,Math.PI],[w*.98,h*.49,w*.12],'#a48153',[1,1,1],[0,0,-Math.PI/2]);
    add('bow-string','cylinder',[.006,.006,h*.36,4],[w*.98,h*.49,w*.12],'#d4c4a0');
  }
  if(kit.includes('hood')) {
    box('hood-top',[w*.84,h*.055,w*.78],[0,h*.975,-w*.03],c.shirt);
    for(const side of [-1,1])box('hood-side-'+side,[w*.13,h*.16,w*.70],[side*w*.38,h*.88,-w*.02],c.shirt);
  }
  if(kit.includes('robe'))add('robe','cylinder',[w*.48,w*.70,h*.49,8],[0,h*.37,0],c.shirt);
  if(kit.includes('staff')) {
    add('staff','cylinder',[w*.035,w*.045,h*.85,6],[w*.97,h*.49,0],'#8f704b');
    add('staff-light','sphere',[w*.14,6,4],[w*.97,h*.94,0],'#cda86a');
  }
  return {race:draft.race,class:draft.class,body:{...body},kit:[...kit],hair:{id:hair.id,shape:hair.shape,color:c.hair},appearance,pieces};
}
