/**
 * Minds are data-only deterministic cursors, never autonomous actors. Assertions
 * observing notifications are recorded in callbacks and checked OUTSIDE the bus,
 * so EventBus's intentional listener-error isolation cannot hide test failures.
 * @module tests/minds
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { MindSystem, registerBehavior } from '../src/systems/minds.js';

/** A two-state authored behavior; there is no target/fact substitution in intents. */
function behavior() {
  return { key: 'rat', entry: 'idle', states: [
    { key: 'idle', intent: { verb: 'wait', detail: [null, false, 0, { label: '$enemy' }] }, transitions: [
      { next: 'alert', conditions: [{ type: 'flag', flag: 'danger' }] }
    ] },
    { key: 'alert', intent: { verb: 'attack' }, transitions: [
      { next: 'idle', conditions: [{ type: 'flag', flag: 'safe' }] }
    ] }
  ] };
}
/** Fresh registry/population/bus per test prove there is no module-global mind. */
function world(data = behavior()) {
  const registry = new DefinitionRegistry(); const events = new EventBus();
  registerBehavior(registry, data);
  const entities = new EntityRegistry({ events });
  const minds = new MindSystem({ registry, entities, events });
  const identity = entities.spawn(data.key); const seen = [];
  events.subscribe('mind.transitioned', value => seen.push(value));
  return { registry, events, entities, minds, identity, seen };
}

test('minds: first think starts at entry and returns the exact static authored intent', () => {
  const authored = behavior(); const w = world(authored);
  const before = JSON.stringify(authored);
  const intent = w.minds.think(w.identity, { flags: { enemy: 'not-a-template' } });
  assert.deepEqual(intent, authored.states[0].intent);
  assert.notEqual(intent, w.registry.get('rat').states[0].intent);
  assert.ok(Object.isFrozen(intent.detail[3]));
  assert.equal(JSON.stringify(authored), before);
  assert.deepEqual(w.minds.snapshot(), { states: [[w.identity, 'idle']] });
  assert.deepEqual(w.seen, [{ identity: w.identity, kind: 'rat', previous: null, state: 'idle' }]);
});

test('minds: matching guards transition, failed guards stay, and state persists across thinks', () => {
  const w = world();
  w.minds.think(w.identity);
  assert.deepEqual(w.minds.think(w.identity, { flags: { danger: false } }), behavior().states[0].intent);
  assert.equal(w.seen.length, 1);
  assert.deepEqual(w.minds.think(w.identity, { flags: { danger: true } }), { verb: 'attack' });
  assert.deepEqual(w.minds.think(w.identity), { verb: 'attack' });
  assert.deepEqual(w.minds.snapshot(), { states: [[w.identity, 'alert']] });
  assert.deepEqual(w.seen[1], { identity: w.identity, kind: 'rat', previous: 'idle', state: 'alert' });
  assert.equal(w.seen.length, 2);
});

test('minds: identical initial state and input sequence give identical outputs and receipts', () => {
  const a = world(); const b = world();
  for (const input of [{}, { flags: { danger: true } }, {}, { flags: { safe: true } }, {}]) {
    const before = structuredClone(input);
    assert.deepEqual(a.minds.think(a.identity, input), b.minds.think(b.identity, input));
    assert.deepEqual(a.minds.snapshot(), b.minds.snapshot());
    assert.deepEqual(input, before);
  }
  assert.deepEqual(a.seen, b.seen);
});

test('minds: first matching edge wins and one think never cascades through a cycle', () => {
  const data = behavior();
  data.states[0].transitions = [{ next: 'alert' }, { next: 'idle' }];
  data.states[1].transitions = [{ next: 'idle' }];
  const w = world(data);
  assert.deepEqual(w.minds.think(w.identity), { verb: 'attack' });
  assert.deepEqual(w.minds.think(w.identity), data.states[0].intent);
  assert.equal(w.seen.length, 2);
});

test('minds: individual cursors are independent while behavior is chosen by kind', () => {
  const w = world(); const other = w.entities.spawn('rat');
  w.minds.think(w.identity, { flags: { danger: true } });
  assert.deepEqual(w.minds.think(other), behavior().states[0].intent);
  assert.deepEqual(w.minds.snapshot().states, [[w.identity, 'alert'], [other, 'idle']]);
});

test('minds: unknown, item and character identities refuse naming think without writes', () => {
  const w = world();
  for (const identity of ['entity:999', 'item:1', 'hero', null]) {
    assert.throws(() => w.minds.think(identity), /minds.think.*live population/);
  }
  assert.deepEqual(w.minds.snapshot(), { states: [] }); assert.deepEqual(w.seen, []);
});

test('minds: a live kind without authored behavior refuses loudly, including non-string kinds', () => {
  const w = world();
  for (const kind of ['bat', { species: 'rat' }]) {
    const identity = w.entities.spawn(kind);
    assert.throws(() => w.minds.think(identity), /minds.think.*behavior for kind/);
  }
  assert.deepEqual(w.minds.snapshot(), { states: [] }); assert.deepEqual(w.seen, []);
});

