/**
 * Deterministic quest contracts, using the real inventory and leveling authorities.
 * Every fixture owns its registries and bus; there is no ambient time or random
 * state. Keep failure assertions paired with snapshots so validation cannot
 * quietly turn into partial progression. Reward failures test BOTH a full pack
 * preflight and an unexpected post-preflight failure with resumable receipts.
 * @module tests/quests
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { QuestLog, registerQuest } from '../src/systems/quests.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';

/** Fresh editable two-stage data; callers may deliberately corrupt any field. */
function quest(key = 'journey') {
  return { key, name: 'A journey', stages: [
    { key: 'gather', name: 'Gather', objectives: [
      { key: 'herbs', description: 'Gather herbs', count: 2 },
      { key: 'talk', description: 'Talk to the guide' }
    ], rewards: [{ type: 'item', key: 'herb', count: 2 }] },
    { key: 'return', name: 'Return', objectives: [{ key: 'home', description: 'Return home' }],
      rewards: [{ type: 'currency', key: 'gold', amount: 3 }] }
  ], rewards: [{ type: 'xp', amount: 12 }, { type: 'item', key: 'token', count: 1 }, { type: 'currency', key: 'gold', amount: 2 }] };
}
/** Construct all authorities once; count calls through real instance methods below. */
function setup(capacity = null, Ledger = InventoryLedger) {
  const registry = new DefinitionRegistry(); const items = new DefinitionRegistry();
  const curves = new DefinitionRegistry(); const definitions = new DefinitionRegistry();
  const events = new EventBus(); const seen = [];
  for (const topic of ['quest.started', 'quest.objective', 'quest.stage', 'quest.completed', 'quest.claimed', 'item.added', 'currency.changed', 'xp.changed', 'level.gained']) {
    events.subscribe(topic, payload => seen.push([topic, payload]));
  }
  registerItem(items, { key: 'herb', name: 'Herb', stackable: true, maxStack: 5 });
  registerItem(items, { key: 'token', name: 'Token', stackable: true, maxStack: 1 });
  registerItem(items, { key: 'sword', name: 'Sword', stackable: false });
  registerStat(definitions, { key: 'power', name: 'Power', base: 1 });
  const stats = new StatBlock({ registry: definitions, events, ids: new SerialIdGenerator('stat'), keys: ['power'] });
  registerCurve(curves, { key: 'hero', name: 'Hero', thresholds: [0, 10, 100], growth: [[], [{ key: 'power', amount: 2 }], []] });
  const leveling = new LevelState({ registry: curves, events, stats, curve: 'hero' });
  const ledger = new Ledger({ registry: items, events, ids: new SerialIdGenerator('item'), capacity });
  const services = { registry, events, items, ledger, leveling };
  const log = new QuestLog(services);
  return { ...services, services, log, stats, seen };
}
/** Complete only through game-facing progress; no private transition shortcut. */
function finish(c, key = 'journey') {
  c.log.start(key); c.log.progress(key, 'herbs', 2); c.log.progress(key, 'talk'); c.log.progress(key, 'home');
}
/** Include external authorities and event counts when checking failed operations. */
function state(c) { return { log: c.log.snapshot(), ledger: c.ledger.snapshot(), level: c.leveling.snapshot(), stats: c.stats.snapshot(), seen: c.seen.length }; }

test('registration defaults, isolation, frozen data and duplicate quest keys', () => {
  const c = setup(); const input = quest(); const data = registerQuest(c.registry, input);
  assert.equal(data.stages[0].objectives[1].count, 1);
  assert.equal(input.stages[0].objectives[1].count, undefined);
  input.stages[0].objectives[0].count = 90;
  assert.equal(data.stages[0].objectives[0].count, 2);
  assert.ok(Object.isFrozen(data.stages[0].objectives[0]));
  assert.throws(() => registerQuest(c.registry, quest()), /Duplicate/);
});

