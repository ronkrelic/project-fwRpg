/** First Light's teaching composition. Authorities are the actual byte-pinned framework. */
import { characterRecord } from './characters.js';
import { EventBus } from '../runtime/src/core/events.js';
import { ManualClock } from '../runtime/src/core/clock.js';
import { EntityRegistry } from '../runtime/src/systems/entities.js';
import { SaveGame } from '../runtime/src/systems/savegame.js';
import { LocalHost } from '../runtime/src/hosts/local-host.js';

/** Fresh authorities, exactly the example's one-operation wish/apply policy. Gameplay state is fresh; the optional name is plain-data birth context. */
export function createWorld(character = null) {
  // EntityRegistry stays skeletal. A detached selected record names this birth only.
  const birthCharacter = character === null ? null : characterRecord(character);
  const events = new EventBus();
  const clock = new ManualClock(0);
  const entities = new EntityRegistry({ events });
  const savegame = new SaveGame({ events, manifest: {
    entries: [{ key: 'entities', system: entities }],
    saveOrder: ['entities'], restoreOrder: ['entities']
  } });
  const host = new LocalHost({ events, clock, savegame,
    validateWish: wish => wish.operation === 'spawn' && wish.kind === 'traveler',
    applyWish: wish => { entities.spawn(wish.kind); }
  });
  return Object.freeze({ events, clock, entities, savegame, host, character: birthCharacter });
}

/** A view-only path, not an invented position authority or saved simulation. */
export function travelerPose(world, identity, reducedMotion = false) {
  if (!world.entities.lookup(identity)) return null;
  const t = reducedMotion ? 0 : world.clock.now() / 1000;
  const phase = t / 45;
  return { x: 2 + 5 * Math.sin(phase), z: 1 + Math.cos(phase),
    yaw: Math.atan2(5 * Math.cos(phase), -Math.sin(phase)),
    stride: Math.sin(t * 2.5) * 0.25 };
}

/** Host ticks accept whole milliseconds; rAF timestamps are fractional. */
export function frameDelta(now, previous) {
  return previous === undefined ? 0 : Math.min(100, Math.max(0, Math.floor(now) - Math.floor(previous)));
}
