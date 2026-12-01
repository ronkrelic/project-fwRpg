/**
 * Equipment bridges injected item and stat authorities without copying either.
 * Definitions use equipment: {slot, effects: [{key, type, value}]} on an item.
 * Equipment data is validated at equip/restore, not item registration: games may
 * register items before slots/stats, and ordinary items need no equipment fields.
 *
 * Equipped instances remain owned AND capacity-counted by InventoryLedger.
 * Hide them from a pack by filtering ledger.list().instances with isEquipped;
 * unequip never needs spare capacity. Do not change this to remove/create: that
 * would lose serial continuity and create a second ownership boundary.
 *
 * One loadout controls an instance on a linked StatBlock. Reserve equipment:
 * modifier IDs/sources for this bridge; use distinct ledger identity prefixes.
 * Games must unequip before removing/transferring ledger instances, changing
 * their definitions, or resetting/removing their stat recipes externally.
 * Save ledger, stats and loadout together at a quiescent game boundary. Restore
 * the ledger first, then stats, then this loadout. Matching saved equipment
 * recipes are retained in their original order; absent recipes are reapplied.
 * Conflicting or orphan equipment recipes are rejected, never silently replaced. The loadout never allocates or rewinds serials.
 * Changing snapshot shape requires a version migration, not silent coercion.
 * @module systems/equipment
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { InventoryLedger } from './items.js';
import { StatBlock } from './stats.js';

/** Validate slot-owned fields without constraining a game's extra JSON metadata. */
function slotDefinition(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Slot definition required');
  assertKey(data.key);
  assertKey(data.name);
  return data;
}

/**
 * Register one immutable, game-chosen slot in an existing definition registry.
 * @param {object} registry Slot registry. @param {object} data Key, name and metadata.
 * @returns {object} Frozen slot definition. @throws {Error} Invalid data or duplicate key.
 */
export function registerSlot(registry, data) {
  slotDefinition(data);
  return registry.register(data.key, data);
}

/** Slot-to-serial assignments only; all item data and numeric state stay injected. */
export class EquipmentLoadout {
  #registry;
  #ledger;
  #stats;
  #events;
  #slots;
  #assignments = new Map();
  #busy = false;

