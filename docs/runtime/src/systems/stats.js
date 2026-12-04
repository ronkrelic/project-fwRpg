/**
 * Single authority for character numbers: only bases and modifier recipes persist.
 * Current values are derived on demand, never cached in another mutable ledger.
 * Evaluation: base, all flats, percentage factors in application/effect order,
 * Math.round (ties toward positive infinity) for integer stats, then clamps.
 * Integer definitions require integer bounds so rounding cannot defeat a clamp.
 * Changing this order changes save-game semantics; migrate saves before doing so.
 * @module systems/stats
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { SerialIdGenerator } from '../core/identity.js';

/** Require a finite number; never silently coerce authored data. */
function finite(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new TypeError('Expected finite stat number');
  return value;
}

/** Validate before registration and when consuming a generic registry entry. */
function definition(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Stat definition required');
  assertKey(data.key);
  assertKey(data.name);
  finite(data.base);
  for (const bound of ['min', 'max']) if (data[bound] !== undefined) finite(data[bound]);
  if (data.min !== undefined && data.max !== undefined && data.min > data.max) throw new RangeError('Invalid stat bounds');
  if (data.integer !== undefined && typeof data.integer !== 'boolean') throw new TypeError('Invalid integer flag');
  if (data.integer) for (const bound of ['min', 'max']) {
    if (data[bound] !== undefined && !Number.isInteger(data[bound])) throw new RangeError('Integer stat requires integer bounds');
  }
  if (data.tags !== undefined) {
    if (!Array.isArray(data.tags)) throw new TypeError('Invalid stat tags');
    data.tags.forEach(assertKey);
  }
  return data;
}

/**
 * Register immutable stat data, preserving arbitrary JSON metadata in the core registry.
 * @param {object} registry Existing DefinitionRegistry. @param {object} data Stat definition.
 * @returns {object} Frozen registered definition.
 * @throws {Error} Invalid fields, non-JSON metadata or duplicate key.
 */
export function registerStat(registry, data) {
  const stored = copyData(data);
  definition(stored);
  return registry.register(stored.key, stored);
}

/** Authoritative bases and ordered modifiers for one entity; inject exclusive IDs. */
export class StatBlock {
  #registry;
  #events;
  #ids;
  #bases = new Map();
  #modifiers = new Map();

  /**
   * Create a block from an explicit subset of registered stat keys.
   * @param {{registry: object, events: object, ids: object, keys: string[]}} options Core services and keys.
   * @returns {StatBlock} New block, initially at definition bases.
   * @throws {Error} Missing services, duplicate keys or invalid/unknown definitions.
   */
  constructor({ registry, events, ids, keys }) {
    if (!registry || typeof registry.get !== 'function') throw new TypeError('Registry required');
    if (!events || typeof events.publish !== 'function') throw new TypeError('Event bus required');
    if (!(ids instanceof SerialIdGenerator)) throw new TypeError('SerialIdGenerator required');
    if (!Array.isArray(keys)) throw new TypeError('Stat keys required');
    this.#registry = registry;
    this.#events = events;
    this.#ids = ids;
    for (const key of keys) {
      const data = definition(registry.get(key));
      if (data.key !== key) throw new Error('Stat definition key mismatch');
      if (this.#bases.has(key)) throw new Error('Duplicate stat key: ' + key);
      this.#bases.set(key, data.base);
    }
  }

  /** Resolve unknown keys through the registry before checking block membership. */
  #definition(key) {
    const data = definition(this.#registry.get(key));
    if (!this.#bases.has(key)) throw new Error('Stat not in block: ' + key);
    return data;
  }

  /** Compute a proposed state without publishing or mutating anything. */
  #compute(key, bases = this.#bases, modifiers = this.#modifiers) {
    const data = this.#definition(key);
    let value = bases.get(key);
    // Sum every flat before multiplying, even when authors interleave effect types.
    for (const mod of modifiers.values()) for (const effect of mod.effects) {
      if (effect.key === key && effect.type === 'flat') value = finite(value + effect.value);
    }
    for (const mod of modifiers.values()) for (const effect of mod.effects) {
      if (effect.key === key && effect.type === 'percent') value = finite(value * (1 + effect.value / 100));
    }
    if (data.integer) value = Math.round(value);
    if (data.min !== undefined) value = Math.max(data.min, value);
    if (data.max !== undefined) value = Math.min(data.max, value);
    return Object.is(value, -0) ? 0 : value;
  }

  /** Commit atomically, precomputing payloads so reentrant listeners see coherent batches. */
  #commit(bases, modifiers, keys, cause, ids = this.#ids) {
    const changes = [...new Set(keys)].map(key => freezeData({
      key, previous: this.get(key), current: this.#compute(key, bases, modifiers), cause
    }));
    this.#bases = bases;
    this.#modifiers = modifiers;
    this.#ids = ids;
    // Emit even when clamps conceal a recipe change; observers must not miss mutations.
    for (const payload of changes) this.#events.publish('stat.changed', payload);
  }

