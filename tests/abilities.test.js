/**
 * Ability/effect contracts against real authorities and manual millisecond time.
 * Keep exact event counts and failed-operation snapshots: numbers alone cannot
 * prove that a rejected multi-target cast left identities/cooldowns untouched.
 * @module tests/abilities
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { AbilitySystem, registerEffect, registerAbility } from '../src/systems/abilities.js';

/** Real services, two stable target identities, no ambient clock or random source. */
function setup() {
  const effects = new DefinitionRegistry(); const abilities = new DefinitionRegistry();
  const registry = new DefinitionRegistry(); const events = new EventBus();
  for (const key of ['power', 'guard']) registerStat(registry, { key, name: key, base: 10 });
  const targets = new Map(['hero', 'friend'].map(key => [key, new StatBlock({ registry, events,
    ids: new SerialIdGenerator('stat-' + key), keys: ['power', 'guard'] })]));
  const clock = new ManualClock(100); const seen = [];
  for (const topic of ['effect.applied', 'effect.removed', 'effect.expired', 'ability.activated', 'stat.changed']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  const services = { effects, abilities, targets, self: 'hero', clock, events, ids: new SerialIdGenerator('status') };
  const system = new AbilitySystem(services);
  return { ...services, registry, system, seen, hero: targets.get('hero'), friend: targets.get('friend') };
}
/** A readable authored JSON recipe; overrides make each policy difference explicit. */
function effect(c, key = 'boost', overrides = {}) {
  return registerEffect(c.effects, { key, name: key, effects: [{ key: 'power', type: 'flat', value: 5 },
    { key: 'guard', type: 'percent', value: 20 }], stacking: 'refresh', ...overrides });
}
/** Author an ability without pools or implicit target selection. */
function ability(c, overrides = {}) {
  return registerAbility(c.abilities, { key: 'rally', name: 'Rally', cooldown: 10,
    applications: [{ effect: 'boost', to: 'self' }, { effect: 'boost', to: 'targets' }], ...overrides });
}
/** Complete snapshot of every mutable authority for failure assertions. */
function state(c) {
  return { system: c.system.snapshot(), stats: [...c.targets].map(([key, block]) => [key, block.snapshot()]), seen: [...c.seen] };
}

test('registration rejects malformed/unknown fields and freezes detached JSON', () => {
  const c = setup();
  const good = { key: 'a', name: 'A', effects: [{ key: 'later', type: 'flat', value: 1 }], stacking: 'stack', maxStacks: 2, metadata: { icon: 'spark' } };
  const stored = registerEffect(c.effects, good); good.metadata.icon = 'edited';
  assert.equal(stored.metadata.icon, 'spark'); assert.ok(Object.isFrozen(stored.effects));
  assert.throws(() => registerEffect(c.effects, good), /Duplicate/);
  for (const patch of [{ typo: true }, { effects: [] }, { name: '' }, { stacking: 'bad' }, { maxStacks: 0 },
    { duration: 0 }, { duration: -1 }, { duration: Infinity }, { effects: [{ key: 'power', type: 'bad', value: 2 }] },
    { effects: [{ key: 'power', type: 'flat', value: NaN }] }, { effects: [{ key: 'power', type: 'flat', value: 1, typo: 2 }] },
    { metadata: () => {} }]) assert.throws(() => registerEffect(c.effects, { ...good, key: 'bad', ...patch }));
  assert.throws(() => effect(c, 'bad', { maxStacks: 2 }), /maxStacks/);
  const base = { key: 'cast', name: 'Cast', cooldown: 1, applications: [{ effect: 'later', to: 'self' }] };
  registerAbility(c.abilities, base);
  for (const patch of [{ costs: null }, { cooldown: -1 }, { cooldown: Infinity }, { applications: [] },
    { applications: [{ effect: '', to: 'self' }] }, { applications: [{ effect: 'a', to: 'enemy' }] },
    { applications: [{ effect: 'a', to: 'self', typo: true }] }]) {
    assert.throws(() => registerAbility(c.abilities, { ...base, key: 'bad', ...patch }));
  }
});

test('multi-stat flat/percent roundtrip and source isolation preserve unrelated recipes', () => {
  const c = setup(); effect(c); effect(c, 'other', { effects: [{ key: 'power', type: 'percent', value: 100 }] });
  const a = c.system.apply('boost'); const b = c.system.apply('other');
  assert.equal(c.hero.get('power'), 30); assert.equal(c.hero.get('guard'), 12);
  assert.notEqual(a, b); assert.equal(c.system.remove(a), true);
  assert.equal(c.hero.get('power'), 20); assert.equal(c.hero.get('guard'), 10);
  assert.equal(c.system.remove(a), false); assert.equal(c.system.remove(b), true);
  assert.equal(c.hero.get('power'), 10);
});

for (const policy of ['refresh', 'extend', 'ignore', 'stack']) {
  test(policy + ' reapplication and explicit removal obey one shared lifetime', () => {
    const c = setup(); effect(c, 'boost', { stacking: policy, duration: 10, ...(policy === 'stack' ? { maxStacks: 2 } : {}) });
    const source = c.system.apply('boost'); c.clock.advance(4);
    assert.equal(c.system.apply('boost'), source);
    const entry = c.system.list()[0];
    assert.equal(entry.stacks, policy === 'stack' ? 2 : 1);
    assert.equal(entry.remaining, policy === 'extend' ? 16 : policy === 'ignore' ? 6 : 10);
    assert.equal(c.hero.get('power'), policy === 'stack' ? 20 : 15);
    if (policy === 'stack') {
      assert.ok(Math.abs(c.hero.get('guard') - 14.4) < 1e-10);
      c.clock.advance(1); c.system.apply('boost');
      assert.equal(c.system.list()[0].remaining, 9); // Cap does not refresh or emit.
      assert.equal(c.seen.filter(e => e.topic === 'effect.applied').length, 2);
    }
    assert.equal(c.system.remove(source), true); assert.equal(c.hero.get('power'), 10);
    assert.equal(c.seen.filter(e => e.topic === 'effect.removed').length, 1);
  });
}

test('permanent stacking has no hidden cap or expiry; ignore is silent', () => {
  const c = setup(); effect(c, 'boost', { stacking: 'stack' });
  for (let i = 0; i < 4; i++) c.system.apply('boost');
  c.clock.advance(100000); assert.equal(c.system.tick(), 0);
  assert.equal(c.system.list()[0].stacks, 4); assert.equal(c.system.list()[0].remaining, null);
  assert.equal(c.hero.get('power'), 30);
  const d = setup(); effect(d, 'boost', { stacking: 'ignore' }); d.system.apply('boost'); d.system.apply('boost');
  assert.equal(d.seen.filter(e => e.topic === 'effect.applied').length, 1);
});

test('expiry occurs at the exact deadline, once, and tick must precede direct stat reads', () => {
  const c = setup(); effect(c, 'boost', { duration: 10 }); const source = c.system.apply('boost');
  c.clock.advance(9); assert.equal(c.system.tick(), 0); assert.equal(c.hero.get('power'), 15);
  c.clock.advance(1); assert.equal(c.system.tick(), 1); assert.equal(c.hero.get('power'), 10);
  assert.equal(c.system.tick(), 0); assert.equal(c.system.remove(source), false);
  const expired = c.seen.filter(e => e.topic === 'effect.expired');
  assert.equal(expired.length, 1); assert.equal(expired[0].payload.remaining, 0);
  assert.equal(expired[0].payload.duration, 10); assert.equal(expired[0].payload.source, source);
  assert.equal(c.seen.filter(e => e.topic === 'effect.removed').length, 0);
});

test('activation applies self and explicit targets, gates cooldown and emits exact UI payloads', () => {
  const c = setup(); effect(c, 'boost', { duration: 10 }); ability(c);
  const payload = c.system.activate('rally', ['friend']);
  assert.equal(c.hero.get('power'), 15); assert.equal(c.friend.get('power'), 15);
  assert.equal(payload.abilityKey, 'rally'); assert.equal(payload.target, 'hero');
  assert.deepEqual(payload.targets, ['friend']); assert.equal(payload.cooldownUntil, 110);
  assert.equal(payload.applications.length, 2);
  const applied = c.seen.filter(e => e.topic === 'effect.applied');
  assert.equal(applied.length, 2);
  for (const { payload: p } of applied) {
    assert.equal(p.abilityKey, 'rally'); assert.equal(p.effectKey, 'boost');
    assert.equal(p.stacks, 1); assert.equal(p.previousStacks, 0);
    assert.equal(p.remaining, 10); assert.equal(p.duration, 10); assert.equal(p.expiresAt, 110);
  }
  assert.deepEqual(applied.map(e => e.payload.target), ['hero', 'friend']);
  assert.equal(c.seen.filter(e => e.topic === 'ability.activated').length, 1);
  assert.equal(c.seen.filter(e => e.topic === 'stat.changed').length, 4);
  const before = state(c); assert.throws(() => c.system.activate('rally', ['friend']), /cooldown/);
  assert.deepEqual(state(c), before); c.clock.advance(9); assert.equal(c.system.cooldownRemaining('rally'), 1);
  c.clock.advance(1); assert.equal(c.system.cooldownRemaining('rally'), 0);
  assert.equal(c.seen.filter(e => e.topic === 'effect.expired').length, 2);
  c.system.activate('rally', ['friend']);
  assert.equal(c.seen.filter(e => e.topic === 'ability.activated').length, 2);
});

test('unknown stats and late invalid applications fail without partial effects or cooldowns', () => {
  const c = setup(); effect(c); effect(c, 'unknown', { effects: [{ key: 'typo', type: 'flat', value: 1 }] });
  assert.throws(() => c.system.apply('unknown'), /Unknown|not in block/);
  ability(c, { applications: [{ effect: 'boost', to: 'self' }, { effect: 'unknown', to: 'targets' }] });
  const before = state(c); assert.throws(() => c.system.activate('rally', ['friend']));
  assert.deepEqual(state(c), before);
  assert.throws(() => c.system.activate('rally', []), /targets/);
  assert.throws(() => c.system.activate('rally', ['friend', 'friend']), /Distinct/);
  assert.throws(() => c.system.apply('boost', 'missing'), /Unknown target/);
  assert.deepEqual(state(c), before);
});

test('multi-block numeric preflight rejects overflow without consuming an identity', () => {
  const c = setup(); effect(c, 'huge', { effects: [{ key: 'power', type: 'flat', value: Number.MAX_VALUE }] });
  c.friend.setBase('power', Number.MAX_VALUE);
  ability(c, { applications: [{ effect: 'huge', to: 'self' }, { effect: 'huge', to: 'targets' }] });
  const before = state(c); assert.throws(() => c.system.activate('rally', ['friend']), /finite|overflow/i);
  assert.deepEqual(state(c), before);
  effect(c); assert.equal(c.system.apply('boost'), 'effect:status:1');
});

test('modifier preflight itself is read-only and shares duplicate/unknown/overflow validation', () => {
  const c = setup(); const before = c.hero.snapshot();
  const recipe = { id: 'external', source: 'external', effects: [{ key: 'power', type: 'flat', value: 2 }] };
  c.hero.validateModifierChanges([], [recipe]); assert.deepEqual(c.hero.snapshot(), before);
  assert.equal(c.seen.length, 0);
  assert.throws(() => c.hero.validateModifierChanges([], [recipe, recipe]), /Duplicate/);
  assert.throws(() => c.hero.validateModifierChanges([], [{ ...recipe, effects: [{ key: 'missing', type: 'flat', value: 1 }] }]));
});

test('snapshot restores remaining time/cooldown at another epoch without double-application or events', () => {
  const c = setup(); effect(c, 'boost', { stacking: 'stack', maxStacks: 3, duration: 20 });
  effect(c, 'permanent', { effects: [{ key: 'power', type: 'flat', value: 2 }] }); ability(c);
  c.system.activate('rally', ['friend']); c.system.apply('boost'); c.system.apply('permanent');
  c.clock.advance(4); const saved = c.system.snapshot();
  assert.equal(Object.hasOwn(saved, 'version'), false);
  const events = new EventBus(); const seen = []; events.subscribe('stat.changed', e => seen.push(e));
  events.subscribe('effect.applied', e => seen.push(e)); events.subscribe('ability.activated', e => seen.push(e));
  const targets = new Map([...c.targets].map(([key, block]) => [key, StatBlock.restore(block.snapshot(), { registry: c.registry, events })]));
  // StatBlock.restore publishes its own base events; isolate this coordinator's contract.
  seen.length = 0;
  const clock = new ManualClock(1000);
  const restored = AbilitySystem.restore(saved, { ...c, targets, clock, events });
  assert.deepEqual(restored.snapshot(), saved); assert.equal(seen.length, 0);
  assert.equal(targets.get('hero').get('power'), c.hero.get('power'));
  clock.advance(6); assert.equal(restored.cooldownRemaining('rally'), 0);
  clock.advance(10); assert.equal(restored.tick(), 2); assert.equal(targets.get('hero').get('power'), 12);
  assert.equal(restored.list().length, 1);
});

test('malformed snapshots and orphan/missing/conflicting stat recipes reject without mutation', () => {
  const c = setup(); effect(c, 'boost', { duration: 10 }); ability(c); c.system.activate('rally', ['friend']);
  const saved = c.system.snapshot(); const stats = c.hero.snapshot(); const count = c.seen.length;
  const mutations = [s => { s.extra = true; }, s => { s.instances = null; }, s => { s.identity.nextSerial = 0; },
    s => { s.instances.push({ ...s.instances[0] }); }, s => { s.instances[0].stacks = 2; },
    s => { s.instances[0].remaining = -1; }, s => { s.instances[0].remaining = 11; }, s => { s.instances[0].remaining = null; },
    s => { s.instances[0].target = 'absent'; }, s => { s.instances[0].source = 'effect:status:999'; },
    s => { s.instances[0].effectKey = 'absent'; }, s => { s.cooldowns.push([...s.cooldowns[0]]); },
    s => { s.cooldowns[0][1] = 11; }, s => { s.instances = []; }, s => { s.instances[0].extra = true; }];
  for (const mutate of mutations) {
    const bad = structuredClone(saved); mutate(bad); assert.throws(() => AbilitySystem.restore(bad, c));
    assert.deepEqual(c.hero.snapshot(), stats); assert.equal(c.seen.length, count);
  }
  c.hero.removeSource(saved.instances[0].source);
  assert.throws(() => AbilitySystem.restore(saved, c), /Missing/);
});

test('lifecycle reentrancy is isolated by EventBus and cannot duplicate effects', () => {
  const c = setup(); effect(c); const errors = [];
  c.events.subscribe('effect.applied', () => {
    try { c.system.apply('boost'); } catch (error) { errors.push(error); }
  });
  c.system.apply('boost'); assert.equal(errors.length, 1); assert.equal(c.system.list().length, 1);
});

test('cast accepts explicitly supplied registered StatBlocks as well as identities', () => {
  const c = setup(); effect(c); ability(c);
  c.system.activate('rally', [c.friend]);
  assert.equal(c.friend.get('power'), 15);
  const d = setup(); effect(d); ability(d, { cooldown: 0, applications: [{ effect: 'boost', to: 'self' }] });
  d.system.activate('rally'); d.system.activate('rally');
  assert.equal(d.system.list().length, 1); assert.equal(d.system.cooldownRemaining('rally'), 0);
});

test('restore detects a conflicting recipe, preserves allocator high-water and emits no lifecycle events', () => {
  const c = setup(); effect(c); effect(c, 'second');
  const first = c.system.apply('boost'); c.system.remove(first);
  const second = c.system.apply('second'); const saved = c.system.snapshot();
  const restored = AbilitySystem.restore(saved, c);
  assert.equal(restored.remove(second), true);
  assert.equal(restored.apply('boost'), 'effect:status:3');
  const fresh = setup(); effect(fresh); fresh.system.apply('boost');
  const state = fresh.system.snapshot(); const source = state.instances[0].source;
  fresh.hero.replaceModifiers([source], [{ id: source, source, effects: [{ key: 'power', type: 'flat', value: 99 }] }]);
  const before = fresh.hero.snapshot(); const count = fresh.seen.length;
  assert.throws(() => AbilitySystem.restore(state, fresh), /conflicting/);
  assert.deepEqual(fresh.hero.snapshot(), before); assert.equal(fresh.seen.length, count);
});
