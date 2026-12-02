/**
 * Networking-era foundation proofs: real authorities behind the local host face.
 * Game callbacks author effects/order; the host never owns their truth. The toy
 * save uses only four EXISTING authority kinds, not a host/session adapter.
 * @module tests/replication-sessions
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
import { SessionManager } from '../src/hosts/sessions.js';
import { ReplicationReceiver, copyMessage, snapshotMessage, eventMessage } from '../src/hosts/replication.js';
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

/** Compose real authorities, using only their public APIs. */
function setup({ seed = 7, view = () => true } = {}) {
  const w = world(seed);
  let sessions;
  connect(w, { applyWish: wish => {
    if (wish.operation === 'xp') w.leveling.grantXp(wish.amount);
    if (wish.operation === 'roll') w.stats.setBase('power', 1 + Math.floor(w.random.next() * 9));
    if (wish.operation === 'cut') sessions.disconnect(wish.session, 'unclean');
    sessions.publish({ topic: 'hero', character: wish.character ?? w.actor,
      operation: wish.operation, level: w.leveling.level, power: w.stats.get('power') });
  } });
  sessions = new SessionManager({ entities: w.entities, view,
    snapshot: () => [{ topic: 'world', state: w.host.snapshot(), time: w.calendar.now(w.clock) }],
    receiveWish: (wish, binding) => w.host.submit({ ...wish, character: binding.character }) });
  return { w, sessions };
}

/** Fake transport records what was SENT, before any client-side application. */
function client(onSend = () => {}) {
  const messages = []; const pictures = []; const applied = [];
  const receiver = new ReplicationReceiver({ snapshot: data => pictures.push(data), event: data => applied.push(data) });
  let receive = null; let stale = null; let removals = 0;
  const transport = {
    send(message) { messages.push(message); receiver.receive(message); onSend(message); },
    onReceive(callback) { receive = callback; stale = callback; return () => { removals++; receive = null; }; }
  };
  return { messages, pictures, applied, receiver, transport,
    emit: wish => receive(wish), stale: wish => stale(wish), removals: () => removals };
}

/** Every applied stream has exactly one snapshot and an unbroken visible chain. */
function ordered(c) {
  assert.equal(c.messages[0].type, 'snapshot');
  let previous = c.messages[0].sequence;
  for (const m of c.messages.slice(1)) {
    assert.equal(m.type, 'event'); assert.equal(m.previous, previous);
    assert.ok(m.sequence > previous); previous = m.sequence;
  }
  assert.equal(c.receiver.sequence, previous);
}

test('replication sessions: strict in-order apply and loud missing visible event gap', () => {
  const applied = [];
  const r = new ReplicationReceiver({ snapshot: d => applied.push(d), event: d => applied.push(d) });
  r.receive(snapshotMessage(0, [])); r.receive(eventMessage(1, 0, 'one'));
  assert.throws(() => r.receive(eventMessage(3, 2, 'torn')), /gap/);
  assert.deepEqual(applied, [[], 'one']); assert.equal(r.sequence, 1);
  assert.throws(() => r.receive(eventMessage(2, 1, 'late')), /reconnect/);
});

test('replication sessions: duplicate, reversed, event-before-snapshot and second snapshot refuse', () => {
  for (const stream of [
    [eventMessage(1, 0, null)],
    [snapshotMessage(0, []), eventMessage(1, 0, null), eventMessage(1, 0, null)],
    [snapshotMessage(0, []), eventMessage(2, 1, null)],
    [snapshotMessage(0, []), snapshotMessage(1, [])]
  ]) {
    const r = new ReplicationReceiver({ snapshot() {}, event() {} });
    for (const m of stream.slice(0, -1)) r.receive(m);
    assert.throws(() => r.receive(stream.at(-1)), /gap/);
  }
});

test('replication sessions: messages detach and deeply freeze without freezing callers', () => {
  const original = { nested: [1] }; const m = eventMessage(1, 0, original);
  original.nested.push(2); assert.deepEqual(m.data, { nested: [1] });
  assert.ok(Object.isFrozen(m)); assert.ok(Object.isFrozen(m.data.nested));
  assert.equal(Object.isFrozen(original), false);
  assert.throws(() => m.data.nested.push(9), TypeError);
  let called = false;
  assert.throws(() => copyMessage({ get version() { called = true; return 1; } }), TypeError);
  assert.equal(called, false);
  for (const input of [null, [], { version: 2 }, { ...m, extra: true }, { ...m, sequence: -1 },
    { ...m, previous: 1 }, { ...m, sequence: 1.5 }, { ...m, data: undefined }, { ...m, data: () => {} }]) {
    assert.throws(() => copyMessage(input));
  }
});

