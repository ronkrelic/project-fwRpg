/**
 * Public scene reads and the creator's last-arrow destination. No browser writes.
 * Static genesis is allowed ONLY on an unconfigured static host's list 404.
 * A missing scene in a real API is deletion, never permission to resurrect it.
 * @module admin/first-level-client
 */
import { FIRST_LEVEL, FIRST_LEVEL_ID } from './first-level.js';
import { validateScene } from './scene-model.js';
export const NO_SCENE='The starting room is missing. Open the admin Scene editor to restore or recreate First Steps, then reload. Nothing was reset.';
/** Preserve only the explicitly configured canon origin, and identify the saved birth. */
export function firstStepsURL(record,base){
 if(!record?.id)return null;
 const from=new URL(base),to=new URL('./first-steps/',from);
 to.searchParams.set('traveler',record.id);
 if(from.searchParams.has('canonOrigin'))to.searchParams.set('canonOrigin',from.searchParams.get('canonOrigin'));
 return to.href;
}
/** Current list then current row; the list also permits an editor-restored replacement. */
export async function loadFirstLevel({origin,base=import.meta.url,fetcher=fetch}={}){
 if(origin!==undefined){const u=new URL(origin);if(!['http:','https:'].includes(u.protocol)||u.origin!==origin)throw Error('Invalid public canon origin');}
 const read=path=>fetcher(new URL(path,origin??base),{cache:'no-store',credentials:'omit',redirect:'error'});
 const list=await read('/canon/scenes');
 if(list.status===404&&origin===undefined)return {id:FIRST_LEVEL_ID,revision:0,scene:validateScene(FIRST_LEVEL),source:'static genesis'};
 if(!list.ok)throw Error('Public scenes unavailable: HTTP '+list.status);
 const rows=(await list.json()).scenes;
 const found=rows.find(r=>r.id===FIRST_LEVEL_ID)??rows.find(r=>r.scene.name===FIRST_LEVEL.name);
 if(!found)throw Error(NO_SCENE);
 const row=await read('/canon/scenes/'+encodeURIComponent(found.id));
 if(row.status===404)throw Error(NO_SCENE);
 if(!row.ok)throw Error('Public scene unavailable: HTTP '+row.status);
 const record=await row.json();
 return {...record,scene:validateScene(record.scene),source:'public canon'};
}
