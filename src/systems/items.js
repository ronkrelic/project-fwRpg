/**
 * Item definitions and the first gameplay ledger, built only on core services.
 * A game registers definitions once, then routes every inventory/currency edit
 * through InventoryLedger. Immutable views can be safely held by observers.
 * Save snapshot() through a StorageAdapter and restore it with the same definitions.
 * Hand-editing note: changing the persisted shape requires a new version/migration;
 * changing maxStack changes capacity accounting for every saved count of that type.
 * Version 2 persists generic, source-owned capacity exemptions independently of
 * equipment, so a full pack can be restored before loadouts. Version 1 migrates
 * with no exemptions. Reserve one source name per exemption owner.
 * @module systems/items
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { assertTransactionWritable, runTransaction } from '../core/transactions.js';
import { SerialIdGenerator } from '../core/identity.js';

/** Require an integer quantity without precision loss. */
function quantity(value, minimum = 1) {
  // Safe integers prevent silent rounding in counts, balances and capacity arithmetic.
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Invalid quantity');
  return value;
}

/** Parse a canonical issuer:number identity without coercing malformed aliases. */
function instanceSerial(serial) {
  assertKey(serial);
  const parts = /^([^:]+):([1-9][0-9]*)$/.exec(serial);
  if (!parts || !Number.isSafeInteger(Number(parts[2])) || serial !== parts[1] + ':' + Number(parts[2])) throw new Error('Invalid instance serial: ' + serial);
  return { prefix: parts[1], number: Number(parts[2]) };
}

/** Validate item data; registration and unknown-key errors belong to the registry. */
function validateDefinition(definition) {
  // Validate only system-owned fields; arbitrary additional JSON fields belong to the game.
  assertKey(definition.key);
  assertKey(definition.name);
  if (typeof definition.stackable !== 'boolean') throw new TypeError('Item stackable must be boolean');
  if (definition.stackable) quantity(definition.maxStack);
  if (definition.tags !== undefined && (!Array.isArray(definition.tags) || definition.tags.some(tag => typeof tag !== 'string'))) {
    throw new TypeError('Item tags must be strings');
  }
  return definition;
}

/**
 * Register a plain item definition, preserving arbitrary JSON fields.
 * @param {object} registry Existing DefinitionRegistry. @param {object} definition Item data.
 * @returns {object} Frozen definition. @throws {Error} Invalid fields/JSON or duplicate key.
 */
export function registerItem(registry, definition) {
  // Validate gameplay fields first; the core registry owns duplicate checks,
  // JSON isolation and freezing. Do not introduce a second definition store.
  validateDefinition(definition);
  return registry.register(definition.key, definition);
}

/**
 * Authoritative counts, unique instances and named currency counters.
 * Capacity counts slots: ceil(count / maxStack) per type, one per nonexempt unique instance.
 * Counts are stored once; stack slots are derived, never separately mutable.
 * Give each ledger an exclusive identity generator with a distinct prefix.
 * No clock or random source is needed: these operations are deterministic.
 */
export class InventoryLedger {
  #exchanging = false;
  #registry;
  #events;
  #ids;
  #capacity;
  #plans = new WeakMap();
  #stacks = new Map();
  #instances = new Map();
  #counters = new Map();
  #exemptions = new Map();

  /** @param {{registry: object, events: object, ids: object, capacity?: number|null}} options Inject core services.
   * Construct an empty ledger. Dependencies are mandatory; capacity is null or a nonnegative safe integer.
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

  #emit(topic, payload) {
    // Observers receive their own frozen data, never a mutable path into this ledger.
    this.#events.publish(topic, freezeData(copyData(payload)));
  }

  /** @returns {number|null} Slot limit; null means unlimited. */
  get capacity() {
    // The limit is fixed for this ledger; restored ledgers take their saved limit.
    return this.#capacity;
  }