test('replication sessions: snapshot precedes reentrant live tail without replaying history', () => {
  const { w, sessions } = setup();
  w.host.submit({ operation: 'xp', amount: 5 }); w.host.tick(0);
  const c = client(m => { if (m.type === 'snapshot') { w.host.submit({ operation: 'xp', amount: 15 }); w.host.tick(100); } });
  sessions.join('a', w.actor, c.transport);
  assert.deepEqual(c.messages.map(m => [m.type, m.sequence]), [['snapshot', 1], ['event', 2]]);
  assert.equal(c.applied[0].level, 3); assert.equal(c.pictures.length, 1);
  assert.equal(sessions.lookup('a').connected, true); ordered(c);
});

test('replication sessions: trusted binding overrides forged wish identity', () => {
  const { w, sessions } = setup(); const c = client(); sessions.join('a', w.actor, c.transport);
  c.emit({ operation: 'xp', amount: 5, character: 'forged' });
  assert.equal(w.leveling.level, 1); w.host.tick(100);
  assert.equal(w.leveling.level, 2); assert.equal(c.applied[0].character, w.actor); ordered(c);
});

test('replication sessions: clean disconnect preserves exact truth and reconnects same entity', () => {
  const { w, sessions } = setup(); const c = client(); sessions.join('a', w.actor, c.transport);
  const before = JSON.stringify(w.host.snapshot()); const population = w.entities.count();
  assert.equal(sessions.disconnect('a'), true); assert.equal(sessions.disconnect('a'), false);
  assert.equal(c.removals(), 1); assert.equal(JSON.stringify(w.host.snapshot()), before);
  assert.equal(w.entities.exists(w.actor), true); assert.equal(w.entities.count(), population);
  assert.throws(() => c.stale({ operation: 'xp', amount: 99 }), /Disconnected/);
  w.host.submit({ operation: 'xp', amount: 5 }); w.host.tick(0);
  assert.equal(c.messages.length, 1);
  const fresh = client(); sessions.join('a', w.actor, fresh.transport);
  assert.equal(sessions.lookup('a').character, w.actor);
  assert.equal(fresh.messages[0].sequence, 1);
  assert.deepEqual(fresh.pictures[0][0].state, w.host.snapshot());
  assert.throws(() => c.stale({ operation: 'xp', amount: 99 }), /Disconnected/);
  fresh.emit({ operation: 'roll' }); w.host.tick(0); ordered(fresh);
});

test('replication sessions: exclusive ownership and nonexistent characters refuse without spawning', () => {
  const { w, sessions } = setup(); const other = w.entities.spawn('scout'); const c = client();
  const before = JSON.stringify(w.host.snapshot()); sessions.join('a', w.actor, c.transport);
  assert.throws(() => sessions.join('a', w.actor, client().transport), /conflict/);
  assert.throws(() => sessions.join('b', w.actor, client().transport), /bound/);
  assert.throws(() => sessions.join('b', 'missing', client().transport), /exist/);
  sessions.disconnect('a');
  assert.throws(() => sessions.join('a', other, client().transport), /conflict/);
  assert.throws(() => sessions.join('b', w.actor, client().transport), /bound/);
  assert.equal(JSON.stringify(w.host.snapshot()), before);
});

test('replication sessions: sender interest filtering excludes private events and preserves ordered visible chain', () => {
  const { w, sessions } = setup({ view: (record, binding) => record.topic === 'world' || record.character === binding.character });
  const other = w.entities.spawn('scout'); const a = client(); const b = client();
  sessions.join('a', w.actor, a.transport); sessions.join('b', other, b.transport);
  a.emit({ operation: 'xp', amount: 5 }); b.emit({ operation: 'roll' }); a.emit({ operation: 'roll' }); w.host.tick(0);
  assert.deepEqual(a.messages.slice(1).map(m => m.sequence), [1, 3]);
  assert.deepEqual(b.messages.slice(1).map(m => m.sequence), [2]);
  assert.ok(a.messages.slice(1).every(m => m.data.character === w.actor));
  assert.ok(b.messages.slice(1).every(m => m.data.character === other)); ordered(a); ordered(b);
  // The transport inbox itself has no private payload; this is not a client filter.
  assert.equal(JSON.stringify(a.messages).includes('"character":"' + other + '"'), false);
});

