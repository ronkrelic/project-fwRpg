/**
 * Deterministic encounter contracts over REAL stat/pool authorities, not mock HP.
 * Known Mulberry32 seed 1 d20 values are 13, 1, 11, 20. Only the tie-specific
 * test uses an authored sample stream to isolate both tie-break rules at once.
 * Hand-editors: keep event assertions exact; duplicate notifications are bugs.
 * @module tests/encounters
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { SeededRandom } from '../src/core/random.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { EncounterSystem, registerEncounter } from '../src/systems/encounters.js';

/** Build distinct stat authorities and one shared pool authority for four actors. */
function setup(random = new SeededRandom(1)) {
  const registry = new DefinitionRegistry(); const statRegistry = new DefinitionRegistry();
  const poolRegistry = new DefinitionRegistry(); const events = new EventBus();
  const clock = new ManualClock(); const seen = [];
  registerEncounter(registry, { key: 'fight', name: 'Fight', initiativeStat: 'initiative',
    sides: ['party', 'enemies'], sideNames: { party: 'Party', enemies: 'Enemies' } });
  registerStat(statRegistry, { key: 'initiative', name: 'Initiative', base: 0 });
  registerStat(statRegistry, { key: 'healthMax', name: 'Health maximum', base: 10 });
  registerPool(poolRegistry, { key: 'health', name: 'Health', stat: 'healthMax' });
  const targets = new Map(['a', 'b', 'c', 'd'].map(identity => [identity, new StatBlock({
    registry: statRegistry, events, ids: new SerialIdGenerator('stat-' + identity), keys: ['initiative', 'healthMax'] })]));
  const pools = new PoolSystem({ registry: poolRegistry, targets, clock, events });
  for (const id of targets.keys()) pools.open(id, 'health');
  const combatants = [...targets].map(([identity, stats], index) => ({ identity,
    side: index < 2 ? 'party' : 'enemies', poolKey: 'health', stats, pools }));
  for (const topic of ['encounter.started', 'encounter.turn', 'encounter.round', 'encounter.combatantDown', 'encounter.ended']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  const services = { registry, events, random };
  const system = new EncounterSystem(services);
  return { registry, statRegistry, poolRegistry, events, clock, random, targets, pools, combatants, services, system, seen };
}
/** Begin using the same authored order in every fixture unless a test changes it. */
function begin(c) { return c.system.begin('fight', c.combatants); }
/** Attribution is game-owned; encounter must not republish these pool operations. */
function down(c, ...ids) { for (const id of ids) c.pools.damage(id, 'health', 10, 'test'); }
/** Rebinding keys are saved identities, not arbitrary service object serialization. */
function bindings(c) { return new Map(c.combatants.map(p => [p.identity, { stats: p.stats, pools: p.pools }])); }
/** Count one topic without masking duplicates in another topic. */
function topic(c, name) { return c.seen.filter(e => e.topic === 'encounter.' + name).map(e => e.payload); }

test('known seeded initiative, first turn, exact frozen events and isolated views', () => {
  const c = setup(); const state = begin(c);
  assert.deepEqual(state.participants.map(p => [p.identity, p.roll, p.initiativeStat, p.initiative]),
    [['a', 13, 0, 13], ['b', 1, 0, 1], ['c', 11, 0, 11], ['d', 20, 0, 20]]);
  assert.deepEqual(state.order, ['d', 'a', 'c', 'b']);
  assert.equal(state.round, 1); assert.equal(state.turnIndex, 0); assert.equal(c.system.whoseTurn(), 'd');
  assert.equal(state.active, true); assert.equal(state.ended, false); assert.equal(state.endReason, null);
  assert.ok(state.participants.every(p => p.alive && !p.removed));
  assert.deepEqual(c.seen.map(e => e.topic), ['encounter.started', 'encounter.turn']);
  assert.deepEqual(topic(c, 'started'), [{ encounterKey: 'fight', round: 1,
    order: [3, 0, 2, 1].map(i => { const { alive, removed, ...p } = state.participants[i]; return p; }) }]);
  assert.deepEqual(topic(c, 'turn'), [{ encounterKey: 'fight', identity: 'd', side: 'enemies', round: 1 }]);
  assert.ok(Object.isFrozen(state) && Object.isFrozen(state.participants[0]) && Object.isFrozen(topic(c, 'started')[0].order));
  assert.throws(() => { state.order.push('x'); }, TypeError);
  const save = c.system.snapshot(); save.encounter.order.reverse();
  assert.deepEqual(c.system.currentState().order, ['d', 'a', 'c', 'b']);
  // No service objects or formatting/version labels enter a plain JSON snapshot.
  assert.deepEqual(JSON.parse(JSON.stringify(c.system.snapshot())), c.system.snapshot());
  assert.equal('version' in c.system.snapshot().encounter, false);
});

test('ties use captured computed stat then authored index, with no tiebreak dice', () => {
  let calls = 0; const samples = [0.6, 0, 0.5, 0.6];
  const c = setup({ next() { assert.ok(calls < samples.length); return samples[calls++]; } });
  c.targets.get('b').setBase('initiative', 12); c.targets.get('c').setBase('initiative', 2);
  const state = begin(c);
  assert.deepEqual(state.participants.map(p => p.initiative), [13, 13, 13, 13]);
  assert.deepEqual(state.order, ['b', 'c', 'a', 'd']); assert.equal(calls, 4);
  // Later stat changes cannot rewrite a historical initiative or re-sort the order.
  c.targets.get('a').setBase('initiative', 100);
  c.system.advanceTurn(); assert.deepEqual(c.system.currentState().order, state.order); assert.equal(calls, 4);
});

test('each complete pass wraps exactly once; first turn and every advance emit turn', () => {
  const c = setup(); begin(c); const rng = c.random.snapshot();
  for (let i = 0; i < 8; i++) c.system.advanceTurn();
  assert.equal(c.system.whoseTurn(), 'd'); assert.equal(c.system.currentState().round, 3);
  assert.deepEqual(topic(c, 'turn').map(p => [p.identity, p.round]),
    [['d', 1], ['a', 1], ['c', 1], ['b', 1], ['d', 2], ['a', 2], ['c', 2], ['b', 2], ['d', 3]]);
  assert.deepEqual(topic(c, 'round'), [{ encounterKey: 'fight', round: 2 }, { encounterKey: 'fight', round: 3 }]);
  assert.equal(c.random.snapshot(), rng); assert.equal(c.seen.length, 12);
});

test('drop current and a later depleted actor without skipping the next survivor', () => {
  const c = setup(); begin(c); down(c, 'd', 'b');
  // A read reflects live aliveness but leaves lifecycle reconciliation explicit.
  const pending = c.system.currentState();
  assert.equal(pending.participants[3].alive, false); assert.deepEqual(pending.removed, []);
  assert.equal(c.system.whoseTurn(), 'd'); assert.equal(c.seen.length, 2);
  const state = c.system.advanceTurn();
  assert.deepEqual(state.order, ['a', 'c']); assert.deepEqual(state.removed, ['d', 'b']);
  assert.equal(state.whoseTurn, 'a'); assert.equal(state.round, 1); assert.equal(state.turnIndex, 0);
  assert.deepEqual(topic(c, 'combatantDown'), [
    { encounterKey: 'fight', identity: 'd', side: 'enemies', round: 1 },
    { encounterKey: 'fight', identity: 'b', side: 'party', round: 1 }]);
  c.system.advanceTurn(); c.system.advanceTurn();
  assert.equal(c.system.whoseTurn(), 'a'); assert.equal(c.system.currentState().round, 2);
  assert.equal(topic(c, 'combatantDown').length, 2); assert.equal(topic(c, 'turn').length, 4);
  assert.equal(topic(c, 'round').length, 1); assert.equal(c.seen.length, 8);
});

test('removal before the cursor and wrapping past a down tail preserve pass semantics', () => {
  const c = setup(); begin(c); c.system.advanceTurn(); c.system.advanceTurn();
  assert.equal(c.system.whoseTurn(), 'c'); down(c, 'd', 'b');
  const state = c.system.advanceTurn();
  assert.equal(state.whoseTurn, 'a'); assert.equal(state.round, 2);
  assert.deepEqual(state.order, ['a', 'c']); assert.equal(state.turnIndex, 0);
  assert.equal(topic(c, 'round').length, 1);
});

test('revived actors stay removed, remain visibly alive, and still count for sides', () => {
  const c = setup(); begin(c); down(c, 'd'); c.system.advanceTurn();
  c.pools.heal('d', 'health', 10, 'test');
  c.system.advanceTurn();
  let state = c.system.currentState();
  assert.ok(state.participants.find(p => p.identity === 'd').alive);
  assert.ok(state.participants.find(p => p.identity === 'd').removed);
  assert.equal(state.order.includes('d'), false); assert.equal(topic(c, 'combatantDown').length, 1);
  // The revived enemy prevents victory after the other enemy goes down, even
  // though only party turns remain scheduled. Reinsertion is deliberately absent.
  down(c, 'c'); state = c.system.advanceTurn();
  assert.equal(state.active, true); assert.deepEqual(state.order, ['a', 'b']);
  c.system.advanceTurn(); c.system.advanceTurn();
  assert.equal(c.system.currentState().order.includes('d'), false);
});

test('side victory emits down then ended exactly once, no extra turn or round', () => {
  const c = setup(); begin(c); down(c, 'c', 'd');
  const state = c.system.advanceTurn();
  assert.equal(state.active, false); assert.equal(state.ended, true); assert.equal(state.whoseTurn, null);
  assert.equal(state.turnIndex, null); assert.equal(c.system.whoseTurn(), null);
  assert.deepEqual(state.endReason, { type: 'sideVictory', side: 'party' });
  assert.deepEqual(c.seen.map(e => e.topic), ['encounter.started', 'encounter.turn',
    'encounter.combatantDown', 'encounter.combatantDown', 'encounter.ended']);
  assert.deepEqual(topic(c, 'ended'), [{ encounterKey: 'fight', round: 1, reason: { type: 'sideVictory', side: 'party' } }]);
  const save = c.system.snapshot();
  for (const action of [() => c.system.advanceTurn(), () => begin(c), () => c.system.end()]) assert.throws(action);
  assert.deepEqual(c.system.snapshot(), save); assert.equal(topic(c, 'ended').length, 1);
});

test('everyone down, including mutual destruction, ends with side null', () => {
  const c = setup(); begin(c); down(c, 'a', 'b', 'c', 'd');
  const state = c.system.advanceTurn();
  assert.deepEqual(state.order, []); assert.deepEqual(state.removed, ['d', 'a', 'c', 'b']);
  assert.deepEqual(state.endReason, { type: 'sideVictory', side: null });
  assert.equal(topic(c, 'combatantDown').length, 4); assert.equal(topic(c, 'ended').length, 1);
  assert.equal(topic(c, 'turn').length, 1); assert.equal(topic(c, 'round').length, 0);
});

test('initial depletion and single-side openings end without manufacturing a turn', () => {
  for (const ids of [['c', 'd'], ['a', 'b', 'c', 'd']]) {
    const c = setup(); down(c, ...ids); const state = begin(c);
    assert.equal(state.active, false); assert.equal(state.round, 1);
    assert.deepEqual(state.participants.map(p => p.roll), [13, 1, 11, 20]);
    assert.equal(topic(c, 'started')[0].order.length, 4);
    assert.equal(topic(c, 'turn').length, 0); assert.equal(topic(c, 'combatantDown').length, ids.length);
    assert.deepEqual(state.endReason, { type: 'sideVictory', side: ids.length === 4 ? null : 'party' });
  }
  const c = setup(); const state = c.system.begin('fight', [c.combatants[0]]);
  assert.deepEqual(state.endReason, { type: 'sideVictory', side: 'party' });
  assert.equal(c.seen.length, 2);
});

test('explicit end preserves order and pools and carries a game explanation', () => {
  for (const reason of [undefined, 'fled']) {
    const c = setup(); begin(c); const poolSave = c.pools.snapshot();
    const state = reason === undefined ? c.system.end() : c.system.end(reason);
    assert.deepEqual(state.endReason, { type: 'explicit', reason: reason ?? 'explicit' });
    assert.deepEqual(state.order, ['d', 'a', 'c', 'b']); assert.equal(state.whoseTurn, null);
    assert.deepEqual(c.pools.snapshot(), poolSave); assert.equal(c.seen.length, 3);
    assert.equal(topic(c, 'ended').length, 1);
    const restored = EncounterSystem.restore(c.system.snapshot(), { ...c.services, combatants: bindings(c) });
    assert.deepEqual(restored.snapshot(), c.system.snapshot()); assert.equal(c.seen.length, 3);
  }
});

test('never-begun and double-begin errors do not mutate or consume samples', () => {
  const c = setup(); const empty = c.system.snapshot(); const rng = c.random.snapshot();
  for (const action of [() => c.system.currentState(), () => c.system.whoseTurn(), () => c.system.advanceTurn(), () => c.system.end()]) assert.throws(action, /not begun/);
  assert.deepEqual(c.system.snapshot(), empty); assert.equal(c.random.snapshot(), rng);
  const fresh = EncounterSystem.restore(empty, c.services); assert.deepEqual(fresh.snapshot(), empty);
  begin(c); const save = c.system.snapshot(); const after = c.random.snapshot();
  assert.throws(() => begin(c), /already begun/); assert.throws(() => c.system.end(''));
  assert.deepEqual(c.system.snapshot(), save); assert.equal(c.random.snapshot(), after); assert.equal(c.seen.length, 2);
});

test('mid-fight restore rebinds SAME-save stats/pools and resumes exact round and turn', () => {
  const c = setup(); begin(c); down(c, 'd');
  c.system.advanceTurn(); c.system.advanceTurn(); c.system.advanceTurn(); c.system.advanceTurn();
  // Round 2 at a, with d permanently removed. Changed stats are intentionally
  // different from rolled bonuses; restoring must preserve the historical rolls.
  c.targets.get('a').setBase('initiative', 55);
  const savedStats = [...c.targets].map(([id, block]) => [id, block.snapshot()]);
  const poolSave = c.pools.snapshot(); const save = c.system.snapshot();
  const events = new EventBus(); const restoredEvents = [];
  const targets = new Map(savedStats.map(([id, value]) => [id, StatBlock.restore(value, { registry: c.statRegistry, events })]));
  const pools = PoolSystem.restore(poolSave, { registry: c.poolRegistry, targets, clock: new ManualClock(), events });
  for (const name of ['started', 'turn', 'round', 'combatantDown', 'ended']) events.subscribe('encounter.' + name, payload => restoredEvents.push({ topic: 'encounter.' + name, payload }));
  const random = new SeededRandom(999); const before = random.snapshot();
  const combatants = new Map([...targets].map(([id, stats]) => [id, { stats, pools }]));
  const restored = EncounterSystem.restore(JSON.parse(JSON.stringify(save)), { registry: c.registry, events, random, combatants });
  assert.equal(random.snapshot(), before); assert.equal(restoredEvents.length, 0);
  assert.deepEqual(restored.currentState(), c.system.currentState()); assert.equal(restored.whoseTurn(), 'a');
  assert.equal(restored.currentState().round, 2); assert.deepEqual(restored.snapshot(), save);
  // Compare every continuation state/event, including a later automatic ending.
  const offset = c.seen.length;
  for (let i = 0; i < 5; i++) assert.deepEqual(restored.advanceTurn(), c.system.advanceTurn());
  down(c, 'c'); pools.damage('c', 'health', 10, 'test');
  assert.deepEqual(restored.advanceTurn(), c.system.advanceTurn());
  assert.deepEqual(restoredEvents, c.seen.slice(offset)); assert.equal(random.snapshot(), before);
  assert.deepEqual(restored.snapshot(), c.system.snapshot());
});

test('restore preserves undetected depletion rather than silently advancing or ending', () => {
  const c = setup(); begin(c); down(c, 'c', 'd'); const save = c.system.snapshot(); const count = c.seen.length;
  const restored = EncounterSystem.restore(save, { ...c.services, combatants: bindings(c) });
  assert.equal(restored.whoseTurn(), 'd'); assert.equal(restored.currentState().active, true);
  assert.deepEqual(restored.snapshot(), save); assert.equal(c.seen.length, count);
  assert.deepEqual(restored.advanceTurn().endReason, { type: 'sideVictory', side: 'party' });
});

test('interleaved coordinators have independent cursors, rounds, randomness and lifecycle', () => {
  const a = setup(); const b = setup(); begin(a); begin(b);
  a.system.advanceTurn(); assert.equal(a.system.whoseTurn(), 'a'); assert.equal(b.system.whoseTurn(), 'd');
  for (let i = 0; i < 4; i++) b.system.advanceTurn();
  assert.equal(a.system.currentState().round, 1); assert.equal(b.system.currentState().round, 2);
  a.system.end('cutscene'); assert.equal(b.system.currentState().active, true);
  b.system.advanceTurn(); assert.equal(b.system.whoseTurn(), 'a');
  assert.equal(topic(a, 'ended').length, 1); assert.equal(topic(b, 'ended').length, 0);
});

test('template and participant validation preflight before rolls or state changes', () => {
  const base = { key: 'x', name: 'X', initiativeStat: 'initiative', sides: ['party', 'enemies'] };
  for (const change of [x => { x.sides = []; }, x => { x.sides = ['party', 'party']; }, x => { x.sides = [1]; },
    x => { x.sideNames = { unknown: 'No' }; }, x => { x.sideNames = { party: '' }; }, x => { delete x.initiativeStat; },
    x => { x.extra = true; }, x => { x.name = ''; }]) {
    const data = structuredClone(base); change(data);
    assert.throws(() => registerEncounter(new DefinitionRegistry(), data));
  }
  const c = setup(); const rng = c.random.snapshot(); const empty = c.system.snapshot();
  for (const list of [null, [], [c.combatants[0], c.combatants[0]],
    [{ ...c.combatants[0], side: 'typo' }], [{ ...c.combatants[0], side: '' }],
    [{ ...c.combatants[0], identity: '' }], [{ ...c.combatants[0], extra: 1 }],
    [{ ...c.combatants[0], poolKey: 'missing' }], [{ ...c.combatants[0], stats: null }],
    [{ ...c.combatants[0], pools: {} }], [{ ...c.combatants[0], identity: 'unbound' }],
    [c.combatants[0], { ...c.combatants[1], stats: c.combatants[0].stats }]]) {
    assert.throws(() => c.system.begin('fight', list)); assert.deepEqual(c.system.snapshot(), empty);
    assert.equal(c.random.snapshot(), rng); assert.equal(c.seen.length, 0);
  }
  c.targets.get('d').setBase('initiative', 0.5);
  assert.throws(() => begin(c)); assert.equal(c.random.snapshot(), rng);
  c.targets.get('d').setBase('initiative', Number.MAX_SAFE_INTEGER);
  assert.throws(() => begin(c)); assert.equal(c.random.snapshot(), rng);
  c.targets.get('d').setBase('initiative', 0); begin(c);
  assert.equal(c.system.whoseTurn(), 'd');
});

test('missing constructor/restore services and absent stats fail clearly', () => {
  const c = setup();
  for (const services of [undefined, {}, { ...c.services, registry: null }, { ...c.services, events: {} }, { ...c.services, random: {} }]) assert.throws(() => new EncounterSystem(services), /required/);
  const other = new DefinitionRegistry();
  registerEncounter(other, { key: 'fight', name: 'Fight', initiativeStat: 'absent', sides: ['party', 'enemies'] });
  const system = new EncounterSystem({ ...c.services, registry: other });
  assert.throws(() => system.begin('fight', c.combatants), /Unknown|not in block/);
  assert.throws(() => c.system.begin('unknown', c.combatants), /Unknown/);
  begin(c); const save = c.system.snapshot();
  assert.throws(() => EncounterSystem.restore(save, c.services), /Map/);
  assert.throws(() => EncounterSystem.restore(save, { ...c.services, combatants: new Map() }), /required/);
  const map = bindings(c); map.set('a', { stats: c.targets.get('a'), pools: {} });
  assert.throws(() => EncounterSystem.restore(save, { ...c.services, combatants: map }), /required/);
});

test('malformed snapshots reject corrupt arithmetic, partitions, flags and cursors', () => {
  const c = setup(); begin(c); const save = c.system.snapshot(); const before = c.seen.length;
  const mutations = [
    x => { x.extra = 1; }, x => { x.encounter.round = 0; }, x => { x.encounter.round = 1.5; },
    x => { x.encounter.order.reverse(); }, x => { x.encounter.order.pop(); },
    x => { x.encounter.removed.push('d'); }, x => { x.encounter.order[0] = 'unknown'; },
    x => { x.encounter.participants[0].identity = 'b'; }, x => { x.encounter.participants[0].side = 'typo'; },
    x => { x.encounter.participants[0].authoredIndex = 2; }, x => { x.encounter.participants[0].roll = 21; },
    x => { x.encounter.participants[0].initiative++; }, x => { x.encounter.turnIndex = 99; },
    x => { x.encounter.turnIndex = -1; }, x => { x.encounter.active = false; },
    x => { x.encounter.ended = true; }, x => { x.encounter.active = 1; },
    x => { x.encounter.initiativeStat = 'healthMax'; }, x => { x.encounter.participants = []; },
    x => { x.encounter.endReason = { type: 'explicit', reason: 'bad' }; },
    x => { x.encounter.participants[0].poolKey = 'unopened'; }
  ];
  for (const mutate of mutations) {
    const bad = structuredClone(save); mutate(bad);
    assert.throws(() => EncounterSystem.restore(bad, { ...c.services, combatants: bindings(c) }));
  }
  assert.deepEqual(c.system.snapshot(), save); assert.equal(c.seen.length, before);
  c.system.end(); const ended = c.system.snapshot();
  for (const reason of [null, { type: 'mystery', side: null }, { type: 'sideVictory', side: 'typo' }, { type: 'explicit', reason: '' }]) {
    const bad = structuredClone(ended); bad.encounter.endReason = reason;
    assert.throws(() => EncounterSystem.restore(bad, { ...c.services, combatants: bindings(c) }));
  }
  down(c, 'a', 'b', 'c', 'd');
  const fresh = new EncounterSystem(c.services); fresh.begin('fight', c.combatants);
  assert.deepEqual(EncounterSystem.restore(fresh.snapshot(), { ...c.services, combatants: bindings(c) }).snapshot(), fresh.snapshot());
});

test('listeners see committed state; reentrant mutations and saves are refused', () => {
  const c = setup(); const attempts = [];
  c.events.subscribe('encounter.started', () => {
    assert.equal(c.system.whoseTurn(), 'd'); assert.equal(c.system.currentState().round, 1);
    for (const action of [() => begin(c), () => c.system.advanceTurn(), () => c.system.end(), () => c.system.snapshot()]) {
      assert.throws(action, /in progress/); attempts.push(true);
    }
  });
  begin(c); assert.equal(attempts.length, 4); assert.equal(c.seen.length, 2);
  // A listener exception is isolated by EventBus and cannot undo a committed turn.
  c.events.subscribe('encounter.turn', () => { throw new Error('observer failed'); });
  assert.equal(c.system.advanceTurn().whoseTurn, 'a');
});

test('a bad custom random cannot install half an encounter or emit partial events', () => {
  let calls = 0; const c = setup({ next() { return ++calls === 2 ? 1 : 0; } });
  assert.throws(() => begin(c), /sample/); assert.equal(calls, 2);
  assert.deepEqual(c.system.snapshot(), { encounter: null }); assert.equal(c.seen.length, 0);
});


test('revived removed sides can wait without turns; restore preserves that seam', () => {
  const c = setup(); begin(c); down(c, 'd', 'a'); c.system.advanceTurn();
  // These actors remain removed even after revival. Both sides are still alive
  // when the last scheduled actors fall; neither side has earned a victory.
  for (const id of ['d', 'a']) c.pools.heal(id, 'health', 10, 'test');
  down(c, 'c', 'b'); const turns = topic(c, 'turn').length;
  const state = c.system.advanceTurn();
  assert.equal(state.active, true); assert.equal(state.ended, false);
  assert.deepEqual(state.order, []); assert.deepEqual(state.removed, ['d', 'a', 'c', 'b']);
  assert.equal(state.turnIndex, null); assert.equal(state.whoseTurn, null);
  assert.equal(c.system.whoseTurn(), null); assert.equal(state.endReason, null);
  assert.equal(topic(c, 'turn').length, turns); assert.equal(topic(c, 'round').length, 0);
  assert.equal(topic(c, 'combatantDown').length, 4);
  const count = c.seen.length; const saved = c.system.snapshot();
  const restored = EncounterSystem.restore(saved, { ...c.services, combatants: bindings(c) });
  assert.deepEqual(restored.snapshot(), saved); assert.deepEqual(restored.currentState(), state);
  assert.deepEqual(restored.advanceTurn(), state); assert.equal(c.seen.length, count);
  assert.deepEqual(c.system.advanceTurn(), state); assert.equal(c.seen.length, count);
  // An explicit game-owned ending remains available while no turns are scheduled.
  assert.deepEqual(restored.end('cutscene').endReason, { type: 'explicit', reason: 'cutscene' });
  down(c, 'd');
  assert.deepEqual(c.system.advanceTurn().endReason, { type: 'sideVictory', side: 'party' });
  assert.equal(topic(c, 'combatantDown').length, 4);
});

test('two coordinators can share live services without sharing turn state', () => {
  const c = setup(); const other = new EncounterSystem({ ...c.services, random: new SeededRandom(1) });
  begin(c); other.begin('fight', c.combatants);
  c.system.advanceTurn(); assert.equal(c.system.whoseTurn(), 'a'); assert.equal(other.whoseTurn(), 'd');
  down(c, 'd');
  // Both see the same authoritative depletion, but reconcile their own orders
  // and cursors independently. A shared pool must never imply a shared fight.
  assert.equal(other.advanceTurn().whoseTurn, 'a');
  assert.equal(c.system.advanceTurn().whoseTurn, 'c');
  assert.deepEqual(other.currentState().removed, ['d']);
  assert.deepEqual(c.system.currentState().removed, ['d']);
  c.system.end('fled'); assert.equal(other.currentState().active, true);
});
