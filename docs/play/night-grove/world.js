/**
 * Example composition root. Every live fact belongs to the existing systems.
 * No viewpoint or renderer is known here. Restart constructs fresh authorities;
 * character birth records and their creator storage are NEVER changed.
 */
import { EventBus } from '../../runtime/src/core/events.js';
import { ManualClock } from '../../runtime/src/core/clock.js';
import { SerialIdGenerator } from '../../runtime/src/core/identity.js';
import { DefinitionRegistry } from '../../runtime/src/core/registry.js';
import { EntityRegistry } from '../../runtime/src/systems/entities.js';
import { MovementSystem } from '../../runtime/src/systems/movement.js';
import { CombatIntentSystem } from '../../runtime/src/systems/combat-intents.js';
import { PoolSystem, registerPool } from '../../runtime/src/systems/pools.js';
import { StatBlock, registerStat } from '../../runtime/src/systems/stats.js';
import { MindSystem, registerBehavior } from '../../runtime/src/systems/minds.js';
import { TargetingSystem } from '../../runtime/src/systems/targeting.js';
import { BehaviorSystem } from '../../runtime/src/systems/behavior.js';
import { SceneSystem } from '../../runtime/src/systems/scene.js';
import { LocalHost } from '../../runtime/src/hosts/local-host.js';
import { composeFigure } from '../figure.js';
import { controlIntent } from './logic.js';
import { GROVE } from './data.js';
/** @param {object} traveler Actual read-only birth record. Data is maker-replaceable. */
export function createGrove(traveler,canon,data=GROVE) {
  const events=new EventBus(),clock=new ManualClock(),entities=new EntityRegistry({events});
  const movement=new MovementSystem({entities,clock,events});
  const registry=new DefinitionRegistry(),statsRegistry=new DefinitionRegistry(),mindRegistry=new DefinitionRegistry();
  registerStat(statsRegistry,data.capacity);registerPool(registry,data.vital);registerBehavior(mindRegistry,data.graph);
  const targets=new Map();
  const enroll=spec=>{
    const id=entities.spawn(spec.kind);
    const receipt=movement.register(id,{controller:spec.controller,position:spec.position,maxSpeed:spec.speed});
    if (!receipt.accepted) throw new Error(receipt.reason);
    targets.set(id,new StatBlock({registry:statsRegistry,events,keys:[data.capacity.key],ids:new SerialIdGenerator('stat-'+targets.size)}));
    return id;
  };
  const player=enroll(data.player),npc=enroll(data.npc);
  const pools=new PoolSystem({registry,targets,clock,events});
  for (const id of [player,npc]) pools.open(id,data.vital.key);
  const minds=new MindSystem({registry:mindRegistry,entities,events}),targeting=new TargetingSystem({events});
  // Explicit authored line of sight, not inferred visibility or picking.
  targeting.declareSight(npc,player);
  const combat=new CombatIntentSystem({entities,movement,pools,events,clock,healthPool:data.vital.key,attacks:data.attacks});
  const behavior=new BehaviorSystem({entities,movement,pools,minds,targeting,combat,events,profiles:data.profiles});
  behavior.register(npc,{controller:data.npc.controller});
  const scene=new SceneSystem({entities,movement,pools,combat,minds,behavior});
  scene.register(player,{appearance:composeFigure(traveler,canon),poolKeys:[data.vital.key],drawOrder:1});
  scene.register(npc,{appearance:data.npc.appearance,poolKeys:[data.vital.key]});
  let sequence=0,hits=0;
  events.subscribe('combat.landed',()=>{hits++;});
  const host=new LocalHost({events,clock,movement,combat,behavior,scene,
    // This replayable example deliberately persists no gameplay progress.
    savegame:{save:()=>({})},
    applyWish:wish=>movement.move(data.player.controller,wish.payload)});
  return {host,scene,player,npc,clock,movement,pools,targeting,behavior,combat,minds,entities,
    get hits(){return hits;},
    step(keys,ms=data.tick){
      const placed=movement.lookup(player);
      if (pools.read(player,data.vital.key).current>0 && !placed.transit) {
        const intent=controlIntent(keys,placed.position,player,'walk:'+ ++sequence,data.stride);
        if(intent)host.submit({operation:'walk',payload:intent});
      }
      host.tick(ms);
      return host.sceneSnapshot();
    }
  };
}
