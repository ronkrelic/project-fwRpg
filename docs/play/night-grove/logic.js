/** Pure browser seams: saved-character reads and world-axis controls, no DOM. */
import { createCharacters } from '../characters.js';
export const NO_TRAVELER='No saved traveler yet. Create one in the creator, then return to Night Grove. Nothing here writes character data.';
/** No write capability crosses this boundary, even for malformed/legacy storage. */
export function loadTravelers(canon,storage) {
  return createCharacters({canon,storage:{getItem:key=>storage.getItem(key)}}).list();
}
/** W is -z, D is +x: world axes, deliberately independent of any camera. */
export function controlVector(keys) {
  const x=Number(keys.has('d'))-Number(keys.has('a'));
  const z=Number(keys.has('s'))-Number(keys.has('w'));
  const length=Math.hypot(x,z);
  return length ? {x:x/length,y:0,z:z/length} : {x:0,y:0,z:0};
}
/** Real MovementSystem intent, not a visual transform; diagonals keep speed. */
export function controlIntent(keys,position,identity,id,stride) {
  const v=controlVector(keys);
  if (!v.x && !v.z) return null;
  return {identity,id,destination:{x:position.x+v.x*stride,y:position.y,z:position.z+v.z*stride}};
}