test('replication sessions: snapshot record policy filters at sender before any delivery', () => {
  const { w } = setup(); const other = w.entities.spawn('scout');
  const manager = new SessionManager({ entities: w.entities, receiveWish() {},
    snapshot: () => [{ character: w.actor, secret: 'mine' }, { character: other, secret: 'not-for-a' }],
    view: (record, binding, kind) => kind === 'snapshot' && record.character === binding.character });
  const a = client(); manager.join('a', w.actor, a.transport);
  assert.deepEqual(a.messages[0].data, [{ character: w.actor, secret: 'mine' }]);
  assert.equal(JSON.stringify(a.messages).includes('not-for-a'), false);
});

test('replication sessions: unclean disconnect mid-tick preserves world, accepted wishes and other sessions', () => {
  const { w, sessions } = setup(); const other = w.entities.spawn('scout'); const a = client(); const b = client();
  sessions.join('a', w.actor, a.transport); sessions.join('b', other, b.transport);
  const entitiesBefore = w.entities.snapshot();
  a.emit({ operation: 'cut', session: 'a' }); a.emit({ operation: 'xp', amount: 5 }); b.emit({ operation: 'roll' });
  assert.equal(w.host.tick(100), 3); assert.equal(w.leveling.level, 2);
  assert.deepEqual(w.entities.snapshot(), entitiesBefore); assert.equal(a.messages.length, 1);
  assert.equal(sessions.lookup('a').reason, 'unclean'); assert.equal(sessions.lookup('b').connected, true);
  assert.equal(b.messages.length, 4); ordered(b);
  const fresh = client(); sessions.join('a', w.actor, fresh.transport); ordered(fresh);
  assert.deepEqual(fresh.pictures[0][0].state, w.host.snapshot());
});

test('replication sessions: failed transport isolates peer streams and never retries torn delivery', () => {
  const { w, sessions } = setup(); const other = w.entities.spawn('scout');
  const a = client(m => { if (m.type === 'event') throw new Error('lost connection'); }); const b = client();
  sessions.join('a', w.actor, a.transport); sessions.join('b', other, b.transport);
  sessions.publish({ n: 1 }); sessions.publish({ n: 2 });
  assert.equal(a.messages.length, 2); assert.equal(b.messages.length, 3); ordered(b);
  assert.equal(sessions.lookup('a').reason, 'unclean'); assert.equal(w.entities.exists(w.actor), true);
});

test('replication sessions: nested sends stage all recipients before later event publication', () => {
  const { w, sessions } = setup(); const other = w.entities.spawn('scout');
  const a = client(m => { if (m.type === 'event' && m.data.n === 1) sessions.publish({ n: 2 }); }); const b = client();
  sessions.join('a', w.actor, a.transport); sessions.join('b', other, b.transport); sessions.publish({ n: 1 });
  assert.deepEqual(a.applied, [{ n: 1 }, { n: 2 }]); assert.deepEqual(b.applied, a.applied); ordered(a); ordered(b);
});

test('replication sessions: saves have zero session queue or replication residue, even with pending wishes', () => {
  const { w, sessions } = setup(); const before = w.host.snapshot(); const c = client();
  sessions.join('transient-only-session', w.actor, c.transport);
  c.emit({ operation: 'xp', amount: 5 }); sessions.publish({ transientOnlyEvent: true }); sessions.disconnect('transient-only-session', 'unclean');
  assert.deepEqual(w.host.snapshot(), before);
  assert.equal(JSON.stringify(before).includes('transient-only-session'), false);
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  const fresh = world(); const restored = fresh.savegame.restore(before);
  assert.deepEqual(restored.entities.snapshot(), w.entities.snapshot());
  assert.equal(w.host.tick(0), 1); assert.equal(w.leveling.level, 2);
});

