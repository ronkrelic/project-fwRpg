/** Pure flow/copy contracts: DOM controls do not decide what the steps mean. */
export const CREATOR_STEPS=Object.freeze([
  {id:'race',title:'Step 1 of 3 · Choose race',copy:'Try a silhouette. These pros and cons are the real race stat adjustments, not gameplay abilities.'},
  {id:'class',title:'Step 2 of 3 · Choose class',copy:'Choose a class label. The figure stays in plain clothes. These are the real class stat adjustments; no equipment or gameplay effects are granted.'},
  {id:'dress',title:'Step 3 of 3 · Name and dress',copy:'Save a character name, race, class, birth stats and appearance in this browser only. No gameplay or progress is saved.'}
]);
export const CREATOR_SUCCESS='Character saved in this browser only. Entering the game is a placeholder: the world does not show this person yet. No gameplay or progress is saved.';
/** Back from race returns to Solo; no hidden step or implicit creation. */
export function creatorStep(step,direction){if(!Number.isInteger(step)||step<0||step>2||![-1,1].includes(direction))throw new Error('Invalid creator step');return Math.min(2,step+direction);}
/** Plain words alongside the actual signed cell. Never convert a label to a perk. */
export function adjustmentWords(stats,adjustments){return stats.map(stat=>{const n=adjustments[stat.id];return stat.label+': '+(n>0?'+':'')+n+' ('+(n>0?'higher':n<0?'lower':'unchanged')+' birth '+stat.label+').';});}