// Each malformed shape gets an independent registry: a rejected registration
// must neither reserve the key nor prevent a corrected definition being stored.
const malformed = [
  data => { data.key = ''; }, data => { data.name = 1; }, data => { delete data.stages; },
  data => { data.stages = []; }, data => { data.stages = {}; }, data => { data.stages[0] = null; },
  data => { data.stages[0].key = ''; }, data => { data.stages[0].name = null; },
  data => { data.stages[1].key = 'gather'; }, data => { data.stages[0].objectives = []; },
  data => { data.stages[0].objectives = {}; }, data => { data.stages[0].objectives[0] = null; },
  data => { data.stages[1].objectives[0].key = 'herbs'; }, data => { data.stages[0].objectives[0].key = ''; },
  data => { data.stages[0].objectives[0].description = ''; }, data => { data.stages[0].objectives[0].count = 0; },
  data => { data.stages[0].objectives[0].count = -1; }, data => { data.stages[0].objectives[0].count = 1.5; },
  data => { data.stages[0].objectives[0].count = Number.MAX_SAFE_INTEGER + 1; },
  data => { data.prerequisites = null; }, data => { data.prerequisites = ['first', 'first']; },
  data => { data.prerequisites = [3]; }, data => { data.rewards = {}; },
  data => { data.stages[0].rewards = null; }, data => { data.rewards = [null]; },
  data => { data.rewards = [{ type: 'mystery', amount: 1 }]; },
  data => { data.rewards = [{ type: 'xp' }]; }, data => { data.rewards = [{ type: 'xp', amount: 0 }]; },
  data => { data.rewards = [{ type: 'xp', amount: 1.5 }]; },
  data => { data.rewards = [{ type: 'currency', key: '', amount: 1 }]; },
  data => { data.rewards = [{ type: 'currency', key: 'gold', amount: -1 }]; },
  data => { data.rewards = [{ type: 'item', key: 'herb', count: 0 }]; },
  data => { data.rewards = [{ type: 'item', key: 'herb', amount: 1 }]; },
  data => { data.stages[0].objectives[0].typo = true; },
  data => { data.metadata = { invalid: undefined }; }
];
for (const [index, corrupt] of malformed.entries()) test('malformed definition shape ' + index, () => {
  const registry = new DefinitionRegistry(); const data = quest(); corrupt(data);
  assert.throws(() => registerQuest(registry, data));
  assert.equal(registry.has('journey'), false);
  registerQuest(registry, quest());
});

test('start, multi-objective progress, clamping, automatic advance and completion', () => {
  const c = setup(); registerQuest(c.registry, quest());
  assert.equal(c.log.canStart('journey'), true);
  assert.deepEqual(c.log.listActive(), []);
  const view = c.log.start('journey'); assert.equal(view.stageKey, 'gather');
  assert.equal(c.log.canStart('journey'), false);
  assert.equal(c.log.progress('journey', 'herbs', Number.MAX_SAFE_INTEGER), 2);
  assert.equal(c.log.currentStage('journey').stageKey, 'gather');
  assert.equal(c.log.objectiveProgress('journey', 'herbs').current, 2);
  const n = c.seen.length; c.log.progress('journey', 'herbs'); assert.equal(c.seen.length, n);
  c.log.progress('journey', 'talk'); assert.equal(c.log.currentStage('journey').stageKey, 'return');
  // Stage rewards are accrued only: completion never needs a free pack slot.
  assert.equal(c.ledger.count('herb'), 0); assert.equal(c.leveling.xp, 0);
  c.log.progress('journey', 'home');
  assert.deepEqual(c.log.listActive(), []); assert.deepEqual(c.log.listCompleted(), ['journey']);
  assert.equal(c.log.canStart('journey'), false); assert.equal(c.leveling.xp, 0);
});

test('invalid transitions, wrong-stage keys and invalid amounts change nothing', () => {
  const c = setup(); registerQuest(c.registry, quest());
  assert.throws(() => c.log.progress('journey', 'herbs'), /not active/);
  assert.throws(() => c.log.claim('journey'), /not completed/);
  c.log.start('journey');
  for (const action of [() => c.log.start('journey'), () => c.log.progress('journey', 'home'),
    () => c.log.progress('journey', 'typo'), () => c.log.objectiveProgress('journey', 'home'),
    ...[0, -1, 0.5, NaN, Infinity, '1'].map(amount => () => c.log.progress('journey', 'herbs', amount))]) {
    const before = state(c); assert.throws(action); assert.deepEqual(state(c), before);
  }
  c.log.progress('journey', 'herbs', 2); c.log.progress('journey', 'talk');
  assert.throws(() => c.log.progress('journey', 'herbs'), /current stage/);
  c.log.progress('journey', 'home');
  for (const action of [() => c.log.progress('journey', 'home'), () => c.log.start('journey'), () => c.log.abandon('journey')]) {
    const before = state(c); assert.throws(action); assert.deepEqual(state(c), before);
  }
});

