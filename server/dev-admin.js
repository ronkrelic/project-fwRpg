/**
 * TEMPORARY LOCAL TEST FIXTURE. Remove this module and its admin.js hooks to retire.
 * Never an account-registration option: only the exact guarded founder gets a
 * short development credential. Ordinary player/admin password policy is intact.
 * No secret/hash is returned or logged. Persistent databases are not auto-erased.
 * @module server/dev-admin
 */
import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
const derive = promisify(scrypt);
const options = Object.freeze({ N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
/** Explicit double opt-in. An enabled flag in production/unset mode aborts startup. */
export function devAdminEnabled(env = process.env) {
  if (env.RPG_DEV_ADMIN !== '1') return false;
  if (!['development', 'test'].includes(env.NODE_ENV)) throw new Error('Temporary admin requires explicit development or test mode');
  return true;
}
/** Seed only an empty admin population; never duplicate, replace or reset a founder. */
export async function seedTemporaryAdmin(ledger, env = process.env) {
  if (!devAdminEnabled(env)) throw new Error('Temporary admin seed is disabled');
  if (ledger.hasAdmin()) return 'skipped-existing-admin';
  const salt = randomBytes(16).toString('hex');
  const hash = (await derive('admin', salt, 64, options)).toString('hex');
  return ledger.transaction(() => {
    // Hashing yielded: a second connection may have bootstrapped in the meantime.
    if (ledger.hasAdmin()) return 'skipped-existing-admin';
    ledger.createFirstAdmin({ id: randomUUID(), username: 'tadmin', created_at: new Date().toISOString(),
      credential_salt: salt, credential_hash: hash });
    return 'seeded';
  });
}
/**
 * Exact guarded exception, checked against the persisted scrypt hash and immutable
 * founder marker. A pre-existing founder called tAdmin is not reset or hijacked.
 * Outside the guard, return null so normal >=8-byte authentication denies admin.
 */
export async function authenticateTemporaryAdmin(ledger, username, password, env = process.env) {
  if (!devAdminEnabled(env) || typeof username !== 'string' || username.toLowerCase() !== 'tadmin' || password !== 'admin') return null;
  const row = ledger.findAdmin('tadmin');
  const hash = await derive(password, row?.credential_salt ?? '0'.repeat(32), 64, options);
  const expected = Buffer.from(row?.credential_hash ?? '0'.repeat(128), 'hex');
  if (!row || row.singleton !== 1 || expected.length !== hash.length || !timingSafeEqual(hash, expected)) return null;
  return Object.freeze({ id: row.id, username: row.username, createdAt: row.created_at });
}
