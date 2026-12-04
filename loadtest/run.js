/**
 * Real loopback player-journey benchmark, not a production capacity promise.
 * Run: node loadtest/run.js [40 80]. No dependencies or production-code changes.
 * A child owns the server so its RSS excludes the load generator. Each cohort
 * gets a fresh SQLite database and process. Workload: 20 synchronized rounds,
 * one authorized wish per connected player per round, broadcast to all players.
 * The tiny authored world exercises population mutation and durable whole saves,
 * NOT all 33 systems. Deadlines bound observations; they are not latency SLOs.
 * @module loadtest/run
 */
import { fork } from 'node:child_process';
import { request } from 'node:http';
import { randomBytes, randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cpus, totalmem, platform, release } from 'node:os';
import { performance } from 'node:perf_hooks';
import { openServer } from '../server/index.js';
import { openHttpServer } from '../server/http.js';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { SaveGame } from '../src/systems/savegame.js';
import { WebSocketConnection, jsonTransport, websocketAccept } from '../src/hosts/transport/websocket.js';
import { ReplicationReceiver } from '../src/hosts/replication.js';

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
/** Minimal game-side policies, modeled on the existing real-wire fixture. */
function composition() {
  let entities;
  const events = new EventBus(), clock = new ManualClock();
  const manifest = () => ({ saveOrder: ['entities'], restoreOrder: ['entities'],
    entries: [{ key: 'entities', snapshot: () => entities.snapshot(),
      restore: (state, context) => EntityRegistry.restore(state, { events: context.events }) }] });
  const options = () => ({ events, clock, entities,
    savegame: new SaveGame({ events, manifest: manifest() }),
    validateWish: (wish, binding) => wish.operation === 'birth' && wish.character === binding?.character,
    applyWish: wish => { entities.spawn('visited'); events.publish('load.applied', { marker: wish.marker }); },
    topics: ['load.applied'], snapshotRecords: () => entities.snapshot().records, view: () => true });
  return { services: {}, savegame: new SaveGame({ events, manifest: manifest() }),
    fresh() { entities = new EntityRegistry({ events }); return options(); },
    compose(restored) { entities = restored.entities; return options(); },
    entityForCharacter(character) { return entities.spawn({ characterId: character.id }); } };
}
/** Server-only process: sampled peak may miss sub-10ms spikes; maxRSS also reported. */
async function serve() {
  const filename = 'load-' + randomUUID() + '.sqlite';
  const rssStart = process.memoryUsage().rss;
  let peak = rssStart, ticks = 0, applied = 0, tickErrors = [];
  const sample = () => { peak = Math.max(peak, process.memoryUsage().rss); };
  const wire = await openHttpServer(openServer(filename), { world: composition(), terminal: { interactive: false } });
  const timer = setInterval(() => {
    try { applied += wire.host.tick(10); ticks++; } catch (e) { tickErrors.push(e.message); }
    sample();
  }, 10);
  const close = async () => {
    clearInterval(timer); await wire.close(); sample();
    process.send({ type: 'done', rssStart, rssPeak: peak, rssEnd: process.memoryUsage().rss,
      maxRssBytes: process.resourceUsage().maxRSS * 1024, ticks, applied, tickErrors });
    for (const suffix of ['', '-wal', '-shm', '-journal'])
      rmSync(fileURLToPath(new URL('../server/data/' + filename + suffix, import.meta.url)), { force: true });
    process.disconnect();
  };
  process.once('message', () => { close().catch(e => { console.error(e); process.exitCode = 1; }); });
  process.send({ type: 'ready', port: wire.address.port });
}
/** Stats retain actual failed attempts; no invented performance thresholds. */
function distribution(values) {
  const a = [...values].sort((a, b) => a - b);
  const at = p => a.length ? a[Math.min(a.length - 1, Math.ceil(a.length * p) - 1)] : null;
  return { count: a.length, minMs: a[0] ?? null, p50Ms: at(.5), p95Ms: at(.95), maxMs: a.at(-1) ?? null };
}
/** Bounded wait still lets every other client progress. */
async function until(predicate) {
  const start = performance.now();
  while (!predicate()) {
    if (performance.now() - start > 30000) throw Error('Observation deadline 30s');
    await pause(2);
  }
}
/**
 * Real RFC6455 over node:http, Authorization header (never URL credentials).
 * Node's browser-compatible global WebSocket cannot set arbitrary headers.
 * Reuse the existing RFC6455 client codec, as the 40-socket smoke does; this is
 * not an independent-parser interoperability test or a native WebSocket claim.
 */
