/**
 * Deterministic knowledge contracts over the real stat, level, talent and ability
 * authorities. Failed operations compare every affected ledger, not just errors.
 * No test installs a casting gate inside AbilitySystem: game wiring uses knows.
 * @module tests/learned
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { ManualClock } from '../src/core/clock.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';
import { TalentSystem, registerTalent } from '../src/systems/talents.js';
import { AbilitySystem, registerAbility, registerEffect } from '../src/systems/abilities.js';
import { CharacterSystem, registerRace, registerClass } from '../src/systems/character.js';
import { LearnedSystem, registerLearningGate } from '../src/systems/learned.js';

/** Create valid abilities without coupling learning to effect resolution/costs. */
function spell(registry, key) {
  registerAbility(registry, { key, name: key, applications: [{ effect: 'boon', to: 'self' }], cooldown: 0 });
}
/** Bind independent real character authorities; shared definitions never share state. */
function character(registry, events = new EventBus()) {
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('stats'), keys: ['power'] });
  const leveling = new LevelState({ registry, stats, events, curve: 'curve' });
  const talents = new TalentSystem({ registry, stats, leveling, events });
  const learned = new LearnedSystem({ registry, stats, leveling, talents, events, keys: ['spark', 'ward'] });
  talents.bindLearned(learned);
  return { registry, events, stats, leveling, talents, learned };
}
/** Small authored world, hand-editable independently of any character ledger. */
function world() {
  const registry = new DefinitionRegistry();
  registerStat(registry, { key: 'power', name: 'Power', base: 2 });
  registerCurve(registry, { key: 'curve', name: 'Curve', thresholds: [0, 10, 20], growth: [[], [], []] });
  for (const key of ['spark', 'ward', 'expert']) spell(registry, key);
  registerTalent(registry, { key: 'study', name: 'Study', prerequisites: {}, effects: [] });
  registerLearningGate(registry, { key: 'expert', prerequisites: {
    minLevel: 2, statAtLeast: { stat: 'power', value: 4 }, talents: ['study']
  } });
  return character(registry);
}
/** All linked state must be unchanged on rejection, including stat recipe identity. */
function state(w) { return { learned: w.learned.snapshot(), stats: w.stats.snapshot(), talents: w.talents.snapshot() }; }
/** Compare before/after around one rejected operation; an error alone is insufficient. */
function unchanged(w, action, pattern) {
  const before = state(w); assert.throws(action, pattern); assert.deepEqual(state(w), before);
}

test('learned lifecycle across two characters preserves ordered frozen provenance and events', () => {
  const a = world(); const b = character(a.registry); const seen = [];
  a.events.subscribe('ability.learned', row => {
    assert.ok(Object.isFrozen(row)); assert.ok(a.learned.knows(row.key)); seen.push(row);
  });
  const receipt = a.learned.learn('spark', 'trainer');
  assert.deepEqual(receipt, { key: 'spark', reason: 'trainer' }); assert.ok(Object.isFrozen(receipt));
  a.learned.learn('ward'); b.learned.learn('ward', 'story');
  assert.deepEqual(a.learned.known(), ['spark', 'ward']); assert.deepEqual(b.learned.known(), ['ward']);
  assert.deepEqual(a.learned.list(), [{ key: 'spark', reason: 'trainer' }, { key: 'ward', reason: null }]);
  assert.ok(Object.isFrozen(a.learned.known())); assert.ok(Object.isFrozen(a.learned.list()[0]));
  assert.equal(seen.length, 2); assert.equal(b.learned.knows('spark'), false);
  unchanged(a, () => a.learned.learn('spark'), /already known/);
  assert.equal(seen.length, 2);
});

