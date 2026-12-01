import { assertKey, copyData, freezeData } from '../core/data.js';
import { SerialIdGenerator } from '../core/identity.js';

/** Require an integer quantity without precision loss. */
function quantity(value, minimum = 1) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Invalid quantity');
  return value;
}

/** Validate item data; registration and unknown-key errors belong to the registry. */
function validateDefinition(definition) {
  assertKey(definition.key);
  assertKey(definition.name);
  if (typeof definition.stackable !== 'boolean') throw new TypeError('Item stackable must be boolean');
  if (definition.stackable) quantity(definition.maxStack);
  if (definition.tags !== undefined && (!Array.isArray(definition.tags) || definition.tags.some(tag => typeof tag !== 'string'))) {
    throw new TypeError('Item tags must be strings');
  }
  return definition;
}

/** Register a plain item definition, preserving arbitrary JSON fields. @returns {object} Frozen definition. */
export function registerItem(registry, definition) {
  validateDefinition(definition);
  return registry.register(definition.key, definition);
}

/**
 * Authoritative counts, unique instances and named currency counters.
 * Capacity counts slots: ceil(count / maxStack) per type, one per unique instance.
 * Counts are stored once; stack slots are derived, never separately mutable.
 * Give each ledger an exclusive identity generator with a distinct prefix.
 * No clock or random source is needed: these operations are deterministic.
 */
export class InventoryLedger {
  #registry;
  #events;
  #ids;
  #capacity;
  #stacks = new Map();
  #instances = new Map();
  #counters = new Map();

  /** @param {{registry: object, events: object, ids: object, capacity?: number|null}} options Inject core services. */
  constructor({ registry, events, ids, capacity = null }) {
    if (!registry || typeof registry.get !== 'function') throw new TypeError('Registry required');
    if (!events || typeof events.publish !== 'function') throw new TypeError('Event bus required');
    if (!ids || typeof ids.next !== 'function' || typeof ids.snapshot !== 'function') throw new TypeError('Identity generator required');
    if (capacity !== null) quantity(capacity, 0);
    this.#registry = registry;
    this.#events = events;
    this.#ids = ids;
    this.#capacity = capacity;
    Object.freeze(this);
  }

  #definition(key) {
    const definition = validateDefinition(this.#registry.get(key));
    if (definition.key !== key) throw new Error('Item definition key mismatch: ' + key);
    return definition;
  }

  #emit(topic, payload) { this.#events.publish(topic, freezeData(copyData(payload))); }

  /** @returns {number|null} Slot limit; null means unlimited. */
  get capacity() { return this.#capacity; }

 * Item definitions and the first gameplay ledger, built only on core services.
 * A game registers definitions once, then routes every inventory/currency edit
 * through InventoryLedger. Immutable views can be safely held by observers.
 * Save snapshot() through a StorageAdapter and restore it with the same definitions.
 * Hand-editing note: changing the persisted shape requires a new version/migration;
 * changing maxStack changes capacity accounting for every saved count of that type.
 * @module systems/items
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { SerialIdGenerator } from '../core/identity.js';

/** Require an integer quantity without precision loss. */
function quantity(value, minimum = 1) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Invalid quantity');
  return value;
}

/** Validate item data; registration and unknown-key errors belong to the registry. */
function validateDefinition(definition) {
  assertKey(definition.key);
  assertKey(definition.name);
  if (typeof definition.stackable !== 'boolean') throw new TypeError('Item stackable must be boolean');
  if (definition.stackable) quantity(definition.maxStack);
  if (definition.tags !== undefined && (!Array.isArray(definition.tags) || definition.tags.some(tag => typeof tag !== 'string'))) {
    throw new TypeError('Item tags must be strings');
  }
  return definition;
}

/** Register a plain item definition, preserving arbitrary JSON fields. @returns {object} Frozen definition. */
export function registerItem(registry, definition) {
  // Validate gameplay fields first; the core registry owns duplicate checks,
  // JSON isolation and freezing. Do not introduce a second definition store.
  validateDefinition(definition);
  return registry.register(definition.key, definition);
}

/**
 * Authoritative counts, unique instances and named currency counters.
 * Capacity counts slots: ceil(count / maxStack) per type, one per unique instance.
 * Counts are stored once; stack slots are derived, never separately mutable.
 * Give each ledger an exclusive identity generator with a distinct prefix.
 * No clock or random source is needed: these operations are deterministic.
 */
export class InventoryLedger {
  #registry;
  #events;
  #ids;
  #capacity;
  #stacks = new Map();
  #instances = new Map();
  #counters = new Map();

