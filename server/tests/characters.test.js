/**
 * Executing character/opaque-save contracts against real file-backed SQLite.
 * Test-only SQL verifies physical cascade cleanup, never production SQL access.
 * @module server/tests/characters
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { rmSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { openServer } from '../index.js';
import { characterName } from '../characters.js';
import { SaveGame, DEFAULT_MANIFEST } from '../../src/systems/savegame.js';
import { EventBus } from '../../src/core/events.js';
import { characterWorld } from '../../tests/fixtures/character-world.js';

/** Isolated database, two real accounts, and close/reopen with deterministic cleanup. */
async function fixture(t) {
  const filename = 'characters-' + randomUUID() + '.sqlite';
  const path = new URL('../data/' + filename, import.meta.url);
  let server = openServer(filename);
  t.after(() => { server.close(); for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(fileURLToPath(path) + suffix, { force: true }); });
  const password = () => randomBytes(24).toString('base64url');
  const a = await server.accounts.register('Owner', password());
  const b = await server.accounts.register('Other', password());
  return { a: a.id, b: b.id, path, filename, get s() { return server; }, reopen() { server.close(); server = openServer(filename); return server; } };
}
/** SaveGame's real coordinator with opaque probes under every default authority key. */
function opaqueGame() {
  const state = Object.fromEntries(DEFAULT_MANIFEST.entries.map(({ key }, i) => [key,
    { cargo: [null, false, 0, '', [i, 'é☃']], arbitrary: { level: 'not a stat', sql: "'); DROP TABLE accounts; --" } }]));
  const manifest = { ...DEFAULT_MANIFEST, entries: DEFAULT_MANIFEST.entries.map(({ key }) => ({ key,
    snapshot: () => state[key], restore: value => structuredClone(value) })) };
  return { state, game: new SaveGame({ manifest, events: new EventBus() }) };
}
/** Test-only physical row count proves cleanup, not just an inaccessible orphan. */
function saveCount(f, id) {
  const db = new DatabaseSync(fileURLToPath(f.path), { readOnly: true });
  try { return db.prepare('SELECT count(*) AS n FROM character_saves WHERE character_id=?').get(id).n; }
  finally { db.close(); }
}