test('each fixed prerequisite fails with its own live reason and no knowledge mutation', () => {
  const w = world();
  const row = () => w.learned.available().find(row => row.key === 'expert');
  assert.deepEqual(row().unmet.map(p => p.type), ['minLevel', 'statAtLeast', 'talents']);
  unchanged(w, () => w.learned.learn('expert'), /Requires level 2.*Requires power at least 4.*Requires talent study/);
  w.leveling.grantXp(10);
  unchanged(w, () => w.learned.learn('expert'), /Requires power at least 4.*Requires talent study/);
  w.stats.applyModifier({ source: 'training', effects: [{ key: 'power', type: 'flat', value: 2 }] });
  unchanged(w, () => w.learned.learn('expert'), /Requires talent study/);
  w.talents.syncFromLeveling(); w.talents.choose('study');
  w.learned.learn('expert'); assert.equal(row().available, true);
});

test('ungated abilities need no optional authority and known means immediately castable', () => {
  const registry = new DefinitionRegistry(); const events = new EventBus(); spell(registry, 'spark');
  const learned = new LearnedSystem({ registry, events, keys: ['spark'] });
  learned.learn('spark'); assert.equal(learned.available()[0].known, true);
  // Casting stays the unchanged ability coordinator; no prepared/equipped state exists.
  registerStat(registry, { key: 'power', name: 'Power', base: 1 });
  registerEffect(registry, { key: 'boon', name: 'Boon', stacking: 'refresh', effects: [{ key: 'power', type: 'flat', value: 1 }] });
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('stat'), keys: ['power'] });
  const abilities = new AbilitySystem({ effects: registry, abilities: registry, targets: new Map([['hero', stats]]),
    self: 'hero', clock: new ManualClock(), events, ids: new SerialIdGenerator('cast') });
  assert.equal(learned.knows('spark'), true); abilities.activate('spark'); assert.equal(stats.get('power'), 2);
});

for (const [gate, pattern] of [
  [{ minLevel: 2 }, /Leveling service/],
  [{ statAtLeast: { stat: 'power', value: 4 } }, /Stats service/],
  [{ talents: ['study'] }, /Talents service/]
]) test('gated ability requires only its used authority: ' + Object.keys(gate)[0], () => {
  const registry = new DefinitionRegistry(); const events = new EventBus(); spell(registry, 'spark');
  registerLearningGate(registry, { key: 'spark', prerequisites: gate });
  const learned = new LearnedSystem({ registry, events });
  assert.throws(() => learned.learn('spark'), pattern); assert.deepEqual(learned.known(), []);
});

test('talent grants share one choice transaction and observers see complete ledgers', () => {
  const w = world(); const observations = [];
  registerLearningGate(w.registry, { key: 'ward', prerequisites: { talents: ['mage'] } });
  registerTalent(w.registry, { key: 'mage', name: 'Mage', prerequisites: {},
    effects: [{ key: 'power', type: 'flat', value: 1 }], grants: ['spark', 'ward'] });
  w.talents.syncFromLeveling();
  for (const topic of ['stat.changed', 'ability.learned', 'talent.chosen']) w.events.subscribe(topic, () => {
    observations.push({ known: w.learned.known(), owned: w.talents.owned(), spent: w.talents.pointsSpent, power: w.stats.get('power') });
  });
  w.talents.choose('mage');
  assert.deepEqual(w.learned.list(), [{ key: 'spark', reason: 'talent:mage' }, { key: 'ward', reason: 'talent:mage' }]);
  assert.equal(observations.length, 4);
  for (const row of observations) assert.deepEqual(row, { known: ['spark', 'ward'], owned: ['mage'], spent: 1, power: 3 });
});

for (const failure of ['unregistered', 'known', 'prerequisite']) test('second talent grant ' + failure + ' rolls back the ENTIRE choice', () => {
  const w = world(); let second = 'missing'; const events = [];
  if (failure === 'known') { w.learned.learn('ward'); second = 'ward'; }
  if (failure === 'prerequisite') second = 'expert';
  registerTalent(w.registry, { key: 'broken', name: 'Broken', prerequisites: {},
    effects: [{ key: 'power', type: 'flat', value: 9 }], grants: ['spark', second] });
  w.talents.syncFromLeveling();
  for (const topic of ['stat.changed', 'ability.learned', 'talent.chosen']) w.events.subscribe(topic, p => events.push(p));
  unchanged(w, () => w.talents.choose('broken'));
  assert.equal(w.learned.knows('spark'), false); assert.equal(w.talents.pointsSpent, 0);
  assert.equal(w.talents.pointsAvailable, 1); assert.equal(w.stats.get('power'), 2); assert.deepEqual(events, []);
});

