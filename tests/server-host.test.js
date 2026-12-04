/**
 * ServerHost online-leg proofs: real authorities behind REAL IPv4 sockets.
 * Game callbacks author effects/order; the host never owns their truth. The toy
 * save uses four EXISTING authority kinds, not a host/session adapter.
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
import { ServerHost } from '../src/hosts/server-host.js';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { ReplicationReceiver } from '../src/hosts/replication.js';
import { connectWebSocket, jsonTransport } from '../src/hosts/transport/websocket.js';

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

/** Rebuild SaveGame and every closure around the supplied authority graph. */
function options(w, extra = {}) {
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
  return { events: w.events, clock: w.clock, savegame: w.savegame, entities: w.entities,
    validateWish: (wish, binding) => {
      assert.ok(Object.isFrozen(wish));
      if (wish.operation === 'explode') throw new Error('private policy detail');
      const accepted = ['xp', 'roll', 'echo', 'cut', 'follow'].includes(wish.operation)
        && (!binding || wish.character === binding.character)
        && (wish.operation !== 'xp' || (Number.isSafeInteger(wish.amount) && wish.amount > 0 && wish.amount <= 5));
      if (accepted) w.arrivals.push(wish.n);
      return accepted;
    },
    snapshotRecords: () => w.actors.map(character => ({ character, level: w.leveling.level,
      power: w.stats.get('power'), time: w.calendar.now(w.clock) })),
    view: () => true,
    applyWish: wish => {
      w.order.push(wish.n);
      assert.ok(Object.isFrozen(wish));
      if (wish.data) { assert.ok(Object.isFrozen(wish.data)); w.detached = wish.data.value; }
      if (wish.operation === 'xp') w.leveling.grantXp(wish.amount);
      if (wish.operation === 'roll') w.stats.setBase('power', 1 + Math.floor(w.random.next() * 9));
      if (wish.operation === 'cut') w.kill();
      if (wish.operation === 'follow') {
        w.host.submit({ operation: 'echo', character: wish.character, n: 'next' });
        assert.throws(() => w.host.snapshot(), /idle/);
        assert.throws(() => w.host.tick(0), /in progress/);
        assert.throws(() => w.host.stop(), /idle/);
      }
      w.host.publish({ character: wish.character, n: wish.n, level: w.leveling.level, power: w.stats.get('power') });
    },
    hooks: [() => w.minds.think(w.actor, { flags: { ready: true } })], ...extra };
}
/** World creation calls here only after all authorities exist. */
function connect(w) {
  w.actors = [w.actor]; w.arrivals = [];
  w.host = new ServerHost(options(w));
}
/** A bounded condition wait; ONLY tests have timers, never the host. */
async function until(predicate) {
  const end = Date.now() + 5000;
  while (!predicate()) {
    if (Date.now() > end) assert.fail('Timed out waiting for real socket state');
    await new Promise(resolve => setTimeout(resolve, 2));
  }
}
/**
 * Real IPv4 sockets. URL slots are a TEST-ONLY authentication substitute: the
 * deployed identify callback must check authenticated ownership, not a query.
 * Cleanup owns raw TCP too, so any assertion failure cannot hang CI.
 */