test('minds: edited behavior missing the stored state refuses instead of silently resetting', () => {
  const w = world(); w.minds.think(w.identity, { flags: { danger: true } });
  const registry = new DefinitionRegistry();
  registerBehavior(registry, { key: 'rat', entry: 'new', states: [{ key: 'new', intent: 'wait' }] });
  const restored = MindSystem.restore(w.minds.snapshot(), { registry, entities: w.entities, events: w.events });
  const before = restored.snapshot(); const count = w.seen.length;
  assert.throws(() => restored.think(w.identity), /minds.think.*stored state.*alert/);
  assert.deepEqual(restored.snapshot(), before); assert.equal(w.seen.length, count);
});

test('minds: retiring entities silently drops cursors, preserves peers, and prevents further thinking', () => {
  const w = world(); const other = w.entities.spawn('rat');
  w.minds.think(w.identity); w.minds.think(other);
  const count = w.seen.length;
  w.entities.retire(w.identity);
  assert.deepEqual(w.minds.snapshot(), { states: [[other, 'idle']] });
  assert.equal(w.seen.length, count);
  assert.throws(() => w.minds.think(w.identity), /minds.think.*live population/);
  w.entities.retire(other); assert.deepEqual(w.minds.snapshot(), { states: [] });
});

test('minds: JSON round trip silently restores a fresh cursor authority with future retirement cleanup', () => {
  const a = world(); a.minds.think(a.identity, { flags: { danger: true } });
  const events = new EventBus(); const seen = [];
  for (const topic of ['mind.transitioned', 'entity.spawned', 'entity.retired']) events.subscribe(topic, value => seen.push([topic, value]));
  const entities = EntityRegistry.restore(JSON.parse(JSON.stringify(a.entities.snapshot())), { events });
  const saved = JSON.parse(JSON.stringify(a.minds.snapshot()));
  const restored = MindSystem.restore(saved, { registry: a.registry, entities, events });
  assert.notEqual(restored, a.minds); assert.deepEqual(restored.snapshot(), saved);
  assert.deepEqual(seen, []);
  assert.deepEqual(restored.think(a.identity), { verb: 'attack' }); assert.deepEqual(seen, []);
  entities.retire(a.identity); assert.deepEqual(restored.snapshot(), { states: [] });
  assert.deepEqual(a.minds.snapshot(), saved); assert.equal(a.entities.exists(a.identity), true);
});

test('minds: snapshots and intents never leak mutable authored or runtime references', () => {
  const data = behavior(); const w = world(data); data.states[0].intent.verb = 'edited';
  const result = w.minds.think(w.identity); assert.equal(result.verb, 'wait');
  assert.throws(() => { result.detail[3].label = 'changed'; }, TypeError);
  const saved = w.minds.snapshot(); saved.states[0][1] = 'fake'; saved.states.push(['bad', 'bad']);
  assert.deepEqual(w.minds.snapshot(), { states: [[w.identity, 'idle']] });
});

test('minds: intents may be any static JSON without substitution or extra fields', () => {
  for (const intent of [null, 'attack', false, 0, ['wait', { fact: '$danger' }], { verb: 'attack', nested: { target: '{enemy}' } }]) {
    const w = world({ key: 'rat', entry: 'only', states: [{ key: 'only', intent }] });
    assert.deepEqual(w.minds.think(w.identity, { flags: { danger: true } }), intent);
    assert.deepEqual(w.minds.think(w.identity), intent);
  }
});

// Each supported dialogue-shaped guard is an independently named runner test.
const guards = [
  [{ type: 'flag', flag: 'yes' }, { flags: { yes: true } }, { flags: { yes: 1 } }],
  [{ type: 'flag', flag: 'yes', value: false }, { flags: { yes: false } }, {}],
  [{ type: 'flag', flag: 'yes', value: null }, { flags: { yes: null } }, { flags: { yes: false } }],
  [{ type: 'statAtLeast', stat: 'hp', value: 3 }, { stats: { hp: 3 } }, { stats: { hp: 2 } }],
  [{ type: 'statAtMost', stat: 'hp', value: 3 }, { stats: { hp: 3 } }, { stats: { hp: 4 } }],
  [{ type: 'hasItem', item: 'bait', count: 2 }, { items: { bait: 2 } }, { items: { bait: 1 } }],
  [{ type: 'currencyAtLeast', currency: 'gold', amount: 2 }, { currencies: { gold: 2 } }, { currencies: { gold: 1 } }],
  [{ type: 'questActive', quest: 'q' }, { activeQuests: ['q'] }, { activeQuests: [] }],
  [{ type: 'questCompleted', quest: 'q' }, { completedQuests: ['q'] }, { completedQuests: [] }],
  [{ type: 'questNotStarted', quest: 'q' }, { activeQuests: [], completedQuests: [] }, { activeQuests: ['q'], completedQuests: [] }]
];
for (const [index, [guard, yes, no]] of guards.entries()) test('minds: perception guard ' + index + ' ' + guard.type + ' uses plain facts', () => {
  const data = behavior(); data.states[0].transitions[0].conditions = [guard];
  for (const facts of [{}, no]) {
    const w = world(data); assert.deepEqual(w.minds.think(w.identity, facts), data.states[0].intent);
  }
  const w = world(data); assert.deepEqual(w.minds.think(w.identity, yes), { verb: 'attack' });
});

