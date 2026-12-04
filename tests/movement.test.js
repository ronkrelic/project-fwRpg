/** Movement authority proofs: executed by the existing tests/*.test.js CI glob. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { MovementSystem, MOVEMENT_DEFAULTS, withMovement } from '../src/systems/movement.js';
import { SaveGame } from '../src/systems/savegame.js';
import { LocalHost } from '../src/hosts/local-host.js';
import { ServerHost } from '../src/hosts/server-host.js';

const p = (x = 0, y = 0, z = 0) => ({ x, y, z });
/** Fresh headless graph and ordered event trace for every test. */
function world() {
  const events = new EventBus(), clock = new ManualClock();
  const entities = new EntityRegistry({ events });
  const movement = new MovementSystem({ events, clock, entities });
  const trace = [];
  for (const topic of ['started', 'waypointReached', 'arrived', 'cancelled', 'rejected']) {
    events.subscribe('movement.' + topic, data => trace.push({ topic, data }));
  }
  const spawn = (controller = 'alice', maxSpeed = 2) => {
    const id = entities.spawn('traveler');
    assert.equal(movement.register(id, { controller, maxSpeed, position: p() }).accepted, true);
    return id;
  };
  const advance = ms => { clock.advance(ms); return movement.tick(); };
  return { events, clock, entities, movement, trace, spawn, advance };
}
/** SaveGame retains its existing exact-key contract; movement is explicitly opted in. */
function saving(w) {
  const manifest = { entries: [{ key: 'entities', system: w.entities,
    restore: (state, c) => EntityRegistry.restore(state, { events: c.events }) }],
    saveOrder: ['entities'], restoreOrder: ['entities'] };
  return new SaveGame({ events: w.events, manifest: withMovement(manifest, w.movement) });
}
const intent = (identity, id = 'walk', destination = p(10)) => ({ identity, id, destination });

test('movement: accepts detached destination and waypoint intents with default speed', () => {
  const w = world(), a = w.spawn(), b = w.spawn('bob');
  const destination = p(4);
  assert.equal(w.movement.move('alice', { ...intent(a), destination }).accepted, true);
  destination.x = 999;
  assert.equal(w.movement.lookup(a).transit.waypoints[0].x, 4);
  assert.equal(w.movement.move('bob', { identity: b, id: 'route', waypoints: [p(1), p(2)] }).accepted, true);
  assert.equal(w.movement.lookup(b).transit.speed, 2);
});

test('movement: wrong controller and unknown mover fail closed with plain reasons', () => {
  const w = world(), a = w.spawn();
  assert.match(w.movement.move('mallory', intent(a)).reason, /controller/);
  assert.match(w.movement.move('alice', intent('missing')).reason, /Unknown/);
  assert.equal(w.movement.lookup(a).transit, null);
  assert.equal(w.trace.filter(e => e.topic === 'rejected').length, 2);
});

for (const [name, destination] of [['NaN', p(NaN)], ['infinity', p(Infinity)],
  ['range', p(1000001)], ['missing axis', { x: 1, y: 0 }], ['extra field', { ...p(), teleport: true }]]) {
  test('movement: rejects coordinate violation ' + name, () => {
    const w = world(), a = w.spawn();
    const result = w.movement.move('alice', intent(a, 'bad', destination));
    assert.equal(result.accepted, false); assert.equal(typeof result.reason, 'string');
    assert.deepEqual(w.movement.lookup(a).position, p());
  });
}
for (const velocity of [0, -1, 3, Infinity, NaN, null]) {
  test('movement: rejects speed violation ' + String(velocity), () => {
    const w = world(), a = w.spawn();
    assert.equal(w.movement.move('alice', { ...intent(a), speed: velocity }).accepted, false);
    assert.equal(w.movement.lookup(a).transit, null);
  });
}

test('movement: duplicate IDs and conflicting routes refuse without changing transit', () => {
  const w = world(), a = w.spawn();
  w.movement.move('alice', intent(a)); const before = w.movement.snapshot();
  assert.match(w.movement.move('alice', intent(a)).reason, /Duplicate/);
  assert.match(w.movement.move('alice', intent(a, 'other')).reason, /conflict/);
  assert.deepEqual(w.movement.snapshot(), before);
  w.advance(5000);
  assert.match(w.movement.move('alice', intent(a)).reason, /Duplicate/);
});

test('movement: exact 3-4-5 direction math spends speed times seconds, not destination distance', () => {
  const w = world(), a = w.spawn('alice', 5);
  w.movement.move('alice', intent(a, 'diagonal', p(3, 4)));
  w.advance(500);
  assert.deepEqual(w.movement.lookup(a).position, p(1.5, 2));
  w.advance(500); assert.deepEqual(w.movement.lookup(a).position, p(3, 4));
  assert.equal(w.movement.lookup(a).transit, null);
  assert.deepEqual(w.trace.map(e => e.topic), ['started', 'waypointReached', 'arrived']);
});

