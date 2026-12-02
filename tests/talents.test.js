/**
 * Deterministic talent contracts, including failure atomicity and independent
 * character/registry lifecycles. Fixtures deliberately use real stat and level
 * authorities: a fake cannot prove their transaction/restore contracts.
 * @module tests/talents
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';
import { CharacterSystem, registerRace, registerClass } from '../src/systems/character.js';
import { TalentSystem, registerTalent } from '../src/systems/talents.js';

/** Construct independent real services; callers may hand-edit table and definitions. */
function world(pointsByLevel) {
  const registry = new DefinitionRegistry(); const events = new EventBus();
  registerStat(registry, { key: 'power', name: 'Power', base: 2 });
  registerStat(registry, { key: 'guard', name: 'Guard', base: 3 });
  registerCurve(registry, { key: 'curve', name: 'Curve', thresholds: [0, 10, 20, 30], growth: [[], [], [], []] });
  registerTalent(registry, { key: 'strong', name: 'Strong', prerequisites: {}, effects: [{ key: 'power', type: 'flat', value: 2 }] });
  registerTalent(registry, { key: 'expert', name: 'Expert', prerequisites: {
    minLevel: 2, statAtLeast: { stat: 'power', value: 4 }, talents: ['strong']
  }, effects: [{ key: 'guard', type: 'percent', value: 100 }] });
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('stats'), keys: ['power', 'guard'] });
  const leveling = new LevelState({ registry, stats, events, curve: 'curve' });
  const talents = new TalentSystem({ registry, events, stats, leveling, pointsByLevel });
  return { registry, events, stats, leveling, talents };
}

/** Read both mutable authorities so every rejection proves more than its message. */
function state(w) { return { talents: w.talents.snapshot(), stats: w.stats.snapshot() }; }

/** Assert a rejected operation changes neither points/ownership nor stat recipes. */
function unchanged(w, operation, pattern) {
  const before = state(w); assert.throws(operation, pattern); assert.deepEqual(state(w), before);
}

test('two characters finish independent lifecycles and publish frozen committed facts', () => {
  const a = world(); const b = world(); const chosen = []; const awards = []; const stats = [];
  a.events.subscribe('talent.chosen', value => {
    assert.ok(Object.isFrozen(value)); assert.ok(a.talents.owned().includes(value.key)); chosen.push(value);
  });
  a.events.subscribe('talent.pointsAwarded', value => { assert.ok(Object.isFrozen(value)); awards.push(value); });
  a.events.subscribe('stat.changed', value => stats.push(value));
  assert.equal(a.talents.pointsAvailable, 0); assert.equal(a.talents.syncFromLeveling(), 1);
  assert.equal(a.talents.choose('strong'), 'strong'); assert.equal(a.stats.get('power'), 4);
  a.leveling.grantXp(10); assert.equal(a.talents.syncFromLeveling(), 1); a.talents.choose('expert');
  assert.equal(a.stats.get('guard'), 6); assert.equal(a.talents.pointsSpent, 2);
  b.talents.awardPoints(1, 'quest'); b.talents.choose('strong');
  assert.deepEqual(b.talents.owned(), ['strong']); assert.equal(b.stats.get('guard'), 3);
  assert.deepEqual(a.talents.owned(), ['strong', 'expert']);
  assert.equal(a.talents.pointsAvailable, 0); assert.equal(chosen.length, 2); assert.equal(awards.length, 2);
  assert.equal(stats.length, 2); // Only StatBlock emits stat.changed; no talent republication.
  assert.deepEqual(chosen[0], { key: 'strong', available: 0, spent: 1 });
});

test('available explains every unmet prerequisite separately and checks live authorities', () => {
  const w = world(); w.talents.syncFromLeveling();
  const expert = w.talents.available().find(value => value.key === 'expert');
  assert.equal(expert.available, false); assert.equal(expert.affordable, true);
  assert.deepEqual(expert.unmet.map(value => value.type), ['minLevel', 'statAtLeast', 'talents']);
  assert.ok(expert.unmet.every(value => value.reason.length > 0));
  unchanged(w, () => w.talents.choose('expert'), /Requires level 2.*Requires power.*Requires talent strong/);
  w.talents.choose('strong'); w.leveling.grantXp(10); w.talents.syncFromLeveling();
  assert.equal(w.talents.available().find(value => value.key === 'expert').available, true);
  assert.ok(Object.isFrozen(w.talents.available()[0].unmet));
});

