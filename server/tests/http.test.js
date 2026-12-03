/**
 * Executing wire proofs: real ephemeral IPv4 HTTP, fetch and authenticated RFC6455.
 * A minimal game composes existing entities/SaveGame/ServerHost, not a new authority.
 * @module server/tests/http
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { request } from 'node:http';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openServer } from '../index.js';
import { openHttpServer } from '../http.js';
import { initializeAdmin } from '../admin.js';
import { EventBus } from '../../src/core/events.js';
import { ManualClock } from '../../src/core/clock.js';
import { EntityRegistry } from '../../src/systems/entities.js';
import { SaveGame } from '../../src/systems/savegame.js';
import { WebSocketConnection, jsonTransport, websocketAccept } from '../../src/hosts/transport/websocket.js';

const secret = () => randomBytes(24).toString('base64url');
/** Game-authored entity mapping lives INSIDE the existing population snapshot. */
function composition() {
  let entities;
  const events = new EventBus(), clock = new ManualClock();
  const manifest = () => ({ saveOrder: ['entities'], restoreOrder: ['entities'],
    entries: [{ key: 'entities', snapshot: () => entities.snapshot(),
      restore: (state, context) => EntityRegistry.restore(state, { events: context.events }) }] });
  const savegame = new SaveGame({ events, manifest: manifest() });
  const options = () => ({ events, clock, entities, savegame: new SaveGame({ events, manifest: manifest() }),
    validateWish: (wish, binding) => wish.operation === 'birth' && (!binding || wish.character === binding.character),
    applyWish: () => entities.spawn('visited'),
    snapshotRecords: () => entities.snapshot().records, view: () => true });
  return { savegame, services: {},
    fresh() { entities = new EntityRegistry({ events }); return options(); },
    compose(restored) { entities = restored.entities; return options(); },
    entityForCharacter(character) {
      const found = entities.snapshot().records.find(row => row.kind?.characterId === character.id);
      return found?.identity ?? entities.spawn({ characterId: character.id });
    }
  };
}
/** Bounded observation wait, not production scheduling. */
async function until(predicate) {
  const deadline = Date.now() + 3000;
  while (!predicate()) {
    assert.ok(Date.now() < deadline, 'wire observation timed out');
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}
/** Real Bearer upgrade, reusing the framework parser without changing its client. */
function connect(url, token) {
  return new Promise((resolve, reject) => {
    const key = randomBytes(16).toString('base64');
    const req = request(url.replace('ws:', 'http:'), { headers: { Upgrade: 'websocket', Connection: 'Upgrade',
      'Sec-WebSocket-Version': '13', 'Sec-WebSocket-Key': key, Authorization: 'Bearer ' + token } });
    req.on('error', reject);
    req.on('response', res => { res.resume(); reject(new Error('Upgrade refused ' + res.statusCode)); });
    req.on('upgrade', (res, socket, head) => {
      assert.equal(res.headers['sec-websocket-accept'], websocketAccept(key));
      socket.pause();
      const connection = new WebSocketConnection(socket, { client: true, closeTimeout: 30 });
      const messages = [], transport = jsonTransport(connection);
      transport.onReceive(message => messages.push(message));
      resolve({ connection, messages, send: transport.send });
      setImmediate(() => { if (head.length) connection.feed(head); socket.resume(); });
    });
    req.setTimeout(3000, () => req.destroy(new Error('Upgrade timeout'))); req.end();
  });
}
/** Every fixture owns its database, listener and cleanup, including test failures. */
async function fixture(t, config = {}) {
  const filename = 'wire-' + randomUUID() + '.sqlite';
  let server, wire, currentTime = 10000;
  const terminal = config.terminal ?? { interactive: false };
  const start = async () => {
    server = openServer(filename);
    wire = await openHttpServer(server, { world: composition(), terminal,
      now: () => currentTime, sessionLifetimeMs: 1000, ...config });
  };
  await start();
  t.after(async () => {
    await wire.close();
    for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(fileURLToPath(new URL('../data/' + filename, import.meta.url)) + suffix, { force: true });
  });
  const api = async (path, method = 'GET', data, token) => {
    const response = await fetch('http://127.0.0.1:' + wire.address.port + path, { method,
      headers: { ...(data === undefined ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: data === undefined ? undefined : JSON.stringify(data) });
    return { status: response.status, data: await response.json() };
  };
  const player = async (username = 'player') => {
    const password = secret();
    assert.equal((await api('/register', 'POST', { username, password })).status, 201);
    const login = await api('/login', 'POST', { username, password });
    assert.equal(login.status, 200); return { ...login.data, password, username };
  };
  return { api, player, get s() { return server; }, get wire() { return wire; },
    advance(ms) { currentTime += ms; },
    async restart() { await wire.close(); await start(); },
    ws(token) { return connect('ws://127.0.0.1:' + wire.address.port + '/play', token); }
  };
}

test('wire auth: register login whoami logout and generic credential errors', async t => {
  const f = await fixture(t), p = await f.player();
  assert.equal(p.token.length, 43);
  const identity = await f.api('/session', 'GET', undefined, p.token);
  assert.equal(identity.status, 200); assert.equal(identity.data.kind, 'player');
  assert.equal(identity.data.account.username, 'player');
  assert.equal(JSON.stringify(identity).includes(p.password), false);
  const wrong = await f.api('/login', 'POST', { username: p.username, password: secret() });
  const absent = await f.api('/login', 'POST', { username: 'missing', password: secret() });
  assert.deepEqual(wrong, absent); assert.equal(wrong.status, 401);
  const duplicate = await f.api('/register', 'POST', { username: p.username, password: secret() });
  const invalid = await f.api('/register', 'POST', { username: '!', password: 'short' });
  assert.deepEqual(duplicate, invalid);
  assert.equal((await f.api('/logout', 'POST', undefined, p.token)).status, 200);
  assert.equal((await f.api('/session', 'GET', undefined, p.token)).status, 401);
});

test('wire auth: unknown malformed expired tokens and absolute lifetime', async t => {
  const f = await fixture(t), p = await f.player();
  for (const token of [undefined, 'bad', secret(), randomBytes(32).toString('base64url')])
    assert.equal((await f.api('/session', 'GET', undefined, token)).status, 401);
  f.advance(999); assert.equal((await f.api('/session', 'GET', undefined, p.token)).status, 200);
  f.advance(1); assert.equal((await f.api('/session', 'GET', undefined, p.token)).status, 401);
});

test('wire characters: scoped CRUD cap and canonical uniqueness', async t => {
  const f = await fixture(t), p = await f.player();
  assert.deepEqual((await f.api('/characters', 'GET', undefined, p.token)).data.characters, []);
  const row = await f.api('/characters', 'POST', { name: 'Ash Ember' }, p.token);
  assert.equal(row.status, 201); const id = row.data.character.id;
  assert.equal((await f.api('/characters/' + id, 'GET', undefined, p.token)).data.character.canonicalName, 'ash ember');
  assert.equal((await f.api('/characters', 'POST', { name: 'ash ember' }, p.token)).status, 409);
  for (const name of ['Bee Ember', 'Cee Ember']) assert.equal((await f.api('/characters', 'POST', { name }, p.token)).status, 201);
  assert.equal((await f.api('/characters', 'POST', { name: 'Dee Ember' }, p.token)).status, 409);
  assert.equal((await f.api('/characters', 'GET', undefined, p.token)).data.characters.length, 3);
  assert.equal((await f.api('/characters/' + id, 'DELETE', undefined, p.token)).status, 200);
  assert.equal((await f.api('/characters/' + id, 'GET', undefined, p.token)).status, 404);
});

test('wire isolation: foreign metadata delete bind and forged ownership all refused', async t => {
  const f = await fixture(t), a = await f.player('alpha'), b = await f.player('bravo');
  const row = (await f.api('/characters', 'POST', { name: 'Alpha Hero', accountId: b.account.id }, a.token)).data.character;
  assert.equal(row.accountId, a.account.id);
  assert.deepEqual((await f.api('/characters', 'GET', undefined, b.token)).data.characters, []);
  for (const method of ['GET', 'DELETE']) assert.equal((await f.api('/characters/' + row.id, method, undefined, b.token)).status, 404);
  assert.equal((await f.api('/play/bind', 'POST', { characterId: row.id, accountId: a.account.id }, b.token)).status, 404);
  assert.equal((await f.api('/characters', 'POST', { name: 'alpha hero' }, b.token)).status, 409);
});

test('wire world: real host session shared snapshot mutation save unbind rebind restart', async t => {
  const f = await fixture(t), a = await f.player('alpha'), b = await f.player('bravo');
  const ca = (await f.api('/characters', 'POST', { name: 'Alpha Hero' }, a.token)).data.character;
  const cb = (await f.api('/characters', 'POST', { name: 'Bravo Hero' }, b.token)).data.character;
  const bind = async (id, token) => {
    const r = await f.api('/play/bind', 'POST', { characterId: id }, token); assert.equal(r.status, 200); return r.data.entity;
  };
  const ea = await bind(ca.id, a.token), eb = await bind(cb.id, b.token);
  const wa = await f.ws(a.token), wb = await f.ws(b.token);
  await until(() => wa.messages.length && wb.messages.length);
  assert.equal(f.wire.host.session('online:' + ea).character, ea);
  assert.equal(f.wire.host.session('online:' + eb).character, eb);
  assert.deepEqual(wa.messages[0], wb.messages[0]);
  assert.equal(JSON.stringify(wa.messages[0]).includes(ea), true);
  assert.equal(JSON.stringify(wa.messages[0]).includes(eb), true);
  wa.send({ operation: 'birth', character: ea });
  await until(() => f.wire.host.tick(0) === 1);
  const expected = f.wire.host.snapshot();
  assert.equal(expected.entities.records.length, 3);
  assert.equal((await f.api('/play/save', 'POST', undefined, a.token)).status, 200);
  assert.deepEqual(f.s.ledger.readWorldSave(), expected);
  assert.equal(f.s.characters.load(a.account.id, ca.id), null);
  assert.equal((await f.api('/play/unbind', 'POST', undefined, a.token)).status, 200);
  assert.equal(await bind(ca.id, a.token), ea);
  const again = await f.ws(a.token); await until(() => again.messages.length);
  assert.deepEqual(f.wire.host.snapshot(), expected);
  await f.restart();
  assert.deepEqual(f.wire.host.snapshot(), expected);
  assert.equal((await f.api('/session', 'GET', undefined, a.token)).status, 401);
  const login = await f.api('/login', 'POST', { username: a.username, password: a.password });
  assert.equal(await bind(ca.id, login.data.token), ea);
  const resumed = await f.ws(login.data.token); await until(() => resumed.messages.length);
  assert.equal(JSON.stringify(resumed.messages[0]).includes('visited'), true);
  assert.deepEqual(f.wire.host.snapshot(), expected);
});

test('wire binding: duplicate refusal unauthorized upgrade and new login after logout', async t => {
  const f = await fixture(t), p = await f.player();
  const id = (await f.api('/characters', 'POST', { name: 'One Hero' }, p.token)).data.character.id;
  assert.equal((await f.api('/play/save', 'POST', undefined, p.token)).status, 409);
  await assert.rejects(f.ws(p.token), /403/);
  const second = (await f.api('/login', 'POST', { username: p.username, password: p.password })).data;
  const data = { characterId: id };
  assert.equal((await f.api('/play/bind', 'POST', data, p.token)).status, 200);
  const ws = await f.ws(p.token); await until(() => ws.messages.length);
  assert.equal((await f.api('/play/bind', 'POST', data, second.token)).status, 409);
  assert.equal((await f.api('/characters/' + id, 'DELETE', undefined, p.token)).status, 409);
  await assert.rejects(f.ws(p.token), /403/);
  assert.equal((await f.api('/logout', 'POST', undefined, p.token)).status, 200);
  assert.equal((await f.api('/play/bind', 'POST', data, second.token)).status, 200);
  const next = await f.ws(second.token); await until(() => next.messages.length);
});

test('wire shutdown: accepted work drains and world persists without explicit save', async t => {
  const f = await fixture(t);
  f.wire.host.submit({ operation: 'birth' });
  await f.restart();
  assert.equal(f.wire.host.snapshot().entities.records[0].kind, 'visited');
});

test('wire admin: interactive first bootstrap separate credentials sessions no characters', async t => {
  const adminPassword = secret(); let prompts = 0;
  const f = await fixture(t, { terminal: { interactive: true, async credentials() {
    prompts++; return { username: 'operator', password: adminPassword };
  } } });
  assert.equal(prompts, 1); assert.equal(f.wire.adminAvailable, true);
  const player = await f.player('operator');
  assert.equal((await f.api('/admin/login', 'POST', { username: 'operator', password: player.password })).status, 401);
  const login = await f.api('/admin/login', 'POST', { username: 'operator', password: adminPassword });
  assert.equal(login.status, 200); assert.equal(login.data.kind, 'admin');
  assert.notEqual(login.data.account.id, player.account.id);
  const token = login.data.token;
  assert.equal((await f.api('/admin/session', 'GET', undefined, token)).data.kind, 'admin');
  for (const path of ['/session', '/characters', '/play/save']) assert.equal((await f.api(path, path === '/play/save' ? 'POST' : 'GET', undefined, token)).status, 403);
  assert.equal((await f.api('/admin/session', 'GET', undefined, player.token)).status, 403);
  assert.equal((await f.api('/admin/register', 'POST', { username: 'another', password: secret() }, token)).status, 404);
  const { singleton, ...row } = f.s.ledger.findAdmin('operator');
  assert.equal(singleton, 1);
  assert.throws(() => f.s.ledger.createFirstAdmin({ ...row, id: randomUUID(), username: 'second' }), /UNIQUE/);
  assert.deepEqual(f.s.characters.list(row.id), []);
  assert.throws(() => f.s.characters.create(row.id, 'Admin Hero'), /Account not found/);
  assert.equal((await f.api('/admin/logout', 'POST', undefined, token)).status, 200);
  assert.equal((await f.api('/admin/session', 'GET', undefined, token)).status, 401);
  await f.restart(); assert.equal(prompts, 1);
  assert.equal((await f.api('/admin/login', 'POST', { username: 'operator', password: adminPassword })).status, 200);
});

test('wire admin: noninteractive first launch closes admin face but not player registration', async t => {
  const f = await fixture(t);
  assert.equal(f.wire.adminAvailable, false);
  assert.match(f.wire.adminUnavailableReason, /interactive/);
  assert.equal(f.s.ledger.hasAdmin(), false);
  assert.equal((await f.api('/admin/login', 'POST', { username: 'operator', password: secret() })).status, 503);
  await f.player();
});

test('wire input: JSON bounds and error hygiene over real loopback', async t => {
  const f = await fixture(t);
  for (const [body, content, status] of [['{', 'application/json', 400], ['[]', 'application/json', 400], ['{}', 'text/plain', 415], [JSON.stringify({ x: 'x'.repeat(17000) }), 'application/json', 413]]) {
    const response = await fetch('http://127.0.0.1:' + f.wire.address.port + '/login', { method: 'POST', headers: { 'Content-Type': content }, body });
    assert.equal(response.status, status);
    assert.equal((await response.text()).includes('credential_hash'), false);
  }
});

/** Hold a real request after its headers/partial body reached the listener. */
async function streaming(f, path, token) {
  let req;
  const received = new Promise(resolve => f.wire.listener.once('request', resolve));
  const result = new Promise((resolve, reject) => {
    req = request('http://127.0.0.1:' + f.wire.address.port + path, { method: 'POST', headers: {
      'Content-Type': 'application/json', Authorization: 'Bearer ' + token
    } }, res => {
      const parts = []; res.on('data', part => parts.push(part));
      res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(Buffer.concat(parts)) }));
    });
    req.on('error', reject); req.write('{');
  });
  await received;
  return { finish(data) { req.end(JSON.stringify(data).slice(1)); return result; } };
}

