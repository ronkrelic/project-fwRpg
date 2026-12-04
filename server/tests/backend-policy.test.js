/**
 * Backend ruling proofs: real public SQL -> production loader -> service AND
 * SQLite trigger. Temporary local admin uses real scrypt, ledger and HTTP.
 * Test-only canon variations never edit authored SQL or its serving mirror.
 * @module server/tests/backend-policy
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { openServer } from '../index.js';
import { loadCanon } from '../../src/storage/canon.js';
import { characterCap, publicCanon } from '../character-policy.js';
import { initializeAdmin } from '../admin.js';
import { devAdminEnabled, seedTemporaryAdmin } from '../dev-admin.js';
import { openHttpServer } from '../http.js';
import { EventBus } from '../../src/core/events.js';
import { ManualClock } from '../../src/core/clock.js';
import { EntityRegistry } from '../../src/systems/entities.js';
import { SaveGame } from '../../src/systems/savegame.js';
const quiet = { interactive: false };
const dev = Object.freeze({ NODE_ENV: 'development', RPG_DEV_ADMIN: '1' });
const schema = readFileSync(new URL('../../canon/schema.sql', import.meta.url), 'utf8');
/** Exercise the real SQL loader, not a fake cap object or duplicated default. */
async function policy(t, value, missing = false) {
  const canon = await loadCanon([{ name: 'schema.sql', sql: schema + (missing
    ? "\nDELETE FROM canon_definition WHERE kind='character-slots' AND id='default';"
    : "\nUPDATE canon_definition SET data='" + JSON.stringify({ default: value }) + "' WHERE kind='character-slots' AND id='default';") }]);
  t.after(() => canon.close()); return canon;
}
/** Every fixture owns its database; reopen migrates existing data without resets. */
function fixture(t, canon) {
  const filename = 'backend-' + randomUUID() + '.sqlite';
  const path = new URL('../data/' + filename, import.meta.url);
  let server = openServer(filename, { canon });
  t.after(() => { server.close(); for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(new URL(path.href + suffix), { force: true }); });
  return { filename, path, get s() { return server; }, reopen(next = canon) { server.close(); server = openServer(filename, { canon: next }); return server; } };
}
const player = async f => (await f.s.accounts.register('player', 'long-enough-password')).id;
const rawCharacter = name => ({ id: randomUUID(), display_name: name, canonical_name: name.toLowerCase(), created_at: 'test' });

