/**
 * First headless world: one population authority behind the real LocalHost face.
 * Run from the repository root: node tools/first-world.js
 * This teaching composition is not public canon or a new framework system.
 * @module tools/first-world
 */
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { SaveGame } from '../src/systems/savegame.js';
import { LocalHost } from '../src/hosts/local-host.js';

// Authorities own truth. The bus owns subscriptions; the clock owns time;
// entities alone owns this world's population and its identity allocator.
const events = new EventBus();
const clock = new ManualClock(0);
const entities = new EntityRegistry({ events });

// SaveGame composes snapshots, never a second copy of live world state.
// A custom manifest includes only what THIS tiny world uses; it does not
// change the framework's default manifest or add a saved authority.
const savegame = new SaveGame({ events, manifest: {
  entries: [{ key: 'entities', system: entities }],
  saveOrder: ['entities'],
  restoreOrder: ['entities']
} });

// A host is a shell, not a game or a timer. Game-authored synchronous callbacks
// translate plain-data wishes into real authority calls. This local teaching
// policy accepts one operation/kind; it is not network authentication.
const host = new LocalHost({ events, clock, savegame,
  validateWish: wish => wish.operation === 'spawn' && wish.kind === 'traveler',
  applyWish: wish => { entities.spawn(wish.kind); }
});

// Observe the ordinary committed system event through the host, not a second
// event ledger. Observers read receipts; they must not mutate linked authorities.
const unsubscribe = host.subscribe('entity.spawned', record => {
  console.log('Spawned: ' + record.identity + ' (' + record.kind + ')');
});

// Submission queues JSON, not a closure, and does not yet create an entity.
// The kind is example-local input, not an insert into the empty NPC canon.
host.submit({ operation: 'spawn', kind: 'traveler' });
console.log('Before tick: ' + entities.count() + ' entities');

// Explicitly drain the starting queue, then advance the injected millisecond
// clock. There is no background loop, movement simulation or rendered client.
const applied = host.tick(1000);
unsubscribe();
console.log('Applied wishes: ' + applied + '; time: ' + clock.now() + ' ms');

// Save only BETWEEN operations. This is detached plain data printed to stdout,
// not disk persistence. The clock, queue, subscriptions and host are not saved.
console.log('Snapshot: ' + JSON.stringify(host.snapshot()));