test('wire revocation: streaming bodies cannot extend revoked or expired credentials', async t => {
  const f = await fixture(t), p = await f.player();
  const id = (await f.api('/characters', 'POST', { name: 'Existing Hero' }, p.token)).data.character.id;
  for (const reason of ['logout', 'expiry']) {
    const login = (await f.api('/login', 'POST', { username: p.username, password: p.password })).data;
    const create = await streaming(f, '/characters', login.token);
    const bind = await streaming(f, '/play/bind', login.token);
    if (reason === 'logout') assert.equal((await f.api('/logout', 'POST', undefined, login.token)).status, 200);
    else f.advance(1000);
    assert.equal((await create.finish({ name: 'Stale Hero' })).status, 401);
    assert.equal((await bind.finish({ characterId: id })).status, 401);
    assert.equal(f.s.characters.list(p.account.id).length, 1);
  }
});

test('wire expiry: open socket closes and a fresh credential can bind the same entity', async t => {
  const f = await fixture(t), p = await f.player();
  const id = (await f.api('/characters', 'POST', { name: 'Returning Hero' }, p.token)).data.character.id;
  const first = await f.api('/play/bind', 'POST', { characterId: id }, p.token);
  const old = await f.ws(p.token); await until(() => old.messages.length);
  f.advance(1000);
  assert.equal((await f.api('/session', 'GET', undefined, p.token)).status, 401);
  await until(() => !f.wire.host.session('online:' + first.data.entity).connected);
  const login = (await f.api('/login', 'POST', { username: p.username, password: p.password })).data;
  const next = await f.api('/play/bind', 'POST', { characterId: id }, login.token);
  assert.equal(next.status, 200); assert.equal(next.data.entity, first.data.entity);
  const socket = await f.ws(login.token); await until(() => socket.messages.length);
});

