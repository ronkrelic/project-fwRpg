/** Mount bond contracts use real population/events; no movement or pet simulation. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { MountSystem } from '../src/systems/mounts.js';

/** Independent services make every test's notifications and population explicit. */
function world() {
  const events = new EventBus(); const entities = new EntityRegistry({ events });
  return { events, entities, mounts: new MountSystem({ entities, events }) };
}
/** Capture only authored bond receipts, never ordinary population notifications. */
function receipts(events) {
  const seen = [];
  for (const topic of ['bonded', 'updated', 'released']) events.subscribe('mount.' + topic, data => seen.push({ topic, data }));
  return seen;
}

test('mounts bond records opaque owner and cargo verbatim with frozen detached receipt', () => {
  const { mounts, entities, events } = world(); const mount = entities.spawn('horse');
  const seen = receipts(events); const owner = { game: ['hero', false] };
  const cargo = { name: 'Ash', trust: { stage: 0 }, riding: 'opaque cargo, not framework state', odd: [null, false, 0] };
  mounts.bond(owner, mount, cargo);
  const expected = { owner, mount, cargo };
  assert.deepEqual(mounts.lookup(mount), expected); assert.deepEqual(seen, [{ topic: 'bonded', data: expected }]);
  assert.ok(Object.isFrozen(seen[0].data.cargo.trust)); assert.ok(Object.isFrozen(mounts.lookup(mount)));
  cargo.trust.stage = 99; owner.game.push('changed');
  assert.equal(mounts.lookup(mount).cargo.trust.stage, 0); assert.equal(mounts.ownerOf(mount).game.length, 2);
  assert.notEqual(seen[0].data, mounts.lookup(mount));
});
test('mounts bond refuses an already bonded mount naming operation without mutation or receipts', () => {
  const { mounts, entities, events } = world(); const mount = entities.spawn('horse');
  mounts.bond('hero', mount, null); const before = mounts.snapshot(); const seen = receipts(events);
  for (const owner of ['hero', 'rival']) assert.throws(() => mounts.bond(owner, mount, { trust: 9 }), /mounts.bond.*already bonded/);
  assert.deepEqual(mounts.snapshot(), before); assert.deepEqual(seen, []);
});
test('mounts bond refuses unknown retired and non-population identities naming operation', () => {
  const { mounts, entities, events } = world(); const retired = entities.spawn('horse'); entities.retire(retired);
  const seen = receipts(events);
  for (const identity of ['entity:999', 'item:1', 'hero', retired, null]) assert.throws(() => mounts.bond('hero', identity, {}), /mounts.bond.*live population/);
  assert.deepEqual(mounts.snapshot(), { bonds: [] }); assert.deepEqual(seen, []);
});
test('mounts stable supports many mounts and derived readers in both directions plus counts', () => {
  const { mounts, entities } = world(); const a = entities.spawn('horse'); const b = entities.spawn('yak'); const c = entities.spawn('elk');
  mounts.bond({ id: 1, realm: 'a' }, a, []); mounts.bond({ realm: 'a', id: 1 }, b, false); mounts.bond('other', c, 0);
  assert.deepEqual(mounts.mounts({ realm: 'a', id: 1 }).map(row => row.mount), [a, b]);
  assert.deepEqual(mounts.ownerOf(a), { id: 1, realm: 'a' }); assert.equal(mounts.ownerOf(c), 'other');
  assert.equal(mounts.count(), 3); assert.equal(mounts.count({ id: 1, realm: 'a' }), 2); assert.equal(mounts.count('other'), 1);
  assert.equal(mounts.count('absent'), 0); assert.deepEqual(mounts.mounts('absent'), []);
  assert.equal(mounts.lookup('missing'), null); assert.equal(mounts.ownerOf('missing'), null);
  assert.ok(Object.isFrozen(mounts.mounts('other')));
});
test('mounts release removes bond before receipt and permits another owner afterward', () => {
  const { mounts, entities, events } = world(); const mount = entities.spawn('horse'); mounts.bond('hero', mount, [1]);
  const seen = receipts(events); events.subscribe('mount.released', () => assert.equal(mounts.lookup(mount), null));
  mounts.release(mount); assert.equal(mounts.count('hero'), 0); assert.equal(mounts.ownerOf(mount), null);
  assert.deepEqual(seen, [{ topic: 'released', data: { owner: 'hero', mount, cargo: [1] } }]); assert.ok(Object.isFrozen(seen[0].data.cargo));
  mounts.bond('rival', mount, null); assert.equal(mounts.ownerOf(mount), 'rival'); assert.equal(entities.exists(mount), true);
});
test('mounts cargo update replaces in place without interpreting authored trust or name', () => {
  const { mounts, entities, events } = world(); const mount = entities.spawn('horse'); mounts.bond('hero', mount, { trust: 1 });
  const previous = mounts.lookup(mount); const seen = receipts(events); const cargo = { arbitrary: [false, null], trust: 'not a number' };
  mounts.update(mount, cargo); assert.deepEqual(mounts.lookup(mount), { owner: 'hero', mount, cargo });
  assert.deepEqual(seen, [{ topic: 'updated', data: { mount, previous, data: { owner: 'hero', mount, cargo } } }]);
  assert.equal(previous.cargo.trust, 1); assert.equal(mounts.count(), 1); cargo.arbitrary.push(7);
  assert.deepEqual(mounts.lookup(mount).cargo.arbitrary, [false, null]); assert.ok(Object.isFrozen(seen[0].data.data.cargo));
});
test('mounts retirement silently drops only the bonded individual including during receipt dispatch', () => {
  const { mounts, entities, events } = world(); const a = entities.spawn('horse'); const b = entities.spawn('horse');
  mounts.bond('hero', a, {}); mounts.bond('hero', b, {}); const seen = receipts(events);
  entities.retire(a); assert.equal(mounts.lookup(a), null); assert.equal(mounts.count(), 1); assert.deepEqual(seen, []);
  const c = entities.spawn('elk'); events.subscribe('mount.bonded', row => entities.retire(row.mount)); mounts.bond('hero', c, null);
  assert.equal(mounts.lookup(c), null); assert.equal(mounts.ownerOf(b), 'hero'); assert.deepEqual(seen.map(row => row.topic), ['bonded']);
});
test('mounts save restore round trip preserves bonds and cargo as silent fresh authority', () => {
  const a = world(); const mount = a.entities.spawn('horse'); a.mounts.bond(null, mount, { nested: [false, 0, null] });
  const saved = JSON.parse(JSON.stringify(a.mounts.snapshot())); const events = new EventBus(); const seen = receipts(events);
  const entities = EntityRegistry.restore(a.entities.snapshot(), { events }); const restored = MountSystem.restore(saved, { entities, events });
  assert.notEqual(restored, a.mounts); assert.deepEqual(restored.snapshot(), saved); assert.deepEqual(seen, []);
  saved.bonds[0].cargo.nested.push('external'); assert.equal(restored.lookup(mount).cargo.nested.length, 3);
  assert.equal(restored.count(null), 1); entities.retire(mount); assert.deepEqual(restored.snapshot(), { bonds: [] });
  assert.deepEqual(seen, []); assert.equal(a.mounts.count(), 1);
});
test('mounts released bonds accumulate no history or tombstones across repeated rebonding', () => {
  const { mounts, entities } = world(); const mount = entities.spawn('horse');
  for (let n = 0; n < 100; n++) { mounts.bond('owner:' + n, mount, { n }); mounts.release(mount); }
  assert.deepEqual(mounts.snapshot(), { bonds: [] }); assert.equal(mounts.count(), 0); assert.equal(mounts.count('owner:99'), 0);
});
test('mounts failed updates exits and malformed cargo are atomic operation-named refusals', () => {
  const { mounts, entities, events } = world(); const mount = entities.spawn('horse'); mounts.bond(false, mount, null);
  const before = mounts.snapshot(); const seen = receipts(events);
  assert.throws(() => mounts.update('missing', {}), /mounts.update/); assert.throws(() => mounts.release('missing'), /mounts.release/);
  assert.throws(() => mounts.update(mount, { bad: undefined }), /mounts.update/);
  const other = entities.spawn('horse'); assert.throws(() => mounts.bond('hero', other, () => {}), /mounts.bond/);
  assert.deepEqual(mounts.snapshot(), before); assert.deepEqual(seen, []);
});
test('mounts restore rejects duplicate dead and extra-field snapshots before subscribing', () => {
  const { entities } = world(); const mount = entities.spawn('horse'); const row = { owner: 'hero', mount, cargo: {} }; let subscriptions = 0;
  const services = { entities, events: { publish() {}, subscribe() { subscriptions++; } } };
  for (const data of [{ bonds: [row, row] }, { bonds: [{ ...row, mount: 'item:1' }] }, { bonds: [], riding: true }, { bonds: [{ ...row, extra: true }] }, { bonds: null }]) assert.throws(() => MountSystem.restore(data, services), /mounts.restore/);
  assert.equal(subscriptions, 0);
});
test('mounts ordinary receipt observers cannot reenter authored mutations', () => {
  const { mounts, entities, events } = world(); const mount = entities.spawn('horse'); let refusal;
  events.subscribe('mount.bonded', () => { try { mounts.release(mount); } catch (error) { refusal = error; } });
  mounts.bond('hero', mount, null); assert.match(refusal.message, /mounts.release.*progress/); assert.equal(mounts.count(), 1);
});
