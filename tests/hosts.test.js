/**
 * Networking-era foundation proofs: real authorities behind the local host face.
 * Game callbacks author effects/order; the host never owns their truth. The toy
 * save uses only four EXISTING authority kinds, not a host/session adapter.
 * @module tests/hosts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { SeededRandom } from '../src/core/random.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { MindSystem, registerBehavior } from '../src/systems/minds.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';
import { Calendar } from '../src/systems/calendar.js';
import { SaveGame, DEFAULT_MANIFEST } from '../src/systems/savegame.js';
import { assertHost, copyWish, HOST_METHODS } from '../src/hosts/contract.js';
import { TickRunner } from '../src/hosts/tick-runner.js';
import { LocalHost } from '../src/hosts/local-host.js';

const calendarConfig = { msPerDay: 1000, hoursPerDay: 10, minutesPerHour: 10,
  seasons: [{ key: 'spring', name: 'Spring', days: 4 }],
  phases: [{ key: 'day', name: 'Day', fromHour: 0, toHour: 10 }] };

/** Build independent public services with no server and no ambient randomness. */
function world(seed = 7) {
  const events = new EventBus(); const registry = new DefinitionRegistry();
  registerStat(registry, { key: 'power', name: 'Power', base: 1, integer: true });
  registerCurve(registry, { key: 'hero', name: 'Hero', thresholds: [0, 5, 20], growth: [[], [], []] });
  registerBehavior(registry, { key: 'scout', entry: 'idle', states: [
    { key: 'idle', intent: null, transitions: [{ next: 'ready', conditions: [{ type: 'flag', flag: 'ready' }] }] },
    { key: 'ready', intent: { verb: 'watch' } }
  ] });
  const entities = new EntityRegistry({ events }); const actor = entities.spawn('scout');
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('hero'), keys: ['power'] });
  const leveling = new LevelState({ registry, stats, events, curve: 'hero' });
  const minds = new MindSystem({ registry, entities, events });
  const w = { events, registry, entities, actor, stats, leveling, minds,
    clock: new ManualClock(), calendar: new Calendar(calendarConfig), random: new SeededRandom(seed), order: [] };
  connect(w);
  return w;
}

/** Bind a whole fresh graph after restore, never leave callbacks on old systems. */
function connect(w, options = {}) {
  const keys = ['entities', 'stats', 'leveling', 'minds'];
  w.savegame = new SaveGame({ events: w.events, manifest: {
    saveOrder: keys, restoreOrder: keys,
    entries: [
      { key: 'entities', system: w.entities },
      { key: 'stats', snapshot: () => w.stats.snapshot(),
        restore: (s, c) => StatBlock.restore(s, { registry: w.registry, events: c.events }) },
      { key: 'leveling', snapshot: () => w.leveling.snapshot(),
        restore: (s, c) => LevelState.restore(s, { registry: w.registry, stats: c.restored.stats, events: c.events }) },
      { key: 'minds', snapshot: () => w.minds.snapshot(),
        restore: (s, c) => MindSystem.restore(s, { registry: w.registry, entities: c.restored.entities,
          events: { publish: c.events.publish, subscribe: w.events.subscribe.bind(w.events) } }) }
    ]
  } });
  w.host = new LocalHost({ events: w.events, clock: w.clock, savegame: w.savegame,
    applyWish: wish => {
      w.order.push(wish.operation);
      if (wish.operation === 'xp') w.leveling.grantXp(wish.amount);
      if (wish.operation === 'roll') w.stats.setBase('power', 1 + Math.floor(w.random.next() * 9));
    },
    hooks: [() => { w.order.push('mind'); w.minds.think(w.actor, { flags: { ready: true } }); },
      () => w.order.push('motion')], ...options });
}

