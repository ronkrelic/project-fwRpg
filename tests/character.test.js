/**
 * Character lifecycle and hostile-data contracts over real stat/registry services.
 * These deterministic tests compare the complete stat snapshot on failure, including
 * modifier identities, rather than accepting an exception as proof of atomicity.
 * @module tests/character
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { CharacterSystem, registerRace, registerClass } from '../src/systems/character.js';

/** Shared definitions never imply shared identity or stat state. */
function world() {
  const registry = new DefinitionRegistry();
  registerStat(registry, { key: 'power', name: 'Power', base: 2 });
  registerRace(registry, { key: 'elf', name: 'Elf', description: 'Authored race', modifiers: [{ stat: 'power', value: 1 }] });
  registerClass(registry, { key: 'warrior', name: 'Warrior', modifiers: [{ stat: 'power', value: 3 }] });
  registerClass(registry, { key: 'commoner', name: 'Commoner', modifiers: [] });
  return actor(registry);
}
/** Use exclusive block IDs, not the reserved race/class recipe namespaces. */
function actor(registry) {
  const events = new EventBus();
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('stat'), keys: ['power'] });
  const services = { races: registry, classes: registry, stats, events };
  return { registry, events, stats, services, character: new CharacterSystem(services) };
}
/** Capture every authority this operation is allowed to affect. */
function state(w) { return { identity: w.character.who(), stats: w.stats.snapshot() }; }
/** Rejection must preserve identity, recipes, bases and serial continuation. */
function unchanged(w, action, pattern = /./) {
  const before = state(w); assert.throws(action, pattern); assert.deepEqual(state(w), before);
}
const hero = { name: 'Hero', race: 'elf', class: 'warrior' };

test('character lifecycle across two characters has frozen coherent receipts and independent identities', () => {
  const a = world(); const b = actor(a.registry); const seen = []; const observerErrors = [];
  // Listener assertions must not disappear inside EventBus's isolated error return.
  const publish = a.events.publish.bind(a.events);
  a.events.publish = (topic, payload) => {
    const errors = publish(topic, payload); observerErrors.push(...errors); return errors;
  };
  assert.equal(a.character.who(), null); assert.throws(() => a.character.snapshot(), /not been created/);
  a.events.subscribe('character.created', receipt => {
    assert.ok(Object.isFrozen(receipt)); assert.deepEqual(a.character.who(), receipt);
    assert.equal(a.stats.get('power'), 6); seen.push(receipt);
    assert.throws(() => a.character.create(hero), /progress/);
    assert.throws(() => a.character.snapshot(), /progress/);
  });
  a.events.subscribe('stat.changed', () => {
    assert.deepEqual(a.character.who(), hero); assert.equal(a.stats.get('power'), 6);
  });
  const receipt = a.character.create(hero);
  assert.deepEqual(receipt, hero); assert.ok(Object.isFrozen(receipt)); assert.equal(seen.length, 1);
  assert.equal(b.character.who(), null); assert.equal(b.stats.get('power'), 2);
  b.character.create({ name: 'Other', race: 'elf', class: 'commoner' });
  assert.equal(b.stats.get('power'), 3); assert.deepEqual(a.character.who(), hero);
  assert.deepEqual(a.stats.snapshot().modifiers.map(m => m.source), ['race:elf', 'class:warrior']);
  // Check errors outside publication, including recursive creation/save guards.
  assert.equal(seen.length, 1); assert.deepEqual(observerErrors, []);
});

test('bad CLASS stat after a valid race leaves no identity, recipes, events or allocated IDs', () => {
  const w = world(); const seen = [];
  registerClass(w.registry, { key: 'bad', name: 'Bad', modifiers: [{ stat: 'missing', value: 4 }] });
  for (const event of ['stat.changed', 'character.created']) w.events.subscribe(event, x => seen.push(x));
  unchanged(w, () => w.character.create({ ...hero, class: 'bad' }), /missing/);
  assert.equal(w.character.who(), null); assert.deepEqual(seen, []);
  w.character.create(hero); assert.equal(w.stats.get('power'), 6);
});

