/**
 * Deterministic leveling contracts with real registries, events and StatBlock.
 * Every fixture owns its services. Assertions cover bases as well as derived
 * values: a modifier/clamp must never accidentally become permanent growth.
 * Keep failure-state and event checks when editing reward/threshold behavior.
 * @module tests/leveling
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { MemoryStorage } from '../src/core/storage.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';

/** Fresh editable curve data; index zero is the already-existing starting level. */
function curve() {
  return { key: 'steady', name: 'Steady', thresholds: [0, 100, 250, 500],
    growth: [[], [{ key: 'power', amount: 2 }, { key: 'health', amount: 5 }],
      [{ key: 'power', amount: 3 }], [{ key: 'health', amount: 10 }]] };
}

/** Build independent authorities and record all relevant event channels in order. */
function setup(data = curve()) {
  const registry = new DefinitionRegistry(); registerCurve(registry, data);
  const statRegistry = new DefinitionRegistry();
  registerStat(statRegistry, { key: 'power', name: 'Power', base: 10 });
  registerStat(statRegistry, { key: 'health', name: 'Health', base: 50 });
  const events = new EventBus(); const seen = [];
  for (const topic of ['stat.changed', 'xp.changed', 'level.gained']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  const stats = new StatBlock({ registry: statRegistry, events, ids: new SerialIdGenerator('growth'), keys: ['power', 'health'] });
  const services = { registry, statRegistry, stats, events };
  const state = new LevelState({ ...services, curve: data.key });
  return { ...services, state, seen };
}

/** Rejecting a grant must not consume XP, apply partial growth or emit events. */
function unchanged(c, operation, pattern) {
  const before = [c.state.snapshot(), c.stats.snapshot(), [...c.seen]];
  assert.throws(operation, pattern);
  assert.deepEqual([c.state.snapshot(), c.stats.snapshot(), c.seen], before);
}

test('curve registration validates designer-editable boundaries and growth shape', () => {
  const registry = new DefinitionRegistry(); const input = curve();
  const stored = registerCurve(registry, input);
  input.thresholds[1] = 9; input.growth[1][0].amount = 99;
  assert.equal(stored.thresholds[1], 100); assert.equal(stored.growth[1][0].amount, 2);
  assert.equal(Object.isFrozen(stored.growth[1][0]), true);
  assert.throws(() => registerCurve(registry, curve()), /Duplicate/);
  for (const thresholds of [[], [-1], [1], [0, 0], [0, 3, 2], [0, -1], [0, 1.5], [0, Infinity], [0, '3'], [0, Number.MAX_SAFE_INTEGER + 1]]) {
    assert.throws(() => registerCurve(new DefinitionRegistry(), { ...curve(), thresholds }));
  }
  const patches = [null, [], {}, { ...curve(), name: '' }, { ...curve(), growth: [] },
    { ...curve(), growth: [[], null, [], []] },
    { ...curve(), growth: [[{ key: 'power', amount: 1 }], [], [], []] },
    { ...curve(), growth: [[], [{ key: '', amount: 1 }], [], []] },
    { ...curve(), growth: [[], [{ key: 'power', amount: Infinity }], [], []] },
    { ...curve(), growth: [[], [{ key: 'power', amount: '1' }], [], []] }];
  for (const data of patches) assert.throws(() => registerCurve(new DefinitionRegistry(), data));
});

test('fresh reads, exact crossings and within-level grants never repeat growth', () => {
  const c = setup(); const { state, stats } = c;
  assert.equal(state.curve, 'steady'); assert.equal(state.level, 1); assert.equal(state.xp, 0);
  assert.equal(state.maxLevel, 4); assert.equal(state.nextThreshold, 100); assert.equal(state.progress, 0);
  assert.equal(state.grantXp(99), 99); assert.equal(state.level, 1); assert.equal(state.progress, 0.99);
  state.grantXp(1); assert.equal(state.level, 2); assert.equal(state.xp, 100);
  assert.equal(state.progress, 0); assert.equal(state.nextThreshold, 250);
  assert.equal(stats.getBase('power'), 12); assert.equal(stats.getBase('health'), 55);
  state.grantXp(75); assert.equal(state.progress, 0.5); assert.equal(stats.getBase('power'), 12);
  const count = c.seen.length;
  assert.equal(state.grantXp(0), 0); assert.equal(c.seen.length, count);
  state.grantXp(75); assert.equal(state.level, 3); assert.equal(stats.getBase('power'), 15);
  assert.equal(c.seen.filter(e => e.topic === 'level.gained').length, 2);
});

test('one grant crosses several levels with exact ordered event payloads', () => {
  const { state, stats, seen } = setup();
  state.grantXp(250);
  assert.deepEqual(seen.map(e => e.topic), ['stat.changed', 'stat.changed', 'level.gained', 'stat.changed', 'level.gained', 'xp.changed']);
  assert.deepEqual(seen.filter(e => e.topic === 'level.gained').map(e => e.payload), [
    { curve: 'steady', level: 2, xp: 250, growth: [
      { key: 'power', amount: 2, previous: 10, base: 12 }, { key: 'health', amount: 5, previous: 50, base: 55 }] },
    { curve: 'steady', level: 3, xp: 250, growth: [{ key: 'power', amount: 3, previous: 12, base: 15 }] }
  ]);
  assert.deepEqual(seen.at(-1).payload, { curve: 'steady', previous: 0, xp: 250, delta: 250, level: 3, nextThreshold: 500, progress: 0 });
  assert.equal(Object.isFrozen(seen[2].payload.growth[0]), true);
  assert.deepEqual(stats.values, { power: 15, health: 55 });
  assert.equal(seen[0].payload.cause, 'base.set'); // No synthetic stat notifications.
});

test('XP caps at the final threshold, including safe-integer overflow-sized grants', () => {
  const c = setup();
  c.state.grantXp(499);
  assert.equal(c.state.grantXp(Number.MAX_SAFE_INTEGER), 1);
  assert.equal(c.state.xp, 500); assert.equal(c.state.level, 4);
  assert.equal(c.state.nextThreshold, null); assert.equal(c.state.progress, 1);
  const before = [c.stats.snapshot(), c.state.snapshot(), [...c.seen]];
  assert.equal(c.state.grantXp(500), 0);
  assert.deepEqual([c.stats.snapshot(), c.state.snapshot(), c.seen], before);
  const single = setup({ key: 'only', name: 'Only', thresholds: [0], growth: [[]] });
  assert.equal(single.state.maxLevel, 1); assert.equal(single.state.grantXp(2), 0);
  assert.equal(single.state.progress, 1); assert.equal(single.seen.length, 0);
});

test('invalid grants reject even at the cap, without changing any authority', () => {
  const c = setup();
  for (const amount of [-1, 0.5, NaN, Infinity, '1', null, undefined, Number.MAX_SAFE_INTEGER + 1]) {
    unchanged(c, () => c.state.grantXp(amount), /XP/);
  }
  c.state.grantXp(500); unchanged(c, () => c.state.grantXp(-1), /XP/);
});

test('growth uses raw permanent bases under modifiers and permits ordered signed deltas', () => {
  const data = curve(); data.growth[1] = [{ key: 'power', amount: 2 }, { key: 'power', amount: -1 }];
  const c = setup(data);
  c.stats.setBase('power', 20);
  c.stats.applyModifier({ id: 'buff', source: 'spell', effects: [{ key: 'power', type: 'percent', value: 100 }] });
  c.state.grantXp(100);
  assert.equal(c.stats.getBase('power'), 21); assert.equal(c.stats.get('power'), 42);
  assert.deepEqual(c.seen.filter(e => e.topic === 'level.gained')[0].payload.growth.map(g => g.base), [22, 21]);
});

test('unknown curves, reward stats, absent block keys and bypassed invalid definitions fail early', () => {
  const c = setup();
  assert.throws(() => new LevelState({ ...c, curve: 'typo' }), /Unknown/);
  const bad = curve(); bad.key = 'bad'; bad.growth[3] = [{ key: 'typo', amount: 1 }];
  registerCurve(c.registry, bad);
  assert.throws(() => new LevelState({ ...c, curve: 'bad' }), /Unknown/);
  registerStat(c.statRegistry, { key: 'unused', name: 'Unused', base: 1 });
  bad.key = 'absent'; bad.growth[3][0].key = 'unused'; registerCurve(c.registry, bad);
  assert.throws(() => new LevelState({ ...c, curve: 'absent' }), /not in block/);
  c.registry.register('raw', { ...curve(), key: 'raw', thresholds: [] });
  assert.throws(() => new LevelState({ ...c, curve: 'raw' }), /thresholds/);
  c.registry.register('alias', curve());
  assert.throws(() => new LevelState({ ...c, curve: 'alias' }), /mismatch/);
  for (const patch of [{ registry: null }, { stats: {} }, { events: null }]) {
    assert.throws(() => new LevelState({ ...c, curve: 'steady', ...patch }));
  }
});

test('later reward overflow is preflighted before earlier rewards or XP are written', () => {
  const data = curve(); data.growth[2] = [{ key: 'health', amount: Number.MAX_VALUE }];
  const c = setup(data);
  c.stats.applyModifier({ id: 'double', source: 'test', effects: [{ key: 'health', type: 'percent', value: 100 }] });
  unchanged(c, () => c.state.grantXp(250), /finite/);
  const raw = curve(); raw.growth[1] = [{ key: 'power', amount: Number.MAX_VALUE }, { key: 'power', amount: Number.MAX_VALUE }];
  const b = setup(raw); unchanged(b, () => b.state.grantXp(100), /growth base/);
});

test('grant observers can read the destination but cannot reenter or save a partial batch', () => {
  const c = setup(); let checks = 0;
  c.events.subscribe('stat.changed', () => {
    assert.equal(c.state.level, 3); assert.equal(c.state.xp, 250);
    assert.throws(() => c.state.grantXp(1), /in progress/);
    assert.throws(() => c.state.snapshot(), /during/);
    checks++;
  });
  c.events.subscribe('level.gained', () => { throw new Error('Observer failure is isolated by EventBus'); });
  c.state.grantXp(250); assert.equal(checks, 3); assert.equal(c.state.level, 3);
  assert.equal(c.stats.getBase('power'), 15);
});

test('storage round-trip restores metadata without reapplying permanent growth or events', async () => {
  const c = setup(); c.state.grantXp(200);
  const storage = new MemoryStorage();
  await storage.save('hero', { stats: c.stats.snapshot(), leveling: c.state.snapshot() });
  const saved = await storage.load('hero');
  const stats = StatBlock.restore(saved.stats, { registry: c.statRegistry, events: c.events });
  const count = c.seen.length;
  const state = LevelState.restore(saved.leveling, { ...c, stats });
  assert.deepEqual(state.snapshot(), c.state.snapshot()); assert.deepEqual(stats.snapshot(), c.stats.snapshot());
  assert.equal(c.seen.length, count);
  saved.leveling.xp = 0; assert.equal(state.xp, 200);
  state.grantXp(50); c.state.grantXp(50);
  assert.deepEqual(stats.snapshot(), c.stats.snapshot()); assert.deepEqual(state.snapshot(), c.state.snapshot());
});

test('malformed snapshots reject without growth, events or changes to live state', () => {
  const c = setup(); c.state.grantXp(100);
  for (const patch of [{ version: 1 }, { curve: 'missing' }, { level: 1 }, { level: 2.5 },
    { xp: -1 }, { xp: 100.5 }, { xp: 250 }, { xp: 501, level: 4 }, { extra: true }]) {
    unchanged(c, () => LevelState.restore({ ...c.state.snapshot(), ...patch }, c));
  }
  for (const state of [null, [], {}, { level: 1, xp: 0 }]) {
    unchanged(c, () => LevelState.restore(state, c));
  }
});
