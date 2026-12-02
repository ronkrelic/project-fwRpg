/** Pet bond contracts use real population/events; no movement or pet simulation. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { PetSystem } from '../src/systems/pets.js';

/** Independent services make every test's notifications and population explicit. */
function world() {
  const events = new EventBus(); const entities = new EntityRegistry({ events });
  return { events, entities, pets: new PetSystem({ entities, events }) };
}
/** Capture only authored bond receipts, never ordinary population notifications. */
function receipts(events) {
  const seen = [];
  for (const topic of ['bonded', 'updated', 'released', 'selected']) events.subscribe('pet.' + topic, data => seen.push({ topic, data }));
  return seen;
}

test('pets bond records opaque owner and cargo verbatim with frozen detached receipt', () => {
  const { pets, entities, events } = world(); const pet = entities.spawn('horse');
  const seen = receipts(events); const owner = { game: ['hero', false] };
  const cargo = { name: 'Ash', trust: { stage: 0 }, riding: 'opaque cargo, not framework state', odd: [null, false, 0] };
  pets.bond(owner, pet, cargo);
  const expected = { owner, pet, cargo };
  assert.deepEqual(pets.lookup(pet), expected); assert.deepEqual(seen, [{ topic: 'bonded', data: expected }]);
  assert.ok(Object.isFrozen(seen[0].data.cargo.trust)); assert.ok(Object.isFrozen(pets.lookup(pet)));
  cargo.trust.stage = 99; owner.game.push('changed');
  assert.equal(pets.lookup(pet).cargo.trust.stage, 0); assert.equal(pets.ownerOf(pet).game.length, 2);
  assert.notEqual(seen[0].data, pets.lookup(pet));
});
test('pets bond refuses an already bonded pet naming operation without mutation or receipts', () => {
  const { pets, entities, events } = world(); const pet = entities.spawn('horse');
  pets.bond('hero', pet, null); const before = pets.snapshot(); const seen = receipts(events);
  for (const owner of ['hero', 'rival']) assert.throws(() => pets.bond(owner, pet, { trust: 9 }), /pets.bond.*already bonded/);
  assert.deepEqual(pets.snapshot(), before); assert.deepEqual(seen, []);
});
test('pets bond refuses unknown retired and non-population identities naming operation', () => {
  const { pets, entities, events } = world(); const retired = entities.spawn('horse'); entities.retire(retired);
  const seen = receipts(events);
  for (const identity of ['entity:999', 'item:1', 'hero', retired, null]) assert.throws(() => pets.bond('hero', identity, {}), /pets.bond.*live population/);
  assert.deepEqual(pets.snapshot(), { bonds: [], selections: [] }); assert.deepEqual(seen, []);
});
test('pets stable supports many pets and derived readers in both directions plus counts', () => {
  const { pets, entities } = world(); const a = entities.spawn('horse'); const b = entities.spawn('yak'); const c = entities.spawn('elk');
  pets.bond({ id: 1, realm: 'a' }, a, []); pets.bond({ realm: 'a', id: 1 }, b, false); pets.bond('other', c, 0);
  assert.deepEqual(pets.pets({ realm: 'a', id: 1 }).map(row => row.pet), [a, b]);
  assert.deepEqual(pets.ownerOf(a), { id: 1, realm: 'a' }); assert.equal(pets.ownerOf(c), 'other');
  assert.equal(pets.count(), 3); assert.equal(pets.count({ id: 1, realm: 'a' }), 2); assert.equal(pets.count('other'), 1);
  assert.equal(pets.count('absent'), 0); assert.deepEqual(pets.pets('absent'), []);
  assert.equal(pets.lookup('missing'), null); assert.equal(pets.ownerOf('missing'), null);
  assert.ok(Object.isFrozen(pets.pets('other')));
});
test('pets release removes bond before receipt and permits another owner afterward', () => {
  const { pets, entities, events } = world(); const pet = entities.spawn('horse'); pets.bond('hero', pet, [1]);
  const seen = receipts(events); events.subscribe('pet.released', () => assert.equal(pets.lookup(pet), null));
  pets.release(pet); assert.equal(pets.count('hero'), 0); assert.equal(pets.ownerOf(pet), null);
  assert.deepEqual(seen, [{ topic: 'released', data: { owner: 'hero', pet, cargo: [1] } }]); assert.ok(Object.isFrozen(seen[0].data.cargo));
  pets.bond('rival', pet, null); assert.equal(pets.ownerOf(pet), 'rival'); assert.equal(entities.exists(pet), true);
});
test('pets cargo update replaces in place without interpreting authored trust or name', () => {
  const { pets, entities, events } = world(); const pet = entities.spawn('horse'); pets.bond('hero', pet, { trust: 1 });
  const previous = pets.lookup(pet); const seen = receipts(events); const cargo = { arbitrary: [false, null], trust: 'not a number' };
  pets.update(pet, cargo); assert.deepEqual(pets.lookup(pet), { owner: 'hero', pet, cargo });
  assert.deepEqual(seen, [{ topic: 'updated', data: { pet, previous, data: { owner: 'hero', pet, cargo } } }]);
  assert.equal(previous.cargo.trust, 1); assert.equal(pets.count(), 1); cargo.arbitrary.push(7);
  assert.deepEqual(pets.lookup(pet).cargo.arbitrary, [false, null]); assert.ok(Object.isFrozen(seen[0].data.data.cargo));
});
test('pets retirement silently drops only the bonded individual including during receipt dispatch', () => {
  const { pets, entities, events } = world(); const a = entities.spawn('horse'); const b = entities.spawn('horse');
  pets.bond('hero', a, {}); pets.bond('hero', b, {}); const seen = receipts(events);
  entities.retire(a); assert.equal(pets.lookup(a), null); assert.equal(pets.count(), 1); assert.deepEqual(seen, []);
  const c = entities.spawn('elk'); events.subscribe('pet.bonded', row => entities.retire(row.pet)); pets.bond('hero', c, null);
  assert.equal(pets.lookup(c), null); assert.equal(pets.ownerOf(b), 'hero'); assert.deepEqual(seen.map(row => row.topic), ['bonded']);
});
test('pets save restore round trip preserves bonds and cargo as silent fresh authority', () => {
  const a = world(); const pet = a.entities.spawn('horse'); a.pets.bond(null, pet, { nested: [false, 0, null] });
  const saved = JSON.parse(JSON.stringify(a.pets.snapshot())); const events = new EventBus(); const seen = receipts(events);
  const entities = EntityRegistry.restore(a.entities.snapshot(), { events }); const restored = PetSystem.restore(saved, { entities, events });
  assert.notEqual(restored, a.pets); assert.deepEqual(restored.snapshot(), saved); assert.deepEqual(seen, []);
  saved.bonds[0].cargo.nested.push('external'); assert.equal(restored.lookup(pet).cargo.nested.length, 3);
  assert.equal(restored.count(null), 1); entities.retire(pet); assert.deepEqual(restored.snapshot(), { bonds: [], selections: [] });
  assert.deepEqual(seen, []); assert.equal(a.pets.count(), 1);
});
test('pets released bonds accumulate no history or tombstones across repeated rebonding', () => {
  const { pets, entities } = world(); const pet = entities.spawn('horse');
  for (let n = 0; n < 100; n++) { pets.bond('owner:' + n, pet, { n }); pets.release(pet); }
  assert.deepEqual(pets.snapshot(), { bonds: [], selections: [] }); assert.equal(pets.count(), 0); assert.equal(pets.count('owner:99'), 0);
});
test('pets failed updates exits and malformed cargo are atomic operation-named refusals', () => {
  const { pets, entities, events } = world(); const pet = entities.spawn('horse'); pets.bond(false, pet, null);
  const before = pets.snapshot(); const seen = receipts(events);
  assert.throws(() => pets.update('missing', {}), /pets.update/); assert.throws(() => pets.release('missing'), /pets.release/);
  assert.throws(() => pets.update(pet, { bad: undefined }), /pets.update/);
  const other = entities.spawn('horse'); assert.throws(() => pets.bond('hero', other, () => {}), /pets.bond/);
  assert.deepEqual(pets.snapshot(), before); assert.deepEqual(seen, []);
});
test('pets restore rejects duplicate dead and extra-field snapshots before subscribing', () => {
  const { entities } = world(); const pet = entities.spawn('horse'); const row = { owner: 'hero', pet, cargo: {} }; let subscriptions = 0;
  const services = { entities, events: { publish() {}, subscribe() { subscriptions++; } } };
  for (const data of [{ bonds: [row, row], selections: [] }, { bonds: [{ ...row, pet: 'item:1' }], selections: [] }, { bonds: [], selections: [], riding: true }, { bonds: [{ ...row, extra: true }], selections: [] }, { bonds: null, selections: [] }]) assert.throws(() => PetSystem.restore(data, services), /pets.restore/);
  assert.equal(subscriptions, 0);
});
test('pets ordinary receipt observers cannot reenter authored mutations', () => {
  const { pets, entities, events } = world(); const pet = entities.spawn('horse'); let refusal;
  events.subscribe('pet.bonded', () => { try { pets.release(pet); } catch (error) { refusal = error; } });
  pets.bond('hero', pet, null); assert.match(refusal.message, /pets.release.*progress/); assert.equal(pets.count(), 1);
});