test('movement: multiaxis travel, multiple ticks and repeat tick cannot teleport or bank time', () => {
  const w = world(), a = w.spawn();
  w.advance(10000); w.movement.move('alice', intent(a, 'z', p(0, 0, 10)));
  assert.equal(w.movement.tick(), 0);
  w.advance(250); assert.deepEqual(w.movement.lookup(a).position, p(0, 0, 0.5));
  w.movement.tick(); assert.deepEqual(w.movement.lookup(a).position, p(0, 0, 0.5));
  for (let i = 0; i < 19; i++) w.advance(250);
  assert.deepEqual(w.movement.lookup(a).position, p(0, 0, 10));
  assert.equal(w.trace.filter(e => e.topic === 'arrived').length, 1);
});

test('movement: one budget crosses repeated waypoints and never overshoots arrival', () => {
  const w = world(), a = w.spawn();
  w.movement.move('alice', { identity: a, id: 'many', waypoints: [p(), p(1), p(1), p(2), p(3)] });
  w.advance(1000); assert.deepEqual(w.movement.lookup(a).position, p(2));
  assert.deepEqual(w.movement.lookup(a).transit.waypoints, [p(3)]);
  w.advance(100000); assert.deepEqual(w.movement.lookup(a).position, p(3));
  assert.deepEqual(w.trace.filter(e => e.topic === 'waypointReached').map(e => e.data.position.x), [0, 1, 1, 2, 3]);
});

test('movement: multiple simultaneous movers retain independent bounds and controllers', () => {
  const w = world(), a = w.spawn(), b = w.spawn('bob', 4);
  w.movement.move('alice', intent(a)); w.movement.move('bob', intent(b, 'bob', p(-10)));
  assert.equal(w.advance(1000), 2);
  assert.deepEqual(w.movement.lookup(a).position, p(2));
  assert.deepEqual(w.movement.lookup(b).position, p(-4));
});

test('movement: explicit position/transit writes, reenrollment and view mutation are refused', () => {
  const w = world(), a = w.spawn();
  assert.match(w.movement.setPosition(a, p(99)).reason, /authoritative/);
  assert.match(w.movement.setTransit(a, {}).reason, /authoritative/);
  assert.match(w.movement.register(a, { controller: 'mallory', position: p(99) }).reason, /Already/);
  assert.throws(() => { w.movement.lookup(a).position.x = 99; }, TypeError);
  assert.throws(() => { w.movement.position = p(99); }, TypeError);
  w.movement.move('alice', intent(a));
  assert.throws(() => w.movement.lookup(a).transit.waypoints.push(p(99)), TypeError);
  const snapshot = w.movement.snapshot(); snapshot.records[0].position.x = 77;
  assert.deepEqual(w.movement.lookup(a).position, p());
});

test('movement: cancellation requires ownership and preserves last simulated position', () => {
  const w = world(), a = w.spawn();
  w.movement.move('alice', intent(a)); w.advance(500);
  assert.match(w.movement.cancel('bob', a).reason, /controller/);
  assert.equal(w.movement.cancel('alice', a).accepted, true); w.advance(10000);
  assert.deepEqual(w.movement.lookup(a).position, p(1));
  assert.equal(w.trace.filter(e => e.topic === 'cancelled').length, 1);
  assert.match(w.movement.cancel('alice', a).reason, /Not in transit/);
});

test('movement: retired entities cannot move, appear in saves or keep advancing', () => {
  const w = world(), a = w.spawn(); w.movement.move('alice', intent(a));
  w.entities.retire(a); assert.equal(w.movement.lookup(a), null);
  assert.equal(w.movement.snapshot().records.length, 0);
  assert.equal(w.movement.move('alice', intent(a, 'again')).accepted, false);
  w.advance(1000); assert.match(w.trace.find(e => e.topic === 'cancelled').data.reason, /retired/);
});

test('movement: identical inputs and ManualClock produce identical saves and event traces', () => {
  function replay() {
    const w = world(), a = w.spawn();
    w.movement.move('alice', { identity: a, id: 'replay', waypoints: [p(1), p(3, 4), p(5)] });
    for (const ms of [0, 125, 250, 500, 1000, 3000]) w.advance(ms);
    return { state: w.movement.snapshot(), trace: w.trace };
  }
  assert.deepEqual(replay(), replay());
});

test('movement: SaveGame roundtrip mid-transit preserves position remaining route speed and arrival', () => {
  const w = world(), a = w.spawn('alice', 4);
  w.movement.move('alice', { identity: a, id: 'saved', speed: 2, waypoints: [p(2), p(6)] });
  w.advance(1500); const savegame = saving(w), save = JSON.parse(JSON.stringify(savegame.save()));
  assert.deepEqual(save.authorities.movement.records[0].position, p(3));
  assert.deepEqual(save.authorities.movement.records[0].transit.waypoints, [p(6)]);
  const clock = new ManualClock(900000), count = w.trace.length;
  const restored = savegame.restore(save, { movement: { clock } });
  assert.deepEqual(restored.movement.snapshot(), save.authorities.movement);
  assert.notEqual(restored.entities, w.entities);
  assert.equal(w.trace.length, count); // No movement lifecycle events during restore.
  assert.equal(restored.movement.tick(), 0); // No offline catch-up.
  clock.advance(1500); restored.movement.tick(); w.advance(1500);
  assert.deepEqual(restored.movement.snapshot(), w.movement.snapshot());
  assert.equal(restored.movement.lookup(a).transit, null);
  assert.match(restored.movement.move('alice', intent(a, 'saved')).reason, /Duplicate/);
});