  /** @returns {number} Occupied slots, independent of currency. */
  get usedCapacity() {
    // No slot array is stored: compact stack packing is a calculation over counts.
    // If adding explicit slot positions later, choose one authority, not two ledgers.
    // A serial exempted by several owners still frees exactly one slot.
    const exempt = new Set([...this.#exemptions.values()].flatMap(serials => [...serials]));
    let slots = this.#instances.size - exempt.size;
    for (const [key, count] of this.#stacks) slots += Math.ceil(count / this.#definition(key).maxStack);
    return slots;
  }

  /**
   * Read one owner's exemption serials without exposing mutable bookkeeping.
   * @param {string} source Owner's reserved namespace. @returns {string[]} Detached serials.
   * @throws {TypeError} Invalid source; an absent source returns an empty array.
   */
  capacityExemptions(source) {
    assertKey(source);
    return [...(this.#exemptions.get(source) ?? [])];
  }

  /**
   * Replace one owner's exemptions as a single capacity-checked proposal.
   * Ownership stays here; this only changes slot accounting, never stack packing.
   * Multiple owners may exempt a serial; clearing one must not clear another.
   * No events are emitted: bridges stage this before publishing their own batch.
   * Hand-editors: keep the rollback before throwing, and never exempt absent IDs.
   * @param {string} source Stable owner namespace. @param {string[]} serials Owned unique IDs; [] clears.
   * @returns {void} No result. @throws {Error} Invalid/duplicate/missing IDs or capacity exceeded; no mutation.
   */
  setCapacityExemptions(source, serials) {
    this.#assertWritable();
    assertKey(source);
    if (!Array.isArray(serials)) throw new TypeError('Exemption serials required');
    const next = new Set();
    for (const serial of serials) {
      assertKey(serial);
      if (!this.#instances.has(serial)) throw new Error('Unknown instance: ' + serial);
      if (next.has(serial)) throw new Error('Duplicate exemption serial: ' + serial);
      next.add(serial);
    }
    const previous = this.#exemptions;
    this.#exemptions = new Map(previous);
    if (next.size) this.#exemptions.set(source, next); else this.#exemptions.delete(source);
    if (this.#capacity !== null && this.usedCapacity > this.#capacity) {
      this.#exemptions = previous;
      throw new RangeError('Inventory capacity exceeded');
    }
  }

  /** @returns {object} Frozen named currency fields, including explicitly set zero balances. */
  get counters() {
    // Object.fromEntries keeps special currency names as own data properties.
    return freezeData(Object.fromEntries(this.#counters));
  }

  /** Check whether adding count of a type would fit; invalid input still throws.
   * @param {string} key Registered item key. @param {number} count Positive safe integer.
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

  /** Add a stackable count atomically, splitting into derived slots at maxStack. @returns {number} New total.
   * @param {string} key Stackable key. @param {number} count Positive safe integer.
   * @returns {number} New total. @throws {Error} Unknown/wrong type, invalid quantity, overflow or full capacity. */
  add(key, count = 1) {
    this.#assertWritable();
    if (!this.#definition(key).stackable) throw new Error('Use create for unique items: ' + key);
    if (!this.canAdd(key, count)) throw new RangeError('Inventory capacity exceeded');
    // All validation precedes this write, so failed adds cannot leave partial stock.
    const total = this.count(key) + count;
    this.#stacks.set(key, total);
    this.#emit('item.added', { key, count, total });
    return total;
  }

  /** Create and add one unique instance with isolated arbitrary data. @returns {object} Frozen instance.
   * @param {string} key Unique item key. @param {object} data JSON instance fields (separate from identity).
   * @returns {object} Frozen {key, serial, data}. @throws {Error} Invalid data/type, full capacity or exhausted/duplicate ID. */
  create(key, data = {}) {
    this.#assertWritable();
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

  /**
   * Owner-authorized amendment: replace the payload of an instance held here.
   * The ledger is the identity AND data authority for what it holds. Read-state
   * and inscriptions are game-authored data in its care, so edits owe the same
   * JSON validation and isolation as a mint. Replace wholesale, never merge:
   * implicit patch rules would hide policy; games wanting a merge spread data.
   * @param {string} serial Exact identity already present in THIS ledger.
   * @param {object} data Complete replacement JSON object, not a partial patch.
   * @returns {object} Deeply frozen {key, serial, data} with unchanged identity.
   * @throws {Error|TypeError} Unknown serial or invalid payload; no mutation/event.
   */
  updateInstanceData(serial, data) {
    this.#assertWritable();
    assertKey(serial);
    const previous = this.#instances.get(serial);
    if (!previous) throw new Error('Unknown instance: ' + serial);
    const stored = copyData(data);
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) throw new TypeError('Instance data must be an object');
    // Never spread caller fields into identity. A data.serial is merely data.
    const instance = freezeData({ key: previous.key, serial: previous.serial, data: stored });
    this.#instances.set(serial, instance);
    // Commit before synchronous notification, just like create/removeInstance.
    // Observers must not mutate linked authorities; a throwing observer cannot
    // undo this committed update. EventBus isolates listener exceptions.
    this.#emit('item.updated', instance);
    // The fifth amendment also stages this exact verb through planTransaction;
    // its legacy direct-call return value and notification remain unchanged.
    return instance;
  }

  /** Remove a stackable count; insufficient stock throws without changing anything.
   * @param {string} key Stackable key. @param {number} count Positive safe integer.
   * @returns {number} Remaining total. @throws {Error} Unknown/wrong type, invalid count or insufficient stock. */
  remove(key, count = 1) {
    this.#assertWritable();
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

  /** Remove exactly one instance by serial; missing serials throw. @returns {object} Removed instance.
   * @param {string} serial Exact generated identity.
   * @returns {object} Removed immutable instance. @throws {Error} Invalid or absent serial. */
  removeInstance(serial) {
    this.#assertWritable();
    assertKey(serial);
    const instance = this.#instances.get(serial);
    if (!instance) throw new Error('Unknown instance: ' + serial);
    // Delete before notifying: synchronous listeners must observe committed state.
    // Never rewind IDs on removal; removed serials must not be reused after a save.
    this.#instances.delete(serial);
    // Removal retires every exemption; stale identities must never inflate free space.
    for (const [source, serials] of this.#exemptions) {
      serials.delete(serial);
      if (!serials.size) this.#exemptions.delete(source);
    }
    this.#emit('item.removed', { key: instance.key, count: 1, total: this.count(instance.key), instance });
    return instance;
  }


  /**
   * Owner-authorized amendment: import one existing unique identity, never mint it.
   * A serial belongs to the instance; a ledger is its location, not its issuer.
   * Foreign prefixes leave our generator unchanged. Our own prefix must refer to
   * an already-issued serial below our high-water mark, preventing future reuse.
   * Removal leaves the generator advanced and retires capacity exemptions;
   * re-import requires free capacity and no collision, and restores NO exemptions.
   * Games must keep issuer prefixes distinct; there is no global identity service.
   * @param {object} instance Exact {key,serial,data} JSON record from its old ledger.
   * @returns {object} Isolated deeply frozen instance with the SAME serial.
   * @throws {Error} Invalid definition/serial/data, collision or capacity; no mutation.
   */
  importInstance(instance) {
    this.#assertWritable();
    const stored = copyData(instance);
    if (!stored || Object.keys(stored).sort().join(',') !== 'data,key,serial') throw new TypeError('Instance record required');
    const { key, serial, data } = stored;
    if (this.#definition(key).stackable) throw new Error('Import requires unique item: ' + key);
    const { prefix, number } = instanceSerial(serial);
    const identity = this.#ids.snapshot();
    if (prefix === identity.prefix && number >= identity.nextSerial) throw new Error('Unissued local serial: ' + serial);
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Instance data must be an object');
    if (this.#instances.has(serial)) throw new Error('Duplicate instance serial: ' + serial);
    if (!this.canAdd(key)) throw new RangeError('Inventory capacity exceeded');
    // Copy, identity, type and capacity checks ALL precede the single map write.
    const result = freezeData(stored);
    this.#instances.set(serial, result);
    this.#emit('item.added', { key, count: 1, total: this.count(key), instance: result });
    return result;
  }

  /**
   * Owner-authorized two-ledger seam: declarative commands, not user callbacks.
   * This extends exchangeStack's real-operation draft/install/publish discipline.
   * No external code runs between validation and installation: both private maps
   * are installed before the FIRST event. Any pre-commit error discards BOTH drafts
   * and ALL queued events. Existing single-ledger methods retain synchronous events.
   * Observers may read but MUST NOT mutate linked authorities during publication;
   * EventBus isolates throwing observers, so notification failures cannot roll back.
   * Hand-editors: never publish inside the install loop or expose draft references.
   * Only these fixed commands are allowed; adding create would also require an
   * explicit generator-commit policy. Imports do not advance either generator.
   * @param {InventoryLedger} source First authority, distinct from destination.
   * @param {InventoryLedger} destination Second authority.
   * @param {object} commands {source:[],destination:[]}; commands are {type,item,count},
   * {type,serial}, {type,instance}, or {type,name,delta} for add/remove,
   * removeInstance, importInstance, and changeCurrency respectively.
   * @param {object} options {validateOnly?:boolean}; true discards validated drafts.
   * @returns {void} Publishes ordinary ledger events in command order after commit.
   * @throws {Error} Invalid commands, reentry or either ledger's validation failure.
   */
  static transact(source, destination, commands, { validateOnly = false } = {}) {
    if (!(source instanceof InventoryLedger) || !(destination instanceof InventoryLedger)) throw new TypeError('Two ledgers required');
    if (source === destination) throw new Error('Self-transfer is not allowed');
    if (typeof validateOnly !== 'boolean') throw new TypeError('validateOnly must be boolean');
    if (source.#exchanging || destination.#exchanging) throw new Error('Ledger exchange already in progress');
    const plan = copyData(commands);
    if (!plan || Object.keys(plan).sort().join(',') !== 'destination,source'
      || !Array.isArray(plan.source) || !Array.isArray(plan.destination)) throw new TypeError('Transaction command arrays required');
    // Compatibility wrapper: the original command vocabulary and side names stay
    // intact, but the general coordinator now owns commit/publication ordering.
    for (const side of ['source', 'destination']) {
      for (const command of plan[side]) {
        if (command?.type === 'updateInstanceData') throw new TypeError('Invalid transaction command');
      }
    }
    runTransaction([
      { name: 'Ledger transaction source', authority: source, request: plan.source },
      { name: 'Ledger transaction destination', authority: destination, request: plan.destination }
    ], { validateOnly });
  }

  /**
   * Fifth additive amendment: importInstance preserved identity, transact staged
   * two ledgers, updateInstanceData preserved identity while replacing payloads;
   * now those same draft/install/publish idioms join ANY authority's transaction.
   * Planning never mutates this ledger, its generator, or an earlier plan's draft.
   * All refusals happen NOW. No arbitrary callback or identity allocation is a
   * command: create would require an explicit generator-commit policy.
   * @param {object[]} commands Ordered legacy transact commands plus
   * {type:'updateInstanceData',serial,data} for complete replacement JSON data.
   * @param {object} previous Optional same-authority token supplied by coordinator.
   * @returns {object} Frozen opaque token; representations remain ledger-private.
   * @throws {Error} Invalid command, data, identity, capacity, stock or reentry.
   */
  planTransaction(commands, previous) {
    if (this.#exchanging) throw new Error('Ledger exchange already in progress');
    const input = copyData(commands);
    if (!Array.isArray(input)) throw new TypeError('Transaction command array required');
    const prior = previous === undefined ? null : this.#plans.get(previous);
    if (previous !== undefined && !prior) throw new TypeError('Unknown ledger plan');
    const notices = [];
    // Restore only into a disposable authority with a private event collector.
    // Repeated enrollment starts from the prior draft WITHOUT editing that draft.
    const draft = InventoryLedger.restore((prior?.draft ?? this).snapshot(), {
      registry: this.#registry,
      events: { publish(topic, payload) { notices.push([topic, payload]); return []; } }
    });
    notices.length = 0; // ledger.restored is staging, not a gameplay notification.
    for (const command of input) {
      const shapes = { add: 'count,item,type', remove: 'count,item,type',
        removeInstance: 'serial,type', importInstance: 'instance,type',
        changeCurrency: 'delta,name,type', updateInstanceData: 'data,serial,type' };
      if (!command || !Object.hasOwn(shapes, command.type)
        || Object.keys(command).sort().join(',') !== shapes[command.type]) throw new TypeError('Invalid transaction command');
      try {
        if (command.type === 'add') draft.add(command.item, command.count);
        else if (command.type === 'remove') draft.remove(command.item, command.count);
        else if (command.type === 'removeInstance') draft.removeInstance(command.serial);
        else if (command.type === 'importInstance') draft.importInstance(command.instance);
        else if (command.type === 'updateInstanceData') draft.updateInstanceData(command.serial, command.data);
        else draft.changeCurrency(command.name, command.delta);
      } catch (cause) {
        const key = command.item ?? command.serial ?? command.name ?? command.instance?.serial;
        throw new Error(command.type + ' ' + key + ': ' + cause.message, { cause });
      }
    }
    if (!Number.isSafeInteger(draft.usedCapacity)) throw new RangeError('Capacity arithmetic overflow');
    const token = Object.freeze({});
    // A WeakMap keeps drafts and notices opaque, transient and out of snapshots.
    this.#plans.set(token, { draft, notices });
    return token;
  }

  /**
   * Install a token produced above in this same synchronous coordinator call.
   * LAW: installing never refuses. Only private assignments live here; all
   * validation ran in planTransaction. Invalid/stale tokens are programmer bugs,
   * not recoverable gameplay refusals. Hand-editors: no events or callbacks here.
   * @param {object} plan Valid opaque token. @returns {void} No result.
   * @throws {Error} Only a contract defect; no compensation is attempted.
   */
  installTransaction(plan) {
    const { draft } = this.#plans.get(plan);
    this.#stacks = draft.#stacks;
    this.#instances = draft.#instances;
    this.#counters = draft.#counters;
    this.#exemptions = draft.#exemptions;
  }

  /**
   * Publish only this operation's ordinary notices, after ALL installs.
   * Payloads were copied/frozen by the draft's existing mutation verbs; no restore
   * or transaction event escapes. EventBus isolates throwing observers. Linked
   * authorities stay guarded until the LAST participant has finished publishing.
   * @param {object} plan Valid opaque token. @returns {void} No result.
   * @throws {Error} Only a broken participant/event-service contract.
   */
  publishTransaction(plan) {
    for (const [topic, payload] of this.#plans.get(plan).notices) this.#events.publish(topic, payload);
  }

  /** Refuse ordinary mutation of this linked authority before any write. */
  #assertWritable() {
    assertTransactionWritable(this);
    if (this.#exchanging) throw new Error('Ledger exchange already in progress');
  }

  /** @returns {number} Total units of a registered type, zero if absent.
   * @param {string} key Registered key. @returns {number} Units, not slots.
   * @throws {Error} Unknown or invalid definition. */
  count(key) {
    if (this.#definition(key).stackable) return this.#stacks.get(key) ?? 0;
    // Unique totals are derived from the instance map, never maintained as a second counter.
    let count = 0;
    for (const instance of this.#instances.values()) if (instance.key === key) count++;
    return count;
  }

  /** @returns {object|undefined} Immutable instance, or undefined if absent.
   * @param {string} serial Exact identity. @returns {object|undefined} Frozen instance or no match.
   * @throws {TypeError} Empty/nonstring serial. */
  getInstance(serial) {
    // Returning the stored instance is safe because creation and restore deep-freeze it.
    assertKey(serial);
    return this.#instances.get(serial);
  }

  /** @returns {object} Immutable count records and instances, in insertion order.
   * @returns {{stacks: object[], instances: object[]}} Deeply frozen view; not a live mutable collection.
   * @throws {Error} None for a valid ledger. */
  list() {
    // Fresh containers plus frozen records prevent callers from editing collection state.
    return freezeData({ stacks: [...this.#stacks].map(([key, count]) => ({ key, count })), instances: [...this.#instances.values()] });
  }

  /** @returns {number} Named currency balance, zero if not yet set.
   * @param {string} name Currency name. @returns {number} Nonnegative safe integer, zero if absent.
   * @throws {TypeError} Invalid name. */
  currency(name) {
    // Reading an absent currency returns zero without creating a counter or emitting an event.
    assertKey(name);
    return this.#counters.get(name) ?? 0;
  }

  /** Set a nonnegative integer balance; currency is not an item and occupies no slots.
   * @param {string} name Currency name. @param {number} value Nonnegative safe integer.
   * @returns {number} Balance. @throws {Error} Invalid name or value; no state change on error. */
  setCurrency(name, value) {
    this.#assertWritable();
    assertKey(name);
    quantity(value, 0);
    const previous = this.currency(name);
    // Counters are ledger fields, not item definitions. Keep explicit zero values
    // so persistence does not silently lose the game's named currency configuration.
    this.#counters.set(name, value);
    this.#emit('currency.changed', { name, previous, value, delta: value - previous });
    return value;
  }

  /** Credit or debit a named balance; overdrafts and unsafe integers throw.
   * @param {string} name Currency name. @param {number} delta Signed safe integer.
   * @returns {number} New balance. @throws {Error} Invalid delta, overdraft or overflow. */
  changeCurrency(name, delta) {
    this.#assertWritable();
    // Reuse the set path so debits, credits and absolute assignments share validation/events.
    if (!Number.isSafeInteger(delta)) throw new RangeError('Invalid currency delta');
    return this.setCurrency(name, this.currency(name) + delta);
  }

  /**
   * Query the ledger's authoritative item kind without exposing its registry.
   * @param {string} key Registered item key. @returns {boolean} Stackable kind.
   * @throws {Error} Unknown key or invalid definition; no mutation or events.
   */
  isStackable(key) { return this.#definition(key).stackable; }

  /**
   * Exchange stack units and one currency counter as one ledger commit.
   * The additive recipe overload accepts {inputs:[{item,quantity}], output:{item,quantity}}
   * and optional {validateOnly:true} as its second argument. It removes ALL inputs
   * before granting output, allowing freed slots to satisfy final capacity. Repeated
   * inputs reject; output may also be an input, but cannot fund its own consumption.
   * The additive grant/batch form {inputs:[], outputs:[{item,quantity}, ...]}
   * permits empty inputs, but requires nonempty outputs. Old recipe/trade forms
   * retain their validation. This keeps gathering capacity and commit authority
   * here: never loop live add calls for a multi-yield harvest. All additions run
   * on the same invisible draft; a later overflow discards every earlier yield.
   * Validation-only runs the identical draft path without writes or notifications.
   * No currency counter is invented for recipes. The old four-argument trade call
   * remains unchanged. Hand-editors: never loop committing exchanges to make a recipe;
   * that would publish partially consumed inventory and could not be rolled back.
   * A disposable ledger executes the real add/remove/changeCurrency operations;
   * only their validated result is installed. No capacity arithmetic is copied.
   * Observers see BOTH final balances even in the first ordinary ledger event.
   * Hand-editors: keep all fallible work before the map assignments. Synchronous
   * observers may read, but must not mutate linked authorities during publication.
   * @param {string|object} key Stackable key or recipe exchange data.
   * @param {number|object} count Signed units or optional {validateOnly:boolean}.
   * @param {string} currency Counter key. @param {number} delta Signed currency change.
   * @returns {void} No result; publishes ordinary item then currency events once.
   * @throws {Error} Invalid quantity/type, capacity, overdraft, overflow or reentry;
   * rejected exchanges change nothing and publish nothing.
   */
  exchangeStack(key, count, currency, delta) {
    this.#assertWritable();
    if (this.#exchanging) throw new Error('Ledger exchange already in progress');
    const batch = typeof key === 'object' && key !== null;
    let recipe; let outputs;
    if (batch) {
      recipe = copyData(key);
      // Presence selects the new form; mixing singular and plural is an error.
      const multiple = Object.hasOwn(recipe, 'outputs');
      const allowed = multiple ? ['inputs', 'outputs'] : ['inputs', 'output'];
      if (Object.keys(recipe).some(name => !allowed.includes(name))
        || !Array.isArray(recipe.inputs) || (!multiple && !recipe.inputs.length)
        || (multiple ? !Array.isArray(recipe.outputs) || !recipe.outputs.length : !recipe.output)) throw new TypeError('Invalid stack exchange recipe');
      outputs = multiple ? recipe.outputs : [recipe.output];
      if (count !== undefined && (!count || typeof count !== 'object' || Array.isArray(count)
        || Object.keys(count).some(name => name !== 'validateOnly')
        || (count.validateOnly !== undefined && typeof count.validateOnly !== 'boolean'))) throw new TypeError('Invalid exchange options');
      if (currency !== undefined || delta !== undefined) throw new TypeError('Recipe exchanges have no currency arguments');
      const seen = new Set();
      for (const value of [...recipe.inputs, ...outputs]) {
        if (!value || typeof value !== 'object' || Array.isArray(value)
          || Object.keys(value).sort().join(',') !== 'item,quantity') throw new TypeError('Invalid exchange item');
        assertKey(value.item); quantity(value.quantity);
      }
      for (const input of recipe.inputs) {
        if (seen.has(input.item)) throw new Error('Duplicate exchange input: ' + input.item);
        seen.add(input.item);
      }
    } else if (!Number.isSafeInteger(count) || count === 0) throw new RangeError('Invalid exchange count');
    this.#exchanging = true;
    try {
      const notifications = [];
      const draft = InventoryLedger.restore(this.snapshot(), {
        registry: this.#registry,
        events: { publish(topic, payload) { notifications.push([topic, payload]); return []; } }
      });
      // Restore is staging, not a real replacement notification.
      notifications.length = 0;
      if (batch) {
        // Draft removals are invisible; a later shortage/capacity failure discards
        // the whole draft and its queued events, including earlier removals.
        for (const input of recipe.inputs) draft.remove(input.item, input.quantity);
        // Only install the draft after the LAST output has passed ledger validation.
        for (const output of outputs) draft.add(output.item, output.quantity);
        if (count?.validateOnly) return;
      } else {
        if (count > 0) draft.add(key, count);
        else draft.remove(key, -count);
        draft.changeCurrency(currency, delta);
      }
      this.#stacks = draft.#stacks;
      this.#counters = draft.#counters;
      for (const [topic, payload] of notifications) this.#emit(topic, payload);
    } finally { this.#exchanging = false; }
  }

  /** @returns {object} Isolated JSON snapshot for any StorageAdapter. Definitions stay in the registry.
   * @returns {object} Mutable detached JSON data; includes identity high-water mark and explicit zero counters.
   * @throws {Error} Invalid injected generator snapshot (generator must follow core contract). */
  snapshot() {
    // Detach even frozen instance data so save editors cannot affect the running ledger.
    const state = { version: 2, exemptions: [...this.#exemptions].map(([source, serials]) => [source, [...serials]]), capacity: this.#capacity, ...this.list(), counters: this.counters, identity: this.#ids.snapshot() };
    // Additive import provenance is derived, NOT another identity authority. Local
    // records keep their exact old shape and old strict prefix checks. A foreign
    // record is explicitly marked so a typo in a formerly local save still fails.
    // Hand-editors: preserve foreign:true AND the serial; never rewrite its issuer.
    // No new format number or migration label is introduced for this amendment.
    state.instances = state.instances.map(instance => instanceSerial(instance.serial).prefix === state.identity.prefix
      ? instance : { ...instance, foreign: true });
    return copyData(state);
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
    if (!state || ![1, 2].includes(state.version) || !Array.isArray(state.stacks) || !Array.isArray(state.instances)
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
      // Owner-authorized imports keep the issuer identity, not this location's.
      // Explicit provenance preserves legacy rejection of accidental foreign IDs.
      if (instance.foreign === true) {
        const parsed = instanceSerial(serial);
        if (parsed.prefix === state.identity.prefix || ledger.#instances.has(serial)) throw new Error('Invalid foreign serial: ' + serial);
      } else {
        // Local high-water validation is unchanged, including legacy aliases.
        const number = Number(serial.slice(state.identity.prefix.length + 1));
        if (serial !== state.identity.prefix + ':' + number || !Number.isSafeInteger(number) || number < 1
          || number >= state.identity.nextSerial || ledger.#instances.has(serial)) throw new Error('Invalid snapshot serial: ' + serial);
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Invalid instance data');
      ledger.#instances.set(serial, freezeData({ key, serial, data }));
    }
    // Load every source before checking capacity: a valid save may own more
    // instances than pack slots, with their exemptions supplied by different owners.
    if (state.version === 1 && Object.hasOwn(state, 'exemptions')) throw new TypeError('Invalid legacy exemptions');
    if (state.version === 2) {
      if (!Array.isArray(state.exemptions)) throw new TypeError('Invalid snapshot exemptions');
      for (const pair of state.exemptions) {
        if (!Array.isArray(pair) || pair.length !== 2) throw new TypeError('Invalid exemption entry');
        const [source, serials] = pair;
        assertKey(source);
        if (ledger.#exemptions.has(source) || !Array.isArray(serials) || !serials.length) throw new Error('Invalid exemption source');
        const ids = new Set();
        for (const serial of serials) {
          assertKey(serial);
          if (!ledger.#instances.has(serial) || ids.has(serial)) throw new Error('Invalid exemption serial');
          ids.add(serial);
        }
        ledger.#exemptions.set(source, ids);
      }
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
