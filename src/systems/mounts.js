/**
 * Sole authority for durable owner/mount bonds, not a second population.
 * Mounts are living population individuals; owners are opaque game-authored
 * plain data, never resolved as entities. Cargo is copied verbatim and NEVER
 * inspected for policy. Riding, movement, space and battle pets belong elsewhere.
 * @module systems/mounts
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
/** Reject accidental saved state, especially riding flags and historical bonds. */
function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length
    || keys.some(key => !Object.hasOwn(value, key))) throw new TypeError('mounts.restore: invalid snapshot fields');
}

/** One mount-keyed map is the entire bond authority; owner views are derived. */
export class MountSystem {
  #records = new Map(); #entities; #events; #busy = false;
  /**
   * @param {object} services Live population and ordinary subscribing EventBus.
   * No registry, identity allocator, clock or transaction coordinator is needed.
   */
  constructor({ entities, events } = {}) {
    if (typeof entities?.lookup !== 'function' || typeof events?.publish !== 'function'
      || typeof events?.subscribe !== 'function') throw new TypeError('Mounts population and subscription bus required');
    this.#entities = entities; this.#events = events;
    // Retirement already committed. Delete silently even inside a receipt listener;
    // no release event, tombstone, counter or historical owner survives this exit.
    events.subscribe('entity.retired', ({ identity }) => this.#records.delete(identity));
  }
  /** Serialize authored mutations and give every refusal its operation context. */
  #mutate(operation, action) {
    if (this.#busy) throw new Error('mounts.' + operation + ': mutation already in progress');
    this.#busy = true;
    try { return action(); }
    catch (cause) { throw new Error('mounts.' + operation + ': ' + cause.message, { cause }); }
    finally { this.#busy = false; }
  }
  /** Require an existing bond, without resolving or interpreting its owner/cargo. */
  #bond(mount) {
    const bond = this.#records.get(mount);
    if (!bond) throw new Error('unknown bonded mount ' + String(mount));
    return bond;
  }
  /** Ordinary detached deeply frozen receipts observe already committed state. */
  #emit(topic, data) { this.#events.publish('mount.' + topic, freezeData(copyData(data))); }
  /**
   * Record one rider per live mount; an owner may keep any number of bonds.
   * @param {*} owner Opaque plain-data owner, not validated against population.
   * @param {string} mount Live population identity. @param {*} cargo Authored JSON.
   * @returns {void} Inspect lookup/mounts for immutable records after committing.
   */
  bond(owner, mount, cargo) {
    return this.#mutate('bond', () => {
      if (!this.#entities.lookup(mount)) throw new Error('mount is not in live population: ' + String(mount));
      if (this.#records.has(mount)) throw new Error('mount already bonded: ' + String(mount));
      const data = freezeData(copyData({ owner, mount, cargo }));
      this.#records.set(mount, data); this.#emit('bonded', data);
    });
  }
  /** Replace cargo in place like settlement record update; never merge or interpret. */
  update(mount, cargo) {
    return this.#mutate('update', () => {
      const previous = this.#bond(mount);
      const data = freezeData(copyData({ owner: previous.owner, mount, cargo }));
      this.#records.set(mount, data); this.#emit('updated', { mount, previous, data });
    });
  }
  /** Mirror exit: remove all bond state before notifying; immediate rebond is legal. */
  release(mount) {
    return this.#mutate('release', () => {
      const data = this.#bond(mount); this.#records.delete(mount);
      this.#emit('released', data);
    });
  }
  /** @returns {object|null} Frozen {owner,mount,cargo}, or null for no bond. */
  lookup(mount) { return this.#records.get(mount) ?? null; }
  /** @returns {*} Opaque owner or null; lookup distinguishes an authored null owner. */
  ownerOf(mount) { return this.#records.get(mount)?.owner ?? null; }
  /** @returns {Array<object>} Frozen bond records for this owner in bond order. */
  mounts(owner) { return Object.freeze([...this.#records.values()].filter(row => same(row.owner, owner))); }
  /** @returns {number} All current bonds, or this owner's stable when passed an owner. */
  count(owner) { return arguments.length ? this.mounts(owner).length : this.#records.size; }
  /** @returns {object} Detached live bonds only; no allocator or riding state. */
  snapshot() { return { bonds: copyData([...this.#records.values()]) }; }
  /**
   * Validate every envelope/reference before subscribing. Restore is silent and
   * fresh; no bond operations, gameplay checks on cargo or notification replay.
   * @param {object} snapshot Exact {bonds:[{owner,mount,cargo}]} plain data.
   * @param {object} services Fresh entities and ordinary subscription bus.
   * @returns {MountSystem} Independently owned restored authority.
   */
  static restore(snapshot, services = {}) {
    const data = copyData(snapshot); fields(data, ['bonds']);
    if (!Array.isArray(data.bonds)) throw new TypeError('mounts.restore: bonds array required');
    const records = new Map();
    for (const row of data.bonds) {
      fields(row, ['owner', 'mount', 'cargo']);
      if (records.has(row.mount) || !services.entities?.lookup(row.mount)) throw new Error('mounts.restore: duplicate or non-population mount');
      records.set(row.mount, freezeData(row));
    }
    const restored = new MountSystem(services); restored.#records = records;
    return restored;
  }
}
