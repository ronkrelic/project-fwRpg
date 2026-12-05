/**
 * Private server lifecycle, persistence and capability-fence execution proofs.
 * Credentials are generated per test and never printed, persisted in plaintext,
 * or included in assertion operands. Runtime DB fixtures are always removed.
 * @module server/tests/accounts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, rmSync, symlinkSync, linkSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { openPrivateLedger } from '../sqlite-ledger.js';
import { assertLedger } from '../ledger.js';
import { createAccounts } from '../accounts.js';
import { openServer } from '../index.js';
import { DatabaseSync } from 'node:sqlite';
import { initializeAdmin } from '../admin.js';
import { canon } from '../../src/storage/default-canon.js';

const secret = () => randomBytes(24).toString('base64url');
/** Isolate real file-backed databases; close before deleting SQLite runtime files. */
function fixture(t) {
  const filename = 'test-' + randomUUID() + '.sqlite';
  const path = new URL('../data/' + filename, import.meta.url);
  let ledger = openPrivateLedger(filename);
  t.after(() => { ledger.close(); for (const suffix of ['', '-wal', '-shm', '-journal']) rmSync(fileURLToPath(path) + suffix, { force: true }); });
  return { filename, path, get ledger() { return ledger; }, reopen() { ledger.close(); ledger = openPrivateLedger(filename); return ledger; } };
}

