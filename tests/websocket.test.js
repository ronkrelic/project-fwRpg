/**
 * RFC 6455 proof: pure codec boundaries plus REAL loopback TCP/HTTP upgrades.
 * No mock sockets stand in for the transport in the integration tests. Every
 * fixture owns cleanup and every await has a timeout, so broken wire behavior
 * fails rather than silently hanging the runner. Test bytes are deterministic.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { connect } from 'node:net';
import { once } from 'node:events';
import { EventEmitter } from 'node:events';
import { readFile } from 'node:fs/promises';
import {
  encodeFrame, decodeFrame, assembleFrame, initialMessageState, encodeClose,
  decodeClose, validCloseCode, websocketAccept, serverHandshake, ProtocolError,
  WebSocketConnection, attachWebSocketServer, connectWebSocket, jsonTransport,
  MAX_MESSAGE_SIZE
} from '../src/hosts/transport/websocket.js';
import { SessionManager } from '../src/hosts/sessions.js';
import { ReplicationReceiver } from '../src/hosts/replication.js';

const mask = Buffer.from([0x37, 0xfa, 0x21, 0x3d]);
const key = 'dGhlIHNhbXBsZSBub25jZQ==';
const headers = { host: 'localhost', upgrade: 'websocket', connection: 'keep-alive, Upgrade',
  'sec-websocket-version': '13', 'sec-websocket-key': key };
/** One event, bounded and automatically unsubscribed on timeout. */
async function next(emitter, event) {
  return (await once(emitter, event, { signal: AbortSignal.timeout(3000) }))[0];
}
/** Assert a precise RFC fault, not just any thrown exception. */
function fault(fn, code = 1002) {
  assert.throws(fn, error => error instanceof ProtocolError && error.code === code);
}
/** Real ephemeral IPv4 listener and all its live connections belong to one test. */
async function fixture(t, accept = () => {}, options = {}) {
  const peers = [], server = createServer((req, res) => { res.writeHead(400); res.end(); });
  const detach = attachWebSocketServer(server, (c, req) => { peers.push(c); accept(c, req); }, options);
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  const clients = [];
  t.after(async () => {
    for (const c of [...clients, ...peers]) c.terminate();
    detach(); await new Promise(resolve => server.close(resolve));
  });
  const url = 'ws://127.0.0.1:' + server.address().port + '/wire';
  return { server, peers, url, async client(options) {
    const c = await connectWebSocket(url, options); clients.push(c); return c;
  } };
}

