/**
 * Local-only workshop read seam. Every snapshot reloads literal SQL from disk;
 * no write, SQL-input, approval or second canon store exists in this UI/UX leg.
 * The existing admin session authorizes reads. The double dev opt-in and loopback
 * binding are additional boundaries, not a claim of production-safe dev secrets.
 * @module server/canon-workshop
 */
import { readFileSync, readdirSync } from 'node:fs';
import { loadCanon } from '../src/storage/canon.js';
import { CANON_FILES } from '../src/storage/canon-files.js';
const root = new URL('../', import.meta.url);
/** Unlike bootstrap, a disabled workshop simply refuses service. */
export function workshopEnabled(env=process.env,host='127.0.0.1') {
 return env.RPG_DEV_ADMIN==='1'&&['development','test'].includes(env.NODE_ENV)&&['127.0.0.1','::1','localhost'].includes(host);
}
/** Read canon and mirror together for an honest mirror indicator, never repair. */
export async function workshopSnapshot(base=root) {
 const sources=CANON_FILES.map(name=>({name,sql:readFileSync(new URL('canon/'+name,base),'utf8')}));
 const canon=await loadCanon(sources);
 try {
  return { rows:canon.kinds().flatMap(kind=>canon.ids(kind).map(id=>({kind,id,data:canon.get(kind,id)}))),
   files:sources.map(({name,sql})=>({name,mirrorMatches:readFileSync(new URL('docs/runtime/canon/'+name,base),'utf8')===sql})),
   systems:readdirSync(new URL('src/systems/',base)).filter(n=>n.endsWith('.js')).sort(),
   mode:'Read-only canon • in-memory draft previews • SQL writing not wired yet' };
 } finally {canon.close();}
}