test('invalid class modifier and combined arithmetic overflow reject the entire package batch', () => {
  const w = world();
  w.registry.register('bad', { key: 'bad', name: 'Bad', modifiers: [{ stat: 'power', value: '3' }] });
  unchanged(w, () => w.character.create({ ...hero, class: 'bad' }), /finite/);
  // Individually finite authored numbers can still overflow when stats combines them.
  w.stats.setBase('power', Number.MAX_VALUE);
  registerClass(w.registry, { key: 'huge', name: 'Huge', modifiers: [{ stat: 'power', value: Number.MAX_VALUE }] });
  unchanged(w, () => w.character.create({ ...hero, class: 'huge' }), /overflow|finite/i);
});

test('rename, reclass, rerace and repeated creation reject without changing permanent identity', () => {
  const w = world(); const receipt = w.character.create(hero);
  for (const action of [() => w.character.rename('Other'), () => w.character.reclass('commoner'),
    () => w.character.rerace('human'), () => w.character.create(hero)]) unchanged(w, action, /permanent/);
  assert.throws(() => { receipt.name = 'Other'; }, TypeError);
  assert.throws(() => { w.character.who().race = 'human'; }, TypeError);
  assert.throws(() => { receipt.class = 'commoner'; }, TypeError);
});

test('name creation trims ends only and rejects empty, whitespace and nonstring input', () => {
  const w = world();
  for (const value of ['', '  \n\t', null, 3, {}, []]) unchanged(w, () => w.character.create({ ...hero, name: value }), /name/);
  const result = w.character.create({ ...hero, name: '  A  B  ' }); assert.equal(result.name, 'A  B');
  assert.equal(w.character.snapshot().name, 'A  B');
});

test('both registered keys are required and commoner is ordinary empty class data', () => {
  const w = world();
  for (const input of [{ name: 'Hero', race: 'elf' }, { name: 'Hero', class: 'commoner' },
    { ...hero, race: 'unknown' }, { ...hero, class: 'unknown' }, { ...hero, class: '' }, { ...hero, age: 20 }]) {
    unchanged(w, () => w.character.create(input));
  }
  w.character.create({ ...hero, class: 'commoner' });
  assert.equal(w.stats.get('power'), 3); assert.equal(w.character.who().class, 'commoner');
  assert.deepEqual(w.stats.snapshot().modifiers.map(m => m.id), ['race:elf']);
});

test('package registration rejects unknown vocabulary, invalid shape and duplicate keys without insertion', () => {
  const w = world(); const before = w.character.classes();
  for (const extra of [{ grants: ['fire'] }, { pools: [] }, { modifiers: null },
    { modifiers: [{ stat: 'power', value: Infinity }] }, { modifiers: [{ stat: 'power', value: 1, type: 'percent' }] },
    { description: 4 }, { modifiers: [{ stat: '', value: 1 }] }]) {
    assert.throws(() => registerClass(w.registry, { key: 'invalid', name: 'Invalid', modifiers: [], ...extra }));
    assert.equal(w.registry.has('invalid'), false); assert.deepEqual(w.character.classes(), before);
  }
  assert.throws(() => registerRace(w.registry, { key: 'elf', name: 'Duplicate', modifiers: [] }), /Duplicate/);
  assert.equal(w.character.races().length, 1);
});