  /** Validate and isolate a modifier; preserve extra JSON fields for future consumers. */
  #modifier(input) {
    const mod = copyData(input);
    if (!mod || typeof mod !== 'object' || Array.isArray(mod)) throw new TypeError('Modifier required');
    assertKey(mod.id);
    assertKey(mod.source);
    if (!Array.isArray(mod.effects) || !mod.effects.length) throw new TypeError('Modifier effects required');
    for (const effect of mod.effects) {
      if (!effect || typeof effect !== 'object') throw new TypeError('Invalid effect');
      this.#definition(effect.key);
      if (!['flat', 'percent'].includes(effect.type)) throw new TypeError('Invalid effect type');
      finite(effect.value);
    }
    return freezeData(mod);
  }

  /**
   * Read one derived number; no current-value setter exists outside the authority.
   * @param {string} key Registered block key. @returns {number} Current clamped value.
   * @throws {Error} Unknown key or key absent from this block.
   */
  get(key) { return this.#compute(key); }

  /**
   * Obtain a detached, immutable computed view, safe to hand to consumers.
   * @returns {object} Key-to-current-value record. @throws {Error} None for valid state.
   */
  get values() { return freezeData(Object.fromEntries([...this.#bases.keys()].map(key => [key, this.get(key)]))); }

  /**
   * Read the permanent base, not the modified/clamped value, for additive growth.
   * @param {string} key Block key. @returns {number} Raw permanent base.
   * @throws {Error} Unknown key or key absent from this block.
   */
  getBase(key) { this.#definition(key); return this.#bases.get(key); }

  /**
   * Preflight an ordered sequence of base assignments without writes or events.
   * Growth must reject later overflow before applying its first reward. Keep all
   * modifier arithmetic here; consumers must not duplicate the evaluation rules.
   * This is a read-only check, not a reservation: callers must not allow observers
   * to mutate linked stats while subsequently committing the checked sequence.
   * @param {{key: string, value: number}[]} changes Ordered absolute base assignments.
   * @returns {void} No result. @throws {Error} Invalid array/key/value or intermediate overflow.
   */
  validateBaseChanges(changes) {
    if (!Array.isArray(changes)) throw new TypeError('Base changes required');
    const bases = new Map(this.#bases);
    for (const change of changes) {
      if (!change || typeof change !== 'object') throw new TypeError('Base change required');
      this.#definition(change.key);
      bases.set(change.key, finite(change.value));
      // Validate each intermediate step, matching the later setBase calls exactly.
      this.#compute(change.key, bases);
    }
  }

  /**
   * Permanently set a base: the growth seam for levels and talents, not leveling itself.
   * Raw finite bases may exceed bounds; clamps apply only to computed values.
   * @param {string} key Block key. @param {number} value New base.
   * @returns {number} Current value. @throws {Error} Unknown key, invalid number or arithmetic overflow.
   */
  setBase(key, value) {
    this.#definition(key);
    finite(value);
    const bases = new Map(this.#bases);
    bases.set(key, value);
    this.#commit(bases, this.#modifiers, [key], 'base.set');
    return this.get(key);
  }

  /**
   * Apply one ordered recipe. Duplicate IDs throw rather than replacing silently.
   * Omit id to allocate from the injected exclusive generator. Its prefix is reserved:
   * explicit authored IDs must not start with that prefix plus colon.
   * Percent 25 means multiply by 1.25; -100 means zero; negative factors are allowed.
   * @param {object} input Modifier with source, effects and optional id.
   * @returns {string} Applied ID. @throws {Error} Invalid/duplicate ID, effect or overflow.
   */
  applyModifier(input) {
    const data = copyData(input);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Modifier required');
    const state = this.#ids.snapshot();
    // Stage allocation on a candidate; rejected input must not consume an identity.
    const ids = new SerialIdGenerator(state.prefix, state.nextSerial);
    if (data.id === undefined) data.id = ids.next();
    else if (typeof data.id === 'string' && data.id.startsWith(state.prefix + ':')) throw new Error('Reserved modifier ID prefix');
    const mod = this.#modifier(data);
    if (this.#modifiers.has(mod.id)) throw new Error('Duplicate modifier: ' + mod.id);
    const modifiers = new Map(this.#modifiers);
    modifiers.set(mod.id, mod);
    this.#commit(this.#bases, modifiers, mod.effects.map(effect => effect.key), 'modifier.applied', ids);
    return mod.id;
  }

  /**
   * Replace explicit modifier recipes as one validated stat-authority transaction.
   * Equipment swaps need this seam: remove-then-apply can overflow halfway through
   * or expose an intermediate number. No identities are allocated here.
   * @param {string[]} removeIds Exact recipes to remove; missing IDs are harmless.
   * @param {object[]} inputs Complete recipes with explicit IDs and source tags.
   * @returns {void} No result; publishes normal stat.changed notifications.
   * @throws {Error} Invalid/duplicate/reserved IDs, invalid effects or overflow.
   */
  replaceModifiers(removeIds, inputs) {
    const { modifiers, keys } = this.#replacement(removeIds, inputs);
    this.#commit(this.#bases, modifiers, keys, 'modifiers.replaced');
  }

  /**
   * Preflight a modifier transaction without allocating, mutating or publishing.
   * Multi-target abilities need every block checked before committing the first.
   * This is not a reservation: observers must not mutate linked blocks during
   * the subsequent commits. Keep all numeric rules inside this authority.
   * @param {string[]} removeIds Exact recipes to remove. @param {object[]} inputs New recipes.
   * @returns {void} No result. @throws {Error} Same recipe/overflow errors as replaceModifiers.
   */
  validateModifierChanges(removeIds, inputs) {
    const { modifiers, keys } = this.#replacement(removeIds, inputs);
    for (const key of new Set(keys)) this.#compute(key, this.#bases, modifiers);
  }

  /** Build a detached candidate for both preflight and commit, with no side effects. */
  #replacement(removeIds, inputs) {
    if (!Array.isArray(removeIds) || !Array.isArray(inputs)) throw new TypeError('Modifier arrays required');
    const modifiers = new Map(this.#modifiers);
    const keys = [];
    for (const id of removeIds) {
      assertKey(id);
      const old = modifiers.get(id);
      if (old) keys.push(...old.effects.map(effect => effect.key));
      modifiers.delete(id);
    }
    const prefix = this.#ids.snapshot().prefix + ':';
    for (const input of inputs) {
      const mod = this.#modifier(input);
      if (mod.id.startsWith(prefix)) throw new Error('Reserved modifier ID prefix');
      if (modifiers.has(mod.id)) throw new Error('Duplicate modifier: ' + mod.id);
      modifiers.set(mod.id, mod);
      keys.push(...mod.effects.map(effect => effect.key));
    }
    // Shared candidate construction keeps validation and commit rules identical.
    return { modifiers, keys }; 
  }

  /**
   * Remove one recipe by ID; missing IDs are a harmless no-op.
   * @param {string} id Modifier identity. @returns {boolean} Whether removed.
   * @throws {TypeError} Invalid ID.
   */
  removeModifier(id) {
    assertKey(id);
    const mod = this.#modifiers.get(id);
    if (!mod) return false;
    const modifiers = new Map(this.#modifiers);
    modifiers.delete(id);
    this.#commit(this.#bases, modifiers, mod.effects.map(effect => effect.key), 'modifier.removed');
    return true;
  }

  /**
   * Remove every recipe from equipment, poison or another exact source tag at once.
   * @param {string} source Source tag. @returns {number} Number of removed modifiers.
   * @throws {TypeError} Invalid source.
   */
  removeSource(source) {
    assertKey(source);
    const modifiers = new Map(this.#modifiers);
    const removed = [...modifiers.values()].filter(mod => mod.source === source);
    for (const mod of removed) modifiers.delete(mod.id);
    if (removed.length) this.#commit(this.#bases, modifiers, removed.flatMap(mod => mod.effects.map(effect => effect.key)), 'source.removed');
    return removed.length;
  }

  /**
   * Reset one stat to its current permanent base, not its original definition base.
   * Strip only that key's effects; multi-stat modifiers keep their other effects.
   * @param {string} key Block key. @returns {number} Clamped base value.
   * @throws {Error} Unknown key.
   */
  reset(key) {
    this.#definition(key);
    const modifiers = new Map();
    for (const [id, mod] of this.#modifiers) {
      const effects = mod.effects.filter(effect => effect.key !== key);
      if (effects.length) modifiers.set(id, freezeData({ ...mod, effects }));
    }
    this.#commit(this.#bases, modifiers, [key], 'stat.reset');
    return this.get(key);
  }

  /**
   * Persist recipes in evaluation order, never computed values or service references.
   * @returns {object} Detached frozen versioned save including identity continuation.
   * @throws {Error} None for valid state. Keep order when hand-editing a save.
   */
  snapshot() {
    return freezeData(copyData({ version: 1, bases: [...this.#bases], modifiers: [...this.#modifiers.values()], identity: this.#ids.snapshot() }));
  }

  /**
   * Validate a full save before publishing replacement notifications; never mutate a live block.
   * Restore requires the same registered definitions; definition migrations belong to callers.
   * @param {object} input Snapshot. @param {{registry: object, events: object}} services Core services.
   * @returns {StatBlock} Independent restored authority with its own resumed generator.
   * @throws {Error} Invalid schema/version, duplicate entries, unknown keys, overflow or invalid IDs.
   */
  static restore(input, { registry, events }) {
    const state = copyData(input);
    if (!state || state.version !== 1 || !Array.isArray(state.bases) || !Array.isArray(state.modifiers) || !state.identity) throw new TypeError('Invalid stat snapshot');
    if (Object.keys(state).sort().join(',') !== 'bases,identity,modifiers,version') throw new TypeError('Invalid snapshot fields');
    if (Object.keys(state.identity).sort().join(',') !== 'nextSerial,prefix') throw new TypeError('Invalid identity fields');
    const ids = new SerialIdGenerator(state.identity.prefix, state.identity.nextSerial);
    for (const pair of state.bases) if (!Array.isArray(pair) || pair.length !== 2) throw new TypeError('Invalid base entry');
    const block = new StatBlock({ registry, events, ids, keys: state.bases.map(pair => pair[0]) });
    for (const [key, value] of state.bases) block.#bases.set(key, finite(value));
    for (const inputMod of state.modifiers) {
      const mod = block.#modifier(inputMod);
      if (block.#modifiers.has(mod.id)) throw new Error('Duplicate modifier: ' + mod.id);
      if (mod.id.startsWith(state.identity.prefix + ':')) {
        const serial = Number(mod.id.slice(state.identity.prefix.length + 1));
        if (!Number.isSafeInteger(serial) || serial < 1 || serial >= state.identity.nextSerial || mod.id !== state.identity.prefix + ':' + serial) throw new Error('Invalid snapshot modifier ID');
      }
      block.#modifiers.set(mod.id, mod);
    }
    // Validate arithmetic for every stat before any listener can observe restoration.
    for (const key of block.#bases.keys()) block.get(key);
    const payloads = [...block.#bases.keys()].map(key => freezeData({ key, previous: null, current: block.get(key), cause: 'block.restored' }));
    for (const payload of payloads) events.publish('stat.changed', payload);
    return block;
  }
}