test('server canon cap: production reads the shared public character-slots row', () => {
  assert.equal(characterCap(), publicCanon.get('character-slots', 'default').default);
});
test('server canon cap: SQL value 1 governs account creation and direct ledger inserts', async t => {
  const f = fixture(t, await policy(t, 1)), id = await player(f);
  f.s.characters.create(id, 'First');
  assert.throws(() => f.s.characters.create(id, 'Second'), /limit is 1 per account/);
  assert.throws(() => f.s.ledger.createCharacter(id, rawCharacter('Second')), /limit is 1 per account/);
  assert.equal(f.s.characters.list(id).length, 1);
});
test('server canon cap: SQL value 4 permits four across connections and refuses a fifth', async t => {
  const canon = await policy(t, 4), f = fixture(t, canon), id = await player(f);
  const other = openServer(f.filename, { canon }); t.after(() => other.close());
  for (const [index, name] of ['First', 'Second', 'Third', 'Fourth'].entries()) (index % 2 ? other : f.s).characters.create(id, name);
  assert.throws(() => other.characters.create(id, 'Fifth'), /limit is 4 per account/);
  assert.throws(() => f.s.ledger.createCharacter(id, rawCharacter('Fifth')), /limit is 4 per account/);
  assert.equal(f.s.characters.list(id).length, 4);
});
test('server canon cap: missing policy fails closed at both insert boundaries', async t => {
  const f = fixture(t, await policy(t, null, true)), id = await player(f);
  assert.throws(() => f.s.characters.create(id, 'First'), /Missing canon content/);
  assert.throws(() => f.s.ledger.createCharacter(id, rawCharacter('First')));
  assert.deepEqual(f.s.characters.list(id), []);
});
test('server canon cap: zero and malformed SQL data never invent a fallback', async t => {
  for (const value of [0, -1, 1.5, '4', null, {}, Number.MAX_SAFE_INTEGER + 1]) {
    const f = fixture(t, await policy(t, value)), id = await player(f);
    assert.throws(() => f.s.characters.create(id, 'First'), /Canon character limit is unavailable/);
    assert.throws(() => f.s.ledger.createCharacter(id, rawCharacter('First')));
    assert.deepEqual(f.s.characters.list(id), []);
  }
});
test('server canon cap: reduction retains identities and opaque saves while refusing new births', async t => {
  const four = await policy(t, 4), one = await policy(t, 1), f = fixture(t, four), id = await player(f);
  const rows = ['First', 'Second', 'Third', 'Fourth'].map(name => f.s.characters.create(id, name));
  f.s.ledger.writeCharacterSave(id, rows[0].id, { test: { opaque: true } });
  f.reopen(one);
  assert.deepEqual(f.s.characters.list(id), rows.slice().sort((a,b) => a.id.localeCompare(b.id)));
  assert.deepEqual(f.s.characters.load(id, rows[0].id), { test: { opaque: true } });
  assert.throws(() => f.s.characters.create(id, 'Fifth'), /limit is 1 per account/);
  for (const row of rows.slice(1)) f.s.characters.delete(id, row.id);
  assert.throws(() => f.s.characters.create(id, 'Fifth'), /limit is 1 per account/);
  f.s.characters.delete(id, rows[0].id); assert.ok(f.s.characters.create(id, 'Fifth'));
});
test('server canon cap: reopening migrates the legacy literal trigger without losing rows', async t => {
  const f = fixture(t, await policy(t, 4)), id = await player(f);
  f.s.characters.create(id, 'First');
  const db = new DatabaseSync(f.path);
  try { db.exec("DROP TRIGGER characters_cap; CREATE TRIGGER characters_cap BEFORE INSERT ON characters WHEN (SELECT count(*) FROM characters WHERE account_id=NEW.account_id)>=3 BEGIN SELECT RAISE(ABORT,'legacy cap'); END;"); }
  finally { db.close(); }
  f.reopen();
  for (const name of ['Second', 'Third', 'Fourth']) f.s.characters.create(id, name);
  assert.equal(f.s.characters.list(id).length, 4);
});
test('temporary admin: explicit double guard refuses unset production and partial opt-ins', async t => {
  const f = fixture(t);
  for (const env of [{}, { NODE_ENV: 'development' }, { NODE_ENV: 'production', RPG_DEV_ADMIN: '1' }, { RPG_DEV_ADMIN: '1' }, { NODE_ENV: 'test', RPG_DEV_ADMIN: 'true' }]) {
    await assert.rejects(seedTemporaryAdmin(f.s.ledger, env), /Temporary admin/);
    assert.equal(f.s.ledger.hasAdmin(), false);
  }
  assert.equal(devAdminEnabled({}), false);
});
test('temporary admin: development and test startup seed a usable founder exactly once', async t => {
  for (const NODE_ENV of ['development', 'test']) {
    const f = fixture(t), env = { ...dev, NODE_ENV };
    const admins = await initializeAdmin(f.s.ledger, quiet, { env });
    const account = await admins.authenticate('tAdmin', 'admin');
    assert.equal(account.username, 'tadmin'); assert.equal(account.isFounder, true);
    assert.deepEqual(Object.keys(account).sort(), ['createdAt', 'id', 'isFounder', 'username']);
    assert.equal(await seedTemporaryAdmin(f.s.ledger, env), 'skipped-existing-admin');
    f.reopen();
    const reopened = await initializeAdmin(f.s.ledger, quiet, { env });
    assert.equal((await reopened.authenticate('tAdmin', 'admin')).id, account.id);
    assert.equal(f.s.ledger.listAccounts().admins.length, 1);
    assert.equal(f.s.ledger.listAccounts().players.length, 0);
  }
});
test('temporary admin: existing founder including tAdmin is neither replaced nor hijacked', async t => {
  for (const username of ['operator', 'tAdmin']) {
    const f = fixture(t), original = await initializeAdmin(f.s.ledger, { interactive: true, async credentials() { return { username, password: 'original-long-password' }; } }, { env: {} });
    const before = await original.authenticate(username, 'original-long-password');
    assert.equal(await seedTemporaryAdmin(f.s.ledger, dev), 'skipped-existing-admin');
    const admins = await initializeAdmin(f.s.ledger, quiet, { env: dev });
    assert.equal((await admins.authenticate(username, 'original-long-password')).id, before.id);
    await assert.rejects(admins.authenticate('tAdmin', 'admin'), /Invalid username or password/);
    assert.equal(f.s.ledger.listAccounts().admins.length, 1);
  }
});
test('temporary admin: disabling guard denies persisted weak credential and keeps normal password rules', async t => {
  const f = fixture(t), admins = await initializeAdmin(f.s.ledger, quiet, { env: dev });
  const founder = await admins.authenticate('tAdmin', 'admin');
  await assert.rejects(f.s.accounts.register('player', 'admin'), /Password must be/);
  await assert.rejects(admins.register('ordinary', 'admin', founder.id, () => {}), /Password must be/);
  const disabled = await initializeAdmin(f.s.ledger, quiet, { env: {} });
  await assert.rejects(disabled.authenticate('tAdmin', 'admin'), /Invalid username or password/);
  assert.equal(disabled.getById(founder.id).isFounder, true);
  assert.equal(f.s.ledger.listAccounts().admins.length, 1);
});
test('temporary admin: production flag aborts initialization even with an existing founder', async t => {
  const f = fixture(t); await seedTemporaryAdmin(f.s.ledger, dev);
  await assert.rejects(initializeAdmin(f.s.ledger, quiet, { env: { NODE_ENV: 'production', RPG_DEV_ADMIN: '1' } }), /explicit development or test mode/);
  assert.equal(f.s.ledger.listAccounts().admins.length, 1);
});
test('temporary admin: concurrent seed attempts preserve one immutable founder', async t => {
  const f = fixture(t), other = openServer(f.filename); t.after(() => other.close());
  const results = await Promise.all([seedTemporaryAdmin(f.s.ledger, dev), seedTemporaryAdmin(other.ledger, dev)]);
  assert.deepEqual(results.sort(), ['seeded', 'skipped-existing-admin']);
  assert.equal(f.s.ledger.listAccounts().admins.length, 1);
});