/** Active selection is a saved fact independent of authored cargo. */
test('pets select swaps one active pet per opaque owner with frozen receipts', () => {
  const { pets, entities, events } = world(); const a = entities.spawn('wolf'); const b = entities.spawn('owl');
  const c = entities.spawn('fox'); const owner = { id: ['hero'], realm: 1 };
  pets.bond(owner, a, null); pets.bond({ realm: 1, id: ['hero'] }, b, 0); pets.bond('rival', c, false);
  const seen = receipts(events); assert.equal(pets.active(owner), null);
  pets.select(owner, a); pets.select(owner, b); pets.select('rival', c);
  assert.equal(pets.active(owner), b); assert.equal(pets.active('rival'), c); assert.equal(pets.count(owner), 2);
  assert.deepEqual(pets.snapshot().selections, [b, c]);
  assert.deepEqual(seen[1].data, { owner, pet: b, previous: a });
  assert.ok(Object.isFrozen(seen[1].data.owner.id));
  pets.update(b, { active: false }); assert.equal(pets.active(owner), b);
});
test('pets select refuses unbonded non-population and wrong-owner pets naming operation atomically', () => {
  const { pets, entities, events } = world(); const a = entities.spawn('wolf'); const b = entities.spawn('owl');
  pets.bond('hero', a, null); pets.select('hero', a); const before = pets.snapshot(); const seen = receipts(events);
  for (const id of [b, 'item:1', 'entity:999', null]) assert.throws(() => pets.select('hero', id), /pets.select/);
  assert.throws(() => pets.select('rival', a), /pets.select.*owner/);
  assert.deepEqual(pets.snapshot(), before); assert.deepEqual(seen, []);
});
test('pets release and retirement silently drop active selection while other bonds stay', () => {
  const { pets, entities, events } = world(); const a = entities.spawn('wolf'); const b = entities.spawn('owl');
  pets.bond('hero', a, null); pets.bond('hero', b, false); pets.select('hero', a); const seen = receipts(events);
  pets.release(a); assert.equal(pets.active('hero'), null); assert.equal(pets.count('hero'), 1);
  assert.deepEqual(seen.map(r => r.topic), ['released']);
  pets.bond('rival', a, {}); pets.select('hero', b); seen.length = 0;
  entities.retire(b); assert.equal(pets.active('hero'), null); assert.equal(pets.ownerOf(a), 'rival');
  assert.deepEqual(seen, []); assert.deepEqual(pets.snapshot().selections, []);
});
test('pets save restore preserves active selection and cargo with silent fresh retirement binding', () => {
  const a = world(); const pet = a.entities.spawn('wolf'); a.pets.bond(null, pet, { odd: [false, 0, null] }); a.pets.select(null, pet);
  const saved = JSON.parse(JSON.stringify(a.pets.snapshot())); const events = new EventBus(); const seen = receipts(events);
  const entities = EntityRegistry.restore(a.entities.snapshot(), { events }); const restored = PetSystem.restore(saved, { entities, events });
  assert.notEqual(restored, a.pets); assert.deepEqual(restored.snapshot(), saved); assert.equal(restored.active(null), pet);
  assert.deepEqual(seen, []); saved.selections.length = 0; assert.equal(restored.active(null), pet);
  entities.retire(pet); assert.equal(restored.active(null), null); assert.deepEqual(restored.snapshot(), { bonds: [], selections: [] });
  assert.deepEqual(seen, []); assert.equal(a.pets.active(null), pet);
});
test('pets restore names corrupt selections without backing bonds or with duplicate owners before subscribing', () => {
  const { pets, entities } = world(); const a = entities.spawn('wolf'); const b = entities.spawn('owl');
  pets.bond({ id: 1 }, a, null); pets.bond({ id: 1 }, b, false); let subscriptions = 0;
  const services = { entities, events: { publish() {}, subscribe() { subscriptions++; } } };
  for (const selections of [['item:1'], [a, a], [a, b], null]) assert.throws(() => PetSystem.restore({ ...pets.snapshot(), selections }, services), /pets.restore/);
  assert.equal(subscriptions, 0);
});
test('pets repeated active release accumulates neither selections nor bond history', () => {
  const { pets, entities } = world(); const pet = entities.spawn('wolf');
  for (let n = 0; n < 100; n++) { pets.bond({ n }, pet, [n]); pets.select({ n }, pet); pets.release(pet); }
  assert.deepEqual(pets.snapshot(), { bonds: [], selections: [] }); assert.equal(pets.active({ n: 99 }), null);
});
