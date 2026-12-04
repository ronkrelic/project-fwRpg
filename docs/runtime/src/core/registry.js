/**
 * Immutable definition boundary for data-driven systems. Keys resolve to one authoritative frozen JSON object; mutable runtime state belongs in ledgers. No overwrite/remove path is intentional. Definition changes would invalidate saved-game assumptions; use explicit migrations instead.
 * @module core/registry
 */
import { assertKey, copyData, freezeData } from './data.js';

/** Single authoritative store of immutable, data-driven definitions. */
export class DefinitionRegistry {
  #definitions = new Map();
  /**
   * Register once; gameplay wrappers can validate their own definition fields first.
   * @param {string} key Unique nonempty key. @param {object} definition Plain JSON data.
   * @returns {object} Isolated immutable definition.
   * @throws {Error} Duplicate key, invalid key/object or unsupported nested JSON data.
   */
  register(key, definition) {
    assertKey(key);
    if (this.#definitions.has(key)) throw new Error('Duplicate definition: ' + key);
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) throw new TypeError('Definition must be a plain object');
    // Copy before insertion: failed validation leaves no entry; later input edits cannot leak in.
    const stored = freezeData(copyData(definition));
    this.#definitions.set(key, stored);
    return stored;
  }
  /**
   * Probe registration without throwing for a missing definition.
   * @param {string} key Nonempty key. @returns {boolean} Whether registered.
   * @throws {TypeError} Invalid key; never coerces to string.
   */
  has(key) { /* Probe only; do not allocate or synthesize definitions. */ assertKey(key); return this.#definitions.has(key); }
  /**
   * Resolve a required definition; consumers should not duplicate unknown-key checks.
   * @param {string} key Exact key. @returns {object} Shared deeply frozen definition.
   * @throws {Error} Unknown key; TypeError for invalid key.
   */
  get(key) {
    assertKey(key);
    // Fail near the typo rather than handing downstream code an empty definition.
    if (!this.#definitions.has(key)) throw new Error('Unknown definition: ' + key);
    return this.#definitions.get(key);
  }
}