  /**
   * Construct an empty loadout from an explicit slot set; no default game slots.
   * @param {object} options Slot registry, items registry, ledger, stats, events and slot keys.
   * @returns {EquipmentLoadout} Empty loadout. @throws {Error} Missing services or invalid/duplicate slots.
   */
  constructor({ registry, items, ledger, stats, events, slots }) {
    if (!registry || typeof registry.get !== 'function') throw new TypeError('Slot registry required');
    if (!(ledger instanceof InventoryLedger)) throw new TypeError('InventoryLedger required');
    if (!(stats instanceof StatBlock)) throw new TypeError('StatBlock required');
    if (!events || typeof events.publish !== 'function') throw new TypeError('Event bus required');
    if (!Array.isArray(slots)) throw new TypeError('Slot keys required');
    if (!items || typeof items.get !== 'function' || typeof items.has !== 'function') throw new TypeError('Item registry required');
    this.#items = items;
    this.#registry = registry;
    this.#ledger = ledger;
    this.#stats = stats;
    this.#events = events;
    this.#slots = new Set();
    for (const key of slots) {
      if (slotDefinition(registry.get(key)).key !== key) throw new Error('Slot definition key mismatch');
      if (this.#slots.has(key)) throw new Error('Duplicate slot: ' + key);
      this.#slots.add(key);
 * Equipment bridges injected item and stat authorities without copying either.
 * Definitions use equipment: {slot, effects: [{key, type, value}]} on an item.
 * Equipment data is validated at equip/restore, not item registration: games may
 * register items before slots/stats, and ordinary items need no equipment fields.
 *
 * Equipped instances remain owned by InventoryLedger but consume no pack slots.
 * Hide them from a pack by filtering ledger.list().instances with isEquipped;
 * unequip needs one free slot unless another exemption owner still exempts it.
 * Swaps replace the complete exemption set before capacity checking, so a full
 * pack can swap a packed piece for a worn one. Do not remove/create: that
 * would lose serial continuity and create a second ownership boundary.
 *
 * One loadout controls a linked ledger and StatBlock. Reserve the ledger exemption
 * source equipment for this bridge; other owners must use other source names.
 * Ledger v2 saves exemptions independently; restore here re-establishes this
 * source from the validated assignments without touching other owners.
 * Reserve equipment:
 * modifier IDs/sources for this bridge; use distinct ledger identity prefixes.
 * Games must unequip before removing/transferring ledger instances, changing
 * their definitions, or resetting/removing their stat recipes externally.
 * Save ledger, stats and loadout together at a quiescent game boundary. Restore
 * the ledger first, then stats, then this loadout. Matching saved equipment
 * recipes are retained in their original order; absent recipes are reapplied.
 * Conflicting or orphan equipment recipes are rejected, never silently replaced. The loadout never allocates or rewinds serials.
 * Changing snapshot shape requires a version migration, not silent coercion.
 * @module systems/equipment
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { InventoryLedger } from './items.js';
import { StatBlock } from './stats.js';

/** Validate slot-owned fields without constraining a game's extra JSON metadata. */
function slotDefinition(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Slot definition required');
  assertKey(data.key);
  assertKey(data.name);
  return data;
}

/**
 * Register one immutable, game-chosen slot in an existing definition registry.
 * @param {object} registry Slot registry. @param {object} data Key, name and metadata.
 * @returns {object} Frozen slot definition. @throws {Error} Invalid data or duplicate key.
 */
export function registerSlot(registry, data) {
  slotDefinition(data);
  return registry.register(data.key, data);
}

/** Slot-to-serial assignments only; all item data and numeric state stay injected. */
export class EquipmentLoadout {
  #registry;
  #ledger;
  #stats;
  #events;
  #slots;
  #assignments = new Map();
  #busy = false;

  /**
   * Construct an empty loadout from an explicit slot set; no default game slots.
   * @param {object} options Slot registry, items registry, ledger, stats, events and slot keys.
   * @returns {EquipmentLoadout} Empty loadout. @throws {Error} Missing services or invalid/duplicate slots.
   */
  constructor({ registry, items, ledger, stats, events, slots }) {
    if (!registry || typeof registry.get !== 'function') throw new TypeError('Slot registry required');
    if (!(ledger instanceof InventoryLedger)) throw new TypeError('InventoryLedger required');
    if (!(stats instanceof StatBlock)) throw new TypeError('StatBlock required');
    if (!events || typeof events.publish !== 'function') throw new TypeError('Event bus required');
    if (!Array.isArray(slots)) throw new TypeError('Slot keys required');
    if (!items || typeof items.get !== 'function' || typeof items.has !== 'function') throw new TypeError('Item registry required');
    this.#items = items;
    this.#registry = registry;
    this.#ledger = ledger;
    this.#stats = stats;
    this.#events = events;
    this.#slots = new Set();
    for (const key of slots) {
      if (slotDefinition(registry.get(key)).key !== key) throw new Error('Slot definition key mismatch');
      if (this.#slots.has(key)) throw new Error('Duplicate slot: ' + key);
      this.#slots.add(key);
    }
  }

  /** Validate membership before reading assignments; typos must not look empty. */
  #slot(slot) {
    assertKey(slot);
    if (!this.#slots.has(slot)) throw new Error('Slot not in loadout: ' + slot);
  }

  /** Resolve the instance on demand; never store a second copy of its data. */
  #piece(slot, serial) {
    this.#slot(slot);
    assertKey(serial);
    const instance = this.#ledger.getInstance(serial);
    if (!instance) {
      // A stackable key is a common authoring mistake; give a useful diagnosis.
      if (this.#ledgerRegistryDefinition(serial)?.stackable) throw new Error('Cannot equip stackable item: ' + serial);
      throw new Error('Instance not in ledger: ' + serial);
    }
    const data = this.#ledgerRegistryDefinition(instance.key);
    if (!data) throw new Error('Unknown equipment item definition: ' + instance.key);
    if (data.stackable) throw new Error('Cannot equip stackable item: ' + instance.key);
    const equipment = data.equipment;
    if (!equipment || typeof equipment !== 'object' || Array.isArray(equipment)) throw new TypeError('Equipment data required');
    if (equipment.slot !== slot) throw new Error('Wrong equipment slot: ' + slot);
    if (!Array.isArray(equipment.effects) || !equipment.effects.length) throw new TypeError('Equipment effects required');
    // StatBlock validates effect keys, types, finite values and final arithmetic
    // in its transaction. Keep that single authority instead of duplicating it.
    return { instance, modifier: { id: 'equipment:' + serial, source: 'equipment:' + serial, effects: equipment.effects } };
  }

  /** The item registry is supplied separately: slot and item keys may overlap. */
  #items;

  /** Resolve authored item data; absent serial probes do not mask unknown instances. */
  #ledgerRegistryDefinition(key) {
    if (!this.#items.has(key)) return undefined;
    return this.#items.get(key);
  }

  /**
   * Read a slot's serial, not a cached item record.
   * @param {string} slot Loadout slot. @returns {string|undefined} Assigned serial.
   * @throws {Error} Unknown slot.
   */
  get(slot) { this.#slot(slot); return this.#assignments.get(slot); }

  /**
   * Test whether a serial should be hidden from a game's pack view.
   * @param {string} serial Instance identity. @returns {boolean} Whether assigned here.
   * @throws {TypeError} Invalid serial.
   */
  isEquipped(serial) { assertKey(serial); return [...this.#assignments.values()].includes(serial); }

  /** Commit one complete proposal, guarding synchronous observer reentrancy. */
  #change(next, removed, added, apply = added) {
    if (this.#busy) throw new Error('Equipment mutation already in progress');
    const previous = this.#assignments;
    const exemptions = this.#ledger.capacityExemptions('equipment');
    this.#busy = true;
    this.#assignments = next;
    try {
      // Stage ledger math first so stat observers see the final pack occupancy.
      // No events run on validation failure, making both rollbacks safe.
      try {
        this.#ledger.setCapacityExemptions('equipment', [...next.values()]);
        this.#stats.replaceModifiers(removed.map(piece => piece.modifier.id), apply.map(piece => piece.modifier));
      } catch (error) {
        this.#ledger.setCapacityExemptions('equipment', exemptions);
        this.#assignments = previous;
        throw error;
      }
      // Stat listeners already saw the final assignment map and final numbers.
      for (const [topic, pieces] of [['equipment.unequipped', removed], ['equipment.equipped', added]]) {
        for (const piece of pieces) this.#events.publish(topic, freezeData({
          slot: piece.slot, key: piece.instance.key, serial: piece.instance.serial
        }));
      }
    } finally { this.#busy = false; }
  }

  /**
   * Equip a ledger instance, atomically replacing the existing slot occupant.
   * All effects for a piece are one stable per-instance modifier recipe.
   * @param {string} slot Target slot. @param {string} serial Owned unique identity.
   * @returns {string|undefined} Previous serial. @throws {Error} Invalid piece, collision or stat recipe; no mutation.
   */
  equip(slot, serial) {
    const piece = { ...this.#piece(slot, serial), slot };
    const old = this.get(slot);
    if (old === serial) return old;
    if (this.isEquipped(serial)) throw new Error('Instance already equipped: ' + serial);
    const removed = old === undefined ? [] : [{ ...this.#piece(slot, old), slot }];
    const next = new Map(this.#assignments);
    // Reinsert on a swap to preserve actual modifier application order in saves.
    next.delete(slot);
    next.set(slot, serial);
    this.#change(next, removed, [piece]);
    return old;
  }

  /**
   * Remove the slot recipe and return its instance to capacity-counted pack space.
   * @param {string} slot Loadout slot. @returns {string|undefined} Removed serial, or empty.
   * @throws {Error} Unknown slot, invalid linked state or full pack; no mutation.
   */
  unequip(slot) {
    this.#slot(slot);
    const serial = this.get(slot);
    if (serial === undefined) return undefined;
    const piece = { ...this.#piece(slot, serial), slot };
    const next = new Map(this.#assignments);
    next.delete(slot);
    this.#change(next, [piece], []);
    return serial;
  }

  /**
   * Save only slot keys and assignments, in deterministic application order.
   * @returns {object} Detached JSON state. @throws {Error} None for valid state.
   */
  snapshot() {
    return copyData({ version: 1, slots: [...this.#slots], assignments: [...this.#assignments] });
  }

  /**
   * Validate the entire save before atomically reapplying all equipment effects.
   * @param {object} input Versioned snapshot. @param {object} services Constructor dependencies except slots.
   * @returns {EquipmentLoadout} Rebuilt loadout. @throws {Error} Malformed save, missing instance/slot/stat or recipe collision.
   */
  static restore(input, services) {
    const state = copyData(input);
    if (!state || Object.keys(state).sort().join(',') !== 'assignments,slots,version'
      || state.version !== 1 || !Array.isArray(state.slots) || !Array.isArray(state.assignments)) throw new TypeError('Invalid equipment snapshot');
    const loadout = new EquipmentLoadout({ ...services, slots: state.slots });
    const next = new Map();
    const serials = new Set();
    const added = [];
    for (const pair of state.assignments) {
      if (!Array.isArray(pair) || pair.length !== 2) throw new TypeError('Invalid equipment assignment');
      const [slot, serial] = pair;
      if (next.has(slot) || serials.has(serial)) throw new Error('Duplicate equipment assignment');
      added.push({ ...loadout.#piece(slot, serial), slot });
      next.set(slot, serial);
      serials.add(serial);
    }
    // A full StatBlock save already contains equipment recipes. Retain exact
    // matches so modifier order/identity survives; never double-apply a piece.
    const recipes = new Map(added.map(piece => [piece.modifier.id, piece.modifier]));
    const present = new Set();
    for (const mod of services.stats.snapshot().modifiers) {
      const expected = recipes.get(mod.id);
      if (expected) {
        if (JSON.stringify(mod) !== JSON.stringify(expected)) throw new Error('Conflicting equipment modifier: ' + mod.id);
        present.add(mod.id);
      } else if (mod.source.startsWith('equipment:') || mod.id.startsWith('equipment:')) {
        throw new Error('Orphan equipment modifier: ' + mod.id);
      }
    }
    loadout.#change(next, [], added, added.filter(piece => !present.has(piece.modifier.id)));
    return loadout;
  }
}
      