test('stat transaction rejection also removes staged knowledge and preserves the choice ledger', () => {
  const w = world();
  registerTalent(w.registry, { key: 'mage', name: 'Mage', prerequisites: {}, effects: [], grants: ['spark'] });
  w.talents.syncFromLeveling();
  // The real service contract rejects before writing; force that late failure after
  // preflight to prove grantAll's rollback, rather than only its early validation.
  const original = w.stats.replaceModifiers;
  w.stats.replaceModifiers = () => { throw new Error('commit rejected'); };
  unchanged(w, () => w.talents.choose('mage'), /commit rejected/);
  w.stats.replaceModifiers = original;
  w.talents.choose('mage'); assert.equal(w.learned.knows('spark'), true);
});

test('no-grant talents retain the old path; granting talents need explicit wiring', () => {
  const w = world(); const bare = new TalentSystem({ registry: w.registry, stats: w.stats, leveling: w.leveling, events: w.events });
  bare.syncFromLeveling(); assert.equal(bare.choose('study'), 'study');
  registerTalent(w.registry, { key: 'mage', name: 'Mage', prerequisites: {}, effects: [], grants: ['spark'] });
  bare.awardPoints(1, 'story'); const before = bare.snapshot();
  assert.throws(() => bare.choose('mage'), /Learned authority/); assert.deepEqual(bare.snapshot(), before);
  assert.throws(() => bare.bindLearned({}), /Learned authority/);
  assert.throws(() => w.talents.bindLearned(new LearnedSystem({ registry: w.registry, events: w.events })), /already bound/);
});

test('snapshot restore preserves permanent knowledge after a real qualifying buff expires', () => {
  const w = world(); const clock = new ManualClock();
  registerEffect(w.registry, { key: 'boon', name: 'Boon', stacking: 'refresh', duration: 5,
    effects: [{ key: 'power', type: 'flat', value: 4 }] });
  registerLearningGate(w.registry, { key: 'spark', prerequisites: { statAtLeast: { stat: 'power', value: 6 } } });
  const abilities = new AbilitySystem({ effects: w.registry, abilities: w.registry, targets: new Map([['hero', w.stats]]),
    self: 'hero', clock, events: w.events, ids: new SerialIdGenerator('cast') });
  abilities.apply('boon'); w.learned.learn('spark', 'buff trial');
  const saved = JSON.parse(JSON.stringify(w.learned.snapshot()));
  clock.advance(5); abilities.tick(); assert.equal(w.stats.get('power'), 2);
  const seen = []; w.events.subscribe('ability.learned', p => seen.push(p));
  const restored = LearnedSystem.restore(saved, { registry: w.registry, events: w.events });
  assert.deepEqual(restored.list(), w.learned.list()); assert.equal(restored.knows('spark'), true);
  // Full enumeration also checks UNKNOWN gated abilities (expert needs services).
  // Supply the live peers for that listing; the known spark bypasses its expired gate.
  const listing = LearnedSystem.restore(saved, w).available();
  assert.equal(listing.find(row => row.key === 'spark').available, true); assert.deepEqual(seen, []);
  saved.known[0].reason = 'edited'; assert.equal(restored.list()[0].reason, 'buff trial');
});

test('malformed snapshots and missing definitions reject without touching live state', () => {
  const w = world(); w.learned.learn('spark');
  for (const input of [null, [], {}, { known: null }, { known: [], extra: true },
    { known: [{ key: 'spark' }] }, { known: [{ key: 'spark', reason: 1 }] },
    { known: [{ key: 'missing', reason: null }] },
    { known: [{ key: 'spark', reason: null }, { key: 'spark', reason: null }] }]) {
    unchanged(w, () => LearnedSystem.restore(input, w));
  }
  assert.deepEqual(LearnedSystem.restore({ known: [] }, w).known(), []);
});