test('characters lifecycle: create, list, get and idempotent delete', async t => {
  const f = await fixture(t), c = f.s.characters;
  assert.deepEqual(c.list(f.a), []);
  const row = c.create(f.a, 'Ash Ember');
  assert.equal(row.accountId, f.a); assert.equal(row.displayName, 'Ash Ember');
  assert.equal(row.canonicalName, 'ash ember'); assert.ok(Object.isFrozen(row));
  assert.deepEqual(c.list(f.a), [row]); assert.deepEqual(c.getById(f.a, row.id), row);
  assert.equal(c.load(f.a, row.id), null);
  assert.equal(c.delete(f.a, row.id), true); assert.equal(c.delete(f.a, row.id), false);
  assert.equal(c.getById(f.a, row.id), null); assert.deepEqual(c.list(f.a), []);
});
test('characters names: display normalization and canonical namespace', () => {
  assert.deepEqual(characterName("  Ash   O'Ember-Sun  "), { display: "Ash O'Ember-Sun", canonical: "ash o'ember-sun" });
  for (const name of ['', 'A', 'a'.repeat(33), '12Name', 'A_B', 'Ash\tEmber', 'Émber', '-Ash', 'Ash--Sun', null]) assert.throws(() => characterName(name), TypeError);
  assert.equal(characterName('a'.repeat(32)).display.length, 32);
});
test('characters names: globally unique across accounts but separate from usernames', async t => {
  const f = await fixture(t), c = f.s.characters;
  c.create(f.a, 'Owner'); // The account username is deliberately the same text.
  assert.throws(() => c.create(f.b, '  OWNER  '), /already registered/);
  assert.throws(() => c.create(f.a, 'owner'), /already registered/);
  assert.deepEqual(c.list(f.b), []);
});
test('characters cap: fourth refused clearly and deleting frees a slot', async t => {
  const f = await fixture(t), c = f.s.characters;
  const first = c.create(f.a, 'First'); c.create(f.a, 'Second'); c.create(f.a, 'Third');
  assert.throws(() => c.create(f.a, 'Fourth'), /limit is 3 per account/);
  assert.equal(c.list(f.a).length, 3); assert.ok(c.create(f.b, 'Fourth'));
  c.delete(f.a, first.id); assert.ok(c.create(f.a, 'Fifth')); assert.equal(c.list(f.a).length, 3);
});
test('characters SQL: cap and global uniqueness hold across separate connections', async t => {
  const f = await fixture(t), second = openServer(f.filename);
  t.after(() => second.close());
  f.s.characters.create(f.a, 'First'); second.characters.create(f.a, 'Second'); f.s.characters.create(f.a, 'Third');
  assert.throws(() => second.ledger.createCharacter(f.a, { id: randomUUID(), display_name: 'Fourth', canonical_name: 'fourth', created_at: 'test' }), /limit is 3/);
  assert.throws(() => second.characters.create(f.b, 'FIRST'), /already registered/);
});
test('characters ownership: missing account cannot create an orphan', async t => {
  const f = await fixture(t);
  assert.throws(() => f.s.characters.create('missing', 'Orphan'), /Account not found/);
  assert.deepEqual(f.s.characters.list('missing'), []);
});
test('characters isolation: foreign IDs cannot read, delete, save or restore', async t => {
  const f = await fixture(t), c = f.s.characters, row = c.create(f.a, 'Hidden');
  const { game } = opaqueGame(); c.save(f.a, row.id, game);
  let invoked = false;
  const trap = { save() { invoked = true; throw Error('must not run'); }, restore() { invoked = true; throw Error('must not run'); } };
  for (const id of [row.id, 'missing']) {
    assert.equal(c.getById(f.b, id), null); assert.equal(c.load(f.b, id), null);
    assert.equal(c.delete(f.b, id), false); assert.equal(c.save(f.b, id, trap), false);
    assert.equal(c.restore(f.b, id, trap), null);
    assert.equal(f.s.ledger.writeCharacterSave(f.b, id, {}), false);
  }
  assert.equal(invoked, false); assert.deepEqual(c.list(f.b), []);
  assert.deepEqual(c.load(f.a, row.id), game.save()); assert.ok(c.getById(f.a, row.id));
});
test('characters isolation: scoped adapter has no generic character shadow records', async t => {
  const f = await fixture(t);
  for (const kind of ['character', 'character_save']) {
    for (const method of ['create', 'get', 'update', 'delete']) assert.throws(() => f.s.ledger[method](kind, 'probe', {}), /scoped character/);
  }
});
test('character ledger: all 25 opaque authority snapshots survive close and reopen faithfully', async t => {
  const f = await fixture(t), row = f.s.characters.create(f.a, 'Persistent'), { game } = opaqueGame();
  const before = game.save();
  assert.equal(f.s.characters.save(f.a, row.id, game), true);
  const s = f.reopen(), after = s.characters.load(f.a, row.id);
  assert.deepEqual(after, before); assert.equal(Object.keys(after).length, 25);
  assert.deepEqual(s.characters.restore(f.a, row.id, game), before);
  assert.deepEqual(s.characters.getById(f.a, row.id), row);
});
test('character ledger: save and load detach every nested record', async t => {
  const f = await fixture(t), row = f.s.characters.create(f.a, 'Detached'), { state, game } = opaqueGame();
  f.s.characters.save(f.a, row.id, game); const before = f.s.characters.load(f.a, row.id);
  state.items.cargo.push('live change'); const read = f.s.characters.load(f.a, row.id); read.stats.cargo.push('reader change');
  assert.deepEqual(f.s.characters.load(f.a, row.id), before);
});
test('character ledger: real 25-authority SaveGame restores fresh composed systems', async t => {
  const f = await fixture(t), row = f.s.characters.create(f.a, 'Composed');
  const world = characterWorld(); world.items.add('potion', 2); world.items.setCurrency('gold', 73);
  const before = world.coordinator.save(); assert.equal(Object.keys(before).length, 25);
  f.s.characters.save(f.a, row.id, world.coordinator); f.reopen();
  assert.deepEqual(f.s.characters.load(f.a, row.id), before);
  const fresh = characterWorld();
  const restored = f.s.characters.restore(f.a, row.id, fresh.coordinator, fresh.services);
  assert.notEqual(restored.items, world.items); assert.notEqual(restored.stats, fresh.stats);
  const coordinator = new SaveGame({ manifest: fresh.authored.entries.length === 25
    ? { ...fresh.authored, entries: fresh.authored.entries.map(e => ({ key: e.key, system: restored[e.key] })) } : null, events: fresh.events });
  assert.deepEqual(coordinator.save(), before);
});
test('character ledger: failed snapshot leaves the previous whole save intact', async t => {
  const f = await fixture(t), row = f.s.characters.create(f.a, 'Atomic'), { game } = opaqueGame();
  const before = game.save(); f.s.characters.save(f.a, row.id, game);
  assert.throws(() => f.s.characters.save(f.a, row.id, { save() { throw Error('snapshot failed'); } }), /snapshot failed/);
  assert.deepEqual(f.s.characters.load(f.a, row.id), before);
});
test('character ledger: lossy JSON is rejected instead of silently transformed', async t => {
  const f = await fixture(t), row = f.s.characters.create(f.a, 'Lossless');
  for (const value of [{ x: undefined }, { x: NaN }, { x: -0 }, { x: new Date() }, { x: 1n }]) {
    assert.throws(() => f.s.ledger.writeCharacterSave(f.a, row.id, value));
    assert.equal(f.s.characters.load(f.a, row.id), null);
  }
});
test('character ledger: complete replacement never merges authority innards', async t => {
  const f = await fixture(t), row = f.s.characters.create(f.a, 'Replace'), { game, state } = opaqueGame();
  f.s.characters.save(f.a, row.id, game); delete state.stats.arbitrary;
  f.s.characters.save(f.a, row.id, game); assert.deepEqual(f.s.characters.load(f.a, row.id), game.save());
  assert.equal(saveCount(f, row.id), 1);
});
test('character deletion: SQL cascade physically removes the ledger and releases name', async t => {
  const f = await fixture(t), row = f.s.characters.create(f.a, 'Gone'), { game } = opaqueGame();
  f.s.characters.save(f.a, row.id, game); assert.equal(saveCount(f, row.id), 1);
  assert.equal(f.s.characters.delete(f.a, row.id), true); assert.equal(saveCount(f, row.id), 0);
  f.reopen(); assert.equal(f.s.characters.load(f.a, row.id), null);
  assert.ok(f.s.characters.create(f.b, 'GONE'));
});
test('account deletion: cascades characters and saves without touching another account', async t => {
  const f = await fixture(t), first = f.s.characters.create(f.a, 'First'), second = f.s.characters.create(f.b, 'Second'), { game } = opaqueGame();
  f.s.characters.save(f.a, first.id, game); f.s.characters.save(f.b, second.id, game);
  f.s.accounts.delete(f.a); assert.equal(saveCount(f, first.id), 0); assert.equal(saveCount(f, second.id), 1);
  f.reopen(); assert.deepEqual(f.s.characters.list(f.a), []); assert.ok(f.s.characters.getById(f.b, second.id));
  assert.deepEqual(f.s.characters.load(f.b, second.id), game.save());
});
test('character ledger: reserved canon writes are refused on every mutation face', async t => {
  const f = await fixture(t);
  for (const kind of ['canon', 'canon_items', 'canon/items', 'canon.items', 'canon-items']) {
    for (const method of ['create', 'update', 'delete']) assert.throws(() => f.s.ledger[method](kind, 'probe', {}), /read-only/);
  }
});
test('character ledger: rollback restores identity and opaque ledger together', async t => {
  const f = await fixture(t), row = f.s.characters.create(f.a, 'Rollback'), { game } = opaqueGame();
  f.s.characters.save(f.a, row.id, game);
  assert.throws(() => f.s.ledger.transaction(tx => { tx.deleteCharacter(f.a, row.id); throw Error('rollback'); }), /rollback/);
  assert.ok(f.s.characters.getById(f.a, row.id)); assert.deepEqual(f.s.characters.load(f.a, row.id), game.save());
});
test('character census: UI replaces hotbar, still 35 systems and 25 default saved authorities, storage owns none', () => {
  assert.equal(readdirSync(new URL('../../src/systems/', import.meta.url)).filter(n => n.endsWith('.js')).length, 35);
  assert.equal(DEFAULT_MANIFEST.entries.length, 25); assert.equal(new Set(DEFAULT_MANIFEST.entries.map(e => e.key)).size, 25);
  for (const file of ['index.js', 'characters.js', 'sqlite-ledger.js']) {
    const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /from ['"].*src\//);
    assert.doesNotMatch(source, /json_extract|json_set|json_each/i);
  }
});