test('late failing effect leaves no earlier modifier, no point deducted and no events', () => {
  const w = world(); w.talents.syncFromLeveling();
  registerTalent(w.registry, { key: 'broken', name: 'Broken', prerequisites: {}, effects: [
    { key: 'power', type: 'flat', value: 7 }, { key: 'missing', type: 'flat', value: 1 }
  ] });
  const seen = []; for (const topic of ['talent.chosen', 'stat.changed']) w.events.subscribe(topic, value => seen.push(value));
  unchanged(w, () => w.talents.choose('broken'), /Unknown definition|Stat not in block/);
  assert.equal(w.talents.pointsAvailable, 1); assert.equal(w.stats.snapshot().modifiers.length, 0);
  assert.deepEqual(seen, []);
  // Numeric overflow also passes schema checks but must fail the atomic authority preflight.
  registerTalent(w.registry, { key: 'overflow', name: 'Overflow', prerequisites: {}, effects: [
    { key: 'power', type: 'flat', value: Number.MAX_VALUE }, { key: 'power', type: 'flat', value: Number.MAX_VALUE }
  ] });
  unchanged(w, () => w.talents.choose('overflow'), /finite/i);
});

test('authored point table, catch-up sync and custom reward totals use safe math', () => {
  const authored = { default: 1, 1: 0, 2: 3, 3: 0 }; const w = world(authored);
  authored[2] = 999; // Constructor must copy authored data.
  assert.equal(w.talents.syncFromLeveling(), 0); w.talents.awardPoints(2, 'story');
  w.leveling.grantXp(20); assert.equal(w.talents.syncFromLeveling(), 3);
  assert.equal(w.talents.syncFromLeveling(), 0); assert.equal(w.talents.pointsAvailable, 5);
  w.talents.choose('strong'); assert.equal(w.talents.pointsAvailable, 4); assert.equal(w.talents.pointsSpent, 1);
  assert.deepEqual(w.talents.snapshot().ledger, { synced: 3, awarded: 2, spent: 1 });
  w.leveling.grantXp(10); assert.equal(w.talents.syncFromLeveling(), 1);
  assert.equal(w.talents.awardPoints(0, 'nothing'), 0);
  for (const n of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) unchanged(w, () => w.talents.awardPoints(n, 'bad'), /Points/);
  unchanged(w, () => w.talents.awardPoints(1, ''), /key/i);
});

test('round trip reapplies missing recipes and preserves exact full-stat recipes once', () => {
  const w = world(); w.talents.syncFromLeveling(); w.talents.awardPoints(3, 'quest'); w.talents.choose('strong');
  w.leveling.grantXp(10); w.talents.syncFromLeveling(); w.talents.choose('expert');
  const saved = JSON.parse(JSON.stringify(w.talents.snapshot()));
  const base = world(); base.leveling.grantXp(10);
  const fresh = TalentSystem.restore(saved, base);
  assert.equal(base.stats.get('power'), 4); assert.equal(base.stats.get('guard'), 6);
  assert.deepEqual(fresh.snapshot(), saved); assert.equal(fresh.syncFromLeveling(), 0);
  const stats = StatBlock.restore(w.stats.snapshot(), w);
  const leveling = LevelState.restore(w.leveling.snapshot(), { ...w, stats });
  const restored = TalentSystem.restore(saved, { ...w, stats, leveling });
  assert.deepEqual(stats.snapshot(), w.stats.snapshot()); assert.deepEqual(restored.snapshot(), saved);
  saved.owned.length = 0; assert.equal(restored.owned().length, 2);
});

test('permanent choice does not recheck expired historical stat prerequisites on restore', () => {
  const w = world(); w.talents.awardPoints(2, 'story'); w.talents.choose('strong'); w.leveling.grantXp(10);
  w.talents.choose('expert'); w.stats.setBase('power', 0);
  const r = TalentSystem.restore(w.talents.snapshot(), w);
  assert.deepEqual(r.owned(), ['strong', 'expert']); assert.equal(w.stats.get('power'), 2);
});