function connect(port, token, player, errors) {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString('base64');
    const req = request({ hostname: '127.0.0.1', port, path: '/play', headers: {
      Upgrade: 'websocket', Connection: 'Upgrade', 'Sec-WebSocket-Version': '13',
      'Sec-WebSocket-Key': key, Authorization: 'Bearer ' + token } });
    req.on('error', reject);
    req.on('response', res => { res.resume(); reject(Error('Upgrade HTTP ' + res.statusCode)); });
    req.on('upgrade', (res, socket, head) => {
      if (res.headers['sec-websocket-accept'] !== websocketAccept(key)) { socket.destroy(); reject(Error('Bad accept')); return; }
      socket.pause(); req.setTimeout(0);
      const connection = new WebSocketConnection(socket, { client: true, closeTimeout: 100 });
      const transport = jsonTransport(connection);
      player.connection = connection; player.send = transport.send;
      const receiver = new ReplicationReceiver({ snapshot: () => { player.snapshots++; },
        event: data => { player.events++; if (data.topic === 'load.applied') player.seen.add(data.payload.marker); } });
      transport.onReceive(message => {
        if (message.type === 'refusal') { player.refusals++; return; }
        try { receiver.receive(message); } catch (e) { errors.push({ client: player.id, phase: 'receive', error: e.message }); }
      });
      connection.on('close', details => { player.closes++; if (!player.ending) player.unexpectedCloses++; });
      socket.on('error', e => errors.push({ client: player.id, phase: 'socket', error: e.message }));
      resolve(); setImmediate(() => { if (head.length) connection.feed(head); socket.resume(); });
    });
    req.setTimeout(30000, () => req.destroy(Error('Upgrade deadline 30s'))); req.end();
  });
}
/** Concurrent phase barriers make the connected cohort size explicit. */
async function cohort(count) {
  const overallStart = performance.now(), errors = [], phases = {};
  const child = fork(fileURLToPath(import.meta.url), ['--server'], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const messages = []; child.on('message', m => messages.push(m));
  let exited = false; child.on('exit', () => { exited = true; });
  const watchdog = setTimeout(() => child.kill('SIGKILL'), 240000);
  const players = Array.from({ length: count }, (_, id) => ({ id, snapshots: 0, events: 0,
    seen: new Set(), refusals: 0, closes: 0, unexpectedCloses: 0, ending: false }));
  let server = null;
  try {
    await until(() => messages.some(m => m.type === 'ready') || exited);
    const ready = messages.find(m => m.type === 'ready'); if (!ready) throw Error('Server exited before ready');
    const port = ready.port;
    const api = async (p, path, data) => {
      const res = await fetch('http://127.0.0.1:' + port + path, { method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(p.token ? { Authorization: 'Bearer ' + p.token } : {}) },
        body: data === undefined ? undefined : JSON.stringify(data), signal: AbortSignal.timeout(30000) });
      const result = await res.json(); if (!res.ok) throw Error('HTTP ' + res.status + ' ' + path);
      return result;
    };
    const phase = async (name, active, work) => {
      const start = performance.now(), times = [], failedTimes = []; let successful = 0, failed = 0;
      await Promise.all(active.map(async p => {
        const at = performance.now();
        try { await work(p); successful++; times.push(performance.now() - at); }
        catch (e) { failed++; failedTimes.push(performance.now() - at); errors.push({ client: p.id, phase: name, error: e.message }); }
      }));
      phases[name] = { successful, failed, wallMs: performance.now() - start,
        latency: distribution(times), failedLatency: distribution(failedTimes) };
    };
    await phase('register', players, async p => {
      p.username = 'load_' + p.id; p.password = randomBytes(24).toString('base64url');
      await api(p, '/register', { username: p.username, password: p.password }); p.registered = true;
    });
    await phase('login', players.filter(p => p.registered), async p => {
      p.token = (await api(p, '/login', { username: p.username, password: p.password })).token;
    });
    await phase('characterCreate', players.filter(p => p.token), async p => {
      p.character = (await api(p, '/characters', { name: 'Hero ' + String.fromCharCode(65 + Math.floor(p.id / 26)) + String.fromCharCode(65 + p.id % 26) })).character.id;
    });
    await phase('bind', players.filter(p => p.character), async p => {
      p.entity = (await api(p, '/play/bind', { characterId: p.character })).entity;
    });
    await phase('connect', players.filter(p => p.entity), async p => {
      await connect(port, p.token, p, errors); await until(() => p.snapshots > 0); p.connected = true;
    });
    const active = players.filter(p => p.connected);
    console.log('CONNECTED ' + active.length + '/' + count);
    const wishStart = performance.now(), rtts = []; let success = 0, failed = 0;
    for (let round = 0; round < 20; round++) {
      await Promise.all(active.map(async p => {
        const marker = p.id + ':' + round, start = performance.now();
        try { p.send({ operation: 'birth', character: p.entity, marker });
          await until(() => p.seen.has(marker)); success++; rtts.push(performance.now() - start);
        } catch (e) { failed++; errors.push({ client: p.id, phase: 'wish', round, error: e.message }); }
      }));
    }
    const wishWall = performance.now() - wishStart;
    phases.wish = { successful: success, failed, wallMs: wishWall, appliedEchoesPerSecond: success * 1000 / wishWall, latency: distribution(rtts) };
    // Drain every broadcast, not merely each sender's acknowledgement.
    await phase('broadcastDrain', active, p => until(() => p.events >= success));
    await phase('save', players.filter(p => p.entity), p => api(p, '/play/save'));
    players.forEach(p => { p.ending = true; });
    await phase('unbind', players.filter(p => p.entity), p => api(p, '/play/unbind'));
  } catch (e) { errors.push({ phase: 'cohort', error: e.message }); }
  finally {
    players.forEach(p => { try { p.connection?.close(1000, 'benchmark done'); } catch {} });
    if (child.connected) child.send('stop');
    try { await until(() => messages.some(m => m.type === 'done') || exited); } catch (e) { errors.push({ phase: 'shutdown', error: e.message }); child.kill('SIGKILL'); }
    server = messages.find(m => m.type === 'done') ?? null;
    await until(() => exited).catch(e => { errors.push({ phase: 'childExit', error: e.message }); child.kill('SIGKILL'); });
    clearTimeout(watchdog);
  }
  const result = { clients: count, rounds: 20, overallWallMs: performance.now() - overallStart, phases, server,
    clientsObserved: players.map(p => ({ id: p.id, snapshots: p.snapshots, events: p.events, refusals: p.refusals,
      closes: p.closes, unexpectedCloses: p.unexpectedCloses })), errors };
  const successful = Object.values(phases).reduce((n, p) => n + p.successful, 0);
  const failed = Object.values(phases).reduce((n, p) => n + p.failed, 0);
  result.operations = { successful, failed };
  console.log('SUMMARY clients=' + count + ' successful=' + successful + ' failed=' + failed + ' errors=' + errors.length);
  for (const [name, p] of Object.entries(phases)) console.log(name + ' success=' + p.successful + ' failed=' + p.failed + ' wallMs=' + p.wallMs.toFixed(3) + ' p95Ms=' + p.latency.p95Ms);
  console.log('SERVER ' + JSON.stringify(server));
  console.log('LOADTEST_RESULT ' + JSON.stringify(result));
}
if (process.argv.includes('--server')) await serve();
else {
  console.log('CONDITIONS ' + JSON.stringify({ node: process.version, platform: platform(), release: release(),
    cpu: cpus()[0]?.model, logicalCpus: cpus().length, totalMemoryBytes: totalmem(), runner: process.env.RUNNER_NAME,
    runnerImage: process.env.ImageOS, imageVersion: process.env.ImageVersion,
    transport: 'IPv4 loopback node:http Bearer upgrade + existing RFC6455 client codec; no TLS',
    process: 'one server child; separate load generator; default UV_THREADPOOL_SIZE',
    workload: 'fresh database per cohort; 20 barrier rounds; birth + broadcast; 10ms authored tick; no autosave' }));
  const counts = process.argv.slice(2).length ? process.argv.slice(2).map(Number) : [40, 80];
  for (const count of counts) {
    if (!Number.isInteger(count) || count < 1 || count > 200) throw Error('Client count must be 1..200');
    await cohort(count);
  }
}
