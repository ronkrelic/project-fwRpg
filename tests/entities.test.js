/**
 * Explicit population, durable serial lineage and silent reconstruction contracts.
 * No fixture peers exist: entity lifecycle is not inventory, combat or minds.
 * @module tests/entities
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EntityRegistry } from '../src/systems/entities.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';

/** A real ordinary bus, never a transaction or lifecycle scheduler. */
function world() { const events = new EventBus(); return { events, entities: new EntityRegistry({ events }) }; }

test('entities: spawn mints unique skeletal identities with authored kinds', () => {
  const { entities } = world();
  const a = entities.spawn('rat'); const b = entities.spawn('rat'); const c = entities.spawn('unregistered-variant');
  assert.equal(new Set([a, b, c]).size, 3);
  assert.deepEqual(entities.lookup(a), { identity: a, kind: 'rat' });
  assert.deepEqual(entities.lookup(c), { identity: c, kind: 'unregistered-variant' });
  assert.equal(entities.count(), 3);
});

test('entities: retire removes and unknown retire names its operation', () => {
  const { entities } = world(); const id = entities.spawn('rat');
  entities.retire(id);
  assert.equal(entities.exists(id), false); assert.equal(entities.lookup(id), null);
  assert.equal(entities.count(), 0);
  const before = entities.snapshot();
  assert.throws(() => entities.retire(id), /entities\.retire/);
  assert.deepEqual(entities.snapshot(), before);
});

test('entities: plain lookups and derived counts follow the live population', () => {
  const { entities } = world(); const a = entities.spawn('rat'); entities.spawn('rat'); entities.spawn('__proto__');
  assert.equal(entities.exists(a), true); assert.equal(entities.exists('missing'), false);
  assert.equal(entities.lookup('missing'), null);
  assert.deepEqual(entities.countsByKind(), [{ kind: 'rat', count: 2 }, { kind: '__proto__', count: 1 }]);
  entities.retire(a);
  assert.deepEqual(entities.countsByKind(), [{ kind: 'rat', count: 1 }, { kind: '__proto__', count: 1 }]);
});

test('entities: no death history accumulates when all individuals leave', () => {
  const { entities } = world();
  for (let i = 0; i < 100; i++) entities.retire(entities.spawn('rat'));
  assert.deepEqual(entities.snapshot(), { identity: { prefix: 'entity', nextSerial: 101 }, records: [] });
  assert.deepEqual(entities.countsByKind(), []);
});

test('entities: serial continuation survives empty and repeated save restores', () => {
  const { entities, events } = world(); const first = entities.spawn('rat'); entities.retire(first);
  const restored = EntityRegistry.restore(JSON.parse(JSON.stringify(entities.snapshot())), { events });
  const second = restored.spawn('rat'); assert.notEqual(second, first);
  restored.retire(second);
  const again = EntityRegistry.restore(restored.snapshot(), { events });
  assert.equal(again.spawn('rat'), 'entity:3');
});

test('entities: exact population round trip preserves holes, namespace and high water', () => {
  const { events } = world(); const entities = new EntityRegistry({ events, ids: new SerialIdGenerator('world', 40) });
  const a = entities.spawn('rat'); const b = entities.spawn('bat'); entities.spawn('rat'); entities.retire(b);
  const saved = JSON.parse(JSON.stringify(entities.snapshot())); const restored = EntityRegistry.restore(saved, { events });
  assert.deepEqual(restored.snapshot(), saved); assert.deepEqual(restored.lookup(a), entities.lookup(a));
  assert.equal(restored.spawn('bat'), 'world:43'); assert.equal(entities.count(), 2);
});

test('entities: restore constructs fresh authority silently without replaying events', () => {
  const { entities, events } = world(); const id = entities.spawn('rat'); const seen = [];
  for (const topic of ['entity.spawned', 'entity.retired']) events.subscribe(topic, value => seen.push(value));
  const restored = EntityRegistry.restore(entities.snapshot(), { events });
  assert.notEqual(restored, entities); assert.deepEqual(seen, []);
  restored.retire(id); assert.equal(entities.exists(id), true); assert.equal(seen.length, 1);
});

test('entities: ordinary spawn and retire events expose committed skeletal records', () => {
  const { entities, events } = world(); const seen = [];
  // Record observations; assert outside callbacks because EventBus isolates listeners.
  for (const topic of ['entity.spawned', 'entity.retired']) events.subscribe(topic, record => {
    seen.push({ topic, record, exists: entities.exists(record.identity), count: entities.count(), frozen: Object.isFrozen(record) });
  });
  const id = entities.spawn('rat'); entities.retire(id);
  assert.deepEqual(seen, [
    { topic: 'entity.spawned', record: { identity: id, kind: 'rat' }, exists: true, count: 1, frozen: true },
    { topic: 'entity.retired', record: { identity: id, kind: 'rat' }, exists: false, count: 0, frozen: true }
  ]);
  assert.throws(() => entities.retire(id), /retire/); assert.equal(seen.length, 2);
});

test('entities: authored JSON kinds are isolated, immutable and grouped structurally', () => {
  const { entities } = world(); const kind = { species: 'rat', variation: ['red'] }; const id = entities.spawn(kind);
  kind.variation.push('outside'); entities.spawn({ variation: ['red'], species: 'rat' });
  assert.deepEqual(entities.lookup(id).kind, { species: 'rat', variation: ['red'] });
  assert.throws(() => entities.lookup(id).kind.variation.push('edit'), TypeError);
  assert.deepEqual(entities.countsByKind(), [{ kind: { species: 'rat', variation: ['red'] }, count: 2 }]);
  const saved = entities.snapshot(); saved.records[0].kind.species = 'outside'; saved.identity.nextSerial = 1;
  assert.equal(entities.lookup(id).kind.species, 'rat'); assert.equal(entities.spawn(null), 'entity:3');
});

test('entities: malformed colliding or noncanonical restored identities refuse', () => {
  const { entities, events } = world(); entities.spawn('rat'); const good = entities.snapshot();
  const bad = [
    { ...good, identity: { prefix: 'entity', nextSerial: 1 } },
    { ...good, records: [...good.records, ...good.records] },
    { ...good, records: [{ identity: 'entity:01', kind: 'rat' }] },
    { ...good, records: [{ identity: 'foreign:1', kind: 'rat' }] },
    { ...good, records: [{ ...good.records[0], payload: {} }] },
    { ...good, history: [] },
    { ...good, identity: { prefix: 'entity', nextSerial: 1.5 } }
  ];
  for (const state of bad) assert.throws(() => EntityRegistry.restore(state, { events }));
  assert.deepEqual(entities.snapshot(), good);
});