test('hosts: small contract and dependency checks refuse malformed services', () => {
  const w = world();
  assert.equal(assertHost(w.host), w.host);
  assert.deepEqual(HOST_METHODS, ['submit', 'subscribe', 'tick', 'snapshot']);
  assert.throws(() => assertHost({}), /submit/);
  assert.throws(() => new TickRunner({ clock: {}, applyWish() {} }), /clock/);
  assert.throws(() => new TickRunner({ clock: w.clock, applyWish: 1 }), /callbacks/);
  assert.throws(() => new LocalHost({}), /SaveGame/);
  assert.throws(() => new LocalHost({ ...w, validateWish: 1, applyWish() {} }), /validator/);
});

test('hosts: FIFO wishes cross ticks and hooks follow real public clock advance', () => {
  const w = world(); const times = [];
  connect(w, { hooks: [() => { times.push(w.calendar.now(w.clock).hour); w.order.push('first'); },
    () => w.order.push('second')] });
  w.host.submit({ operation: 'xp', amount: 2 }); w.host.submit({ operation: 'xp', amount: 3 });
  assert.equal(w.leveling.level, 1); assert.equal(w.clock.now(), 0);
  assert.equal(w.host.tick(100), 2); assert.equal(w.leveling.level, 2);
  w.host.submit({ operation: 'roll' }); assert.equal(w.host.tick(100), 1);
  assert.deepEqual(w.order, ['xp', 'xp', 'first', 'second', 'roll', 'first', 'second']);
  assert.equal(w.clock.now(), 200); assert.deepEqual(times, [1, 2]);
});

test('hosts: callbacks submit into next FIFO batch without recursive ticking', () => {
  const w = world(); const seen = [];
  connect(w, { applyWish: wish => {
    seen.push(wish.operation);
    if (wish.operation === 'one') {
      w.host.submit({ operation: 'three' });
      assert.throws(() => w.host.tick(1), /in progress/);
      assert.throws(() => w.host.snapshot(), /idle/);
    }
  }, hooks: [] });
  w.host.submit({ operation: 'one' }); w.host.submit({ operation: 'two' });
  assert.equal(w.host.tick(1), 2); assert.deepEqual(seen, ['one', 'two']);
  w.host.submit({ operation: 'four' });
  assert.equal(w.host.tick(1), 2); assert.deepEqual(seen, ['one', 'two', 'three', 'four']);
});

test('hosts: ordinary entity, level and mind events reach subscribers during ticks', () => {
  const w = world(); const seen = [];
  connect(w, { applyWish: wish => {
    if (wish.operation === 'spawn') w.entities.spawn('scout');
    if (wish.operation === 'xp') w.leveling.grantXp(wish.amount);
  } });
  const off = w.host.subscribe('level.gained', e => { seen.push(['level', e.level]); assert.equal(w.leveling.level, 2); });
  w.host.subscribe('mind.transitioned', e => seen.push(['mind', e.state]));
  // Population's ordinary bus remains accessible through exactly the same face.
  let births = 0; w.host.subscribe('entity.spawned', () => births++);
  w.host.submit({ operation: 'spawn' }); w.host.submit({ operation: 'xp', amount: 5 });
  w.host.tick(10);
  assert.deepEqual(seen, [['level', 2], ['mind', 'ready']]); assert.equal(births, 1);
  assert.equal(off(), true); assert.equal(off(), false);
});

test('hosts: authored refusal names operation and never applies or saves wish', () => {
  const w = world(); const before = w.host.snapshot();
  connect(w, { validateWish: wish => wish.operation !== 'xp', hooks: [] });
  assert.deepEqual(w.host.submit({ operation: 'xp', amount: 20 }), { accepted: false, operation: 'xp' });
  assert.equal(w.host.tick(0), 0); assert.deepEqual(w.host.snapshot(), before);
  // No implicit allowlist: an arbitrary plain operation is accepted by default.
  const free = world(); assert.equal(free.host.submit({ operation: 'authored-new-verb' }).accepted, true);
  assert.equal(free.host.tick(0), 1);
});

