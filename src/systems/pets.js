/**
 * Sole authority for durable owner/pet bonds, not a second population.
 * Pets are living population individuals; owners are opaque game-authored
 * plain data, never resolved as entities. Cargo is copied verbatim and NEVER
 * inspected for policy. Battles, movement and combat policy belong to the game.
 * @module systems/pets
 */
import { copyData, freezeData } from '../core/data.js';

/** Compare opaque plain-data owners without coercion or property-order policy. */
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object'
    || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
}
/** Reject accidental saved state, especially combat flags and historical bonds. */
function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length
    || keys.some(key => !Object.hasOwn(value, key))) throw new TypeError('pets.restore: invalid snapshot fields');
}

/** One pet-keyed map is the entire bond authority; owner views are derived. */
export class PetSystem {
  #records = new Map(); #selected = new Set(); #entities; #events; #busy = false;
  /**
   * @param {object} services Live population and ordinary subscribing EventBus.
   * No registry, identity allocator, clock or transaction coordinator is needed.
   */
  constructor({ entities, events } = {}) {
    if (typeof entities?.lookup !== 'function' || typeof events?.publish !== 'function'
      || typeof events?.subscribe !== 'function') throw new TypeError('Pets population and subscription bus required');
    this.#entities = entities; this.#events = events;
    // Retirement already committed. Delete silently even inside a receipt listener;
    // no release event, tombstone, counter or historical owner survives this exit.
    events.subscribe('entity.retired', ({ identity }) => {
      this.#selected.delete(identity); this.#records.delete(identity);
    });
  }
  /** Serialize authored mutations and give every refusal its operation context. */
  #mutate(operation, action) {
    if (this.#busy) throw new Error('pets.' + operation + ': mutation already in progress');
    this.#busy = true;
    try { return action(); }
    catch (cause) { throw new Error('pets.' + operation + ': ' + cause.message, { cause }); }
    finally { this.#busy = false; }
  }
  /** Require an existing bond, without resolving or interpreting its owner/cargo. */
  #bond(pet) {
    const bond = this.#records.get(pet);
    if (!bond) throw new Error('unknown bonded pet ' + String(pet));
    return bond;
  }
  /** Ordinary detached deeply frozen receipts observe already committed state. */
  #emit(topic, data) { this.#events.publish('pet.' + topic, freezeData(copyData(data))); }
  /**
   * Record one owner per live pet; an owner may keep any number of bonds.
   * @param {*} owner Opaque plain-data owner, not validated against population.
   * @param {string} pet Live population identity. @param {*} cargo Authored JSON.
   * @returns {void} Inspect lookup/pets for immutable records after committing.
   */
  bond(owner, pet, cargo) {
    return this.#mutate('bond', () => {
      if (!this.#entities.lookup(pet)) throw new Error('pet is not in live population: ' + String(pet));
      if (this.#records.has(pet)) throw new Error('pet already bonded: ' + String(pet));
      const data = freezeData(copyData({ owner, pet, cargo }));
      this.#records.set(pet, data); this.#emit('bonded', data);
    });
  }
  /** Replace cargo in place like settlement record update; never merge or interpret. */
  update(pet, cargo) {
    return this.#mutate('update', () => {
      const previous = this.#bond(pet);
      const data = freezeData(copyData({ owner: previous.owner, pet, cargo }));
      this.#records.set(pet, data); this.#emit('updated', { pet, previous, data });
    });
  }
  /** Mirror exit: remove all bond state before notifying; immediate rebond is legal. */
  release(pet) {
    return this.#mutate('release', () => {
      const data = this.#bond(pet); this.#selected.delete(pet); this.#records.delete(pet);
      this.#emit('released', data);
    });
  }
  /**
   * Persist one active identity for an opaque owner; selection never reads cargo.
   * @param {*} owner Must structurally match the bond owner, not a registry key.
   * @param {string} pet Bonded live population identity. Swaps have no gameplay gate.
   * @returns {void} Observe active(owner) or the ordinary frozen selected receipt.
   */
  select(owner, pet) {
    return this.#mutate('select', () => {
      const data = this.#bond(pet);
      if (!same(data.owner, owner)) throw new Error('pet is not bonded to this owner');
      const previous = this.active(owner);
      // Resolve and validate before changing the only active-selection authority.
      this.#selected.delete(previous); this.#selected.add(pet);
      this.#emit('selected', { owner: data.owner, pet, previous });
    });
  }
  /** @returns {string|null} Active pet identity; no duplicated owner or cargo state. */
  active(owner) {
    for (const pet of this.#selected) if (same(this.#records.get(pet).owner, owner)) return pet;
    return null;
  }
  /** @returns {object|null} Frozen {owner,pet,cargo}, or null for no bond. */
  lookup(pet) { return this.#records.get(pet) ?? null; }
  /** @returns {*} Opaque owner or null; lookup distinguishes an authored null owner. */
  ownerOf(pet) { return this.#records.get(pet)?.owner ?? null; }
  /** @returns {Array<object>} Frozen bond records for this owner in bond order. */
  pets(owner) { return Object.freeze([...this.#records.values()].filter(row => same(row.owner, owner))); }
  /** @returns {number} All current bonds, or this owner's stable when passed an owner. */
  count(owner) { return arguments.length ? this.pets(owner).length : this.#records.size; }
  /** @returns {object} Detached live bonds only; no allocator or combat state. */
  snapshot() { return { bonds: copyData([...this.#records.values()]), selections: [...this.#selected] }; }
  /**
   * Validate every envelope/reference before subscribing. Restore is silent and
   * fresh; no bond operations, gameplay checks on cargo or notification replay.
   * @param {object} snapshot Exact {bonds:[{owner,pet,cargo}],selections:[pet]} plain data.
   * @param {object} services Fresh entities and ordinary subscription bus.
   * @returns {PetSystem} Independently owned restored authority.
   */
  static restore(snapshot, services = {}) {
    const data = copyData(snapshot); fields(data, ['bonds', 'selections']);
    if (!Array.isArray(data.bonds)) throw new TypeError('pets.restore: bonds array required');
    const records = new Map();
    for (const row of data.bonds) {
      fields(row, ['owner', 'pet', 'cargo']);
      if (records.has(row.pet) || !services.entities?.lookup(row.pet)) throw new Error('pets.restore: duplicate or non-population pet');
      records.set(row.pet, freezeData(row));
    }
    // Selections reference bonds, not a parallel population or owner registry.
    // Validate the entire save before subscribing, including duplicate owners.
    if (!Array.isArray(data.selections)) throw new TypeError('pets.restore: selections array required');
    const selected = new Set(); const owners = [];
    for (const pet of data.selections) {
      const row = records.get(pet);
      if (!row || selected.has(pet) || owners.some(owner => same(owner, row.owner))) {
        throw new Error('pets.restore: selection has no backing bond or duplicates an active owner');
      }
      selected.add(pet); owners.push(row.owner);
    }
    const restored = new PetSystem(services); restored.#records = records; restored.#selected = selected;
    return restored;
  }
}