test('prerequisites resolve at use and require completion but not claim', () => {
  const c = setup(); const data = quest('second'); data.prerequisites = ['first']; registerQuest(c.registry, data);
  assert.throws(() => c.log.start('second'), /Unknown definition: first/);
  registerQuest(c.registry, quest('first'));
  assert.equal(c.log.canStart('second'), false);
  assert.throws(() => c.log.start('second'), /Missing completed prerequisites: first/);
  finish(c, 'first'); assert.equal(c.log.canStart('second'), true); c.log.start('second');
  assert.equal(c.log.snapshot().completed[0].claimed, false);
});

test('abandon forfeits accrued stage rewards and allows a clean restart', () => {
  const c = setup(); registerQuest(c.registry, quest()); c.log.start('journey');
  c.log.progress('journey', 'herbs', 2); c.log.progress('journey', 'talk'); c.log.abandon('journey');
  assert.equal(c.log.canStart('journey'), true); assert.equal(c.ledger.count('herb'), 0);
  assert.throws(() => c.log.abandon('journey'), /not active/);
  c.log.start('journey'); assert.equal(c.log.objectiveProgress('journey', 'herbs').current, 0);
  assert.equal(c.log.currentStage('journey').stageKey, 'gather');
});

test('stage and completion mixed rewards use both authorities exactly once', () => {
  const c = setup(); registerQuest(c.registry, quest()); finish(c);
  const paid = c.log.claim('journey');
  assert.deepEqual(paid.map(value => value.type), ['xp', 'item', 'currency', 'item', 'currency']);
  assert.equal(c.leveling.xp, 12); assert.equal(c.leveling.level, 2); assert.equal(c.stats.getBase('power'), 3);
  assert.equal(c.ledger.count('herb'), 2); assert.equal(c.ledger.count('token'), 1); assert.equal(c.ledger.currency('gold'), 5);
  assert.equal(c.seen.filter(([topic]) => topic === 'item.added').length, 2);
  assert.equal(c.seen.filter(([topic]) => topic === 'currency.changed').length, 2);
  assert.equal(c.seen.filter(([topic]) => topic === 'xp.changed').length, 1);
  assert.equal(c.seen.filter(([topic]) => topic === 'level.gained').length, 1);
  const before = state(c); assert.throws(() => c.log.claim('journey'), /already claimed/); assert.deepEqual(state(c), before);
});

test('whole-list capacity preflight fails without paying XP or first item; retry works', () => {
  const c = setup(2); registerQuest(c.registry, quest()); c.ledger.add('token', 1); finish(c);
  // Each individual grant can fit in isolation, but their combined list cannot.
  assert.equal(c.ledger.canAdd('herb', 2), true); assert.equal(c.ledger.canAdd('token', 1), true);
  const before = state(c); assert.throws(() => c.log.claim('journey'), /capacity/); assert.deepEqual(state(c), before);
  assert.deepEqual(c.log.listCompleted(), ['journey']); c.ledger.remove('token', 1); c.log.claim('journey');
  assert.equal(c.ledger.count('herb'), 2); assert.equal(c.ledger.count('token'), 1); assert.equal(c.leveling.xp, 12);
});

test('unknown items, unique item types and currency overflow reject at claim with no payout', () => {
  for (const reward of [{ type: 'item', key: 'later', count: 1 }, { type: 'item', key: 'sword', count: 1 },
    { type: 'currency', key: 'gold', amount: Number.MAX_SAFE_INTEGER }]) {
    const c = setup(); const data = quest(); data.rewards.push(reward); registerQuest(c.registry, data); finish(c);
    const before = state(c); assert.throws(() => c.log.claim('journey')); assert.deepEqual(state(c), before);
    if (reward.key === 'later') {
      registerItem(c.items, { key: 'later', name: 'Later', stackable: true, maxStack: 1 }); c.log.claim('journey');
      assert.equal(c.ledger.count('later'), 1);
    }
  }
});

