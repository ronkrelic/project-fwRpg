/**
 * Consensus co-op proofs: separate complete worlds behind real IPv4 links.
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
import { ConsensusHost, fingerprint } from '../src/hosts/consensus-host.js';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { attachWebSocketServer, connectWebSocket, jsonTransport } from '../src/hosts/transport/websocket.js';

const calendarConfig = { msPerDay: 1000, hoursPerDay: 10, minutesPerHour: 10,
  seasons: [{ key: 'spring', name: 'Spring', days: 4 }],
  phases: [{ key: 'day', name: 'Day', fromHour: 0, toHour: 10 }] };

/** Build independent public services with no shared authorities or ambient randomness. */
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
  options(w);
  return w;
}

/** Bind a whole fresh graph after restore, never leave callbacks on old systems. */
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
  return { events: w.events, clock: w.clock, random: w.random, savegame: w.savegame,
    applyWish: wish => {
      assert.ok(Object.isFrozen(wish));
      w.order.push(wish.digit ?? wish.operation);
      if (wish.operation === 'digit') w.stats.setBase('power', w.stats.get('power') * 5 + wish.digit);
      if (wish.operation === 'xp') w.leveling.grantXp(wish.amount);
      if (wish.operation === 'roll') w.stats.setBase('power', 1 + Math.floor(w.random.next() * 9));
    },
    hooks: [() => { w.order.push('mind'); w.minds.think(w.actor, { flags: { ready: true } }); },
      () => w.order.push('motion')], ...extra };
}


/** Restore uses ONLY SaveGame's public API plus fresh composition. The handle is
 * test-owned so mutations really hit a peer's current complete authority graph.
 */
function peer(id, peers, { seed = 7, threshold = 2, resume } = {}) {
  const p = { id, w: world(seed), liar: false, restores: 0 };
  const compose = w => options(w, { hooks: [
    () => w.minds.think(w.actor, { flags: { ready: true } }),
    () => { w.calendar.now(w.clock); if (p.liar) w.stats.setBase('power', w.stats.get('power') + 100); }
  ] });
  p.host = new ConsensusHost({ id, session: 'socket-proof', peers, maxDisagreements: threshold,
    ...compose(p.w), resume,
    restore(save, metadata) {
      const w = world(metadata.random); w.clock = new ManualClock(metadata.time);
      Object.assign(w, w.savegame.restore(save));
      p.w = w; p.restores++;
      return compose(w);
    } });
  return p;
}
/** Only this test driver uses time; production ConsensusHost has no timer. */
async function until(predicate, step = () => {}) {
  const deadline = Date.now() + 6000;
  while (!predicate()) {
    step();
    if (Date.now() > deadline) assert.fail('Consensus socket condition timed out');
    await new Promise(resolve => setTimeout(resolve, 2));
  }
}
/** One duplex connection per unordered pair, not a central authoritative world.
 * URL identities are a TEST-ONLY binding substitute, not deployed authentication.
 */