async function wire(t, { count = 2, view = () => true, topics = [], transport = {} } = {}) {
  const w = world(); w.host.stop();
  for (let i = 1; i < count; i++) w.actors.push(w.entities.spawn('scout'));
  w.host = new ServerHost(options(w, { view, topics }));
  const server = createServer((req, res) => { res.writeHead(400); res.end(); });
  const sockets = new Set(), clients = [];
  server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  w.host.attach(server, { identify: req => {
    const slot = new URL(req.url, 'http://test').searchParams.get('slot');
    if (slot === null || !w.actors[Number(slot)]) return false;
    return { id: 'session-' + slot, character: w.actors[Number(slot)] };
  }, transport: { closeTimeout: 50, ...transport } });
  t.after(async () => {
    w.host.stop();
    for (const c of clients) c.terminate();
    for (const s of sockets) s.destroy();
    await new Promise(resolve => server.close(resolve));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const url = 'ws://127.0.0.1:' + server.address().port + '/online';
  async function client(slot) {
    const c = await connectWebSocket(url + '?slot=' + slot); clients.push(c);
    const messages = [], pictures = [], applied = [], errors = [];
    const receiver = new ReplicationReceiver({ snapshot: data => pictures.push(data), event: data => applied.push(data) });
    const seam = jsonTransport(c);
    seam.onReceive(m => {
      messages.push(m);
      if (m.type !== 'refusal') { try { receiver.receive(m); } catch (error) { errors.push(error); } }
    });
    await until(() => messages.length > 0);
    return { c, seam, messages, pictures, applied, errors, receiver,
      send(n, operation = 'echo', data = {}) { seam.send({ operation, character: w.actors[slot], n, ...data }); } };
  }
  return { w, server, client, url };
}

test('ServerHost: real sockets validate private refusals and preserve cross-client FIFO across ticks', async t => {
  const f = await wire(t); const a = await f.client(0), b = await f.client(1);
  assert.equal(assertHost(f.w.host), f.w.host);
  a.send('a', 'xp', { amount: 2 }); b.send('b', 'xp', { amount: 3 });
  await until(() => f.w.arrivals.length === 2);
  assert.equal(f.w.leveling.level, 1);
  const first = [...f.w.arrivals];
  a.send('bad', 'cheat'); a.send('bad-identity', 'echo', { character: f.w.actors[1] }); a.send('bad-policy', 'explode');
  await until(() => a.messages.filter(m => m.type === 'refusal').length === 3);
  assert.deepEqual(a.messages.filter(m => m.type === 'refusal').map(m => m.operation), ['cheat', 'echo', 'explode']);
  assert.equal(JSON.stringify(a.messages).includes('private policy detail'), false);
  assert.equal(f.w.host.tick(100), 2);
  await until(() => b.applied.length === 2 && a.applied.length === 2);
  assert.deepEqual(f.w.order, first); assert.equal(f.w.leveling.level, 2);
  b.send('c', 'follow'); await until(() => f.w.arrivals.length === 3);
  assert.equal(f.w.host.tick(100), 1); assert.equal(f.w.host.tick(100), 1);
  await until(() => b.applied.length === 4 && a.applied.length === 4);
  assert.deepEqual(f.w.order, [...first, 'c', 'next']);
  assert.equal(f.w.clock.now(), 300); assert.equal(f.w.calendar.now(f.w.clock).hour, 3);
  assert.equal(b.messages.some(m => m.type === 'refusal'), false);
  assert.deepEqual(a.errors, []); assert.deepEqual(b.errors, []);
  assert.deepEqual(a.messages.filter(m => m.type !== 'refusal'), b.messages);
});

test('ServerHost: sender filters snapshot records and out-of-view events before the wire', async t => {
  const f = await wire(t, { view: (record, binding) => record.character === binding.character });
  const a = await f.client(0), b = await f.client(1);
  assert.deepEqual(a.pictures[0].map(r => r.character), [f.w.actors[0]]);
  assert.deepEqual(b.pictures[0].map(r => r.character), [f.w.actors[1]]);
  a.send(1); await until(() => f.w.arrivals.length === 1); f.w.host.tick(0);
  b.send(2); await until(() => f.w.arrivals.length === 2); f.w.host.tick(0);
  a.send(3); await until(() => f.w.arrivals.length === 3); f.w.host.tick(0);
  await until(() => a.applied.length === 2 && b.applied.length === 1);
  assert.deepEqual(a.applied.map(x => x.n), [1, 3]); assert.deepEqual(b.applied.map(x => x.n), [2]);
  // Assert RAW decoded packets, not merely a receiver that could hide leakage.
  assert.ok(a.messages.every(m => JSON.stringify(m).includes(f.w.actors[1]) === false));
  assert.ok(b.messages.every(m => JSON.stringify(m).includes(f.w.actors[0]) === false));
  assert.deepEqual(a.messages.filter(m => m.type === 'event').map(m => [m.previous, m.sequence]), [[0, 1], [1, 3]]);
  assert.deepEqual(a.errors, []); assert.deepEqual(b.errors, []);
});

test('ServerHost: clean disconnect and reconnect rebind existing character with snapshot-plus-tail', async t => {
  const f = await wire(t); const a = await f.client(0), b = await f.client(1);
  a.send(1, 'xp', { amount: 5 }); await until(() => f.w.arrivals.length === 1); f.w.host.tick(100);
  await until(() => a.applied.length === 1);
  a.c.close(1000, 'reconnect');
  await until(() => f.w.host.session('session-0')?.connected === false);
  assert.equal(f.w.host.session('session-0').reason, 'clean');
  b.send(2, 'xp', { amount: 5 }); await until(() => f.w.arrivals.length === 2); f.w.host.tick(100);
  const r = await f.client(0);
  assert.equal(r.messages[0].type, 'snapshot'); assert.equal(r.messages[0].sequence, 2);
  assert.equal(r.pictures[0][0].level, f.w.leveling.level);
  b.send(3); await until(() => f.w.arrivals.length === 3); f.w.host.tick(100);
  await until(() => r.applied.length === 1 && b.applied.length === 3);
  assert.deepEqual(r.messages.map(m => m.type), ['snapshot', 'event']);
  assert.equal(r.messages[1].previous, 2); assert.equal(r.messages[1].sequence, 3);
  assert.equal(f.w.entities.exists(f.w.actors[0]), true); assert.deepEqual(r.errors, []);
});

test('ServerHost: unclean real client death during a tick preserves accepted work and peers', async t => {
  const f = await wire(t); const a = await f.client(0), b = await f.client(1);
  f.w.kill = () => a.c.terminate();
  a.send(1, 'cut'); await until(() => f.w.arrivals.length === 1);
  b.send(2, 'xp', { amount: 5 }); await until(() => f.w.arrivals.length === 2);
  assert.equal(f.w.host.tick(100), 2);
  await until(() => f.w.host.session('session-0')?.connected === false && b.applied.length === 2);
  assert.equal(f.w.host.session('session-0').reason, 'unclean');
  assert.equal(f.w.host.session('session-1').connected, true);
  assert.equal(f.w.leveling.level, 2); assert.ok(f.w.entities.exists(f.w.actors[0]));
  const r = await f.client(0); assert.equal(r.messages[0].sequence, 2);
  b.send(3); await until(() => f.w.arrivals.length === 3); f.w.host.tick(0);
  await until(() => r.applied.length === 1 && b.applied.length === 3);
  assert.deepEqual(f.w.order, [1, 2, 3]); assert.deepEqual(b.errors, []); assert.deepEqual(r.errors, []);
});

test('ServerHost: 40 concurrent real-socket online players receive consistent ordered streams', async t => {
  const f = await wire(t, { count: 40 });
  const clients = await Promise.all(Array.from({ length: 40 }, (_, i) => f.client(i)));
  for (let round = 0; round < 2; round++) {
    clients.forEach((c, i) => c.send(round * 40 + i, 'xp', { amount: 1 }));
    await until(() => f.w.arrivals.length === (round + 1) * 40);
    assert.equal(f.w.host.tick(100), 40);
    await until(() => clients.every(c => c.applied.length === (round + 1) * 40));
  }
  assert.deepEqual(f.w.order, f.w.arrivals);
  assert.equal(f.w.clock.now(), 200);
  for (const [i, c] of clients.entries()) {
    assert.equal(f.w.host.session('session-' + i).connected, true);
    assert.equal(f.w.host.session('session-' + i).character, f.w.actors[i]);
    assert.equal(c.pictures[0].length, 40); assert.equal(c.receiver.sequence, 80);
    assert.deepEqual(c.errors, []); assert.deepEqual(c.messages, clients[0].messages);
    assert.deepEqual(c.applied.map(e => e.n), f.w.order);
  }
});

test('ServerHost: Node native WebSocket interoperates with snapshots wishes refusals and shutdown codes', async t => {
  assert.equal(typeof WebSocket, 'function');
  const f = await wire(t, { count: 1 });
  const c = new WebSocket(f.url + '?slot=0'), messages = [], errors = [];
  const receiver = new ReplicationReceiver({ snapshot() {}, event() {} });
  let closed;
  c.addEventListener('close', e => { closed = e; });
  c.addEventListener('message', e => {
    const m = JSON.parse(e.data); messages.push(m);
    if (m.type !== 'refusal') { try { receiver.receive(m); } catch (error) { errors.push(error); } }
  });
  await until(() => messages.length === 1);
  c.send(JSON.stringify({ operation: 'xp', character: f.w.actor, amount: 5, n: 1 }));
  await until(() => f.w.arrivals.length === 1); f.w.host.tick(100);
  await until(() => messages.length === 2);
  c.send(JSON.stringify({ operation: 'cheat' })); await until(() => messages.length === 3);
  assert.deepEqual(messages[2], { type: 'refusal', operation: 'cheat' });
  assert.throws(() => f.w.host.stop(1006), /close/);
  const save = f.w.host.snapshot();
  assert.equal(f.w.host.stop(), true); assert.equal(f.w.host.stop(), false);
  await until(() => closed); assert.equal(closed.code, 1001); assert.equal(closed.wasClean, true);
  assert.deepEqual(f.w.host.snapshot(), save); assert.equal(receiver.sequence, 1); assert.deepEqual(errors, []);
  assert.throws(() => f.w.host.submit({ operation: 'xp' }), /stopped/);
});

test('ServerHost: save round trip rebuilds fresh authorities with zero session queue or host residue', async t => {
  const f = await wire(t); const a = await f.client(0);
  a.send(1, 'xp', { amount: 5 }); await until(() => f.w.arrivals.length === 1); f.w.host.tick(100);
  await until(() => a.applied.length === 1);
  const save = f.w.host.snapshot();
  a.send('pending', 'xp', { amount: 5 }); await until(() => f.w.arrivals.length === 2);
  assert.deepEqual(f.w.host.snapshot(), save);
  assert.deepEqual(Object.keys(save.authorities), ['entities', 'stats', 'leveling', 'minds']);
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  const fresh = world(); fresh.host.stop();
  const host = ServerHost.restore(JSON.parse(JSON.stringify(save)), { savegame: fresh.savegame,
    compose: restored => { Object.assign(fresh, restored); return options(fresh); } });
  fresh.host = host;
  assert.notEqual(fresh.stats, f.w.stats); assert.notEqual(fresh.minds, f.w.minds);
  assert.equal(host.session('session-0'), null); assert.equal(host.tick(0), 0);
  assert.deepEqual(host.snapshot(), save);
  host.submit({ operation: 'xp', character: fresh.actor, amount: 5, n: 2 }); host.tick(0);
  assert.notDeepEqual(host.snapshot(), save); assert.deepEqual(f.w.host.snapshot(), save);
  fresh.entities.retire(fresh.actor); assert.deepEqual(fresh.minds.snapshot().states, []);
  host.stop();
});

test('ServerHost: seeded wire wish replay produces byte-identical authoritative snapshots', async t => {
  const a = await wire(t, { count: 1 }), b = await wire(t, { count: 1 });
  const ca = await a.client(0), cb = await b.client(0);
  for (let i = 0; i < 5; i++) {
    ca.send(i, 'roll'); cb.send(i, 'roll');
    await until(() => a.w.arrivals.length === i + 1 && b.w.arrivals.length === i + 1);
    a.w.host.tick(100); b.w.host.tick(100);
    await until(() => ca.applied.length === i + 1 && cb.applied.length === i + 1);
    assert.equal(JSON.stringify(a.w.host.snapshot()), JSON.stringify(b.w.host.snapshot()));
    assert.deepEqual(ca.messages, cb.messages);
  }
});

test('ServerHost: frozen detached wishes ordinary event subscription and required authored policy', () => {
  const w = world(); w.host.stop();
  assert.throws(() => new ServerHost({ ...options(w), validateWish: undefined }), /validation/);
  w.host = new ServerHost(options(w, { topics: ['level.gained'] }));
  const levels = []; const off = w.host.subscribe('level.gained', e => levels.push(e.level));
  const input = { operation: 'xp', character: w.actor, amount: 5, n: 1, data: { value: 2 } };
  w.host.submit(input); input.data.value = 99;
  w.host.tick(100); assert.equal(w.detached, 2); assert.deepEqual(levels, [2]); off();
  assert.throws(() => w.host.submit({ operation: 'explode' }), /explode/);
  assert.equal(w.host.tick(0), 0); w.host.stop();
});

test('ServerHost: missing authenticated identity and duplicate binding cannot acquire a session', async t => {
  const f = await wire(t, { count: 1 });
  await assert.rejects(connectWebSocket(f.url), /403/);
  const a = await f.client(0);
  const duplicate = await connectWebSocket(f.url + '?slot=0');
  const close = await once(duplicate, 'close', { signal: AbortSignal.timeout(5000) });
  assert.equal(close[0].code, 1008);
  assert.equal(f.w.host.session('session-0').connected, true);
  a.send(1); await until(() => f.w.arrivals.length === 1); f.w.host.tick(0);
  await until(() => a.applied.length === 1); assert.deepEqual(a.errors, []);
});

test('ServerHost: ordinary committed bus events reach subscribers and selected wire topics', async t => {
  const f = await wire(t, { count: 1, topics: ['level.gained'] });
  const a = await f.client(0), seen = [];
  const off = f.w.host.subscribe('level.gained', e => seen.push(e.level));
  a.send(1, 'xp', { amount: 5 }); await until(() => f.w.arrivals.length === 1); f.w.host.tick(0);
  await until(() => a.applied.length === 2);
  assert.deepEqual(seen, [2]); assert.equal(a.applied[0].topic, 'level.gained');
  assert.equal(a.applied[0].payload.level, 2); assert.equal(a.applied[1].n, 1);
  assert.deepEqual(a.errors, []); off();
});

test('ServerHost: authored interest callbacks cannot reenter mutation snapshot or lifecycle', async t => {
  let f, checked = 0;
  f = await wire(t, { count: 1, view: () => {
    checked++;
    assert.throws(() => f.w.host.submit({ operation: 'echo', n: 'bad' }), /validation or snapshot/);
    assert.throws(() => f.w.host.tick(0), /validation or snapshot/);
    assert.throws(() => f.w.host.snapshot(), /idle/);
    assert.throws(() => f.w.host.stop(), /idle/);
    assert.throws(() => f.w.host.publish({}), /unavailable/);
    return true;
  } });
  const a = await f.client(0);
  a.send(1); await until(() => f.w.arrivals.length === 1); assert.equal(f.w.host.tick(0), 1);
  await until(() => a.applied.length === 1);
  assert.equal(checked, 2); assert.deepEqual(f.w.order, [1]); assert.deepEqual(a.errors, []);
});

test('ServerHost: real outbound replication failure closes only the failed session', async t => {
  const f = await wire(t, { transport: { maxSize: 1024 },
    view: (record, binding) => record.character === binding.character });
  const a = await f.client(0), b = await f.client(1); let closed;
  a.c.on('close', e => { closed = e; });
  assert.doesNotThrow(() => f.w.host.publish({ character: f.w.actors[0], detail: 'x'.repeat(2048) }));
  await until(() => closed && f.w.host.session('session-0')?.connected === false);
  assert.equal(closed.code, 1011); assert.equal(f.w.host.session('session-0').reason, 'unclean');
  assert.equal(f.w.host.session('session-1').connected, true);
  assert.equal(a.messages.length, 1); assert.equal(b.messages.length, 1);
  b.send(1, 'xp', { amount: 5 }); await until(() => f.w.arrivals.length === 1); f.w.host.tick(0);
  await until(() => b.applied.length === 1);
  assert.equal(f.w.leveling.level, 2); assert.deepEqual(b.errors, []);
  assert.ok(f.w.entities.exists(f.w.actors[0]));
});

test('ServerHost: clean stop preserves accepted FIFO for explicit drain and a final save', async t => {
  const f = await wire(t, { count: 1 }); const a = await f.client(0); let closed;
  a.c.on('close', e => { closed = e; });
  a.send(1, 'xp', { amount: 5 }); await until(() => f.w.arrivals.length === 1);
  assert.equal(f.w.host.stop(), true); await until(() => closed);
  assert.equal(closed.code, 1001);
  assert.equal(f.w.leveling.level, 1); assert.equal(f.w.host.tick(100), 1);
  assert.equal(f.w.leveling.level, 2); assert.equal(f.w.host.tick(0), 0);
  assert.equal(f.w.clock.now(), 100); assert.deepEqual(f.w.order, [1]);
  assert.deepEqual(Object.keys(f.w.host.snapshot().authorities), ['entities', 'stats', 'leveling', 'minds']);
  assert.equal(a.applied.length, 0);
  assert.throws(() => f.w.host.submit({ operation: 'echo' }), /stopped/);
});
