/**
 * Two-screen creator contract for makers. Copy describes browser-only birth,
 * not gameplay. Native DOM code selects these states but never invents a third.
 * @module play/creator-flow
 */
// The final arrow deliberately keeps the existing honest completion placeholder.
export const CREATOR_STEPS=Object.freeze([
  {id:'choices',title:'Choose your traveler',copy:'Choose a name, race and class. Saved in this browser only; no gameplay or progress is saved. Class changes birth stats, not equipment.'},
  {id:'dress',title:'Dress your traveler',copy:'Adjust the look. Saved in this browser only; no gameplay or progress is saved. The world does not show this person yet.'}
]);
export const CREATOR_SUCCESS='Character saved in this browser only. Entering the game is a placeholder: the world does not show this person yet. No gameplay or progress is saved.';
/** Back from choices returns to Solo; no hidden step or implicit creation. */
export function creatorStep(step,direction){if(!Number.isInteger(step)||step<0||step>1||![-1,1].includes(direction))throw new Error('Invalid creator step');return Math.min(1,step+direction);}
/** Plain words alongside the actual signed cell. Never convert a label to a perk. */
export function adjustmentWords(stats,adjustments){return stats.map(stat=>{const n=adjustments[stat.id];return stat.label+': '+(n>0?'+':'')+n+' ('+(n>0?'higher':n<0?'lower':'unchanged')+' birth '+stat.label+').';});}
