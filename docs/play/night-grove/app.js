/**
 * DOM coordinator only. Immutable scene snapshots drive GPU views and the vital
 * readout. Input sends real host wishes; it never edits a mesh or a pool value.
 * Character storage is read-only, including restart and traveler selection.
 */
import { canon } from '../../runtime/src/storage/default-canon.js';
import { loadTravelers, NO_TRAVELER } from './logic.js';
import { createGrove } from './world.js';
import { createGroveView } from './view.js';
import { GROVE } from './data.js';
const $=id=>document.getElementById(id),keys=new Set();
// Only this read capability crosses from browser storage into the demo.
const characterStorage=Object.freeze({getItem:key=>globalThis.localStorage.getItem(key)});
let travelers=[],world=null,view=null,running=false,previous=null,elapsed=0,frame=0,lastHits=-1,lastMind=null;
/** Expose DETACHED read-only evidence, not mutation handles or cached game truth. */
Object.defineProperty(globalThis,'groveEvidence',{configurable:true,get:()=>world ? {
  snapshot:world.host.sceneSnapshot(),player:world.player,npc:world.npc,
  target:world.targeting.currentTarget(world.npc),hits:world.hits,clock:world.clock.now(),
  render:view?.metadata ?? null,running
}:null});
function show(snapshot){
  const player=snapshot.entities.find(e=>e.identity===world.player),npc=snapshot.entities.find(e=>e.identity===world.npc);
  const pool=player.pools[GROVE.vital.key];
  $('pool').max=pool.max;$('pool').value=pool.current;
  $('health').textContent=pool.current+' / '+pool.max;
  $('health').dataset.current=String(pool.current);
  const changed=world.hits!==lastHits || npc.mind!==lastMind;
  if(changed){$('state').textContent=pool.current===0?'Vital depleted. The keeper stops targeting. Restart to try again.':
    'Keeper: '+(npc.mind??'watch')+' · strikes landed: '+world.hits;lastHits=world.hits;lastMind=npc.mind;}
  $('readback').textContent=JSON.stringify({time:world.clock.now(),player:player.position,npc:npc.position,
    keeperState:npc.mind,target:world.targeting.currentTarget(world.npc),pool,hits:world.hits},null,2);
  view.render(snapshot,world.player);
}
function start(){
  try{
    // Reread on every entry: another tab may have removed a birth record.
    travelers=loadTravelers(canon,characterStorage);
    const traveler=travelers.find(t=>t.id===$('travelers').value);
    if(!traveler)throw new Error(NO_TRAVELER);
    const next=createGrove(traveler,canon);
    if(!view)view=createGroveView($('grove'),GROVE.environment);
    world=next;keys.clear();elapsed=0;previous=null;running=true;lastHits=-1;lastMind=null;
    $('message').textContent=traveler.name+' · '+traveler.race+' · '+traveler.class+' · creator appearance, read-only';
    $('restart').disabled=false;$('pause').disabled=false;$('pause').textContent='Pause';
    show(world.host.sceneSnapshot());
  }catch(error){running=false;$('message').textContent=error.message;}
}
$('start').addEventListener('click',start);$('restart').addEventListener('click',start);
$('pause').addEventListener('click',()=>{running=!running;keys.clear();previous=null;$('pause').textContent=running?'Pause':'Resume';});
$('travelers').addEventListener('change',()=>{running=false;world=null;keys.clear();$('restart').disabled=true;$('pause').disabled=true;$('message').textContent='Enter grove to start with this saved traveler.';});
const editing=e=>['INPUT','SELECT','TEXTAREA'].includes(e.target.tagName);
addEventListener('keydown',e=>{const key=e.key.toLowerCase();if(!'wasd'.includes(key)||key.length!==1||editing(e))return;e.preventDefault();keys.add(key);});
addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));
addEventListener('blur',()=>{keys.clear();previous=null;});
document.addEventListener('visibilitychange',()=>{keys.clear();previous=null;});
for(const button of document.querySelectorAll('[data-walk]')){
  button.addEventListener('pointerdown',e=>{e.preventDefault();keys.add(button.dataset.walk);button.setPointerCapture(e.pointerId);});
  for(const event of ['pointerup','pointercancel','lostpointercapture'])button.addEventListener(event,()=>keys.delete(button.dataset.walk));
  // A keyboard-activated native button is one explicit step, not an endless hold.
  button.addEventListener('click',e=>{if(e.detail===0 && world && running)show(world.step(new Set([button.dataset.walk])));});
}
$('left').onclick=()=>view?.orbit(.2);$('right').onclick=()=>view?.orbit(-.2);
$('near').onclick=()=>view?.zoom(.85);$('far').onclick=()=>view?.zoom(1.15);
try{
  travelers=loadTravelers(canon,characterStorage);
  for(const record of travelers){const option=document.createElement('option');option.value=record.id;option.textContent=record.name+' · '+(record.race??'legacy');$('travelers').append(option);}
  $('travelers').disabled=travelers.length<2;$('start').disabled=!travelers.length;
  $('message').textContent=travelers.length?'A saved traveler is ready. Enter when ready; nothing is saved here.':NO_TRAVELER;
}catch(error){$('message').textContent=error.message;}
function animate(now){
  if(running && world && !document.hidden){
    if(previous!==null)elapsed+=Math.min(250,Math.max(0,now-previous));
    while(elapsed>=GROVE.tick){show(world.step(keys));elapsed-=GROVE.tick;}
  }
  previous=now;frame=requestAnimationFrame(animate);
}
frame=requestAnimationFrame(animate);
addEventListener('pagehide',()=>{cancelAnimationFrame(frame);view?.dispose();},{once:true});
