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
  assert.deepEqual(f.ledger.create('character', id, value), value);
  value.nested.push(2);
  assert.deepEqual(f.ledger.get('character', id), { nested: [1] });
  const read = f.ledger.get('character', id); read.nested.push(9);
  assert.deepEqual(f.ledger.update('character', id, { level: 2 }), { level: 2 });
  assert.deepEqual(f.reopen().get('character', id), { level: 2 });
  assert.equal(f.ledger.update('character', 'missing', {}), null);
  assert.equal(f.ledger.delete('character', id), true);
  assert.equal(f.ledger.get('character', id), null);
});
test('server ledger: transactions commit together and roll back together', t => {
  const { ledger } = fixture(t);
  ledger.transaction(tx => { tx.create('character', 'a', {}); tx.create('character', 'b', {}); });
  assert.throws(() => ledger.transaction(tx => { tx.delete('character', 'a'); tx.update('character', 'b', { changed: true }); throw new Error('rollback'); }), /rollback/);
  assert.deepEqual(ledger.get('character', 'a'), {});
  assert.deepEqual(ledger.get('character', 'b'), {});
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
  for (const key of ['', null, 1]) assert.throws(() => ledger.get('character', key), TypeError);
  ledger.close(); ledger.close();
  assert.throws(() => ledger.get('character', 'a'), /closed/);
});
test('server canon isolation: no writable path, raw handle or canon capability escapes', t => {
  const f = fixture(t), before = canon.get('talent-points', 'default');
  for (const path of ['../../canon/schema.sql', '../canon.sqlite', 'file:canon.sqlite', '/tmp/canon.sqlite']) assert.throws(() => openPrivateLedger(path), /basename/);
  for (const key of ['exec', 'run', 'db', 'prepare']) assert.equal(f.ledger[key], undefined);
  assert.throws(() => f.ledger.create('canon', 'default', {}), /read-only/);
  assert.throws(() => { canon.get('talent-points', 'default').default = 99; }, TypeError);
  assert.equal(canon.create, undefined); assert.equal(canon.update, undefined);
  f.ledger.create('character', 'one', { level: 1 });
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
        assert.doesNotMatch(source, /(?:\.\.\/|\/)server\/|node:sqlite|better-sqlite3/, url.pathname);
      }
    }
  }
  walk(new URL('../../src/', import.meta.url));
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  const server = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  for (const value of [pkg, server]) { assert.deepEqual(value.dependencies ?? {}, {}); assert.deepEqual(value.devDependencies ?? {}, {}); }
  for (const file of ['ledger.js', 'sqlite-ledger.js', 'accounts.js', 'index.js']) assert.doesNotMatch(readFileSync(new URL('../' + file, import.meta.url), 'utf8'), /vendor\/sqlite|sql-wasm|from ['"]\.\.\/src/);
});
test('server startup: composition creates services without host or transport wiring', t => {
  const filename = 'startup-' + randomUUID() + '.sqlite';
  const service = openServer(filename);
  t.after(() => { service.close(); rmSync(new URL('../data/' + filename, import.meta.url), { force: true }); });
  assert.deepEqual(Object.keys(service).sort(), ['accounts', 'close', 'ledger']);
});