test('unexpected late failure preserves paid cursor; restoring then retrying never duplicates XP/items', () => {
  // The probe is always a normal InventoryLedger. This fault-injected real ledger
  // models an unexpected failure after preflight, not a capacity rule reimplementation.
  class FailingLedger extends InventoryLedger {
    // Private fields remain legal when the base freezes its public surface.
    #fail = true;
    setFailure(value) { this.#fail = value; }
    add(key, amount) { if (key === 'token' && this.#fail) throw new Error('Injected late failure'); return super.add(key, amount); }
  }
  const c = setup(null, FailingLedger); registerQuest(c.registry, quest()); finish(c);
  assert.throws(() => c.log.claim('journey'), /Injected late failure/);
  assert.equal(c.leveling.xp, 12); assert.equal(c.ledger.count('herb'), 2); assert.equal(c.ledger.currency('gold'), 3);
  assert.equal(c.log.snapshot().completed[0].paid, 3); assert.equal(c.log.snapshot().completed[0].claimed, false);
  assert.equal(c.seen.filter(([topic]) => topic === 'quest.claimed').length, 0);
  c.log = QuestLog.restore(c.log.snapshot(), c.services); c.ledger.setFailure(false); c.log.claim('journey');
  assert.equal(c.leveling.xp, 12); assert.equal(c.ledger.count('herb'), 2); assert.equal(c.ledger.currency('gold'), 5);
});

test('exact quest events and immutable payloads describe the completed transition', () => {
  const c = setup(); registerQuest(c.registry, quest()); finish(c); c.log.claim('journey');
  const seen = c.seen.filter(([topic]) => topic.startsWith('quest.'));
  assert.deepEqual(seen.slice(0, 6), [
    ['quest.started', { questKey: 'journey', stageKey: 'gather' }],
    ['quest.objective', { questKey: 'journey', stageKey: 'gather', objectiveKey: 'herbs', previous: 0, current: 2, required: 2 }],
    ['quest.objective', { questKey: 'journey', stageKey: 'gather', objectiveKey: 'talk', previous: 0, current: 1, required: 1 }],
    ['quest.stage', { questKey: 'journey', previousStageKey: 'gather', stageKey: 'return', stageIndex: 1 }],
    ['quest.objective', { questKey: 'journey', stageKey: 'return', objectiveKey: 'home', previous: 0, current: 1, required: 1 }],
    ['quest.completed', { questKey: 'journey', stageKey: 'return' }]
  ]);
  assert.equal(seen.length, 7); assert.equal(seen[6][0], 'quest.claimed');
  assert.deepEqual(seen[6][1], { questKey: 'journey', stageKey: 'return', rewards: [
    { type: 'xp', amount: 12 }, { type: 'item', key: 'herb', count: 2 }, { type: 'currency', key: 'gold', amount: 3 },
    { type: 'item', key: 'token', count: 1 }, { type: 'currency', key: 'gold', amount: 2 }
  ] });
  assert.ok(Object.isFrozen(seen[6][1].rewards[0]));
});

test('no hidden progression wiring and callbacks cannot reenter mutations or save', () => {
  const c = setup(); registerQuest(c.registry, quest());
  let rejected = 0;
  c.events.subscribe('quest.started', () => {
    for (const action of [() => c.log.progress('journey', 'herbs'), () => c.log.abandon('journey'), () => c.log.snapshot()]) {
      try { action(); } catch (error) { if (/in progress/.test(error.message)) rejected++; }
    }
  });
  c.log.start('journey'); assert.equal(rejected, 3); c.events.publish('enemy.defeated', { count: 999 });
  assert.equal(c.log.objectiveProgress('journey', 'herbs').current, 0);
  // EventBus isolates callback assertions, so independently record what happened.
  let blocked = 0;
  c.events.subscribe('quest.objective', () => { try { c.log.progress('journey', 'talk'); } catch { blocked++; } });
  c.log.progress('journey', 'herbs'); assert.equal(blocked, 1);
});

test('snapshot round-trip of active, unclaimed and claimed quests emits nothing', () => {
  const c = setup(); for (const key of ['active', 'pending', 'paid']) registerQuest(c.registry, quest(key));
  finish(c, 'pending'); finish(c, 'paid'); c.log.claim('paid');
  c.log.start('active'); c.log.progress('active', 'herbs');
  const snapshot = c.log.snapshot(); const n = c.seen.length;
  const restored = QuestLog.restore(snapshot, { registry: c.registry, events: c.events });
  assert.deepEqual(restored.snapshot(), snapshot); assert.equal(c.seen.length, n); assert.equal('version' in snapshot, false);
  snapshot.active[0].objectives[0].current = 0; assert.equal(restored.objectiveProgress('active', 'herbs').current, 1);
  assert.throws(() => restored.claim('pending'), /LevelState/);
  restored.setRewardServices(c.services); restored.claim('pending');
  assert.throws(() => restored.claim('paid'), /already claimed/);
  restored.progress('active', 'herbs'); restored.progress('active', 'talk');
  const secondStage = QuestLog.restore(restored.snapshot(), c.services);
  assert.equal(secondStage.currentStage('active').stageKey, 'return'); secondStage.progress('active', 'home');
});

test('malformed snapshots reject without touching other authorities or emitting events', () => {
  const c = setup(); registerQuest(c.registry, quest()); c.log.start('journey');
  const mutations = [
    s => { s.extra = 1; }, s => { s.active = null; }, s => { s.completed = {}; },
    s => { s.active.push(s.active[0]); }, s => { s.active[0].questKey = 'unknown'; },
    s => { s.active[0].stageKey = 'unknown'; }, s => { s.active[0].objectives.pop(); },
    s => { s.active[0].objectives[0].objectiveKey = 'home'; },
    s => { s.active[0].objectives[0].current = -1; }, s => { s.active[0].objectives[0].current = 0.5; },
    s => { s.active[0].objectives[0].current = 3; },
    s => { s.active[0].objectives[0].current = 2; s.active[0].objectives[1].current = 1; },
    s => { s.completed.push({ questKey: 'journey', paid: 0, claimed: false }); }
  ];
  for (const mutate of mutations) {
    const snapshot = c.log.snapshot(); mutate(snapshot); const before = state(c);
    assert.throws(() => QuestLog.restore(snapshot, c.services)); assert.deepEqual(state(c), before);
  }
  c.log.abandon('journey'); finish(c);
  for (const patch of [{ paid: -1 }, { paid: 0.5 }, { paid: 6 }, { paid: 5 }, { claimed: 'yes' }, { claimed: true }]) {
    const snapshot = c.log.snapshot(); Object.assign(snapshot.completed[0], patch);
    assert.throws(() => QuestLog.restore(snapshot, c.services));
  }
  for (const value of [null, [], {}, { active: [], completed: [null] }]) assert.throws(() => QuestLog.restore(value, c.services));
});

test('empty rewards need no payout services and capped XP stays owned by LevelState', () => {
  const c = setup(); const data = quest('empty');
  for (const stage of data.stages) delete stage.rewards; delete data.rewards;
  registerQuest(c.registry, data); finish(c, 'empty');
  const restored = QuestLog.restore(c.log.snapshot(), { registry: c.registry, events: c.events });
  assert.deepEqual(restored.claim('empty'), []); assert.throws(() => restored.claim('empty'), /already claimed/);
  assert.deepEqual(QuestLog.restore(restored.snapshot(), c.services).snapshot(), restored.snapshot());
  const capped = quest('capped'); capped.rewards = [{ type: 'xp', amount: 1000 }];
  for (const stage of capped.stages) delete stage.rewards;
  registerQuest(c.registry, capped); finish(c, 'capped'); c.log.claim('capped'); assert.equal(c.leveling.xp, 100);
});


test('capacity-exempt worn instances remain exempt during the reward probe', () => {
  const c = setup(2); const sword = c.ledger.create('sword');
  c.ledger.setCapacityExemptions('equipment', [sword.serial]);
  registerQuest(c.registry, quest()); finish(c); c.log.claim('journey');
  assert.equal(c.ledger.usedCapacity, 2);
  assert.deepEqual(c.ledger.capacityExemptions('equipment'), [sword.serial]);
});

test('special keys stay ordinary identifiers in progress and snapshots', () => {
  const c = setup(); const data = quest('__proto__'); data.stages[0].key = 'constructor';
  data.stages[0].objectives[0].key = '__proto__'; registerQuest(c.registry, data);
  c.log.start('__proto__'); c.log.progress('__proto__', '__proto__');
  const restored = QuestLog.restore(c.log.snapshot(), c.services);
  assert.equal(restored.objectiveProgress('__proto__', '__proto__').current, 1);
});

test('missing reward services error only at claim; zero-dependency quests still work', () => {
  const c = setup(); registerQuest(c.registry, quest());
  c.log = new QuestLog({ registry: c.registry, events: c.events }); finish(c);
  assert.throws(() => c.log.claim('journey'), /LevelState/);
  c.log.setRewardServices({ leveling: c.leveling });
  assert.throws(() => c.log.claim('journey'), /ledger and item registry/);
  assert.equal(c.leveling.xp, 0);
  c.log.setRewardServices(c.services); c.log.claim('journey');
  assert.throws(() => new QuestLog({ registry: c.registry }), /required/);
  assert.throws(() => c.log.setRewardServices({ ledger: {} }), /InventoryLedger/);
  assert.throws(() => c.log.setRewardServices({ leveling: {} }), /LevelState/);
});
