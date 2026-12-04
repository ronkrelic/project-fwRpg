/**
 * Authored victories and one earned-only trophy case per character identity.
 * Character identities are exact game-authored keys, as in pools and conditions;
 * they are not names copied from CharacterSystem, nor another identity authority.
 * Definitions belong to the injected registry. Supply keys to enumerate this
 * catalog, since DefinitionRegistry deliberately does not enumerate all systems.
 *
 * Counting is not the trophy case's job: a wolf-kill counter serves quests,
 * factions, dialogue gates and many achievements. Keep it with existing counters
 * where everyone can read it, not locked inside achievement progress.
 * Nothing self-ticks. There is no earnedAt: a birthday is game-authored data if
 * wanted; a trophy does not need a timestamp. Hidden is carried catalog data,
 * with no presentation policy here.
 *
 * Earned is permanent. A trophy case isn't a probation office: no un-earn or
 * revocation verb exists. Rollback is save/restore; tests use fresh characters.
 * Observers may read committed state but must not mutate linked authorities.
 * Publish synchronously after commit; listener failures never undo an earn.
 * @module systems/achievements
 */
import { assertKey, copyData, freezeData } from '../core/data.js';

/** Reject misspelled fields rather than silently accepting unsupported policy. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Achievement object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown achievement field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing achievement field: ' + key);
}
/** Validate authored data without adding timestamps, counters or default policy. */
function definition(data) {
  fields(data, ['key', 'name', 'description', 'hidden'], ['key', 'name', 'description']);
  assertKey(data.key); assertKey(data.name);
  if (typeof data.description !== 'string') throw new TypeError('Achievement description required');
  if (Object.hasOwn(data, 'hidden') && typeof data.hidden !== 'boolean') throw new TypeError('Achievement hidden must be boolean');
  return data;
}
/**
 * Register one authored victory, isolated from subsequent hand edits to input.
 * @param {object} registry DefinitionRegistry. @param {object} data key, name, description, optional hidden.
 * @returns {object} Frozen definition. @throws {Error} Invalid data or duplicate key; no insertion.
 */
export function registerAchievement(registry, data) {
  const stored = definition(copyData(data)); return registry.register(stored.key, stored);
}

/** One authority for per-character earned sets; definitions remain registry-owned. */
export class AchievementSystem {
  #registry; #keys; #events; #earned = new Map(); #busy = false;
  /**
   * Bind a closed authored catalog and synchronous notification service.
   * @param {object} options registry, events, keys (unique achievement keys).
   * @returns {AchievementSystem} Empty trophy cases. @throws {Error} Invalid services/catalog.
   */
  constructor({ registry, events, keys = [] } = {}) {
    if (typeof registry?.get !== 'function' || typeof events?.publish !== 'function') throw new TypeError('Achievement services required');
    const names = copyData(keys);
    if (!Array.isArray(names) || new Set(names).size !== names.length) throw new TypeError('Unique achievement keys required');
    this.#registry = registry; this.#events = events; this.#keys = freezeData(names);
    for (const key of names) this.#definition(key);
  }
  /** Catalog membership is explicit; unrelated definitions can never be earned. */
  #definition(key) {
    assertKey(key);
    if (!this.#keys.includes(key)) throw new Error('Unknown achievement: ' + key);
    const data = definition(copyData(this.#registry.get(key)));
    if (data.key !== key) throw new Error('Achievement definition key mismatch');
    return data;
  }
  /** Hold the guard through notifications so observers cannot nest mutations. */
  #idle() { if (this.#busy) throw new Error('Achievement operation already in progress'); }
  /**
   * Read membership without creating an empty character entry or consulting time.
   * @param {string} character Exact character key. @param {string} key Achievement key.
   * @returns {boolean} Whether earned; unknown catalog keys are simply not earned.
   * @throws {TypeError} Invalid character/key.
   */
  has(character, key) { assertKey(character); assertKey(key); return this.#earned.get(character)?.has(key) ?? false; }
  /**
   * List only earned keys, in earning order; never expose the mutable Set itself.
   * @param {string} character Exact character key. @returns {string[]} Detached frozen keys.
   * @throws {TypeError} Invalid character.
   */
  list(character) { assertKey(character); return freezeData([...(this.#earned.get(character) ?? [])]); }
  /**
   * Read all authored definitions, including hidden, with no filtering or writes.
   * @returns {object[]} Detached deeply frozen catalog in authored key order.
   * @throws {Error} Invalid injected definition.
   */
  catalog() { return freezeData(this.#keys.map(key => this.#definition(key))); }
  /**
   * Commit one victory before notifying observers; refusal is never a silent no-op.
   * @param {string} character Exact character key. @param {string} key Authored achievement key.
   * @returns {object} Frozen {character,key} receipt. @throws {Error} Unknown/already-earned key or reentry; no mutation on refusal.
   */
  earn(character, key) {
    this.#idle(); assertKey(character); this.#definition(key);
    if (this.has(character, key)) throw new Error('Achievement already earned: ' + key);
    const receipt = freezeData({ character, key });
    this.#busy = true;
    try {
      // Preflight is complete. No callbacks run between insertion and publication.
      if (!this.#earned.has(character)) this.#earned.set(character, new Set());
      this.#earned.get(character).add(key);
      this.#events.publish('achievement.earned', receipt);
      return receipt;
    } finally { this.#busy = false; }
  }
  /**
   * Persist only earned sets, never authored definitions or empty read-created cases.
   * @returns {object} Detached {characters:[{character,earned}]} JSON. @throws {Error} Operation in progress.
   */
  snapshot() {
    this.#idle();
    return { characters: [...this.#earned].map(([character, earned]) => ({ character, earned: [...earned] })) };
  }
  /**
   * Stage fresh per-character sets without replaying earns, gates or notifications.
   * Hand-editors: supply the same authored catalog; history does not own definitions.
   * @param {object} input Exact snapshot. @param {object} services Constructor options.
   * @returns {AchievementSystem} Fresh authority. @throws {Error} Malformed/duplicate/unknown data or invalid services; no live mutation.
   */
  static restore(input, services) {
    const state = copyData(input); fields(state, ['characters']);
    if (!Array.isArray(state.characters)) throw new TypeError('Achievement characters array required');
    const result = new AchievementSystem(services);
    for (const row of state.characters) {
      fields(row, ['character', 'earned']); assertKey(row.character);
      if (result.#earned.has(row.character)) throw new Error('Duplicate achievement character: ' + row.character);
      if (!Array.isArray(row.earned) || !row.earned.length) throw new TypeError('Nonempty earned array required');
      const earned = new Set();
      for (const key of row.earned) {
        result.#definition(key);
        if (earned.has(key)) throw new Error('Duplicate earned achievement: ' + key);
        earned.add(key);
      }
      result.#earned.set(row.character, earned);
    }
    return result;
  }
}