test('package catalogs are frozen isolated authored data and generic keys validate on consumption', () => {
  const w = world(); const input = { key: 'dwarf', name: 'Dwarf', modifiers: [{ stat: 'power', value: 2 }] };
  registerRace(w.registry, input); input.modifiers[0].value = 99;
  assert.equal(w.character.races()[1].modifiers[0].value, 2);
  assert.ok(Object.isFrozen(w.character.races())); assert.ok(Object.isFrozen(w.character.races()[1].modifiers[0]));
  const other = world(); assert.equal(other.character.races().length, 1);
  w.registry.register('generic', { key: 'generic', name: 'Generic', modifiers: [] });
  const c = new CharacterSystem({ ...w.services, raceKeys: ['generic'] }); assert.equal(c.races().length, 3);
  assert.throws(() => new CharacterSystem({ ...w.services, raceKeys: ['elf', 'elf'] }), /Unique/);
  w.registry.register('mismatch', { key: 'wrong', name: 'Wrong', modifiers: [] });
  unchanged(w, () => w.character.create({ ...hero, race: 'mismatch' }), /mismatch/);
});

test('snapshot round trip restores only identity, never duplicates stat recipes or emits lifecycle events', () => {
  const w = world(); w.character.create(hero); const snapshot = w.character.snapshot(); const before = w.stats.snapshot();
  const seen = []; w.events.subscribe('character.created', row => seen.push(row));
  const restored = CharacterSystem.restore(snapshot, w.services);
  assert.deepEqual(restored.who(), hero); assert.deepEqual(w.stats.snapshot(), before); assert.deepEqual(seen, []);
  snapshot.name = 'Edited copy'; assert.equal(restored.who().name, 'Hero'); assert.equal(w.character.who().name, 'Hero');
  assert.throws(() => restored.create(hero), /permanent/);
  // Stats-free restore proves that identity really can lead the save coordinator.
  const inert = CharacterSystem.restore(hero, { races: w.registry, classes: w.registry, events: w.events });
  assert.deepEqual(inert.snapshot(), hero); assert.ok(Object.isFrozen(inert.who()));
});

test('restore rejects malformed snapshots and unknown definitions without touching live state', () => {
  const w = world(); w.character.create(hero);
  for (const input of [null, [], {}, { ...hero, name: '' }, { ...hero, name: ' Hero ' }, { ...hero, race: 'missing' },
    { ...hero, class: 'missing' }, { ...hero, class: ['warrior'] }, { ...hero, version: 1 }, { ...hero, modifiers: [] }]) {
    unchanged(w, () => CharacterSystem.restore(input, w.services));
  }
  const accessor = { ...hero }; Object.defineProperty(accessor, 'name', { enumerable: true, get() { throw new Error('must not run'); } });
  unchanged(w, () => CharacterSystem.restore(accessor, w.services), /data properties/);
});

test('service validation, reserved recipe collisions and missing stats reject before identity mutation', () => {
  const w = world();
  for (const extra of [{ events: null }, { races: null }, { classes: null }, { stats: {} }, { classKeys: ['missing'] }]) {
    assert.throws(() => new CharacterSystem({ ...w.services, ...extra }));
  }
  const c = new CharacterSystem({ races: w.registry, classes: w.registry, events: w.events });
  assert.throws(() => c.create(hero), /Stats service/); assert.equal(c.who(), null);
  w.stats.applyModifier({ id: 'class:warrior', source: 'reserved', effects: [{ key: 'power', type: 'flat', value: 0 }] });
  unchanged(w, () => w.character.create(hero), /Duplicate/);
});

test('interleaved characters restore independently and do not reapply packages to fresh stats', () => {
  const a = world(); const b = actor(a.registry); a.character.create(hero);
  b.character.create({ ...hero, name: 'Commoner', class: 'commoner' });
  const stats = StatBlock.restore(a.stats.snapshot(), { registry: a.registry, events: a.events });
  const c = CharacterSystem.restore(a.character.snapshot(), { ...a.services, stats });
  b.stats.setBase('power', 10); assert.equal(b.stats.get('power'), 11);
  assert.equal(stats.get('power'), 6); assert.equal(a.stats.get('power'), 6); assert.deepEqual(c.who(), hero);
});