test('minds: all edge guards must hold and absent quest knowledge never proves not-started', () => {
  const data = behavior(); data.states[0].transitions[0].conditions.push({ type: 'statAtLeast', stat: 'hp', value: 2 });
  const w = world(data);
  assert.deepEqual(w.minds.think(w.identity, { flags: { danger: true } }), data.states[0].intent);
  assert.deepEqual(w.minds.think(w.identity, { flags: { danger: true }, stats: { hp: 2 } }), { verb: 'attack' });
  data.states[0].transitions[0].conditions = [{ type: 'questNotStarted', quest: 'q' }];
  const q = world(data);
  for (const facts of [{ activeQuests: [] }, { completedQuests: [] }, { activeQuests: [], completedQuests: ['q'] }]) assert.deepEqual(q.minds.think(q.identity, facts), data.states[0].intent);
});

test('minds: malformed definitions fail before insertion and generic registries are revalidated', () => {
  const invalid = [null, {}, { ...behavior(), entry: 'absent' }, { ...behavior(), extra: true },
    { ...behavior(), states: [{ key: 'idle', intent: {}, transitions: [{ next: 'missing' }] }] },
    { ...behavior(), states: [{ key: 'idle', intent: {} }, { key: 'idle', intent: {} }] },
    { ...behavior(), states: [{ key: 'idle', intent: () => 'attack' }] },
    { ...behavior(), states: [{ key: 'idle', intent: {}, transitions: [{ next: 'idle', conditions: [{ type: 'unknown' }] }] }] }];
  for (const data of invalid) {
    const registry = new DefinitionRegistry(); assert.throws(() => registerBehavior(registry, data)); assert.equal(registry.has('rat'), false);
  }
  const w = world(); assert.throws(() => registerBehavior(w.registry, behavior()), /Duplicate/);
  const bad = new MindSystem({ registry: { get: () => ({ key: 'rat' }) }, entities: w.entities, events: w.events });
  assert.throws(() => bad.think(w.identity), /minds.think.*behavior/);
  assert.deepEqual(bad.snapshot(), { states: [] });
});

test('minds: mapped state keys agree, special names work, and self transitions emit no duplicate receipts', () => {
  const data = { key: '__proto__', entry: 'constructor', states: {
    constructor: { key: 'constructor', intent: { verb: 'wait' }, transitions: [{ next: 'constructor' }] }
  } };
  const w = world(data); w.minds.think(w.identity); w.minds.think(w.identity);
  assert.equal(w.seen.length, 1);
  assert.deepEqual(w.minds.snapshot().states, [[w.identity, 'constructor']]);
  data.states.constructor.key = 'wrong'; assert.throws(() => registerBehavior(new DefinitionRegistry(), data), /map key mismatch/);
});

test('minds: malformed perceptions refuse before state writes or ordinary events', () => {
  const w = world();
  for (const facts of [null, [], { extra: true }, { flags: { x: [] } }, { stats: { hp: '3' } },
    { items: { bait: -1 } }, { currencies: { gold: 0.5 } }, { activeQuests: null }, { completedQuests: [1] },
    { flags: { yes: undefined } }, { stats: { hp: Infinity } }]) assert.throws(() => w.minds.think(w.identity, facts));
  assert.deepEqual(w.minds.snapshot(), { states: [] }); assert.deepEqual(w.seen, []);
});

test('minds: malformed snapshots reject duplicate and non-population cursors without mutating live state', () => {
  const w = world(); w.minds.think(w.identity);
  const before = w.minds.snapshot(); const count = w.seen.length;
  for (const save of [null, {}, { states: [], history: [] }, { states: null }, { states: [[]] },
    { states: [[w.identity, 'idle', 'extra']] }, { states: [[w.identity, '']] },
    { states: [[w.identity, 'idle'], [w.identity, 'alert']] }, { states: [['item:1', 'idle']] }]) {
    assert.throws(() => MindSystem.restore(save, w));
  }
  assert.deepEqual(w.minds.snapshot(), before); assert.equal(w.seen.length, count);
});

test('minds: post-commit receipts are deeply frozen; listener failures do not undo state and reentrant think refuses', () => {
  const w = world(); const observed = []; const errors = [];
  w.events.subscribe('mind.transitioned', receipt => {
    observed.push({ receipt, state: w.minds.snapshot(), frozen: Object.isFrozen(receipt) });
    try { w.minds.think(w.identity); } catch (error) { errors.push(error.message); }
    throw new Error('observer');
  });
  assert.deepEqual(w.minds.think(w.identity, { flags: { danger: true } }), { verb: 'attack' });
  assert.deepEqual(observed[0].state, { states: [[w.identity, 'alert']] });
  assert.equal(observed[0].frozen, true); assert.match(errors[0], /minds.think.*progress/);
  assert.deepEqual(w.minds.think(w.identity), { verb: 'attack' });
});