for (const n of [0, 1, 125, 126, 65535, 65536]) {
  test('websocket codec: masked and unmasked round trip length ' + n, () => {
    const payload = Buffer.alloc(n, 0xab);
    for (const masked of [false, true]) {
      const wire = encodeFrame(payload, { mask: masked ? mask : null });
      const decoded = decodeFrame(wire, { masked });
      assert.deepEqual(decoded.payload, payload);
      assert.equal(decoded.bytes, wire.length); assert.equal(decoded.fin, true);
      assert.equal(wire[1] & 127, n < 126 ? n : n <= 65535 ? 126 : 127);
      assert.deepEqual(payload, Buffer.alloc(n, 0xab), 'encoder does not mutate input');
    }
  });
}
test('websocket codec: RFC masking example and every partial prefix', () => {
  const wire = encodeFrame(Buffer.from('Hello'), { opcode: 1, mask });
  assert.equal(wire.toString('hex'), '818537fa213d7f9f4d5158');
  for (let n = 0; n < wire.length; n++) assert.equal(decodeFrame(wire.subarray(0, n)), null);
  assert.equal(decodeFrame(wire).payload.toString(), 'Hello');
});
test('websocket codec: extended headers can arrive a byte at a time', () => {
  for (const size of [126, 65536]) {
    const wire = encodeFrame(Buffer.alloc(size), { mask });
    for (let n = 0; n < (size === 126 ? 8 : 14); n++) assert.equal(decodeFrame(wire.subarray(0, n)), null);
    assert.equal(decodeFrame(wire.subarray(0, -1)), null);
  }
});
test('websocket codec: coalesced frames report exact consumption', () => {
  const a = encodeFrame(Buffer.from('a'), { mask }), b = encodeFrame(Buffer.from('b'), { mask });
  const wire = Buffer.concat([a, b]), first = decodeFrame(wire);
  assert.equal(first.bytes, a.length);
  assert.equal(decodeFrame(wire.subarray(first.bytes)).payload.toString(), 'b');
});
test('websocket codec: masking direction is mandatory both ways', () => {
  fault(() => decodeFrame(encodeFrame(Buffer.from('x'))));
  fault(() => decodeFrame(encodeFrame(Buffer.from('x'), { mask }), { masked: false }));
  fault(() => encodeFrame(Buffer.alloc(0), { mask: Buffer.alloc(3) }));
});
test('websocket codec: reserved bits and unknown opcodes fail loudly', () => {
  for (const first of [0xc1, 0x91, 0xa1, 0x83, 0x8b, 0x8f])
    fault(() => decodeFrame(Buffer.from([first, 0x80, 0, 0, 0, 0])));
  fault(() => encodeFrame(Buffer.alloc(0), { opcode: 3 }));
});
test('websocket codec: minimal and unsigned 64-bit length invariants', () => {
  fault(() => decodeFrame(Buffer.from([0x82, 0xfe, 0, 125])));
  const wire = Buffer.alloc(10); wire[0] = 0x82; wire[1] = 0xff;
  wire.writeBigUInt64BE(65535n, 2); fault(() => decodeFrame(wire));
  wire.writeBigUInt64BE(1n << 63n, 2); fault(() => decodeFrame(wire));
  wire.writeBigUInt64BE((1n << 53n) + 1n, 2); fault(() => decodeFrame(wire), 1009);
});
test('websocket codec: authored limits reject before waiting for payload', () => {
  const header = Buffer.from([0x82, 0xfe, 0x04, 0x01]);
  fault(() => decodeFrame(header, { maxSize: 1024 }), 1009);
  fault(() => encodeFrame(Buffer.alloc(MAX_MESSAGE_SIZE + 1)), 1009);
  assert.throws(() => decodeFrame(Buffer.alloc(0), { maxSize: 0 }), RangeError);
});
test('websocket codec: text continuation tolerates split UTF-8 and interleaved ping', () => {
  const bytes = Buffer.from('A€Z'), start = initialMessageState();
  const part = assembleFrame(start, { opcode: 1, fin: false, payload: bytes.subarray(0, 2) });
  assert.equal(start.opcode, null, 'reducer never mutates input state');
  const ping = assembleFrame(part.state, { opcode: 9, fin: true, payload: Buffer.from('probe') });
  assert.equal(ping.state, part.state);
  const end = assembleFrame(ping.state, { opcode: 0, fin: true, payload: bytes.subarray(2) });
  assert.equal(end.message, 'A€Z'); assert.equal(end.state.opcode, null);
});
test('websocket codec: binary fragments assemble without text conversion', () => {
  const a = assembleFrame(initialMessageState(), { opcode: 2, fin: false, payload: Buffer.from([255]) });
  assert.deepEqual(assembleFrame(a.state, { opcode: 0, fin: true, payload: Buffer.from([0]) }).message, Buffer.from([255, 0]));
});
test('websocket codec: continuation ordering, aggregate size and UTF-8 faults', () => {
  fault(() => assembleFrame(initialMessageState(), { opcode: 0, fin: true, payload: Buffer.alloc(0) }));
  const a = assembleFrame(initialMessageState(), { opcode: 1, fin: false, payload: Buffer.from('ab') });
  fault(() => assembleFrame(a.state, { opcode: 2, fin: true, payload: Buffer.alloc(0) }));
  fault(() => assembleFrame(a.state, { opcode: 0, fin: true, payload: Buffer.from('cd') }, 3), 1009);
  fault(() => assembleFrame(initialMessageState(), { opcode: 1, fin: true, payload: Buffer.from([255]) }), 1007);
});
test('websocket codec: ping and pong control invariants', () => {
  for (const opcode of [8, 9, 10]) {
    fault(() => encodeFrame(Buffer.alloc(126), { opcode }));
    fault(() => encodeFrame(Buffer.alloc(0), { opcode, fin: false }));
    fault(() => decodeFrame(Buffer.from([opcode, 0x80])));
  }
  for (const opcode of [9, 10]) assert.equal(decodeFrame(encodeFrame(Buffer.from('p'), { opcode, mask })).opcode, opcode);
});
test('websocket codec: close payloads preserve codes and Unicode reasons', () => {
  for (const code of [1000, 1001, 1002, 1003, 1007, 1008, 1009, 1011, 1014, 3000, 4999]) {
    assert.equal(validCloseCode(code), true);
    assert.deepEqual(decodeClose(encodeClose(code, '終')), { code, reason: '終' });
  }
  assert.deepEqual(decodeClose(Buffer.alloc(0)), { code: 1005, reason: '' });
  fault(() => decodeClose(Buffer.alloc(1)));
  fault(() => encodeClose(1000, 'x'.repeat(124)));
  for (const code of [999, 1004, 1005, 1006, 1015, 2000, 5000]) fault(() => encodeClose(code));
  fault(() => decodeClose(Buffer.from([3, 232, 255])), 1007);
});
test('websocket handshake: RFC accept vector and valid token lists', () => {
  assert.equal(websocketAccept(key), 's3pPLMBiTxaQ9kYGzzhZRbK+xOo=');
  const result = serverHandshake({ method: 'GET', headers });
  assert.equal(result.status, 101);
  assert.equal(result.headers['Sec-WebSocket-Accept'], websocketAccept(key));
});
test('websocket handshake: method, version, nonce and upgrade rejection', () => {
  for (const change of [{ upgrade: 'notwebsocket' }, { connection: 'upgrader' },
    { 'sec-websocket-key': 'bad' }, { 'sec-websocket-key': 'AAAAAAAAAAAAAAAAAAAAAB==' }])
    assert.equal(serverHandshake({ method: 'GET', headers: { ...headers, ...change } }).status, 400);
  assert.equal(serverHandshake({ method: 'POST', headers }).status, 400);
  const result = serverHandshake({ method: 'GET', headers: { ...headers, 'sec-websocket-version': '12' } });
  assert.equal(result.status, 426); assert.equal(result.headers['Sec-WebSocket-Version'], '13');
});
test('websocket LOOPBACK: HTTP rejection is observable and server stays healthy', async t => {
  const f = await fixture(t);
  const status = await new Promise((resolve, reject) => {
    const req = request(f.url.replace('ws:', 'http:'), { headers: { ...headers, 'sec-websocket-version': '12' } }, res => {
      res.resume(); resolve([res.statusCode, res.headers['sec-websocket-version']]);
    }); req.on('error', reject); req.end();
  });
  assert.deepEqual(status, [426, '13']);
  const c = await f.client(); assert.equal(f.peers.length, 1);
  const closed = next(c, 'close'); c.close(); assert.equal((await closed).clean, true);
});
test('websocket LOOPBACK: handshake, bidirectional text/binary, fragmentation and ping/pong', async t => {
  const f = await fixture(t), c = await f.client(), s = f.peers[0];
  let received = next(s, 'message'); c.send('hello'); assert.equal(await received, 'hello');
  received = next(c, 'message'); s.send(Buffer.from([0, 255])); assert.deepEqual(await received, Buffer.from([0, 255]));
  received = next(s, 'message'); const pong = next(c, 'pong');
  c.sendFrame(Buffer.from('frag'), { opcode: 1, fin: false }); c.ping(Buffer.from('probe'));
  c.sendFrame(Buffer.from('mented'), { opcode: 0 });
  assert.equal(await received, 'fragmented'); assert.equal((await pong).toString(), 'probe');
  received = next(c, 'message'); s.sendFrame(Buffer.from([255]), { opcode: 2, fin: false });
  s.sendFrame(Buffer.from([1]), { opcode: 0 }); assert.deepEqual(await received, Buffer.from([255, 1]));
  const cp = next(c, 'close'), sp = next(s, 'close'); c.close(1000, 'done');
  assert.deepEqual(await cp, { code: 1000, reason: 'done', clean: true });
  assert.deepEqual(await sp, { code: 1000, reason: 'done', clean: true });
});
test('websocket LOOPBACK: unclean death isolates one peer and permits next client', async t => {
  const f = await fixture(t), c = await f.client(), survivor = await f.client();
  const died = next(f.peers[0], 'close'); c.terminate();
  assert.deepEqual(await died, { code: 1006, reason: '', clean: false });
  let p = next(f.peers[1], 'message'); survivor.send('still alive'); assert.equal(await p, 'still alive');
  const later = await f.client(); p = next(f.peers[2], 'message'); later.send('next'); assert.equal(await p, 'next');
});
/** Raw TCP probe: split the upgrade and a masked frame across writes. */
test('websocket LOOPBACK: split TCP bytes and coalesced upgrade head', async t => {
  let resolveMessage; const message = new Promise(resolve => { resolveMessage = resolve; });
  const f = await fixture(t, c => c.onReceive(resolveMessage));
  const raw = connect(f.server.address().port, '127.0.0.1'); t.after(() => raw.destroy());
  raw.on('error', () => {}); await once(raw, 'connect');
  const upgrade = 'GET /wire HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ' + key + '\r\n\r\n';
  const frame = encodeFrame(Buffer.from('split'), { opcode: 1, mask });
  raw.write(upgrade.slice(0, 12)); raw.write(Buffer.concat([Buffer.from(upgrade.slice(12)), frame.subarray(0, 3)]));
  raw.write(frame.subarray(3));
  assert.equal(await Promise.race([message, new Promise((_, reject) => { const timer = setTimeout(() => reject(new Error('wire timeout')), 3000); timer.unref(); })]), 'split');
});
test('websocket LOOPBACK: bad frame closes with 1002 without killing other connections', async t => {
  const f = await fixture(t), c = await f.client(), s = f.peers[0];
  const error = next(s, 'fault'), closed = next(c, 'close');
  // Deliberately inject malformed peer bytes into the live connection parser.
  s.feed(encodeFrame(Buffer.from('unmasked')));
  assert.equal((await error).code, 1002); assert.equal((await closed).code, 1002);
  const healthy = await f.client(), p = next(f.peers[1], 'message'); healthy.send('ok'); assert.equal(await p, 'ok');
});
test('websocket LOOPBACK: aggregate size violation closes with 1009', async t => {
  const f = await fixture(t, () => {}, { maxSize: 8 }), c = await f.client();
  const p = next(c, 'close'); c.sendFrame(Buffer.from('12345'), { opcode: 1, fin: false });
  c.sendFrame(Buffer.from('6789'), { opcode: 0 }); assert.equal((await p).code, 1009);
});
test('websocket connection: bounded writable queue and no resend after false', () => {
  class Sink extends EventEmitter {
    writableLength = 0; destroyed = false; writes = [];
    write(bytes) { this.writes.push(bytes); this.writableLength += bytes.length; return false; }
    destroy() { this.destroyed = true; this.emit('close'); }
    end() {}
  }
  const sink = new Sink(), c = new WebSocketConnection(sink, { maxQueuedBytes: 10 });
  assert.equal(c.send('1234'), false); assert.equal(sink.writes.length, 1);
  sink.emit('drain'); assert.equal(sink.writes.length, 1);
  fault(() => c.send('1234'), 1009); assert.equal(sink.destroyed, true);
});
test('websocket LOOPBACK: JSON session and frozen replication seam across concurrent sockets', async t => {
  const world = { records: [{ id: 'hero-a', hp: 10 }, { id: 'hero-b', hp: 20 }] };
  const wishes = [], manager = new SessionManager({
    entities: { exists: id => world.records.some(r => r.id === id) },
    snapshot: () => world.records,
    receiveWish: (wish, binding) => { assert.ok(Object.isFrozen(wish)); wishes.push({ wish, binding }); }
  });
  const f = await fixture(t), clients = [await f.client(), await f.client()];
  const applied = clients.map(() => []), signals = clients.map(() => new EventEmitter());
  const receivers = clients.map((c, i) => {
    const apply = (data, envelope) => {
      assert.ok(Object.isFrozen(data)); assert.ok(Object.isFrozen(envelope));
      if (Array.isArray(data)) assert.ok(Object.isFrozen(data[0]));
      applied[i].push({ data, envelope }); signals[i].emit('applied', envelope);
    };
    const receiver = new ReplicationReceiver({ snapshot: apply, event: apply });
    jsonTransport(c).onReceive(m => receiver.receive(m)); return receiver;
  });
  let pending = signals.map(s => next(s, 'applied'));
  for (let i = 0; i < 2; i++) {
    const id = 'session-' + i;
    manager.join(id, world.records[i].id, jsonTransport(f.peers[i]));
    f.peers[i].on('close', result => manager.disconnect(id, result.clean ? 'clean' : 'unclean'));
  }
  await Promise.all(pending);
  for (const list of applied) assert.deepEqual(list[0].data, world.records);
  world.records[0].hp = 7;
  assert.equal(applied[0][0].data[0].hp, 10, 'wire snapshot is detached from authority');
  pending = signals.map(s => next(s, 'applied'));
  const event = { kind: 'damage', target: 'hero-a', hp: 7 }; manager.publish(event); event.hp = 99;
  await Promise.all(pending);
  assert.deepEqual(receivers.map(r => r.sequence), [1, 1]);
  for (const list of applied) { assert.equal(list[1].data.hp, 7); assert.equal(list[1].envelope.previous, 0); }
  jsonTransport(clients[0]).send({ operation: 'move', direction: 'north' });
  // Ordered ping/pong is a wire barrier after the wish, not a sleep.
  let barrier = next(clients[0], 'pong'); clients[0].ping(); await barrier;
  assert.equal(wishes.length, 1); assert.equal(wishes[0].binding.character, 'hero-a');
  const closed = next(f.peers[0], 'close'); clients[0].terminate(); await closed;
  assert.equal(manager.lookup('session-0').connected, false);
  const got = next(signals[1], 'applied'); manager.publish({ kind: 'survived' }); await got;
  assert.equal(receivers[1].sequence, 2); assert.equal(receivers[0].sequence, 1);
  assert.equal(world.records.length, 2, 'transport death never destroys authority');
});
test('websocket architecture: logic modules stay socket-free and dependencies remain zero', async () => {
  for (const name of ['replication', 'sessions']) {
    const code = await readFile(new URL('../src/hosts/' + name + '.js', import.meta.url), 'utf8');
    assert.doesNotMatch(code, /node:|transport\/websocket/);
  }
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(Object.keys(pkg.dependencies || {}).length, 0);
  assert.equal(Object.keys(pkg.devDependencies || {}).length, 0);
});
/** A raw peer permits deliberately illegal frames without weakening the client. */
async function rawPeer(t, f) {
  const raw = connect(f.server.address().port, '127.0.0.1');
  raw.on('error', () => {}); t.after(() => raw.destroy()); await once(raw, 'connect');
  let header = '';
  const ready = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Raw upgrade timeout')), 3000);
    const read = data => {
      header += data.toString('latin1');
      if (!header.includes('\r\n\r\n')) return;
      clearTimeout(timer); raw.off('data', read);
      if (!header.startsWith('HTTP/1.1 101 ')) reject(new Error(header)); else resolve();
    };
    raw.on('data', read);
  });
  raw.write('GET /wire HTTP/1.1\r\nHost: localhost\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ' + key + '\r\n\r\n');
  await ready; return raw;
}
/** Read a complete frame despite arbitrary TCP splitting/coalescing. */
function rawFrame(raw) {
  return new Promise((resolve, reject) => {
    let bytes = Buffer.alloc(0);
    const timer = setTimeout(() => { raw.off('data', read); reject(new Error('Raw frame timeout')); }, 3000);
    const read = chunk => {
      bytes = Buffer.concat([bytes, chunk]);
      try {
        const frame = decodeFrame(bytes, { masked: false });
        if (!frame) return;
        clearTimeout(timer); raw.off('data', read); resolve(frame);
      } catch (error) { clearTimeout(timer); raw.off('data', read); reject(error); }
    };
    raw.on('data', read);
  });
}
for (const [label, wire, code] of [
  ['unmasked', encodeFrame(Buffer.from('bad')), 1002],
  ['reserved opcode', Buffer.from([0x83, 0x80, 0, 0, 0, 0]), 1002],
  ['orphan continuation', encodeFrame(Buffer.from('bad'), { opcode: 0, mask }), 1002],
  ['invalid text UTF-8', encodeFrame(Buffer.from([255]), { opcode: 1, mask }), 1007],
  ['reserved close code', Buffer.from([0x88, 0x82, 0, 0, 0, 0, 3, 238]), 1002],
  ['oversized declared 64-bit length', Buffer.from([0x82, 0xff, 0, 0, 0, 0, 0, 0x20, 0, 0]), 1009],
  ['fragmented ping', Buffer.from([9, 0x80, 0, 0, 0, 0]), 1002]
]) {
  test('websocket REAL MALFORMED WIRE: ' + label, async t => {
    const f = await fixture(t), raw = await rawPeer(t, f), closed = rawFrame(raw);
    raw.write(wire);
    const frame = await closed; assert.equal(frame.opcode, 8); assert.equal(decodeClose(frame.payload).code, code);
    const healthy = await f.client(), received = next(f.peers[1], 'message');
    healthy.send('healthy'); assert.equal(await received, 'healthy');
  });
}
test('websocket codec: tiny data limits never forbid legal control frames', () => {
  for (const opcode of [8, 9, 10]) {
    const payload = opcode === 8 ? encodeClose(1009, 'oversize') : Buffer.alloc(125);
    const frame = encodeFrame(payload, { opcode, mask, maxSize: 1 });
    assert.deepEqual(decodeFrame(frame, { maxSize: 1 }).payload, payload);
  }
});
test('websocket codec: fragment-count flood and BOM preservation', () => {
  let state = initialMessageState();
  for (let i = 0; i < 4096; i++) state = assembleFrame(state, { opcode: i ? 0 : 1, fin: false, payload: Buffer.alloc(0) }).state;
  fault(() => assembleFrame(state, { opcode: 0, fin: true, payload: Buffer.alloc(0) }), 1009);
  assert.equal(assembleFrame(initialMessageState(), { opcode: 1, fin: true, payload: Buffer.from('﻿data') }).message, '﻿data');
});
test('websocket handshake: Host and HTTP/1.1 are required', () => {
  assert.equal(serverHandshake({ method: 'GET', headers: { ...headers, host: '' } }).status, 400);
  assert.equal(serverHandshake({ method: 'GET', httpVersion: '1.0', headers }).status, 400);
});
test('websocket LOOPBACK: application policy rejects with HTTP 403', async t => {
  const f = await fixture(t, () => {}, { authorize: () => false });
  await assert.rejects(f.client(), /403/); assert.equal(f.peers.length, 0);
});
test('websocket LOOPBACK: callback faults close 1011 and malformed JSON closes 1007 locally', async t => {
  const f = await fixture(t, c => jsonTransport(c).onReceive(() => { throw new Error('authored failure'); }));
  let c = await f.client(), closed = next(c, 'close'); jsonTransport(c).send({ operation: 'fail' });
  assert.equal((await closed).code, 1011);
  c = await f.client(); closed = next(c, 'close'); c.send('{'); assert.equal((await closed).code, 1007);
  c = await f.client(); closed = next(c, 'close'); c.send(Buffer.from('binary')); assert.equal((await closed).code, 1003);
});
test('websocket LOOPBACK: server initiated close and unsubscribe', async t => {
  const f = await fixture(t), c = await f.client(), s = f.peers[0];
  let called = false; const off = s.onReceive(() => { called = true; }); off();
  c.send('ignored'); const barrier = next(c, 'pong'); c.ping(); await barrier; assert.equal(called, false);
  const closed = next(c, 'close'); s.close(1001, 'shutdown'); assert.equal((await closed).code, 1001);
});
test('websocket LOOPBACK: silent peer is destroyed after close deadline', async t => {
  const f = await fixture(t, () => {}, { closeTimeout: 25 }), raw = await rawPeer(t, f);
  const closed = next(f.peers[0], 'close'), frame = rawFrame(raw);
  f.peers[0].close(1000); assert.equal((await frame).opcode, 8);
  assert.equal((await closed).clean, false);
});
test('websocket LOOPBACK: Node platform native WebSocket interoperates', async t => {
  const f = await fixture(t, c => c.onReceive(value => c.send(value)));
  const c = new WebSocket(f.url); t.after(() => c.close());
  await new Promise((resolve, reject) => { c.onopen = resolve; c.onerror = reject; });
  const message = new Promise((resolve, reject) => { c.onmessage = e => resolve(e.data); c.onerror = reject; });
  c.send('native client'); assert.equal(await message, 'native client');
  const closed = new Promise(resolve => { c.onclose = resolve; }); c.close(1000); assert.equal((await closed).wasClean, true);
});
test('websocket LOOPBACK: Node connector rejects a forged server accept', async t => {
  const server = createServer(), sockets = [];
  server.on('upgrade', (req, socket) => {
    sockets.push(socket); socket.on('error', () => {});
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: forged\r\n\r\n');
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { for (const s of sockets) s.destroy(); await new Promise(resolve => server.close(resolve)); });
  await assert.rejects(connectWebSocket('ws://127.0.0.1:' + server.address().port), /Invalid server handshake/);
});

test('websocket LOOPBACK: coalesced greeting survives async connector wrappers', async t => {
  const server = createServer(), sockets = [];
  server.on('upgrade', (req, socket) => {
    sockets.push(socket); socket.on('error', () => {});
    const response = 'HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + websocketAccept(req.headers['sec-websocket-key']) + '\r\n\r\n';
    // A single TCP write makes the WebSocket frame part of HTTP's upgrade head.
    socket.write(Buffer.concat([Buffer.from(response), encodeFrame(Buffer.from('welcome'), { opcode: 1 })]));
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { for (const s of sockets) s.destroy(); await new Promise(resolve => server.close(resolve)); });
  const wrapped = async () => await connectWebSocket('ws://127.0.0.1:' + server.address().port);
  const c = await wrapped(); t.after(() => c.terminate());
  assert.equal(await next(c, 'message'), 'welcome');
});
test('websocket connection: injected client entropy may never disable masking', () => {
  class Sink extends EventEmitter { destroyed = false; writableLength = 0; write() { assert.fail('No unmasked write'); } }
  const c = new WebSocketConnection(new Sink(), { client: true, entropy: () => null });
  assert.throws(() => c.send('no'), /four-byte mask/);
});