test('replication sessions: same seed and wish sequence produce byte-identical streams and saves', () => {
  function run() {
    const { w, sessions } = setup({ seed: 482 }); const c = client(); sessions.join('a', w.actor, c.transport);
    for (let n = 0; n < 20; n++) { c.emit({ operation: n % 3 ? 'roll' : 'xp', amount: 1 }); w.host.tick(100); }
    ordered(c); return JSON.stringify({ messages: c.messages, save: w.host.snapshot(), time: w.calendar.now(w.clock) });
  }
  assert.equal(run(), run());
});

test('replication sessions: 40 concurrent fake sessions share consistent ordered world streams', () => {
  const { w, sessions } = setup(); const clients = [];
  for (let n = 0; n < 40; n++) { const c = client(); const actor = n ? w.entities.spawn('scout') : w.actor; clients.push([c, actor]); }
  for (let n = 0; n < 40; n++) sessions.join('player-' + n, clients[n][1], clients[n][0].transport);
  for (const [c] of clients) c.emit({ operation: 'xp', amount: 1 });
  assert.equal(w.host.tick(100), 40); assert.equal(w.entities.count(), 40);
  const baseline = JSON.stringify(clients[0][0].messages);
  for (let n = 0; n < 40; n++) {
    const [c, actor] = clients[n]; ordered(c); assert.equal(c.messages.length, 41);
    assert.equal(JSON.stringify(c.messages), baseline); assert.equal(c.applied.at(-1).level, w.leveling.level);
    assert.equal(sessions.lookup('player-' + n).character, actor);
  }
});

test('replication sessions: retired characters cannot receive wishes or silently respawn on reconnect', () => {
  const { w, sessions } = setup(); const c = client(); sessions.join('a', w.actor, c.transport);
  w.entities.retire(w.actor); assert.throws(() => c.emit({ operation: 'roll' }), /no longer exists/);
  sessions.disconnect('a'); assert.throws(() => sessions.join('a', w.actor, client().transport), /does not exist/);
  assert.equal(w.entities.count(), 0);
});

test('replication sessions: invalid seams, policies and asynchronous callbacks fail closed', () => {
  const { w } = setup(); const options = { entities: w.entities, snapshot: () => [], receiveWish() {} };
  assert.throws(() => new SessionManager({}), /services/);
  const manager = new SessionManager(options);
  assert.throws(() => manager.join('a', w.actor, {}), /Transport/);
  for (const snapshot of [() => ({}), () => Promise.resolve([])]) {
    const m = new SessionManager({ ...options, snapshot }); assert.throws(() => m.join('a', w.actor, client().transport));
  }
  const m = new SessionManager({ ...options, snapshot: () => [{}], view: () => undefined });
  assert.throws(() => m.join('a', w.actor, client().transport), /boolean/);
  const r = new ReplicationReceiver({ snapshot: () => Promise.resolve(), event() {} });
  assert.throws(() => r.receive(snapshotMessage(0, [])), /synchronous/);
  assert.throws(() => r.receive(snapshotMessage(0, [])), /reconnect/);
});

test('replication sessions: projection reentry refuses without delivering an inconsistent snapshot', () => {
  const { w } = setup(); let manager;
  manager = new SessionManager({ entities: w.entities, receiveWish() {}, snapshot: () => { manager.publish({ torn: true }); return []; } });
  const c = client(); assert.throws(() => manager.join('a', w.actor, c.transport), /in progress/);
  assert.equal(c.messages.length, 0); assert.equal(manager.sequence, 0); assert.equal(manager.lookup('a'), null);
});

test('replication sessions: complete module import graph remains platform-neutral and dependency-free', async () => {
  const visited = new Set();
  async function visit(url) {
    if (visited.has(url.href)) return; visited.add(url.href);
    const source = await readFile(url, 'utf8');
    assert.doesNotMatch(source, /\b(?:window|document|WebSocket|fetch|setTimeout|setInterval|process|Buffer)\s*[.(]/);
    for (const match of source.matchAll(/(?:from|import)\s*['"]([^'"]+)['"]/g)) {
      assert.ok(match[1].startsWith('.'), 'no external imports: ' + match[1]); await visit(new URL(match[1], url));
    }
  }
  await visit(new URL('../src/hosts/sessions.js', import.meta.url));
  await visit(new URL('../src/hosts/replication.js', import.meta.url));
});