test('server accounts: register and lookup expose only stable public identity', async t => {
  const f = fixture(t), accounts = createAccounts(f.ledger), password = secret();
  const row = await accounts.register('Relic_One', password);
  assert.match(row.id, /^[0-9a-f-]{36}$/);
  assert.equal(row.username, 'relic_one');
  assert.ok(Number.isFinite(Date.parse(row.createdAt)));
  assert.deepEqual(Object.keys(row).sort(), ['createdAt', 'id', 'username']);
  assert.deepEqual(accounts.getById(row.id), row);
  assert.deepEqual(accounts.getByUsername('RELIC_ONE'), row);
  assert.equal(accounts.getById('missing'), null);
  assert.equal(accounts.getByUsername('absent'), null);
});
test('server accounts: duplicate username including case variants is refused', async t => {
  const f = fixture(t), a = createAccounts(f.ledger);
  await a.register('Duplicate', secret());
  await assert.rejects(a.register('DUPLICATE', secret()), { message: 'Username already registered' });
});
test('server accounts: concurrent duplicate registrations have one winner', async t => {
  const f = fixture(t), a = createAccounts(f.ledger);
  const results = await Promise.allSettled([a.register('Racing', secret()), a.register('racing', secret())]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  assert.equal(results.filter(r => r.status === 'rejected').length, 1);
});
test('server accounts: authenticate succeeds with normalized username', async t => {
  const f = fixture(t), a = createAccounts(f.ledger), password = secret();
  const row = await a.register('Login', password);
  assert.deepEqual(await a.authenticate('LOGIN', password), row);
});
test('server accounts: wrong password, unknown user and invalid inputs fail identically', async t => {
  const f = fixture(t), a = createAccounts(f.ledger);
  await a.register('Known', secret());
  for (const [name, password] of [['Known', secret()], ['Unknown', secret()], [null, null], ['bad name', '']]) {
    await assert.rejects(a.authenticate(name, password), { message: 'Invalid username or password' });
  }
});
test('server accounts: rejects invalid usernames and bounded credential lengths', async t => {
  const f = fixture(t), a = createAccounts(f.ledger);
  for (const name of ['', 'ab', 'a b', 'ééé', 'a'.repeat(33), null]) await assert.rejects(a.register(name, secret()), TypeError);
  for (const password of ['', null, 'x'.repeat(1025)]) await assert.rejects(a.register('Valid', password), TypeError);
});
test('server accounts: persistent account authenticates after close and reopen', async t => {
  const f = fixture(t), password = secret();
  const row = await createAccounts(f.ledger).register('Persistent', password);
  const reopened = createAccounts(f.reopen());
  assert.deepEqual(reopened.getById(row.id), row);
  assert.deepEqual(await reopened.authenticate('persistent', password), row);
});
test('server accounts: delete is durable and removed credentials cannot authenticate', async t => {
  const f = fixture(t), a = createAccounts(f.ledger), password = secret();
  const row = await a.register('Deleted', password);
  assert.equal(a.delete(row.id), true); assert.equal(a.delete(row.id), false);
  const reopened = createAccounts(f.reopen());
  assert.equal(reopened.getById(row.id), null);
  await assert.rejects(reopened.authenticate('Deleted', password), { message: 'Invalid username or password' });
});
test('server accounts: salted scrypt encodings and no plaintext in records or DB file', async t => {
  const f = fixture(t), a = createAccounts(f.ledger), password = secret();
  const first = await a.register('First', password), second = await a.register('Second', password);
  const x = f.ledger.get('account', first.id), y = f.ledger.get('account', second.id);
  assert.match(x.credential_salt, /^[0-9a-f]{32}$/);
  assert.match(x.credential_hash, /^[0-9a-f]{128}$/);
  assert.notEqual(x.credential_salt, y.credential_salt);
  assert.notEqual(x.credential_hash, y.credential_hash);
  assert.equal(JSON.stringify(x).includes(password), false);
  assert.equal(JSON.stringify(first).includes(password), false);
  f.ledger.close();
  assert.equal(readFileSync(f.path).includes(Buffer.from(password)), false);
});
test('server ledger: CRUD is detached, parameter-bound and survives reopen', t => {
  const f = fixture(t), id = "id'; DELETE FROM accounts; --";
  const value = { nested: [1] };
  assert.deepEqual(f.ledger.create('fixture', id, value), value);
  value.nested.push(2);
  assert.deepEqual(f.ledger.get('fixture', id), { nested: [1] });
  const read = f.ledger.get('fixture', id); read.nested.push(9);
  assert.deepEqual(f.ledger.update('fixture', id, { level: 2 }), { level: 2 });
  assert.deepEqual(f.reopen().get('fixture', id), { level: 2 });
  assert.equal(f.ledger.update('fixture', 'missing', {}), null);
  assert.equal(f.ledger.delete('fixture', id), true);
  assert.equal(f.ledger.get('fixture', id), null);
});
test('server ledger: transactions commit together and roll back together', t => {
  const { ledger } = fixture(t);
  ledger.transaction(tx => { tx.create('fixture', 'a', {}); tx.create('fixture', 'b', {}); });
  assert.throws(() => ledger.transaction(tx => { tx.delete('fixture', 'a'); tx.update('fixture', 'b', { changed: true }); throw new Error('rollback'); }), /rollback/);
  assert.deepEqual(ledger.get('fixture', 'a'), {});
  assert.deepEqual(ledger.get('fixture', 'b'), {});
});
test('server ledger: async and nested transactions cannot silently commit', t => {
  const { ledger } = fixture(t);
  assert.throws(() => ledger.transaction(async () => {}), /Synchronous/);
  assert.throws(() => ledger.transaction(tx => { tx.create('x', 'y', {}); return Promise.resolve(); }), /Async/);
  assert.equal(ledger.get('x', 'y'), null);
  assert.throws(() => ledger.transaction(tx => tx.transaction(() => {})), /Synchronous/);
  assert.throws(() => ledger.transaction(tx => tx.close()), /active/);
});
test('server ledger: interface validation and closed lifecycle fail clearly', t => {
  assert.throws(() => assertLedger({}), /Private ledger requires/);
  const { ledger } = fixture(t); assert.equal(assertLedger(ledger), ledger);
  for (const key of ['', null, 1]) assert.throws(() => ledger.get('fixture', key), TypeError);
  ledger.close(); ledger.close();
  assert.throws(() => ledger.get('fixture', 'a'), /closed/);
});
test('server canon isolation: no writable path, raw handle or canon capability escapes', t => {
  const f = fixture(t), before = canon.get('talent-points', 'default');
  for (const path of ['../../canon/schema.sql', '../canon.sqlite', 'file:canon.sqlite', '/tmp/canon.sqlite']) assert.throws(() => openPrivateLedger(path), /basename/);
  for (const key of ['exec', 'run', 'db', 'prepare']) assert.equal(f.ledger[key], undefined);
  assert.throws(() => f.ledger.create('canon', 'default', {}), /read-only/);
  assert.throws(() => { canon.get('talent-points', 'default').default = 99; }, TypeError);
  assert.equal(canon.create, undefined); assert.equal(canon.update, undefined);
  f.ledger.create('fixture', 'one', { level: 1 });
  assert.deepEqual(canon.get('talent-points', 'default'), before);
});
test('server canon isolation: symlink and hardlink targets cannot become writable databases', t => {
  const f = fixture(t), target = new URL('../../canon/schema.sql', import.meta.url);
  const before = readFileSync(target);
  for (const make of [symlinkSync, linkSync]) {
    const filename = 'link-' + randomUUID() + '.sqlite';
    const path = new URL('../data/' + filename, import.meta.url);
    t.after(() => rmSync(path, { force: true }));
    make(fileURLToPath(target), fileURLToPath(path));
    assert.throws(() => openPrivateLedger(filename), /Unsafe/);
  }
  assert.deepEqual(readFileSync(target), before);
});
/** Mirror the canon vendor fence across all production source, not only systems. */
test('server fence: every core/browser source is unable to import the private server leg', () => {
  function walk(directory) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
      if (entry.isDirectory()) walk(url);
      else if (/\.(?:js|mjs)$/.test(entry.name)) {
        const source = readFileSync(url, 'utf8');
        // Public canon persistence is not the private ledger. Keep every private
        // import forbidden; permit native SQLite in ONE composition-owned adapter.
        assert.doesNotMatch(source, /(?:\.\.\/|\/)server\/|better-sqlite3/, url.pathname);
        const publicAdapter=new URL('../../src/storage/living-canon.js',import.meta.url).href;
        if(url.href===publicAdapter){
          assert.match(source,/new URL\('\.\.\/\.\.\/canon\/living\.sqlite'/);
          assert.doesNotMatch(source,/server\/data|privateDb|ledger/);
        }else assert.doesNotMatch(source,/node:sqlite/,url.pathname);
      }
    }
  }
  walk(new URL('../../src/', import.meta.url));
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const server = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const value of [pkg, server]) { assert.deepEqual(value.dependencies ?? {}, {}); assert.deepEqual(value.devDependencies ?? {}, {}); }
  for (const file of ['ledger.js', 'sqlite-ledger.js', 'accounts.js', 'characters.js', 'index.js']) assert.doesNotMatch(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), /vendor\/sqlite|sql-wasm|from ['"]\.\.\/src/);
});
test('server startup: composition creates services without host or transport wiring', t => {
  const filename = 'startup-' + randomUUID() + '.sqlite';
  const service = openServer(filename);
  t.after(() => { service.close(); rmSync(new URL('../data/' + filename, import.meta.url), { force: true }); });
  assert.deepEqual(Object.keys(service).sort(), ['accounts', 'characters', 'close', 'ledger']);
});

