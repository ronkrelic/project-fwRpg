/**
 * Disposable local maker-workshop launcher. Uses the existing HTTP session,
 * founder seed and private SQLite services; not a production game composition.
 * The denied world policy below starts no playable world and mints no entities.
 * Bind stays IPv4 loopback. Pages is the only additional allowed browser origin.
 * @module server/local-admin
 */
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { SaveGame } from '../src/systems/savegame.js';
import { openServer } from './index.js';
import { openHttpServer } from './http.js';
import { workshopEnabled } from './canon-workshop.js';
if(!workshopEnabled())throw Error('Local workshop requires NODE_ENV=development and RPG_DEV_ADMIN=1');
const events=new EventBus(),clock=new ManualClock();let entities;
const manifest=()=>({saveOrder:['entities'],restoreOrder:['entities'],entries:[{key:'entities',snapshot:()=>entities.snapshot(),restore:(state,context)=>EntityRegistry.restore(state,{events:context.events})}]});
const options=()=>({events,clock,entities,savegame:new SaveGame({events,manifest:manifest()}),validateWish:()=>false,applyWish:()=>{throw Error('Workshop has no playable world');},snapshotRecords:()=>[],view:()=>false});
const world={savegame:new SaveGame({events,manifest:manifest()}),services:{},fresh(){entities=new EntityRegistry({events});return options();},compose(restored){entities=restored.entities;return options();},entityForCharacter(){throw Error('Workshop does not bind characters');}};
// Keep this disposable development database separate from any real game database.
const server=openServer('workshop-dev.sqlite');
const wire=await openHttpServer(server,{world,host:'127.0.0.1',port:8787,terminal:{interactive:false},allowedOrigins:['https://ronkrelic.github.io','http://127.0.0.1:8787']});
console.log('Local workshop API: http://127.0.0.1:8787 — open the Pages /admin/ page. Development only.');
let stopping=false;async function stop(){if(stopping)return;stopping=true;await wire.close();}
process.on('SIGINT',()=>stop());process.on('SIGTERM',()=>stop());
