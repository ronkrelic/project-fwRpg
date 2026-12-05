/**
 * Per-load canon snapshot: Node reads PUBLIC living.sqlite; browsers pull public
 * definitions, with immutable SQL fallback only on a static host's 404.
 * No DOM, game vocabulary or private server data crosses this seam.
 * @module storage/default-canon
 */
import {loadCanon,canonFromRows} from './canon.js';
import {CANON_FILES} from './canon-files.js';
/** Read immutable genesis assets only on first Node load or static-host fallback. */
async function source(name){
 const url=new URL('../../canon/' + name, import.meta.url);
 if(url.protocol==='file:'){const {readFile}=await import('node:fs/promises');return {name,sql:await readFile(url,'utf8')};}
 const response=await fetch(url,{cache:'no-store',credentials:'omit'});
 if(!response.ok)throw Error('Cannot read canon SQL '+name+': HTTP '+response.status);
 return {name,sql:await response.text()};
}
export const genesisSources=()=>Promise.all(CANON_FILES.map(source));
/** An explicitly configured API failure must never silently serve stale genesis. */
export async function loadDefaultCanon({origin}={}){
 if(import.meta.url.startsWith('file:')){
  const {openLivingCanon}=await import('./living-canon.js');
  const store=await openLivingCanon({sources:genesisSources});
  try{return store.snapshot();}finally{store.close();}
 }
 return loadPublicCanon({origin:origin??new URLSearchParams(globalThis.location?.search??'').get('canonOrigin')??undefined});
}
/** Portable fetch seam permits browser-policy proofs without DOM or a local server. */
export async function loadPublicCanon({origin,base=import.meta.url,fetcher=fetch,sources=genesisSources}={}){
 if(origin!==undefined){const url=new URL(origin);if(!['http:','https:'].includes(url.protocol)||url.origin!==origin)throw new TypeError('Invalid public canon origin');}
 const response=await fetcher(new URL('/canon/definitions',origin??base),{cache:'no-store',credentials:'omit',redirect:'error'});
 if(response.ok)return canonFromRows((await response.json()).rows);
 if(origin!==undefined||response.status!==404)throw Error('Public canon unavailable: HTTP '+response.status);
 return loadCanon(await sources());
}
// A process/world keeps this snapshot until its next load, not hot reload.
export const canon=await loadDefaultCanon();