test('malformed snapshots and inconsistent recipes reject without mutation', () => {
  const w = world(); w.talents.syncFromLeveling(); w.talents.choose('strong'); const saved = w.talents.snapshot();
  for (const bad of [null, [], {}, { ...saved, extra: 1 }, { ...saved, owned: ['strong', 'strong'] },
    { ...saved, owned: ['missing'] }, { ...saved, ledger: { synced: 0, awarded: 0, spent: 1 } },
    { ...saved, ledger: { synced: -1, awarded: 2, spent: 1 } },
    { ...saved, ledger: { synced: 1, awarded: 0, spent: 0 } }]) {
    unchanged(w, () => TalentSystem.restore(bad, w));
  }
  // Orphans must not be silently removed, and a changed authored recipe must not stack.
  unchanged(w, () => TalentSystem.restore({ owned: [], ledger: { synced: 1, awarded: 0, spent: 0 } }, w), /orphan/);
  const other = world(); other.stats.applyModifier({ id: 'talent:strong', source: 'talent:strong', effects: [{ key: 'power', type: 'flat', value: 99 }] });
  unchanged(other, () => TalentSystem.restore(saved, other), /Conflicting/);
});

test('restore stages every missing talent before installing any modifier', () => {
  const w = world();
  registerTalent(w.registry, { key: 'bad', name: 'Bad', prerequisites: {}, effects: [{ key: 'absent', type: 'flat', value: 1 }] });
  unchanged(w, () => TalentSystem.restore({ owned: ['strong', 'bad'], ledger: { synced: 2, awarded: 0, spent: 2 } }, w));
});

test('registration rejects vocabulary errors without inserting a definition', () => {
  const w = world();
  const valid = { key: 'new', name: 'New', prerequisites: {}, effects: [] };
  for (const bad of [{ ...valid, prerequisites: { unknown: true } }, { ...valid, prerequisites: { minLevel: 0 } },
    { ...valid, prerequisites: { talents: ['new'] } }, { ...valid, effects: [{ key: 'power', type: 'ability', value: 1 }] },
    { ...valid, effects: [{ key: 'power', type: 'flat', value: NaN }] }]) {
    assert.throws(() => registerTalent(w.registry, bad)); assert.equal(w.registry.has('new'), false);
  }
  registerTalent(w.registry, valid); assert.throws(() => registerTalent(w.registry, valid), /Duplicate/);
  w.talents.syncFromLeveling(); w.talents.choose('new'); assert.equal(w.stats.snapshot().modifiers.length, 0);
});

test('state-machine errors and observer reentrancy leave the committed ledger intact', () => {
  const w = world(); unchanged(w, () => w.talents.choose('missing'), /Unknown/);
  unchanged(w, () => w.talents.choose('strong'), /Insufficient/); w.talents.syncFromLeveling();
  let attempts = 0;
  w.events.subscribe('stat.changed', () => {
    for (const call of [() => w.talents.choose('expert'), () => w.talents.awardPoints(1, 'nested'),
      () => w.talents.syncFromLeveling(), () => w.talents.snapshot()]) { assert.throws(call, /in progress/); attempts++; }
    assert.deepEqual(w.talents.owned(), ['strong']); assert.equal(w.talents.pointsAvailable, 0);
  });
  w.talents.choose('strong'); assert.equal(attempts, 4);
  unchanged(w, () => w.talents.choose('strong'), /already owned/);
});

test('interleaved registries and characters never share definitions or ownership', () => {
  const a = world(); const b = world();
  registerTalent(a.registry, { key: 'onlyA', name: 'Only A', prerequisites: {}, effects: [] });
  assert.equal(b.talents.available().some(value => value.key === 'onlyA'), false);
  const sibling = new TalentSystem(a); sibling.awardPoints(1, 'start'); sibling.choose('onlyA');
  a.talents.syncFromLeveling(); b.talents.syncFromLeveling(); a.talents.choose('strong'); b.talents.choose('strong');
  assert.deepEqual(sibling.owned(), ['onlyA']); assert.deepEqual(a.talents.owned(), ['strong']);
});

