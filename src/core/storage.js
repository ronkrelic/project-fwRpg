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
  /** @param {string} key @param {*} value Finite JSON-compatible data. @returns {Promise<void>} */
  async save(key, value) { assertKey(key); this.#values.set(key, copyData(value)); }
  /** @param {string} key @returns {Promise<*>} Isolated data, or undefined when absent. */
  async load(key) {
    assertKey(key);
    return this.#values.has(key) ? copyData(this.#values.get(key)) : undefined;
  }
  /** @param {string} key @returns {Promise<boolean>} Whether an entry was removed. */
  async remove(key) { assertKey(key); return this.#values.delete(key); }
}
