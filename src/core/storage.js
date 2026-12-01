/**
 * Persistence contract and isolated in-memory reference adapter. Async save/load/remove let durable adapters arrive later without changing system snapshots. MemoryStorage is not durable. Never lend out stored references: copying both ways protects the single-authority rule.
 * @module core/storage
 */
import { assertKey, copyData } from './data.js';

/**
 * Persistence adapter contract (structural interface, no base-class stubs).
 * @typedef {object} StorageAdapter
 * @property {function(string, *): Promise<void>} save Store isolated JSON data.
 * @property {function(string): Promise<*>} load Return a copy, or undefined if absent.
 * @property {function(string): Promise<boolean>} remove Delete and report prior existence.
 */

/** In-memory StorageAdapter; state belongs to this adapter instance only. */
export class MemoryStorage {
  #values = new Map();
  /**
   * Save a full snapshot, overwriting this key only after data validation succeeds.
   * @param {string} key Nonempty save key. @param {*} value Finite JSON data.
   * @returns {Promise<void>} Completion, not a stored reference.
   * @throws {TypeError} Rejected promise for invalid key/data; previous save survives.
   */
  // Argument evaluation copies before Map.set, making invalid writes atomic.
  async save(key, value) { /* Validation finishes before the map write. */ assertKey(key); this.#values.set(key, copyData(value)); }
  /**
   * Read without lending out the adapter's reference.
   * @param {string} key Nonempty save key.
   * @returns {Promise<*>} Detached data, or undefined if absent (distinct from null).
   * @throws {TypeError} Rejected promise for invalid key.
   */
  async load(key) {
    assertKey(key);
    // Callers may edit a loaded save without editing the stored save.
    return this.#values.has(key) ? copyData(this.#values.get(key)) : undefined;
  }
  /**
   * Remove one save; repeated removal is harmless.
   * @param {string} key Nonempty save key. @returns {Promise<boolean>} Whether an entry existed.
   * @throws {TypeError} Rejected promise for invalid key.
   */
  async remove(key) { /* Map.delete distinguishes missing saves without a second read. */ assertKey(key); return this.#values.delete(key); }
}
