/**
 * Development-only canon workshop. Approval changes SQL in the working tree only.
 * The owner, not this process, reviews, commits and pushes the resulting diff.
 * @module server/canon-workshop
 */
import { readFileSync, readdirSync, lstatSync, realpathSync, openSync, closeSync, writeSync, ftruncateSync, fstatSync, fsyncSync, constants } from 'node:fs';
import { resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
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
  approval:true, mode:'Approval writes local SQL and identical mirrors; owner reviews and commits. Restart the server to use approved canon.'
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
/** Exact existing regular files only. Reject symlinks, hardlinks and escapes. */
function target(base,path) {
 const home=realpathSync(fileURLToPath(base)),full=resolve(home,path),rel=relative(home,full);
 if(rel.startsWith('..')||rel.startsWith(sep))refuse('Canon path refused.');
 let current=home;
 for(const part of rel.split(sep)){current=resolve(current,part);const stat=lstatSync(current);if(stat.isSymbolicLink())refuse('Symlink canon path refused.');}
 const stat=lstatSync(full);if(!stat.isFile()||stat.nlink!==1)refuse('Canon target must be a regular unlinked file.');
 return {full,dev:stat.dev,ino:stat.ino};
}
function replaceBytes(fd,bytes){
 let offset=0;while(offset<bytes.length){const n=writeSync(fd,bytes,offset,bytes.length-offset,offset);if(n<1)throw Error('Short canon write');offset+=n;}
 ftruncateSync(fd,bytes.length);fsyncSync(fd);
}
export function writeCanonFiles(base,updates) {
 if(!updates||!Object.keys(updates).length||Object.keys(updates).some(name=>!CANON_FILES.includes(name)||typeof updates[name]!=='string'))refuse('Only allowlisted canon SQL filenames may be written.');
 const plan=[];
 for(const [name,text] of Object.entries(updates))for(const prefix of ['canon/','docs/runtime/canon/']){
  const path=prefix+name,info=target(base,path),before=readFileSync(info.full);plan.push({path,...info,before,after:Buffer.from(text)});
 }
 for(let i=0;i<plan.length;i+=2)if(!plan[i].before.equals(plan[i+1].before))refuse('Canon mirror mismatch. Repair and review before approval.');
 const changed=plan.filter(p=>!p.before.equals(p.after)),handles=[];
 try {
  // Open every target before changing any bytes. No file creation or arbitrary paths.
  for(const p of changed){
   const fd=openSync(p.full,constants.O_WRONLY|constants.O_NOFOLLOW);handles.push({...p,fd});
   const stat=fstatSync(fd),current=target(base,p.path);
   if(stat.dev!==p.dev||stat.ino!==p.ino||stat.nlink!==1||current.dev!==p.dev||current.ino!==p.ino||!readFileSync(p.full).equals(p.before))refuse('Canon target changed. Reload and review again.');
  }
  try {for(const p of handles){replaceBytes(p.fd,p.after);}}
  catch(error){for(const p of handles){try{replaceBytes(p.fd,p.before);}catch{}}
   refuse('Canon write failed; inspect '+changed.map(p=>p.path).join(', ')+' before retrying.');}
  for(const p of changed)if(!readFileSync(p.full).equals(p.after))throw new Error('Canon verification failed; inspect both trees.');
  return changed.map(p=>p.path);
 }finally{for(const p of handles)closeSync(p.fd);}
}
let tail=Promise.resolve();
/** Serialize approvals and recheck all source bytes after asynchronous validation. */
export function approveDraft(draft,base=root,authorize=()=>{}) {
 const result=tail.then(async()=>{
  authorize();const plan=await validateDraft(draft,base);authorize();
  if(plan.sources.some(s=>readFileSync(new URL('canon/'+s.name,base),'utf8')!==s.sql))refuse('Canon changed during validation. Reload and review again.');
  return {files:writeCanonFiles(base,plan.updates),message:'Written to the local working tree only. Review the diff in GitHub Desktop and commit. Restart the server to load the new canon.'};
 });tail=result.catch(()=>{});return result;
}