test('constructor validation and generic registration keys remain explicit', () => {
  const w = world();
  for (const bad of [{ stats: null }, { leveling: null }, { events: null }, { registry: null },
    { pointsByLevel: {} }, { pointsByLevel: { default: -1 } }, { pointsByLevel: { default: 1, '0': 2 } }, { keys: ['strong', 'strong'] }]) {
    assert.throws(() => new TalentSystem({ ...w, ...bad }));
  }
  w.registry.register('generic', { key: 'generic', name: 'Generic', prerequisites: {}, effects: [] });
  const r = new TalentSystem({ ...w, keys: ['generic'] });
  assert.ok(r.available().some(value => value.key === 'generic'));
});

/** Separate identity fixture keeps the original stat-only paths byte-for-byte intact. */
function identityWorld() {
  const w = world();
  for (const key of ['elf', 'human']) registerRace(w.registry, { key, name: key, modifiers: [] });
  for (const key of ['warrior', 'commoner']) registerClass(w.registry, { key, name: key, modifiers: [] });
  const identity = new CharacterSystem({ races: w.registry, classes: w.registry, stats: w.stats, events: w.events });
  const talents = new TalentSystem({ ...w, character: identity }); talents.awardPoints(2, 'trainer');
  registerTalent(w.registry, { key: 'identity-choice', name: 'Identity choice', prerequisites: {
    race: 'elf', class: 'warrior', minLevel: 3, statAtLeast: { stat: 'power', value: 5 }
  }, effects: [{ key: 'guard', type: 'flat', value: 1 }] });
  return { ...w, identity, talents };
}

test('talent race and class per-reason failures combine with numeric gates and are checked live', () => {
  const w = identityWorld(); const row = () => w.talents.available().find(x => x.key === 'identity-choice');
  assert.deepEqual(row().unmet.map(x => x.type), ['minLevel', 'statAtLeast', 'race', 'class']);
  assert.deepEqual(row().unmet.slice(-2), [
    { type: 'race', key: 'elf', reason: 'Requires race elf' },
    { type: 'class', key: 'warrior', reason: 'Requires class warrior' }
  ]);
  unchanged(w, () => w.talents.choose('identity-choice'), /Requires level 3.*Requires power at least 5.*Requires race elf.*Requires class warrior/);
  w.identity.create({ name: 'Hero', race: 'elf', class: 'warrior' });
  assert.deepEqual(row().unmet.map(x => x.type), ['minLevel', 'statAtLeast']);
  w.leveling.grantXp(20); w.stats.setBase('power', 5);
  assert.equal(row().available, true); assert.deepEqual(w.talents.owned(), []);
  w.talents.choose('identity-choice'); assert.equal(w.stats.get('guard'), 4);
  assert.equal(w.talents.pointsAvailable, 1);
});

test('talent mismatched race and class reject without spending and unwired identity is a configuration error', () => {
  const w = identityWorld(); w.identity.create({ name: 'Other', race: 'human', class: 'commoner' });
  w.leveling.grantXp(20); w.stats.setBase('power', 5);
  unchanged(w, () => w.talents.choose('identity-choice'), /Requires race elf.*Requires class warrior/);
  for (const kind of ['race', 'class']) {
    const x = world(); x.talents.awardPoints(1, 'trainer');
    registerTalent(x.registry, { key: 'identity-only', name: 'Identity only', prerequisites: { [kind]: kind === 'race' ? 'elf' : 'warrior' }, effects: [] });
    unchanged(x, () => x.talents.choose('identity-only'), /Character service required/);
    assert.throws(() => x.talents.available(), /Character service required/);
  }
  const x = world(); assert.throws(() => new TalentSystem({ ...x, character: {} }), /CharacterSystem/);
});

test('talent identity vocabulary rejects arrays and malformed keys before registry insertion', () => {
  const w = world();
  for (const kind of ['race', 'class']) for (const value of ['', [], ['elf'], null, 5, {}]) {
    assert.throws(() => registerTalent(w.registry, { key: 'invalid-identity', name: 'Invalid', prerequisites: { [kind]: value }, effects: [] }));
    assert.equal(w.registry.has('invalid-identity'), false);
  }
});
