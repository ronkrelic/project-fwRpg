/**
 * Portable appearance lesson. Canon owns every offered palette and suggestion.
 * Current records use skin first and shoes; historical v3 boots remain untouched.
 * Validation and random suggestions are pure, with no DOM, Three.js or authority.
 * @module play/appearance
 */
export const COLOR_PARTS=Object.freeze(['skin','hair','shirt','pants','shoes']);
const OLD_PARTS=Object.freeze(['hair','shirt','pants','boots']);
/** Exact six-digit hex only; invalid colors are never silently repaired. */
export function hexColor(value){if(typeof value!=='string'||!/^#[0-9a-f]{6}$/i.test(value))throw new Error('Use a six-digit hex color, such as #3979b8.');return value.toLowerCase();}
function record(value,parts){if(!value||Object.keys(value).sort().join(',')!=='colors,hair'||typeof value.hair!=='string'||!value.hair||!value.colors||Object.keys(value.colors).sort().join(',')!==[...parts].sort().join(','))throw new Error('Invalid appearance record. Nothing was overwritten.');return Object.freeze({hair:value.hair,colors:Object.freeze(Object.fromEntries(parts.map(p=>[p,hexColor(value.colors[p])])))});}
/** New births require all five channels; no invented skin or footwear rename. */
export function appearanceRecord(value){return record(value,COLOR_PARTS);}
/** Legacy validation preserves boots and absence of skin byte-for-data, no migration. */
export function historicalAppearance(value){return record(value,'boots' in (value?.colors??{})?OLD_PARTS:COLOR_PARTS);}
/** Read the selected race's skin policy and all shared choices, fail closed. */
export function appearanceOptions(canon,race){try{
 const hair=canon.ids('creator-hair').map(id=>({...canon.get('creator-hair',id),id}));
 if(!hair.length||hair.some(r=>typeof r.label!=='string'||!r.label.trim()||!['short','long','topknot','bald'].includes(r.shape)))throw Error();
 const palette=values=>{if(!Array.isArray(values)||!values.length)throw Error();const p=values.map(hexColor);if(new Set(p).size!==p.length)throw Error();return p;};
 const swatches=palette(canon.get('creator-palette','default').colors),skin=canon.get('creator-skin',race),skinSwatches=palette(skin.colors),skinDefault=hexColor(skin.default);
 if(!skinSwatches.includes(skinDefault))throw Error();
 const seed=canon.get('creator-look','default');if(Object.keys(seed.colors??{}).sort().join(',')!=='hair,pants,shirt,shoes')throw Error();
 const initial=appearanceRecord({hair:seed.hair,colors:{skin:skinDefault,...seed.colors}});if(!hair.some(r=>r.id===initial.hair))throw Error();
 return {hair,swatches,skinSwatches,initial};
 }catch{throw new Error('Canon appearance data is missing or invalid. Creation is unavailable.');}}
/** Custom skin hex is allowed just like other colors; canon governs the shelf. */
export function offeredAppearance(canon,value,race){const r=appearanceRecord(value),o=appearanceOptions(canon,race);if(!o.hair.some(h=>h.id===r.hair))throw new Error('Choose a hair style from the current canon.');return r;}
/** All five colors roll; skin comes only from the selected race shelf. */
export function randomizeLook(draft,canon,random=Math.random){const o=appearanceOptions(canon,draft.race);const pick=rows=>{const n=random();if(!(n>=0&&n<1))throw new Error('Random sample must be in [0,1).');return rows[Math.floor(n*rows.length)];};return {...draft,appearance:appearanceRecord({hair:pick(o.hair).id,colors:Object.fromEntries(COLOR_PARTS.map(p=>[p,pick(p==='skin'?o.skinSwatches:o.swatches)]))})};}