  /** @param {{registry: object, events: object, ids: object, capacity?: number|null}} options Inject core services. */
  /** Construct an empty ledger. Dependencies are mandatory; capacity is null or a nonnegative safe integer.
   * @throws {TypeError|RangeError} Missing services or invalid capacity. */
  constructor({ registry, events, ids, capacity = null }) {
    if (!registry || typeof registry.get !== 'function') throw new TypeError('Registry required');
    if (!events || typeof events.publish !== 'function') throw new TypeError('Event bus required');
    if (!ids || typeof ids.next !== 'function' || typeof ids.snapshot !== 'function') throw new TypeError('Identity generator required');
    if (capacity !== null) quantity(capacity, 0);
    // Keep service references, not copies of their state. The caller must reserve
    // this generator for this ledger; sharing a prefix across ledgers is unsafe.
    this.#registry = registry;
    this.#events = events;
    this.#ids = ids;
    this.#capacity = capacity;
    // Public properties cannot be patched in behind the methods. Private fields
    // remain writable by the methods, which are the only state mutation boundary.
    Object.freeze(this);
  }

  #definition(key) {
    // Always resolve through the registry, including read queries for absent types.
    // That preserves its clear unknown-key error instead of treating typos as zero.
    const definition = validateDefinition(this.#registry.get(key));
    if (definition.key !== key) throw new Error('Item definition key mismatch: ' + key);
    return definition;
  }

  #emit(topic, payload) { this.#events.publish(topic, freezeData(copyData(payload))); }

