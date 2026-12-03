/**
 * Headless online-only account lifecycle. No host wiring, transport or browser IO.
 * Secret fields stay behind the service: callers receive public identity only.
 * @module server/accounts
 */
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { assertLedger } from './ledger.js';
const derive = promisify(scrypt);
const options = Object.freeze({ N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
const failure = () => new Error('Invalid username or password');
const normalize = username => {
  if (typeof username !== 'string' || !/^[a-zA-Z0-9_]{3,32}$/.test(username)) throw new TypeError('Username must be 3-32 ASCII letters, digits or underscores');
  return username.toLowerCase();
};
const validPassword = value => typeof value === 'string' && Buffer.byteLength(value, 'utf8') >= 8 && Buffer.byteLength(value, 'utf8') <= 1024;
const publicAccount = row => row ? Object.freeze({ id: row.id, username: row.username, createdAt: row.created_at }) : null;
/** Compose with a private ledger; clocks/IDs may be injected for isolated tests. */
export function createAccounts(ledger, { now = () => new Date().toISOString(), id = randomUUID } = {}) {
  assertLedger(ledger);
  if (typeof ledger.findAccount !== 'function') throw new TypeError('Account index required');
  return Object.freeze({
    /** Hash before the atomic insert; SQLite uniqueness is the race arbiter. */
    async register(username, password, authorize = () => {}) {
      const name = normalize(username);
      if (!validPassword(password)) throw new TypeError('Password must be 8-1024 UTF-8 bytes');
      const salt = randomBytes(16).toString('hex');
      const hash = (await derive(password, salt, 64, options)).toString('hex');
      const row = { id: id(), username: name, created_at: now(), credential_salt: salt, credential_hash: hash };
      // Trusted wire guard runs after asynchronous hashing, before any write.
      authorize();
      return publicAccount(ledger.transaction(tx => tx.create('account', row.id, row)));
    },
    /** Unknown users still pay the same scrypt work; errors never reveal existence. */
    async authenticate(username, password) {
      let name;
      try { name = normalize(username); } catch { name = null; }
      const row = name ? ledger.findAccount(name) : null;
      const usable = validPassword(password);
      const hash = await derive(usable ? password : 'invalid-credential', row?.credential_salt ?? '0'.repeat(32), 64, options);
      const expected = Buffer.from(row?.credential_hash ?? '0'.repeat(128), 'hex');
      const equal = expected.length === hash.length && timingSafeEqual(hash, expected);
      if (!row || !usable || !equal) throw failure();
      return publicAccount(row);
    },
    /** Missing identities return null, never secret credential columns. */
    getById(accountId) { return publicAccount(ledger.get('account', accountId)); },
    getByUsername(username) { return publicAccount(ledger.findAccount(normalize(username))); },
    /** Delete this account atomically; SQL cascades its characters and whole saves. */
    delete(accountId) { return ledger.transaction(tx => tx.delete('account', accountId)); }
  });
}