test('hosts: validator errors name operation, enforce sync and cannot reenter', () => {
  const w = world();
  connect(w, { validateWish: () => { assert.throws(() => w.host.tick(1), /validation/); throw new Error('gate'); } });
  assert.throws(() => w.host.submit({ operation: 'xp', amount: 5 }), /xp/);
  assert.equal(w.host.tick(0), 0); assert.equal(w.leveling.level, 1);
  for (const result of [undefined, { then() {} }]) {
    connect(w, { validateWish: () => result });
    assert.throws(() => w.host.submit({ operation: 'roll' }), /roll/);
  }
});

test('hosts: wishes are detached frozen JSON, never closures or accessors', () => {
  const w = world(); const seen = []; connect(w, { applyWish: x => seen.push(x), hooks: [] });
  const input = { operation: 'verb', data: { amount: 2 } };
  w.host.submit(input); input.data.amount = 99; assert.equal(Object.isFrozen(input), false);
  w.host.tick(0); assert.equal(seen[0].data.amount, 2); assert.ok(Object.isFrozen(seen[0].data));
  for (const bad of [null, [], {}, { operation: '' }, { operation: 'x', fn() {} }, { operation: 'x', n: NaN }]) {
    assert.throws(() => copyWish(bad), TypeError);
  }
  let called = false;
  assert.throws(() => copyWish({ get operation() { called = true; return 'x'; } }), TypeError);
  assert.equal(called, false); assert.equal(w.host.tick(0), 0);
});