async function mesh(t, count, policy = {}) {
  const ids = Array.from({ length: count }, (_, i) => 'peer-' + i);
  const ps = ids.map((id, i) => peer(id, [...ids].reverse(), { ...policy, seed: policy.seeds?.[i] ?? policy.seed }));
  const server = createServer((req, res) => { res.writeHead(400); res.end(); });
  const sockets = new Set(), connections = [], received = [], arrivals = [], errors = [];
  server.on('connection', s => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  function adapter(c, from, to) {
    const seam = jsonTransport(c);
    return { send(m) { received.push({ from, to, m }); seam.send(policy.packet ? policy.packet(from, to, m) : m); },
      onReceive(fn) { return seam.onReceive(m => { arrivals.push({ from: to, to: from, m }); try { fn(m); } catch (e) { errors.push(e); } }); } };
  }
  const detach = attachWebSocketServer(server, (c, req) => {
    connections.push(c);
    const [a, b] = req.url.slice(1).split('-').map(Number);
    ps[a].host.bind(ps[b].id, adapter(c, a, b));
  });
  t.after(async () => {
    detach(); for (const c of connections) c.terminate(); for (const s of sockets) s.destroy();
    await new Promise(resolve => server.close(resolve));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  async function link(a, b) {
    const c = await connectWebSocket('ws://127.0.0.1:' + server.address().port + '/' + a + '-' + b);
    connections.push(c); ps[b].host.bind(ps[a].id, adapter(c, b, a));
  }
  for (let b = 1; b < count; b++) for (let a = 0; a < b; a++) await link(a, b);
  async function ready(group = ps) {
    await until(() => group.every(p => p.host.status().phase === 'input'), () => {
      for (const p of group) if (p.host.status().phase !== 'input') p.host.tick(10);
      assert.deepEqual(errors, []);
    });
  }
  async function advance(target, group = ps, reverse = false) {
    const receipts = [];
    await until(() => group.every(p => p.host.status().agreedTick >= target || p.host.status().ended), () => {
      for (const p of reverse ? [...group].reverse() : group)
        if (p.host.status().agreedTick < target && !p.host.status().ended) receipts.push(p.host.tick(10));
      assert.deepEqual(errors, []);
    });
    return receipts;
  }
  await ready();
  return { ps, ids, ready, advance, received, arrivals, errors, connections,
    async join() {
      const next = 'peer-' + ps.length;
      const ticket = ps[0].host.membership([...ps.filter(p => !p.host.status().ended).map(p => p.id), next]);
      const newcomer = peer(next, ticket.peers, { ...policy, resume: ticket });
      const b = ps.push(newcomer) - 1;
      for (let a = 0; a < b; a++) await link(a, b);
      for (const p of ps.slice(0, -1).filter(p => !p.host.status().ended)) p.host.reconfigure(ticket);
      await ready(ps.filter(p => !p.host.status().ended)); return newcomer;
    } };
}
/** Byte equality is deliberately stricter than matching levels or hashes. */
function equalWorlds(ps) {
  const bytes = ps.map(p => JSON.stringify(p.host.snapshot()));
  for (const text of bytes) assert.equal(text, bytes[0]);
  for (const p of ps) {
    assert.equal(p.w.random.snapshot(), ps[0].w.random.snapshot());
    assert.equal(p.w.clock.now(), ps[0].w.clock.now());
    assert.equal(assertHost(p.host), p.host);
  }
  return bytes[0];
}
for (const count of [2, 3, 4]) test('ConsensusHost: ' + count + ' complete worlds over IPv4 confirm canonical wishes and byte-identical saves', async t => {
  const f = await mesh(t, count);
  for (let round = 1; round <= 2; round++) {
    for (const [i, p] of [...f.ps.entries()].reverse()) {
      const wish = { operation: 'digit', digit: i + 1, nested: { detached: true } };
      assert.equal(p.host.submit(wish).accepted, true); wish.digit = 99;
    }
    const receipts = await f.advance(round, f.ps, true);
    assert.ok(receipts.some(r => r.waiting));
    assert.ok(receipts.filter(r => typeof r === 'number').every(r => r === count));
    equalWorlds(f.ps);
    for (const p of f.ps) assert.deepEqual(p.w.order.filter(Number.isInteger), Array.from({ length: round }, () => Array.from({ length: count }, (_, i) => i + 1)).flat());
  }
  assert.ok(f.received.some(x => x.m.kind === 'seen'));
  assert.ok(f.received.some(x => x.m.kind === 'value' && typeof x.m.data?.fingerprint === 'string'));
  assert.equal(f.ps[0].w.clock.now(), 20);
  assert.equal(f.ps[0].w.calendar.now(f.ps[0].w.clock).hour, 0);
});

test('ConsensusHost: same seed and wishes, opposite network arrival order, identical replay', async t => {
  const a = await mesh(t, 3), b = await mesh(t, 3);
  for (let n = 1; n <= 3; n++) {
    for (const f of [a, b]) for (const [i, p] of f.ps.entries()) {
      p.host.submit({ operation: 'roll' }); p.host.submit({ operation: 'xp', amount: i + 1 });
    }
    // Seal one sender at a time and observe delivery on EVERY real remote socket
    // before the next sender. This proves opposite arrival order, not just an
    // optimistic assumption about OS scheduling when several sockets are ready.
    for (const [f, order] of [[a, [0, 1, 2]], [b, [2, 1, 0]]]) {
      const start = f.arrivals.length;
      for (const i of order) {
        f.ps[i].host.tick(10);
        await until(() => f.arrivals.slice(start).filter(x => x.from === i && x.m.kind === 'value' && Array.isArray(x.m.data?.wishes)).length === 2);
      }
      const seenByZero = f.arrivals.slice(start).filter(x => x.to === 0 && x.m.kind === 'value' && Array.isArray(x.m.data?.wishes)).map(x => x.from);
      assert.deepEqual(seenByZero, order.filter(i => i !== 0));
    }
    await a.advance(n); await b.advance(n, b.ps, true);
  }
  assert.equal(equalWorlds(a.ps), equalWorlds(b.ps));
});

test('ConsensusHost: no tick without every peer batch and identical observation vectors', async t => {
  const f = await mesh(t, 3);
  f.ps[0].host.submit({ operation: 'xp', amount: 5 });
  for (let n = 0; n < 5; n++) {
    assert.equal(f.ps[0].host.tick(10).waiting, true);
    f.ps[1].host.tick(10); await new Promise(r => setTimeout(r, 2));
  }
  for (const p of f.ps) { assert.equal(p.w.clock.now(), 0); assert.equal(p.w.leveling.level, 1); }
  await f.advance(1); equalWorlds(f.ps);
  assert.equal(f.ps[0].w.leveling.level, 2);
});

test('ConsensusHost: tampered minority rewinds through public restore, resyncs, and continues', async t => {
  const f = await mesh(t, 3); await f.advance(1);
  const old = f.ps[2].w.stats; old.setBase('power', 999);
  await f.advance(2); equalWorlds(f.ps);
  assert.notEqual(f.ps[2].w.stats, old);
  for (const p of f.ps) assert.ok(p.host.status().desync);
  for (const p of f.ps) p.host.submit({ operation: 'xp', amount: 3 });
  await f.advance(3); equalWorlds(f.ps);
  assert.equal(f.ps[2].host.status().ended, null);
});

test('ConsensusHost: authored threshold drops persistently lying minority; survivors continue', async t => {
  const f = await mesh(t, 4, { threshold: 2 }); f.ps[3].liar = true;
  await f.advance(1); assert.equal(f.ps[3].host.status().ended, null);
  await f.advance(2);
  assert.match(f.ps[3].host.status().ended, /Dropped.*threshold/);
  const survivors = f.ps.slice(0, 3); await f.ready(survivors);
  for (const p of survivors) { assert.deepEqual(p.host.status().peers, f.ids.slice(0, 3)); p.host.submit({ operation: 'xp', amount: 2 }); }
  await f.advance(3, survivors); equalWorlds(survivors);
});

test('ConsensusHost: persistent two-peer 1-1 ends loudly without declaring a winner', async t => {
  const f = await mesh(t, 2, { threshold: 3 }); f.ps[1].liar = true;
  await f.advance(1);
  for (const p of f.ps) {
    assert.match(p.host.status().ended, /Persistent disagreement.*no majority.*no winner/);
    assert.equal(p.host.status().agreedTick, 0);
    assert.throws(() => p.host.submit({ operation: 'roll' }), /unavailable/);
  }
  equalWorlds(f.ps);
});

test('ConsensusHost: 4-peer 2-2 is not a majority and cannot choose a liar as referee', async t => {
  const f = await mesh(t, 4); f.ps[2].liar = true; f.ps[3].liar = true;
  await f.advance(1);
  for (const p of f.ps) assert.match(p.host.status().ended, /no majority/);
  equalWorlds(f.ps);
});

test('ConsensusHost: mid-session join gets agreed save and versioned membership before ticking', async t => {
  const f = await mesh(t, 2); f.ps[0].host.submit({ operation: 'xp', amount: 5 });
  await f.advance(1); const save = equalWorlds(f.ps);
  const newcomer = await f.join(); assert.equal(JSON.stringify(newcomer.host.snapshot()), save);
  for (const p of f.ps) { assert.equal(p.host.status().version, 1); p.host.submit({ operation: 'roll' }); }
  await f.advance(2); equalWorlds(f.ps);
  const fourth = await f.join(); assert.equal(fourth.host.status().version, 2);
  await f.advance(3); equalWorlds(f.ps);
});

test('ConsensusHost: unclean departure is explicit and unanimously approved, not a timer election', async t => {
  const f = await mesh(t, 3); await f.advance(1);
  // Kill every physical link of peer-2 (pairs 0-2 and 1-2, client+server).
  for (const c of f.connections.slice(2)) c.terminate();
  const survivors = f.ps.slice(0, 2);
  for (const p of survivors) assert.equal(p.host.tick(10).waiting, true);
  const ticket = survivors[0].host.membership(survivors.map(p => p.id));
  for (const p of survivors) p.host.reconfigure(ticket);
  await f.ready(survivors);
  for (const p of survivors) p.host.submit({ operation: 'xp', amount: 2 });
  await f.advance(2, survivors); equalWorlds(survivors);
  assert.equal(f.ps[2].host.status().agreedTick, 1);
});

test('ConsensusHost: save round trip contains only authorities, never peer or lockstep residue', async t => {
  const f = await mesh(t, 2); await f.advance(1);
  const save = f.ps[0].host.snapshot();
  assert.deepEqual(Object.keys(save.authorities), ['entities', 'stats', 'leveling', 'minds']);
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  const fresh = world(); Object.assign(fresh, fresh.savegame.restore(JSON.parse(JSON.stringify(save))));
  options(fresh);
  assert.equal(JSON.stringify(fresh.savegame.save()), JSON.stringify(save));
  assert.equal(fingerprint({ z: 1, a: [2, 3] }), fingerprint({ a: [2, 3], z: 1 }));
  const src = await readFile(new URL('../src/hosts/consensus-host.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from ['"]node:|setTimeout\(|setInterval\(|Math\.random\(|Date\.now\(/);
});


test('ConsensusHost: every seed contribution is exchanged through the public random API', async t => {
  const f = await mesh(t, 3, { seeds: [1, 2, 4] });
  for (const p of f.ps) assert.equal(p.w.random.snapshot(), 7);
  for (const p of f.ps) p.host.submit({ operation: 'roll' });
  await f.advance(1); equalWorlds(f.ps);
});

test('ConsensusHost: transient two-peer disagreement rewinds and replays instead of declaring a winner', async t => {
  const f = await mesh(t, 2, { threshold: 3 });
  f.ps[1].w.stats.setBase('power', 55);
  await f.advance(1); equalWorlds(f.ps);
  for (const p of f.ps) { assert.equal(p.host.status().ended, null); assert.ok(p.host.status().desync); }
});

test('ConsensusHost: a different authored threshold drops on the first confirmed minority fault', async t => {
  const f = await mesh(t, 3, { threshold: 1 }); f.ps[2].liar = true;
  await f.advance(1); assert.match(f.ps[2].host.status().ended, /Dropped/);
  const survivors = f.ps.slice(0, 2); await f.ready(survivors);
  await f.advance(2, survivors); equalWorlds(survivors);
});

test('ConsensusHost: equivocation cannot inject a wish other peers did not see processed', async t => {
  const f = await mesh(t, 3, { packet(from, to, m) {
    if (from !== 2 || to !== 0 || m.kind !== 'value' || !Array.isArray(m.data?.wishes)) return m;
    const changed = structuredClone(m); changed.data.wishes.push({ operation: 'xp', amount: 5 }); return changed;
  } });
  await f.advance(1);
  for (const p of f.ps) {
    assert.match(p.host.status().ended, /observation disagreement/);
    assert.equal(p.host.status().agreedTick, 0); assert.equal(p.w.clock.now(), 0);
    assert.equal(p.w.leveling.level, 1);
  }
});

test('ConsensusHost: invalid wishes and deltas never cross the world boundary', async t => {
  const f = await mesh(t, 2); const h = f.ps[0].host;
  for (const bad of [null, [], {}, { operation: '' }, { operation: 'x', fn() {} }, { operation: 'x', n: NaN }]) assert.throws(() => h.submit(bad), TypeError);
  let called = false;
  assert.throws(() => h.submit({ get operation() { called = true; return 'xp'; } }), TypeError);
  assert.equal(called, false);
  for (const delta of [-1, NaN, Infinity, 0.5, '10']) assert.throws(() => h.tick(delta), RangeError);
  for (const p of f.ps) assert.equal(p.w.clock.now(), 0);
  h.submit({ operation: 'xp', amount: 2 }); await f.advance(1); equalWorlds(f.ps);
});

test('ConsensusHost: subscriptions rebind after fresh recovery and snapshots reject reentry', async t => {
  const f = await mesh(t, 3); const p = f.ps[2]; let seen = 0; const guards = [];
  const off = p.host.subscribe('savegame.saved', () => {
    seen++;
    try { p.host.submit({ operation: 'roll' }); } catch (error) { guards.push(error.message); }
  });
  p.host.snapshot(); assert.ok(guards.length); const before = seen;
  p.w.stats.setBase('power', 999); await f.advance(1); equalWorlds(f.ps);
  assert.ok(seen > before); const after = seen; off(); p.host.snapshot(); assert.equal(seen, after);
  assert.ok(guards.every(message => /unavailable/.test(message)));
});