test('gate validation and registration reject all unsupported vocabulary before insertion', () => {
  const w = world();
  for (const p of [null, [], { typo: 1 }, { minLevel: 0 }, { minLevel: 1.5 },
    { statAtLeast: { stat: 'power', value: Infinity } }, { statAtLeast: { stat: '', value: 1 } },
    { statAtLeast: { stat: 'power', value: 1, formula: true } }, { talents: 'study' },
    { talents: ['study', 'study'] }, { talents: [''] }]) {
    unchanged(w, () => registerLearningGate(w.registry, { key: 'spark', prerequisites: p }));
  }
  assert.throws(() => registerLearningGate(w.registry, { key: 'missing', prerequisites: {} }), /Unknown/);
  const authored = { key: 'spark', prerequisites: { minLevel: 2 } };
  const stored = registerLearningGate(w.registry, authored); authored.prerequisites.minLevel = 1;
  assert.ok(Object.isFrozen(stored.prerequisites));
  unchanged(w, () => registerLearningGate(w.registry, { key: 'spark', prerequisites: {} }), /Duplicate/);
  unchanged(w, () => w.learned.learn('spark'), /Requires level/);
  for (const grants of [null, 'spark', ['spark', 'spark'], ['']]) {
    assert.throws(() => registerTalent(w.registry, { key: 'invalid', name: 'Invalid', prerequisites: {}, effects: [], grants }));
    assert.equal(w.registry.has('invalid'), false);
  }
});

test('unknown references and invalid calls do not mutate knowledge', () => {
  const w = world();
  for (const key of ['missing', 'power', '', null]) unchanged(w, () => w.learned.learn(key));
  for (const why of ['', 1, {}]) unchanged(w, () => w.learned.learn('spark', why));
  for (const keys of [null, 'spark', ['spark', 'spark'], ['spark', 'missing']]) unchanged(w, () => w.learned.grantAll(keys));
  unchanged(w, () => w.learned.grantAll(['spark'], null, async () => {}), /Synchronous/);
  registerLearningGate(w.registry, { key: 'ward', prerequisites: { statAtLeast: { stat: 'missing', value: 1 } } });
  unchanged(w, () => w.learned.learn('ward'), /Unknown/);
  registerLearningGate(w.registry, { key: 'spark', prerequisites: { talents: ['missing'] } });
  unchanged(w, () => w.learned.learn('spark'), /Unknown talent/);
});

test('independent registry indexes and interleaved characters cannot leak gates or knowledge', () => {
  const a = world(); const b = world(); const c = character(a.registry);
  spell(a.registry, 'private'); registerLearningGate(a.registry, { key: 'private', prerequisites: {} });
  a.learned.learn('spark'); b.learned.learn('ward'); c.learned.learn('private');
  assert.equal(b.learned.available().some(row => row.key === 'private'), false);
  assert.equal(c.learned.knows('spark'), false); assert.equal(a.learned.knows('private'), false);
  assert.deepEqual(a.learned.known(), ['spark']); assert.deepEqual(b.learned.known(), ['ward']);
  assert.deepEqual(c.learned.known(), ['private']);
});

test('reentrant writes and saves reject during grant notifications; listener failure cannot undo knowledge', () => {
  const w = world(); const seen = [];
  w.events.subscribe('ability.learned', () => {
    assert.throws(() => w.learned.learn('ward'), /progress/);
    assert.throws(() => w.learned.snapshot(), /progress/); seen.push(w.learned.known());
  });
  w.events.subscribe('ability.learned', () => { throw new Error('observer only'); });
  w.learned.learn('spark'); assert.deepEqual(seen, [['spark']]);
  assert.deepEqual(w.learned.known(), ['spark']); w.learned.learn('ward');
  assert.deepEqual(w.learned.known(), ['spark', 'ward']);
});