test('hosts: invalid deltas leave wishes and clock untouched, zero is explicit', () => {
  const w = world(); w.host.submit({ operation: 'xp', amount: 5 });
  for (const delta of [-1, NaN, Infinity, 0.5, '1', Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => w.host.tick(delta), RangeError);
  assert.equal(w.clock.now(), 0); assert.equal(w.leveling.level, 1);
  assert.equal(w.host.tick(0), 1); assert.equal(w.leveling.level, 2);
  w.clock.advance(Number.MAX_SAFE_INTEGER);
  w.host.submit({ operation: 'roll' }); assert.throws(() => w.host.tick(1), RangeError);
  assert.equal(w.host.tick(0), 1);
});

test('hosts: failed wish is consumed, remaining FIFO survives, no hidden retry or rollback', () => {
  const w = world(); const seen = []; let fail = true;
  connect(w, { applyWish: wish => { seen.push(wish.operation); if (fail) { fail = false; w.host.submit({ operation: 'new' }); throw new Error('game failed'); } }, hooks: [] });
  w.host.submit({ operation: 'bad' }); w.host.submit({ operation: 'old' });
  assert.throws(() => w.host.tick(10), /game failed/); assert.equal(w.clock.now(), 0);
  assert.equal(w.host.tick(10), 2); assert.deepEqual(seen, ['bad', 'old', 'new']); assert.equal(w.clock.now(), 10);
});

test('hosts: hook failures release guard and never roll back committed wishes/time', () => {
  const w = world(); let fail = true;
  connect(w, { hooks: [() => { if (fail) { fail = false; throw new Error('hook'); } }] });
  w.host.submit({ operation: 'xp', amount: 5 });
  assert.throws(() => w.host.tick(10), /hook/); assert.equal(w.leveling.level, 2); assert.equal(w.clock.now(), 10);
  assert.equal(w.host.tick(10), 0); assert.equal(w.clock.now(), 20);
  connect(w, { applyWish: () => ({ then() {} }), hooks: [] }); w.host.submit({ operation: 'async-error' });
  assert.throws(() => w.host.tick(1), /synchronous/);
});

test('hosts: LocalHost snapshot round trip uses real SaveGame and fresh linked authorities', () => {
  const w = world(); w.host.submit({ operation: 'xp', amount: 5 }); w.host.submit({ operation: 'roll' }); w.host.tick(100);
  const saved = JSON.parse(JSON.stringify(w.host.snapshot())); const before = w.host.snapshot();
  const fresh = world();
  const restored = fresh.savegame.restore(saved);
  Object.assign(fresh, restored); connect(fresh);
  assert.deepEqual(fresh.host.snapshot(), saved); assert.notEqual(fresh.stats, w.stats);
  assert.notEqual(fresh.minds, w.minds); assert.equal(fresh.clock.now(), 0); // Existing clock-not-saved rule.
  fresh.host.submit({ operation: 'xp', amount: 15 }); fresh.host.tick(0);
  assert.equal(fresh.leveling.level, 3); assert.equal(w.leveling.level, 2);
  assert.deepEqual(w.host.snapshot(), before);
  fresh.entities.retire(fresh.actor); assert.deepEqual(fresh.minds.snapshot().states, []);
});

test('hosts: pending wishes, validation, subscriptions and session rhythm leave zero save residue', () => {
  const w = world(); const before = w.host.snapshot(); connect(w, { hooks: [], validateWish: () => true });
  w.host.subscribe('level.gained', () => {}); w.host.tick(123);
  w.host.submit({ operation: 'xp', amount: 20 });
  assert.deepEqual(w.host.snapshot(), before); assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.equal(DEFAULT_MANIFEST.entries.some(e => /host|session|connection|runner/i.test(e.key)), false);
  assert.deepEqual(Object.keys(before.authorities), ['entities', 'stats', 'leveling', 'minds']);
  const fresh = world(); Object.assign(fresh, fresh.savegame.restore(w.host.snapshot())); connect(fresh);
  assert.equal(fresh.host.tick(0), 0); assert.equal(fresh.leveling.level, 1);
});

test('hosts: same seed and FIFO wishes in two fresh worlds produce identical real snapshots', () => {
  const a = world(123); const b = world(123);
  for (const batch of [[{ operation: 'roll' }, { operation: 'xp', amount: 3 }],
    [{ operation: 'xp', amount: 2 }, { operation: 'roll' }], [{ operation: 'roll' }]]) {
    for (const w of [a, b]) { for (const wish of batch) w.host.submit(wish); w.host.tick(100); }
    assert.deepEqual(a.host.snapshot(), b.host.snapshot());
    assert.equal(a.random.snapshot(), b.random.snapshot());
  }
  assert.deepEqual(a.calendar.now(a.clock), b.calendar.now(b.clock));
});

test('hosts: LocalHost runtime graph is platform-neutral outside the fenced canon asset loader', async () => {
  const visited = new Set();
  const canonBoundary = new URL('../src/storage/default-canon.js', import.meta.url).pathname;
  async function visit(url) {
    if (visited.has(url.pathname)) return;
    visited.add(url.pathname);
    // The approved SQLite seam owns asset IO; every host/runtime assertion below
    // remains intact. tests/canon.test.js separately proves this exact fence.
    if (url.pathname === canonBoundary) return;
    const source = await readFile(url, 'utf8');
    assert.doesNotMatch(source, /\b(?:fetch|WebSocket|XMLHttpRequest|require|setInterval|setTimeout)\s*\(/);
    assert.doesNotMatch(source, /\b(?:window|document|process)\s*\./);
    assert.doesNotMatch(source, /import\s*\(/);
    for (const [, specifier] of source.matchAll(/from\s+['"]([^'"]+)['"]/g)) {
      assert.ok(specifier.startsWith('.'), specifier); await visit(new URL(specifier, url));
    }
  }
  await visit(new URL('../src/hosts/local-host.js', import.meta.url));
  assert.deepEqual([...visited].map(p => p.split('/src/')[1]).sort(),
    ['core/data.js', 'hosts/contract.js', 'hosts/local-host.js', 'hosts/tick-runner.js', 'storage/default-canon.js']);
  const w = world(); w.host.submit({ operation: 'xp', amount: 5 }); w.host.tick(100);
  assert.equal(w.leveling.level, 2);
});