test('wire capacity: bounded credentials reclaim capacity on logout', async t => {
  const f = await fixture(t, { maxSessions: 1 }), p = await f.player();
  const credentials = { username: p.username, password: p.password };
  assert.equal((await f.api('/login', 'POST', credentials)).status, 503);
  await f.api('/logout', 'POST', undefined, p.token);
  assert.equal((await f.api('/login', 'POST', credentials)).status, 200);
});

test('wire startup: failed listener startup stops composition and closes its database', async t => {
  const f = await fixture(t), filename = 'wire-failure-' + randomUUID() + '.sqlite';
  const server = openServer(filename);
  t.after(() => {
    server.close();
    for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(fileURLToPath(new URL('../data/' + filename, import.meta.url)) + suffix, { force: true });
  });
  await assert.rejects(openHttpServer(server, { world: composition(), port: f.wire.address.port,
    terminal: { interactive: false } }), { code: 'EADDRINUSE' });
  assert.throws(() => server.ledger.hasAdmin(), /closed/);
});

test('wire hygiene: untrusted error status and text never become a public response', async t => {
  const world = composition(), privateDetail = secret();
  world.entityForCharacter = () => { throw Object.assign(new Error(privateDetail), { status: 400 }); };
  const f = await fixture(t, { world }), p = await f.player();
  const id = (await f.api('/characters', 'POST', { name: 'Private Hero' }, p.token)).data.character.id;
  assert.deepEqual(await f.api('/play/bind', 'POST', { characterId: id }, p.token), { status: 500, data: { error: 'Request failed' } });
});