test('constructor validates services and generic enumeration keys without accepting rival state', () => {
  const w = world(); const base = { registry: w.registry, events: w.events };
  for (const patch of [{ registry: {} }, { events: {} }, { leveling: {} }, { stats: {} }, { talents: {} },
    { keys: null }, { keys: ['spark', 'spark'] }, { keys: ['missing'] }, { keys: ['power'] }]) {
    unchanged(w, () => new LearnedSystem({ ...base, ...patch }));
  }
});

/** Add identity without changing any of the original knowledge fixtures or gates. */
function identityWorld() {
  const w = world();
  for (const key of ['elf', 'human']) registerRace(w.registry, { key, name: key, modifiers: [] });
  for (const key of ['warrior', 'commoner']) registerClass(w.registry, { key, name: key, modifiers: [] });
  const identity = new CharacterSystem({ races: w.registry, classes: w.registry, stats: w.stats, events: w.events });
  const learned = new LearnedSystem({ ...w, character: identity, keys: ['spark', 'ward'] });
  return { ...w, identity, learned };
}

test('learning race and class reasons combine with minLevel and statAtLeast and teach only on explicit learn', () => {
  const w = identityWorld();
  registerLearningGate(w.registry, { key: 'spark', prerequisites: {
    race: 'elf', class: 'warrior', minLevel: 3, statAtLeast: { stat: 'power', value: 5 }
  } });
  const row = () => w.learned.available().find(x => x.key === 'spark');
  assert.deepEqual(row().unmet.map(x => x.type), ['minLevel', 'statAtLeast', 'race', 'class']);
  assert.deepEqual(row().unmet.slice(-2), [
    { type: 'race', key: 'elf', reason: 'Requires race elf' },
    { type: 'class', key: 'warrior', reason: 'Requires class warrior' }
  ]);
  unchanged(w, () => w.learned.learn('spark'), /Requires level 3.*Requires power at least 5.*Requires race elf.*Requires class warrior/);
  w.identity.create({ name: 'Hero', race: 'elf', class: 'warrior' });
  assert.deepEqual(row().unmet.map(x => x.type), ['minLevel', 'statAtLeast']);
  w.leveling.grantXp(20); assert.equal(w.learned.knows('spark'), false);
  w.stats.setBase('power', 5); assert.equal(row().available, true); assert.equal(w.learned.knows('spark'), false);
  w.learned.learn('spark', 'trainer'); assert.equal(w.learned.knows('spark'), true);
  // Historical knowledge stays permanent even after a stat gate ceases to hold.
  w.stats.setBase('power', 1); assert.equal(row().available, true);
});

test('learning mismatched live race and class never pass and absent identity authority throws clearly', () => {
  const w = identityWorld(); w.identity.create({ name: 'Other', race: 'human', class: 'commoner' });
  registerLearningGate(w.registry, { key: 'spark', prerequisites: { race: 'elf', class: 'warrior' } });
  unchanged(w, () => w.learned.learn('spark'), /Requires race elf.*Requires class warrior/);
  for (const kind of ['race', 'class']) {
    const x = world(); registerLearningGate(x.registry, { key: 'spark', prerequisites: { [kind]: kind === 'race' ? 'elf' : 'warrior' } });
    unchanged(x, () => x.learned.learn('spark'), /Character service required/);
    assert.throws(() => x.learned.available(), /Character service required/);
  }
  const x = world(); assert.throws(() => new LearnedSystem({ ...x, character: {} }), /CharacterSystem/);
});

test('learning identity vocabulary accepts only one nonempty key per kind and leaves rejected registration ungated', () => {
  for (const kind of ['race', 'class']) for (const value of ['', [], ['elf'], null, 5, {}]) {
    const w = world();
    assert.throws(() => registerLearningGate(w.registry, { key: 'spark', prerequisites: { [kind]: value } }));
    // A failed gate registration must not leave an invisible restriction installed.
    w.learned.learn('spark'); assert.equal(w.learned.knows('spark'), true);
  }
});