/** Founder identity survives the legacy single-admin schema without password changes. */
test('server founder migration: legacy database preserves the sole founder and credentials', async t => {
  const f = fixture(t), password = secret();
  const first = await initializeAdmin(f.ledger, { interactive: true, async credentials() { return { username: 'founder', password }; } });
  const original = await first.authenticate('founder', password);
  f.ledger.close();
  const db = new DatabaseSync(fileURLToPath(f.path));
  try {
    db.exec(
      'ALTER TABLE admin_accounts RENAME TO copy_admin_accounts;' +
      'CREATE TABLE admin_accounts (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, created_at TEXT NOT NULL, credential_salt TEXT NOT NULL, credential_hash TEXT NOT NULL, singleton INTEGER NOT NULL DEFAULT 1 UNIQUE CHECK(singleton=1));' +
      'INSERT INTO admin_accounts SELECT * FROM copy_admin_accounts; DROP TABLE copy_admin_accounts;'
    );
  } finally { db.close(); }
  f.reopen();
  const migrated = await initializeAdmin(f.ledger, { interactive: true, credentials() { throw new Error('Must not prompt again'); } });
  const identity = await migrated.authenticate('founder', password);
  assert.equal(identity.id, original.id); assert.equal(identity.isFounder, true);
  const second = await migrated.register('ordinary', secret(), identity.id, () => {});
  assert.equal(f.ledger.getAdmin(second.id).singleton, null);
  f.reopen();
  assert.equal(f.ledger.getAdmin(identity.id).singleton, 1);
  assert.equal(f.ledger.getAdmin(second.id).singleton, null);
});
test('server founder structure: immutable permanent unique marker and SQL founder-gated insertion', async t => {
  const f = fixture(t);
  const admins = await initializeAdmin(f.ledger, { interactive: true,
    async credentials() { return { username: 'founder', password: secret() }; } });
  const founder = f.ledger.findAdmin('founder');
  const ordinary = await admins.register('ordinary', secret(), founder.id, () => {});
  const { singleton, ...row } = founder;
  assert.equal(singleton, 1);
  assert.throws(() => f.ledger.createFirstAdmin({ ...row, id: randomUUID(), username: 'second_founder' }), /UNIQUE/);
  assert.throws(() => f.ledger.createAdmin({ ...row, id: randomUUID(), username: 'forbidden' }, ordinary.id), /bootstrap/);
  assert.throws(() => f.ledger.createAdmin({ ...row, singleton: 1 }, founder.id), /fields/);
  const db = new DatabaseSync(fileURLToPath(f.path));
  try {
    assert.throws(() => db.prepare('UPDATE admin_accounts SET singleton=1 WHERE id=?').run(ordinary.id), /immutable/);
    assert.throws(() => db.prepare('UPDATE admin_accounts SET singleton=NULL WHERE id=?').run(founder.id), /immutable/);
    assert.throws(() => db.prepare('DELETE FROM admin_accounts WHERE id=?').run(founder.id), /permanent/);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM admin_accounts WHERE singleton=1').get().n, 1);
  } finally { db.close(); }
});
test('server credential guard: authorization is checked after hashing before insertion', async t => {
  const f = fixture(t), accounts = createAccounts(f.ledger);
  let checked = false;
  await assert.rejects(accounts.register('too_late', secret(), () => { checked = true; throw new Error('Revoked'); }), /Revoked/);
  assert.equal(checked, true); assert.equal(accounts.getByUsername('too_late'), null);
});
