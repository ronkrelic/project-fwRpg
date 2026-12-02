/**
 * The world's sole population authority: skeletal {identity, kind} records only.
 * Games explicitly author every birth and exit. No payload, placement, policy,
 * mind, death history or peer authority lives here. Future systems may reference
 * identities, but never own a second population. Definitions are NOT required.
 * @module systems/entities
 */
import { copyData, freezeData } from '../core/data.js';
import { SerialIdGenerator } from '../core/identity.js';

/** Exact persisted shapes keep accidental payloads and tombstones out of saves. */
function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length
    || keys.some(key => !Object.hasOwn(value, key))) throw new TypeError('Invalid entities snapshot fields');
}
/** Structural JSON comparison lets plain-data kinds group without string coercion. */
function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object'
    || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
}

/** One instance per world, persisted with that world's saved lineage. */
export class EntityRegistry {
  #records = new Map();
  #ids;
  #events;
  /**
   * @param {object} options Inject the ordinary event bus and optional serial namespace.
   * Use a dedicated generator, never share it with an inventory ledger. The
   * default entity namespace is independent of the ledger's item namespace.
   */
  constructor({ events, ids = new SerialIdGenerator('entity') } = {}) {
    if (typeof events?.publish !== 'function') throw new TypeError('Entities events required');
    if (typeof ids?.next !== 'function' || typeof ids?.snapshot !== 'function') throw new TypeError('Entities identity generator required');
    this.#events = events; this.#ids = ids;
  }
  /**
   * Mint and record an authored kind; no table, quota or gameplay gate is consulted.
   * @param {*} kind Plain JSON data (usually a string); variation is a kind, not a payload.
   * @returns {string} New identity. Invalid non-JSON input or exhausted serial space
   * follows the shared core boundaries, never a gameplay-level spawn refusal.
   */
  spawn(kind) {
    // Copy first: unsupported data must not consume a serial. Persist the allocator
    // even after every record is retired; population size is never a high-water mark.
    const authored = freezeData(copyData(kind));
    const identity = this.#ids.next();
    const record = freezeData({ identity, kind: authored });
    this.#records.set(identity, record);
    // Install before publishing: ordinary observers see the complete new population.
    this.#events.publish('entity.spawned', record);
    return identity;
  }
  /** @param {string} identity Existing identity. @returns {void} Unknown exits name retire. */
  retire(identity) {
    const record = this.#records.get(identity);
    if (!record) throw new Error('entities.retire: unknown identity ' + String(identity));
    this.#records.delete(identity);
    // No tombstone survives this operation; the receipt is just the removed record.
    this.#events.publish('entity.retired', record);
  }
  /** @returns {object|null} Immutable skeletal record, or null for an absent identity. */
  lookup(identity) { return this.#records.get(identity) ?? null; }
  /** @returns {boolean} Whether this identity currently exists. */
  exists(identity) { return this.#records.has(identity); }
  /** @returns {number} Current population only, never births or deaths to date. */
  count() { return this.#records.size; }
  /**
   * @returns {Array<{kind: *, count: number}>} Frozen plain-data counts in first-live-kind
   * order. A list avoids prototype keys and preserves non-string JSON kinds exactly.
   * Derive on read: there is no second count authority to reconcile on retirement.
   */
  countsByKind() {
    const counts = [];
    for (const { kind } of this.#records.values()) {
      const found = counts.find(entry => same(entry.kind, kind));
      if (found) found.count++; else counts.push({ kind, count: 1 });
    }
    return freezeData(copyData(counts));
  }
  /** @returns {object} Detached JSON population plus the durable serial continuation. */
  snapshot() {
    return copyData({ identity: this.#ids.snapshot(), records: [...this.#records.values()] });
  }
  /**
   * Construct a fresh authority silently, never replay births or exits.
   * @param {object} snapshot Exact population and allocator state.
   * @param {object} services Ordinary events for FUTURE operations only.
   * @returns {EntityRegistry} New authority; malformed saves cannot alter a live one.
   */
  static restore(snapshot, { events } = {}) {
    const state = copyData(snapshot);
    fields(state, ['identity', 'records']); fields(state.identity, ['prefix', 'nextSerial']);
    if (!Array.isArray(state.records)) throw new TypeError('Invalid entities records');
    const ids = new SerialIdGenerator(state.identity.prefix, state.identity.nextSerial);
    const restored = new EntityRegistry({ events, ids });
    for (const record of state.records) {
      fields(record, ['identity', 'kind']);
      if (typeof record.identity !== 'string') throw new TypeError('Invalid entity identity');
      const serial = Number(record.identity.slice(state.identity.prefix.length + 1));
      // Match the ledger's canonical serial/high-water validation, including gaps.
      if (record.identity !== state.identity.prefix + ':' + serial
        || !Number.isSafeInteger(serial) || serial < 1 || serial >= state.identity.nextSerial
        || restored.#records.has(record.identity)) throw new Error('Invalid entity snapshot identity: ' + record.identity);
      restored.#records.set(record.identity, freezeData(record));
    }
    return restored;
  }
}