  /** @returns {number|null} Slot limit; null means unlimited. */
  get capacity() { return this.#capacity; }

  /** @returns {number} Occupied slots, independent of currency. */
  get usedCapacity() {
    // No slot array is stored: compact stack packing is a calculation over counts.
    // If adding explicit slot positions later, choose one authority, not two ledgers.
    let slots = this.#instances.size;
    for (const [key, count] of this.#stacks) slots += Math.ceil(count / this.#definition(key).maxStack);
    return slots;
  }

  /** @returns {object} Frozen named currency fields, including explicitly set zero balances. */
  get counters() { return freezeData(Object.fromEntries(this.#counters)); }

  /** Check whether adding count of a type would fit; invalid input still throws. */
  /** @param {string} key Registered item key. @param {number} count Positive safe integer.
   * @returns {boolean} Whether the entire addition fits. @throws {Error} Unknown key or invalid quantity. */
  canAdd(key, count = 1) {
    const definition = this.#definition(key);
    quantity(count);
    const current = this.count(key);
    quantity(current + count);
    // Existing partial stacks fill before another slot is needed. A large add may
    // span many maxStack-sized slots; it is not capped at one stack per type.
    const extra = definition.stackable
      ? Math.ceil((current + count) / definition.maxStack) - Math.ceil(current / definition.maxStack)
      : count;
    return this.#capacity === null || this.usedCapacity + extra <= this.#capacity;
  }

  /** Add a stackable count atomically, splitting into derived slots at maxStack. @returns {number} New total. */
  /** @param {string} key Stackable key. @param {number} count Positive safe integer.
   * @returns {number} New total. @throws {Error} Unknown/wrong type, invalid quantity, overflow or full capacity. */
  add(key, count = 1) {
    if (!this.#definition(key).stackable) throw new Error('Use create for unique items: ' + key);
    if (!this.canAdd(key, count)) throw new RangeError('Inventory capacity exceeded');
    // All validation precedes this write, so failed adds cannot leave partial stock.
    const total = this.count(key) + count;
    this.#stacks.set(key, total);
    this.#emit('item.added', { key, count, total });
    return total;
  }

  /** Create and add one unique instance with isolated arbitrary data. @returns {object} Frozen instance. */
  /** @param {string} key Unique item key. @param {object} data JSON instance fields (separate from identity).
   * @returns {object} Frozen {key, serial, data}. @throws {Error} Invalid data/type, full capacity or exhausted/duplicate ID. */
  create(key, data = {}) {
    if (this.#definition(key).stackable) throw new Error('Use add for stackable items: ' + key);
    const stored = copyData(data);
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) throw new TypeError('Instance data must be an object');
    if (!this.canAdd(key)) throw new RangeError('Inventory capacity exceeded');
    // Copy and capacity-check before consuming a serial. A failed operation should
    // not advance the generator under the documented exclusive-generator contract.
    const serial = this.#ids.next();
    assertKey(serial);
    if (this.#instances.has(serial)) throw new Error('Duplicate instance serial: ' + serial);
    const instance = freezeData({ key, serial, data: stored });
    this.#instances.set(serial, instance);
    this.#emit('item.added', { key, count: 1, total: this.count(key), instance });
    return instance;
  }

  /** Remove a stackable count; insufficient stock throws without changing anything. */
  /** @param {string} key Stackable key. @param {number} count Positive safe integer.
   * @returns {number} Remaining total. @throws {Error} Unknown/wrong type, invalid count or insufficient stock. */
  remove(key, count = 1) {
    if (!this.#definition(key).stackable) throw new Error('Use removeInstance for unique items: ' + key);
    quantity(count);
    const total = this.count(key) - count;
    if (total < 0) throw new RangeError('Insufficient item count: ' + key);
    // Empty types have no persisted entry; querying them still returns zero.
    if (total === 0) this.#stacks.delete(key);
    else this.#stacks.set(key, total);
    this.#emit('item.removed', { key, count, total });
    return total;
  }

  /** Remove exactly one instance by serial; missing serials throw. @returns {object} Removed instance. */
  /** @param {string} serial Exact generated identity.
   * @returns {object} Removed immutable instance. @throws {Error} Invalid or absent serial. */
  removeInstance(serial) {
    assertKey(serial);
    const instance = this.#instances.get(serial);
    if (!instance) throw new Error('Unknown instance: ' + serial);
    // Delete before notifying: synchronous listeners must observe committed state.
    // Never rewind IDs on removal; removed serials must not be reused after a save.
    this.#instances.delete(serial);
    this.#emit('item.removed', { key: instance.key, count: 1, total: this.count(instance.key), instance });
    return instance;
  }

  /** @returns {number} Total units of a registered type, zero if absent. */
  /** @param {string} key Registered key. @returns {number} Units, not slots.
   * @throws {Error} Unknown or invalid definition. */
  count(key) {
    if (this.#definition(key).stackable) return this.#stacks.get(key) ?? 0;
    let count = 0;
    for (const instance of this.#instances.values()) if (instance.key === key) count++;
    return count;
  }

  /** @returns {object|undefined} Immutable instance, or undefined if absent. */
  /** @param {string} serial Exact identity. @returns {object|undefined} Frozen instance or no match.
   * @throws {TypeError} Empty/nonstring serial. */
  getInstance(serial) { assertKey(serial); return this.#instances.get(serial); }

  /** @returns {object} Immutable count records and instances, in insertion order. */
  /** @returns {{stacks: object[], instances: object[]}} Deeply frozen view; not a live mutable collection.
   * @throws {Error} None for a valid ledger. */
  list() {
    return freezeData({ stacks: [...this.#stacks].map(([key, count]) => ({ key, count })), instances: [...this.#instances.values()] });
  }

  /** @returns {number} Named currency balance, zero if not yet set. */
  /** @param {string} name Currency name. @returns {number} Nonnegative safe integer, zero if absent.
   * @throws {TypeError} Invalid name. */
  currency(name) { assertKey(name); return this.#counters.get(name) ?? 0; }

  /** Set a nonnegative integer balance; currency is not an item and occupies no slots. */
  /** @param {string} name Currency name. @param {number} value Nonnegative safe integer.
   * @returns {number} Balance. @throws {Error} Invalid name or value; no state change on error. */
  setCurrency(name, value) {
    assertKey(name);
    quantity(value, 0);
    const previous = this.currency(name);
    // Counters are ledger fields, not item definitions. Keep explicit zero values
    // so persistence does not silently lose the game's named currency configuration.
    this.#counters.set(name, value);
    this.#emit('currency.changed', { name, previous, value, delta: value - previous });
    return value;
  }

  /** Credit or debit a named balance; overdrafts and unsafe integers throw. */
  /** @param {string} name Currency name. @param {number} delta Signed safe integer.
   * @returns {number} New balance. @throws {Error} Invalid delta, overdraft or overflow. */
  changeCurrency(name, delta) {
    if (!Number.isSafeInteger(delta)) throw new RangeError('Invalid currency delta');
    return this.setCurrency(name, this.currency(name) + delta);
  }

  /** @returns {object} Isolated JSON snapshot for any StorageAdapter. Definitions stay in the registry. */
  /** @returns {object} Mutable detached JSON data; includes identity high-water mark and explicit zero counters.
   * @throws {Error} Invalid injected generator snapshot (generator must follow core contract). */
  snapshot() {
    return copyData({ version: 1, capacity: this.#capacity, ...this.list(), counters: this.counters, identity: this.#ids.snapshot() });
  }

  /**
   * Restore a new ledger atomically; no partial item events are published.
   * Validates the identity high-water mark, including gaps left by removed instances.
   * @param {object} snapshot JSON state. @param {{registry: object, events: object}} services
   * @returns {InventoryLedger} New authoritative ledger; publishes ledger.restored once.
   * @throws {Error} Unsupported/malformed state, missing definitions, unsafe serials or excess capacity.
   */
  static restore(snapshot, { registry, events }) {
    const state = copyData(snapshot);
    if (!state || state.version !== 1 || !Array.isArray(state.stacks) || !Array.isArray(state.instances)
      || !state.counters || typeof state.counters !== 'object' || Array.isArray(state.counters)
      || !state.identity || !Object.hasOwn(state, 'capacity')) throw new TypeError('Invalid ledger snapshot');
    // Rebuild off to the side: malformed saves never alter an existing ledger or
    // emit misleading per-item notifications. Preserve nextSerial, not size + 1.
    if (typeof state.identity.prefix !== 'string' || !Number.isSafeInteger(state.identity.nextSerial)) {
      throw new TypeError('Invalid snapshot identity');
    }
    const ids = new SerialIdGenerator(state.identity.prefix, state.identity.nextSerial);
    const ledger = new InventoryLedger({ registry, events, ids, capacity: state.capacity });
    for (const { key, count } of state.stacks) {
      if (!ledger.#definition(key).stackable || ledger.#stacks.has(key)) throw new Error('Invalid snapshot stack: ' + key);
      quantity(count);
      ledger.#stacks.set(key, count);
    }
    for (const instance of state.instances) {
      const { key, serial, data } = instance;
      if (ledger.#definition(key).stackable) throw new Error('Invalid snapshot instance: ' + key);
      assertKey(serial);
      // Require canonical prefix:positiveInteger and a high-water mark above every
      // retained serial. This rejects aliases such as leading zeroes and collisions.
      const number = Number(serial.slice(state.identity.prefix.length + 1));
      if (serial !== state.identity.prefix + ':' + number || !Number.isSafeInteger(number) || number < 1
        || number >= state.identity.nextSerial || ledger.#instances.has(serial)) throw new Error('Invalid snapshot serial: ' + serial);
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Invalid instance data');
      ledger.#instances.set(serial, freezeData({ key, serial, data }));
    }
    for (const [name, value] of Object.entries(state.counters)) {
      assertKey(name);
      quantity(value, 0);
      ledger.#counters.set(name, value);
    }
    if (ledger.capacity !== null && ledger.usedCapacity > ledger.capacity) throw new RangeError('Inventory capacity exceeded');
    // Observers receive one immutable complete replacement view, only after every
    // count, instance, counter and capacity invariant has been validated.
    ledger.#emit('ledger.restored', ledger.snapshot());
    return ledger;
  }
}
