/**
 * Private SQLite adapter; the writable capability never exposes SQL or a handle.
 * Filenames are confined to server/data, so canon paths/URI/ATTACH are impossible.
 * Only trusted server composition code holds this capability. Not a sandbox.
 * @module server/sqlite-ledger
 */
import { isDeepStrictEqual } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, realpathSync, lstatSync, readFileSync, chmodSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { assertLedger } from './ledger.js';
import { characterCap, publicCanon } from './character-policy.js';

const directory = fileURLToPath(new URL('./data', import.meta.url));
const schema = readFileSync(new URL('./sql/accounts.sql', import.meta.url), 'utf8');
const characterSchema = readFileSync(new URL('./sql/characters.sql', import.meta.url), 'utf8');
const wireSchema = readFileSync(new URL('./sql/wire.sql', import.meta.url), 'utf8');
const columns = ['id', 'username', 'created_at', 'credential_salt', 'credential_hash'];
/** Open runtime state at startup, initialize hand-authored schema, return a ledger. */
export function openPrivateLedger(filename = 'private.sqlite', { canon = publicCanon } = {}) {
  if (typeof filename !== 'string' || !/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]*\.sqlite$/.test(filename)) {
    throw new TypeError('Private database requires a basename ending in .sqlite');
  }
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  // Reject symlinked directories/files and hard links before opening writable state.
  if (realpathSync(directory) !== directory) throw new Error('Private directory must not be a symlink');
  const path = join(directory, filename);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat) {
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error('Unsafe private database file');
  }
  const db = new DatabaseSync(path);
  chmodSync(path, 0o600);
  try {
    // The SQL guard calls the same read-only policy as the service, including on
    // direct ledger inserts. Missing functions on an unmanaged connection deny writes.
    db.function('character_slots', () => characterCap(canon));
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;'); db.exec(schema);
    db.exec('BEGIN IMMEDIATE');
    try { db.exec(characterSchema); db.exec('COMMIT'); }
    catch (error) { db.exec('ROLLBACK'); throw error; }
    db.exec(wireSchema);
    // Legacy wire databases enforced one admin total. Rebuild only that private
    // table, preserving credentials and the unique first-bootstrap marker.
    if (db.prepare('PRAGMA table_info(admin_accounts)').all().some(c => c.name === 'singleton' && c.notnull)) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec('ALTER TABLE admin_accounts RENAME TO legacy_admin_accounts');
        db.exec(wireSchema);
        db.exec('INSERT INTO admin_accounts SELECT * FROM legacy_admin_accounts; DROP TABLE legacy_admin_accounts; COMMIT');
        db.exec(wireSchema); // Recreate trigger names formerly attached to the legacy table.
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    }
  }
  catch (error) { db.close(); throw error; }
  let closed = false, active = false;
  const ready = () => { if (closed) throw new Error('Private ledger is closed'); };
  const key = value => { if (typeof value !== 'string' || !value) throw new TypeError('Private key required'); };
  const account = value => {
    if (!value || Object.keys(value).sort().join() !== [...columns].sort().join()) throw new TypeError('Invalid private account fields');
    for (const field of columns) key(value[field]);
    if (!/^[a-z0-9_]{3,32}$/.test(value.username) || !/^[0-9a-f]{32}$/.test(value.credential_salt) || !/^[0-9a-f]{128}$/.test(value.credential_hash)) throw new TypeError('Invalid account encoding');
    return columns.map(field => value[field]);
  };
  const result = value => value ? JSON.parse(JSON.stringify(value)) : null;
  const ledger = {
    /** Insert only; identity collisions fail instead of replacing private truth. */
    create(kind, id, value) {
      ready(); key(kind); key(id); if (['character', 'character_save'].includes(kind)) throw new Error('Use scoped character methods'); if (/^canon(?:$|[_/.-])/.test(kind)) throw new Error('Canon is read-only');
      if (kind === 'account') {
        if (value?.id !== id) throw new TypeError('Account identity mismatch');
        try { db.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, ?)').run(...account(value)); }
        catch (error) {
          if (String(error.message).includes('accounts.username')) throw new Error('Username already registered');
          throw error;
        }
      } else db.prepare('INSERT INTO private_records VALUES (?, ?, ?)').run(kind, id, JSON.stringify(value));
      return ledger.get(kind, id);
    },
    /** Read detached values; no prepared statement can escape the adapter. */
    get(kind, id) {
      ready(); key(kind); key(id); if (['character', 'character_save'].includes(kind)) throw new Error('Use scoped character methods'); if (/^canon(?:$|[_/.-])/.test(kind)) throw new Error('Canon is read-only');
      if (kind === 'account') return result(db.prepare('SELECT * FROM accounts WHERE id=?').get(id));
      const row = db.prepare('SELECT data FROM private_records WHERE kind=? AND id=?').get(kind, id);
      return row ? JSON.parse(row.data) : null;
    },
    /** Replace an existing record, preserving its stable key; absent means null. */
    update(kind, id, value) {
      ready(); if (!ledger.get(kind, id)) return null;
      if (kind === 'account') {
        if (value?.id !== id) throw new TypeError('Account identity mismatch');
        const values = account(value);
        db.prepare('UPDATE accounts SET username=?, created_at=?, credential_salt=?, credential_hash=? WHERE id=?').run(...values.slice(1), id);
      } else db.prepare('UPDATE private_records SET data=? WHERE kind=? AND id=?').run(JSON.stringify(value), kind, id);
      return ledger.get(kind, id);
    },
    /** Delete is idempotent and reports whether an identity existed. */
    delete(kind, id) {
      ready(); key(kind); key(id); if (['character', 'character_save'].includes(kind)) throw new Error('Use scoped character methods'); if (/^canon(?:$|[_/.-])/.test(kind)) throw new Error('Canon is read-only');
      return (kind === 'account' ? db.prepare('DELETE FROM accounts WHERE id=?').run(id) : db.prepare('DELETE FROM private_records WHERE kind=? AND id=?').run(kind, id)).changes > 0;
    },
    /** List only the supplied account's identities; no unscoped character API. */
    listCharacters(accountId) {
      ready(); key(accountId);
      return db.prepare('SELECT * FROM characters WHERE account_id=? ORDER BY id').all(accountId).map(result);
    },
    /** Ownership is part of every SQL predicate, including missing/foreign reads. */
    getCharacter(accountId, id) {
      ready(); key(accountId); key(id);
      return result(db.prepare('SELECT * FROM characters WHERE account_id=? AND id=?').get(accountId, id));
    },
    /** FK, UNIQUE and cap trigger serialize creation policy inside SQLite. */
    createCharacter(accountId, row) {
      ready(); key(accountId);
      for (const field of ['id', 'display_name', 'canonical_name', 'created_at']) key(row[field]);
      db.prepare('INSERT INTO characters(id, account_id, display_name, canonical_name, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(row.id, accountId, row.display_name, row.canonical_name, row.created_at);
      return ledger.getCharacter(accountId, row.id);
    },
    /** FK cascade removes the entire save atomically, including account deletion. */
    deleteCharacter(accountId, id) {
      ready(); key(accountId); key(id);
      return db.prepare('DELETE FROM characters WHERE account_id=? AND id=?').run(accountId, id).changes > 0;
    },
    /** Whole opaque SaveGame result only: reject lossy JSON, never repair it. */
    writeCharacterSave(accountId, id, value) {
      if (!ledger.getCharacter(accountId, id)) return false;
      const text = JSON.stringify(value);
      if (typeof text !== 'string' || !isDeepStrictEqual(value, JSON.parse(text))) throw new TypeError('Save must be lossless JSON data');
      // One statement both checks ownership and replaces the one complete blob.
      return db.prepare('INSERT INTO character_saves(character_id, data) SELECT id, ? FROM characters WHERE account_id=? AND id=? ON CONFLICT(character_id) DO UPDATE SET data=excluded.data')
        .run(text, accountId, id).changes > 0;
    },
    /** No JSON paths or authority internals are ever queried or interpreted. */
    readCharacterSave(accountId, id) {
      ready(); key(accountId); key(id);
      const row = db.prepare('SELECT s.data FROM character_saves s JOIN characters c ON c.id=s.character_id WHERE c.account_id=? AND c.id=?').get(accountId, id);
      return row ? JSON.parse(row.data) : null;
    },
    /** Username index lookup is private; it is not a public credential response. */
    findAccount(username) { ready(); key(username); return result(db.prepare('SELECT * FROM accounts WHERE username=?').get(username)); },
    /** Separate population: only the first bootstrap owns the unique marker. */
    hasAdmin() { ready(); return !!db.prepare('SELECT 1 FROM admin_accounts LIMIT 1').get(); },
    findAdmin(username) { ready(); return result(db.prepare('SELECT * FROM admin_accounts WHERE username=?').get(username)); },
    getAdmin(id) { ready(); return result(db.prepare('SELECT * FROM admin_accounts WHERE id=?').get(id)); },
    createFirstAdmin(row) {
      ready();
      db.prepare('INSERT INTO admin_accounts(id,username,created_at,credential_salt,credential_hash,singleton) VALUES(?,?,?,?,?,1)').run(...account(row));
      return result(row);
    },
    /** Panel-only insertion; an existing bootstrap is required in the same SQL statement. */
    createAdmin(row, founderId) {
      ready();
      const inserted = db.prepare('INSERT INTO admin_accounts(id,username,created_at,credential_salt,credential_hash) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM admin_accounts WHERE singleton=1 AND id=?)').run(...account(row), founderId);
      if (!inserted.changes) throw new Error('Admin bootstrap required');
      return result(row);
    },
    /** Explicit public projections: credential columns and character identities never escape. */
    listAccounts() {
      ready();
      return {
        players: db.prepare('SELECT a.username, a.created_at AS createdAt, (SELECT COUNT(*) FROM characters c WHERE c.account_id=a.id) AS characterCount FROM accounts a ORDER BY a.username').all().map(result),
        admins: db.prepare('SELECT username, created_at AS createdAt FROM admin_accounts ORDER BY username').all().map(result)
      };
    },
    /** One opaque world record: never inspect or project authorities. */
    readWorldSave() { ready(); const row = db.prepare('SELECT data FROM world_save WHERE singleton=1').get(); return row ? JSON.parse(row.data) : null; },
    writeWorldSave(value) {
      ready(); const text = JSON.stringify(value);
      if (typeof text !== 'string' || !isDeepStrictEqual(value, JSON.parse(text))) throw new TypeError('Save must be lossless JSON data');
      db.prepare('INSERT INTO world_save VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET data=excluded.data').run(text);
    },
    /** Roll back every write on failure; never commit a promise before it settles. */
    transaction(write) {
      ready();
      if (active || typeof write !== 'function' || write.constructor.name === 'AsyncFunction') throw new TypeError('Synchronous non-nested transaction required');
      db.exec('BEGIN IMMEDIATE'); active = true;
      try {
        const value = write(ledger);
        if (value && typeof value.then === 'function') throw new TypeError('Async transaction forbidden');
        db.exec('COMMIT'); return value;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      finally { active = false; }
    },
    /** Composition root owns close; never close while an atomic write is active. */
    close() { if (active) throw new Error('Transaction active'); if (!closed) { db.close(); closed = true; } }
  };
  return Object.freeze(assertLedger(ledger));
}