/** Minimal real world composition, identical host contract to the existing wire proofs. */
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

test('temporary admin: guarded HTTP startup logs in through the unchanged admin wire', async t => {
  const prior = { NODE_ENV: process.env.NODE_ENV, RPG_DEV_ADMIN: process.env.RPG_DEV_ADMIN };
  process.env.NODE_ENV = 'development'; process.env.RPG_DEV_ADMIN = '1';
  const f = fixture(t); let wire;
  try {
    wire = await openHttpServer(f.s, { world: composition(), terminal: quiet });
    assert.equal(wire.adminAvailable, true);
    const base = 'http://127.0.0.1:' + wire.address.port;
    const login = await fetch(base + '/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'tAdmin', password: 'admin' }) });
    assert.equal(login.status, 200); const session = await login.json();
    const identity = await fetch(base + '/admin/session', { headers: { Authorization: 'Bearer ' + session.token } });
    assert.equal(identity.status, 200); const data = await identity.json();
    assert.equal(data.account.username, 'tadmin'); assert.equal(data.account.isFounder, true);
    const playerLogin = await fetch(base + '/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'tAdmin', password: 'admin' }) });
    assert.equal(playerLogin.status, 401);
  } finally {
    if (wire) await wire.close();
    for (const key of Object.keys(prior)) { if (prior[key] === undefined) delete process.env[key]; else process.env[key] = prior[key]; }
  }
});