test('movement: malformed restore preflights silently and never mutates a live authority', () => {
  const w = world(), a = w.spawn(); w.movement.move('alice', intent(a));
  const before = w.movement.snapshot(), count = w.trace.length;
  for (const corrupt of [s => { s.records.push(s.records[0]); },
    s => { s.records[0].transit.speed = 99; }, s => { s.records[0].transit.waypoints = []; },
    s => { s.records[0].identity = 'missing'; }, s => { s.records[0].position.x = Infinity; },
    s => { s.records[0].transit.id = 'wrong'; }, s => { s.extra = true; }]) {
    const state = structuredClone(before); corrupt(state);
    assert.throws(() => MovementSystem.restore(state, w));
    assert.deepEqual(w.movement.snapshot(), before); assert.equal(w.trace.length, count);
  }
});

test('movement: observers cannot reenter mutation, advance twice or alter event payloads', () => {
  const w = world(), a = w.spawn();
  w.events.subscribe('movement.started', data => {
    assert.equal(w.movement.cancel('alice', a).accepted, false);
    assert.equal(w.movement.setPosition(a, p(99)).accepted, false);
    assert.throws(() => w.movement.tick(), /busy/);
    assert.throws(() => { data.transit.speed = 999; }, TypeError);
  });
  w.movement.move('alice', intent(a)); w.advance(1000);
  assert.deepEqual(w.movement.lookup(a).position, p(2));
});

test('movement: unsafe clock and backwards deltas fail before any mover advances', () => {
  const w = world(), a = w.spawn(); w.movement.move('alice', intent(a));
  const state = w.movement.snapshot(); let now = 100;
  const clock = { now: () => now };
  const other = MovementSystem.restore(state, { ...w, clock });
  now = 99; assert.throws(() => other.tick(), /backwards/);
  assert.deepEqual(other.snapshot(), state);
  now = NaN; assert.throws(() => other.tick(), /clock/);
});

test('movement: plain policy defaults and closed intent schemas reject teleport injection', () => {
  const w = world(), a = w.spawn();
  assert.equal(MOVEMENT_DEFAULTS.defaultSpeed, 1);
  for (const extra of [{ position: p(99) }, { transit: {} }, { destination: p(), waypoints: [p()] }]) {
    assert.equal(w.movement.move('alice', { ...intent(a), ...extra }).accepted, false);
  }
  for (const waypoints of [[], Array(2), Array.from({ length: 257 }, () => p())]) {
    assert.equal(w.movement.move('alice', { identity: a, id: 'bad', waypoints }).accepted, false);
  }
  let touched = false;
  assert.equal(w.movement.move('alice', { get identity() { touched = true; return a; } }).accepted, false);
  assert.equal(touched, false);
  assert.throws(() => new MovementSystem({ ...w, policy: { ...MOVEMENT_DEFAULTS, defaultSpeed: 0 } }), /policy/);
});

for (const Host of [LocalHost, ServerHost]) {
  test('movement: ' + Host.name + ' spawns through wishes and advances headlessly with events', () => {
    const w = world(); let identity;
    const savegame = saving(w);
    const host = new Host({ ...w, savegame,
      // Trusted authored dispatch: clients never choose this controller identity.
      validateWish: wish => ['spawn', 'move'].includes(wish.operation),
      snapshotRecords: () => [], view: record => record,
      applyWish: wish => {
        if (wish.operation === 'spawn') identity = w.spawn();
        else w.movement.move('alice', intent(identity));
      } });
    assert.equal(host.submit({ operation: 'spawn' }).accepted, true); host.tick(0);
    assert.equal(w.entities.exists(identity), true);
    assert.equal(host.submit({ operation: 'move' }).accepted, true); host.tick(1000);
    assert.deepEqual(w.movement.lookup(identity).position, p(2));
    host.tick(4000); assert.equal(w.movement.lookup(identity).transit, null);
    assert.deepEqual(w.trace.map(e => e.topic), ['started', 'waypointReached', 'arrived']);
    assert.deepEqual(host.snapshot().authorities.movement, w.movement.snapshot());
  });
}

test('movement: replay of an older accepted intent stays rejected after later journeys and restore', () => {
  const w = world(), a = w.spawn();
  w.movement.move('alice', intent(a, 'first', p(2))); w.advance(1000);
  w.movement.move('alice', intent(a, 'second', p(4))); w.movement.cancel('alice', a);
  assert.match(w.movement.move('alice', intent(a, 'first')).reason, /Duplicate/);
  const restored = MovementSystem.restore(w.movement.snapshot(), w);
  assert.match(restored.move('alice', intent(a, 'first')).reason, /Duplicate/);
  assert.match(restored.move('alice', intent(a, 'second')).reason, /Duplicate/);
});
