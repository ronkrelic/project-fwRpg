import { assertKey, copyData, freezeData } from './data.js';

/** Single authoritative store of immutable, data-driven definitions. */
export class DefinitionRegistry {
  #definitions = new Map();
  /** @param {string} key Unique definition key. @param {object} definition Plain JSON data object. */
  register(key, definition) {
    assertKey(key);
    if (this.#definitions.has(key)) throw new Error('Duplicate definition: ' + key);
    if (!definition || typeof definition !== 'object' || Array.isArray(definition)) throw new TypeError('Definition must be a plain object');
    const stored = freezeData(copyData(definition));
    this.#definitions.set(key, stored);
    return stored;
  }
  /** @param {string} key @returns {boolean} Whether a definition exists. */
  has(key) { assertKey(key); return this.#definitions.has(key); }
  /** @param {string} key @returns {object} Immutable definition; unknown keys throw. */
  get(key) {
    assertKey(key);
    if (!this.#definitions.has(key)) throw new Error('Unknown definition: ' + key);
    return this.#definitions.get(key);
  }
}
