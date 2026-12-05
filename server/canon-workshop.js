/**
 * Deprecated development-only genesis preview. Writing seed SQL is retired.
 * The owner, not this process, reviews, commits and pushes the resulting diff.
 * @module server/canon-workshop
 */
import { readFileSync, readdirSync } from 'node:fs';
import { loadCanon } from '../src/storage/canon.js';
import { CANON_FILES } from '../src/storage/canon-files.js';
import { PREVIEW_KINDS, validatePreview } from '../docs/admin/model.js';
import { birthOptions, birthComposition } from '../docs/play/birth.js';
import { appearanceOptions } from '../docs/play/appearance.js';
const root = new URL('../', import.meta.url);
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
export function workshopEnabled(env=process.env,host='127.0.0.1') {
 return env.RPG_DEV_ADMIN==='1'&&['development','test'].includes(env.NODE_ENV)&&['127.0.0.1','::1','localhost'].includes(host);
}
export const workshopPeer = address => ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address);
export class DraftFailure extends Error {}
const refuse = message => { throw new DraftFailure(message); };
function sourcesAt(base) { return CANON_FILES.map(name=>({name,sql:readFileSync(new URL('canon/'+name,base),'utf8')})); }
export async function workshopSnapshot(base=root) {
 const sources=sourcesAt(base),canon=await loadCanon(sources);
 try { return {
  rows:canon.kinds().flatMap(kind=>canon.ids(kind).map(id=>({kind,id,data:canon.get(kind,id)}))),
  files:sources.map(({name,sql})=>({name,mirrorMatches:readFileSync(new URL('docs/runtime/canon/'+name,base),'utf8')===sql})),
  systems:readdirSync(new URL('src/systems/',base)).filter(n=>n.endsWith('.js')).sort(),
  approval:false, mode:'Genesis is immutable; owner reviews and commits code only. Use the Canon tab for living edits.'
 }; } finally {canon.close();}
}
/** Clients send row identities and old/new data, never SQL, filenames or paths. */
export async function validateDraft(draft,base=root) {
 if(!draft||Object.keys(draft).join(',')!=='drafts'||!Array.isArray(draft.drafts)||!draft.drafts.length||draft.drafts.length>256)refuse('Submit a non-empty draft batch (at most 256 rows).');
 const sources=sourcesAt(base),canon=await loadCanon(sources);
 try {
  const seen=new Set();
  const changes=draft.drafts.map(row=>{
   if(!row||Object.keys(row).sort().join(',')!=='data,id,kind,proposed'||!PREVIEW_KINDS.includes(row.kind)||typeof row.id!=='string'||!canon.has(row.kind,row.id))refuse('Unknown or malformed draft row. Paths and SQL are not accepted.');
   const key=JSON.stringify([row.kind,row.id]);if(seen.has(key))refuse('Duplicate draft row.');seen.add(key);
   const before=canon.get(row.kind,row.id);
   if(!same(before,row.data))refuse('Canon changed since this draft. Reload canon and review again.');
   try {validatePreview(before,row.proposed,row.kind);}catch(error){refuse(error.message);}
   if(same(before,row.proposed))refuse('Draft contains no change.');
   if(row.kind==='character-slots'&&row.proposed.default>3)refuse('Character slots must be between 1 and 3.');
   return row;
  });
  const proposed={...canon,get(kind,id){return changes.find(r=>r.kind===kind&&r.id===id)?.proposed??canon.get(kind,id);}};
  // Execute the same portable live-consumer validators, including safe sums and recipes.
  try {
   const options=birthOptions(proposed);
   for(const race of options.races){appearanceOptions(proposed,race.id);for(const job of options.classes)birthComposition(proposed,race.id,job.id);}
  }catch(error){refuse(error.message);}
  let sql=sources[0].sql;
  for(const row of changes){
   let matches=0;
   sql=sql.replace(/INSERT INTO canon_definition VALUES \('((?:[^']|'')*)', '((?:[^']|'')*)', '((?:[^']|'')*)'\);/g,(statement,kind,id)=>{
    if(kind.replaceAll("''", "'")!==row.kind||id.replaceAll("''", "'")!==row.id)return statement;
    matches++;
    return "INSERT INTO canon_definition VALUES ('"+kind+"', '"+id+"', '"+JSON.stringify(row.proposed).replaceAll("'", "''")+"');";
   });
   if(matches!==1)refuse('Draft row is not an editable literal schema.sql insert.');
  }
  const candidate=[{name:'schema.sql',sql},...sources.slice(1)];
  const loaded=await loadCanon(candidate);loaded.close();
  return {sources,updates:{'schema.sql':sql}};
 } finally {canon.close();}
}
/** Retired entry points fail closed, including direct imports by older tools. */
export function writeCanonFiles(){refuse('Genesis writer retired. Use the living canon API.');}
export async function approveDraft(){refuse('Genesis writer retired. Use the living canon API.');}
