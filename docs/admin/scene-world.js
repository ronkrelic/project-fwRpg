/**
 * Generic scene player composition: same authorities and wish path as Night Grove.
 * No DOM/three/camera, no private records, no creator writes or progress saving.
 * Scene edits affect the NEXT playtest, never hot-swap live authority state.
 * @module admin/scene-world
 */
import { EventBus } from '../runtime/src/core/events.js';
import { ManualClock } from '../runtime/src/core/clock.js';
import { SerialIdGenerator } from '../runtime/src/core/identity.js';
import { DefinitionRegistry } from '../runtime/src/core/registry.js';
import { EntityRegistry } from '../runtime/src/systems/entities.js';
import { MovementSystem } from '../runtime/src/systems/movement.js';
import { CombatIntentSystem } from '../runtime/src/systems/combat-intents.js';
import { PoolSystem,registerPool } from '../runtime/src/systems/pools.js';
import { StatBlock,registerStat } from '../runtime/src/systems/stats.js';
import { MindSystem,registerBehavior } from '../runtime/src/systems/minds.js';
import { TargetingSystem } from '../runtime/src/systems/targeting.js';
import { BehaviorSystem } from '../runtime/src/systems/behavior.js';
import { SceneSystem } from '../runtime/src/systems/scene.js';
import { LocalHost } from '../runtime/src/hosts/local-host.js';
import { composeFigure } from '../play/figure.js';
import { controlIntent } from '../play/night-grove/logic.js';
import { copy,validateScene } from './scene-model.js';
/** Build fresh, detached authorities. Saved traveler is ONLY read by composeFigure. */
export function createSceneWorld(input,traveler,canon){
 const data=validateScene(input),events=new EventBus(),clock=new ManualClock(),entities=new EntityRegistry({events});
 const movement=new MovementSystem({entities,clock,events}),poolRegistry=new DefinitionRegistry(),stats=new DefinitionRegistry(),graphs=new DefinitionRegistry();
 data.stats.forEach(s=>registerStat(stats,s));data.pools.forEach(p=>registerPool(poolRegistry,p));
 // BehaviorSystem's vocabulary is keyed by kind. Unique authored ids preserve
 // independently assigned profiles while leaving framework semantics untouched.
 const profiles={};for(const e of data.entities)if(e.behavior!==null){const b=data.behaviors[e.behavior];registerBehavior(graphs,{...b.graph,key:e.id});profiles[e.id]=b.profile;}
 const targets=new Map(),authored=new Map(),rotations=new Map();
 const enroll=(kind,controller,position,speed)=>{const id=entities.spawn(kind),receipt=movement.register(id,{controller,position,maxSpeed:speed});if(!receipt.accepted)throw Error(receipt.reason);targets.set(id,new StatBlock({registry:stats,events,keys:data.stats.map(s=>s.key),ids:new SerialIdGenerator('scene-stat-'+targets.size)}));return id;};
 const player=enroll('traveler','scene-player',data.spawn,data.speed);
 for(const e of data.entities){const id=enroll(e.id,e.id,e.position,e.speed);authored.set(e.id,id);rotations.set(id,e.rotation);}
 const pools=new PoolSystem({registry:poolRegistry,targets,clock,events});
 for(const p of data.pools)pools.open(player,p.key);
 for(const e of data.entities)for(const p of e.poolKeys)pools.open(authored.get(e.id),p);
 const minds=new MindSystem({registry:graphs,entities,events}),targeting=new TargetingSystem({events});
 const combat=new CombatIntentSystem({entities,movement,pools,events,clock,healthPool:data.healthPool,attacks:data.attacks});
 const behavior=new BehaviorSystem({entities,movement,pools,minds,targeting,combat,events,profiles});
 for(const e of data.entities)if(e.behavior!==null){const id=authored.get(e.id);behavior.register(id,{controller:e.id});
  // Sight is authored eligibility, not a renderer-derived line-of-sight guess.
  const kinds=data.behaviors[e.behavior].profile.targetKinds;
  if(kinds.includes('traveler'))targeting.declareSight(id,player);
  for(const other of data.entities)if(other.id!==e.id&&kinds.includes(other.id)&&other.poolKeys.includes(data.behaviors[e.behavior].profile.poolKey))targeting.declareSight(id,authored.get(other.id));
 }
 const scene=new SceneSystem({entities,movement,pools,combat,minds,behavior});
 scene.register(player,{appearance:composeFigure(traveler,canon),poolKeys:data.pools.map(p=>p.key),drawOrder:1});
 for(const e of data.entities)scene.register(authored.get(e.id),{appearance:data.recipes[e.appearance],poolKeys:e.poolKeys});
 const host=new LocalHost({events,clock,movement,combat,behavior,scene,savegame:{save:()=>({})},applyWish:w=>movement.move('scene-player',w.payload)});
 const snapshot=()=>{const value=copy(host.sceneSnapshot());for(const e of value.entities)e.rotation=rotations.get(e.identity)??{x:0,y:0,z:0};return value;};
 let sequence=0;return {host,player,movement,pools,authored,snapshot,
  step(keys,ms=data.tick){const p=movement.lookup(player);if(pools.read(player,data.healthPool).current>0&&!p.transit){const intent=controlIntent(keys,p.position,player,'scene-walk:'+ ++sequence,data.stride);if(intent)host.submit({operation:'walk',payload:intent});}host.tick(ms);return snapshot();}
 };
}
