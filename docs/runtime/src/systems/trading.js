/**
 * Per-vendor trading over injected definitions, events and InventoryLedger.
 * Definition: {key, name, currencyKey, stock:[{itemKey, buyPrice, sellPrice?, count?}]}.
 * Prices are authored positive safe integers, never derived from another price.
 * Omitted sellPrice means this vendor does not buy that item. Omitted count means
 * unlimited; reads/events use null for unlimited. Authored finite counts start
 * positive; runtime remaining may reach zero. Sales do NOT replenish stock.
 * Vendors have no buying budget, no restocking and no economy simulation.
 * Dynamic economies, clock-driven stock refresh and consignment/auctions would
 * be separate future systems; do not add formulas or hidden timers here.
 *
 * Only stackable items trade. Item references resolve through the ledger at USE;
 * therefore even a forward-referenced unique item is rejected at use, not at
 * registration. Rejecting it earlier would break authoring-order independence.
 * Currency keys are named ledger counters, NOT item definitions (items.js owns
 * that contract); resolve via ledger.currency at use, including an absent zero.
 *
 * Atomicity: preflight currency, capacity/count and stock, then tentatively update
 * vendor depletion and call ledger.exchangeStack. That seam executes real ledger
 * operations on a disposable ledger and installs both balances before events.
 * A failure restores depletion; no real ledger event has been published. There
 * is no payment-then-delivery gap. Ordinary ledger events are NOT republished.
 * Observers may read, but must not mutate linked authorities while publishing.
 * Reentrant trades on the same ledger are rejected by its exchange guard.
 *
 * Persist only depleted finite stock, not prices or a second inventory. Snapshots
 * are plain and unversioned; versioning is deferred until the rendering era.
 * Restore requires the same definitions AND player ledger from the SAME save.
 * Hand-editors: changing finite counts/keys invalidates old depletion assumptions;
 * save all authorities together BETWEEN operations, never from event callbacks.
 * @module systems/trading
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { InventoryLedger } from './items.js';

/** Reject shape mistakes and unknown fields before any registration or restore. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Vendor object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown vendor field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing vendor field: ' + key);
}
/** Safe integral prices/counts keep multiplication and persisted counts exact. */
function quantity(value, minimum = 1) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Vendor quantity must be a safe integer >= ' + minimum);
  return value;
}
/** Validate only author-owned data; cross-authority references deliberately wait. */
function definition(data) {
  fields(data, ['key', 'name', 'currencyKey', 'stock']);
  assertKey(data.key); assertKey(data.name); assertKey(data.currencyKey);
  if (!Array.isArray(data.stock)) throw new TypeError('Vendor stock array required');
  const seen = new Set();
  for (const entry of data.stock) {
    fields(entry, ['itemKey', 'buyPrice', 'sellPrice', 'count'], ['itemKey', 'buyPrice']);
    assertKey(entry.itemKey); quantity(entry.buyPrice);
    if (Object.hasOwn(entry, 'sellPrice')) quantity(entry.sellPrice);
    if (Object.hasOwn(entry, 'count')) quantity(entry.count);
    if (seen.has(entry.itemKey)) throw new Error('Duplicate vendor item: ' + entry.itemKey);
    seen.add(entry.itemKey);
  }
  return data;
}

/**
 * Register isolated JSON vendor data in the existing registry.
 * @param {object} registry DefinitionRegistry (normally dedicated to vendors).
 * @param {object} data Definition documented above; empty stock is allowed.
 * @returns {object} Frozen definition. @throws {Error} Missing service, invalid
 * JSON/fields/prices/counts, duplicate stock entries or duplicate vendor key.
 */
export function registerVendor(registry, data) {
  if (typeof registry?.register !== 'function') throw new TypeError('Vendor registry required');
  const stored = definition(copyData(data));
  return registry.register(stored.key, stored);
}

/** One runtime per vendor per saved world; only finite depletion belongs here. */
export class Vendor {
  #registry; #events; #ledger; #key; #sold = new Map(); #busy = false;
  /**
   * Bind a vendor and the player's authoritative ledger without copying either.
   * @param {object} services {key, registry, events, ledger}; all are required.
   * @returns {Vendor} Empty depletion state. @throws {Error} Missing services,
   * unknown vendor or malformed definition; item references still wait until use.
   */
  constructor({ key, registry, events, ledger } = {}) {
    if (typeof registry?.get !== 'function' || typeof events?.publish !== 'function') throw new TypeError('Vendor registry and events required');
    if (!(ledger instanceof InventoryLedger)) throw new TypeError('InventoryLedger required');
    assertKey(key);
    this.#key = key; this.#registry = registry; this.#events = events; this.#ledger = ledger;
    this.#definition();
  }
  /** Resolve afresh so bypassing the registration wrapper cannot evade validation. */
  #definition() {
    const data = definition(this.#registry.get(this.#key));
    if (data.key !== this.#key) throw new Error('Vendor key mismatch');
    return data;
  }
  /** Find only authored entries; sale acceptance never implies a new stock line. */
  #entry(key) {
    assertKey(key);
    const entry = this.#definition().stock.find(item => item.itemKey === key);
    if (!entry) throw new Error('Vendor does not stock item: ' + key);
    return entry;
  }
  /** Derive availability from one authoritative depletion count. */
  #remaining(entry) { return entry.count === undefined ? null : entry.count - (this.#sold.get(entry.itemKey) ?? 0); }
  /** Reject nested transitions and saves of a tentative stock change. */
  #idle() { if (this.#busy) throw new Error('Vendor trade already in progress'); }
  /**
   * Read current authored prices, availability, remaining and one-unit affordability.
   * @returns {object[]} Detached frozen rows. Affordable is currency-only; it does
   * not promise capacity. @throws {Error} Unknown/unique item or invalid services.
   */
  listStock() {
    const data = this.#definition();
    return freezeData(data.stock.map(entry => {
      // canAdd delegates type/count validation and capacity to the ledger. A unique
      // item is explicitly rejected by the ledger's exchange path on use below.
      this.#stackable(entry.itemKey);
      const remaining = this.#remaining(entry);
      return { ...entry, remaining, available: remaining !== 0,
        sellPrice: entry.sellPrice ?? null, currencyKey: data.currencyKey,
        affordable: this.#ledger.currency(data.currencyKey) >= entry.buyPrice };
    }));
  }
  /** Reject serial-instance trading even when that item has not been acquired yet. */
  #stackable(key) {
    if (!this.#ledger.isStackable(key)) throw new Error('Vendor trades stackable items only: ' + key);
  }
  /** Shared transition; prices remain authored data and totals only multiply units. */
  #trade(itemKey, count, selling) {
    this.#idle(); quantity(count);
    const entry = this.#entry(itemKey);
    this.#stackable(itemKey);
    const data = this.#definition();
    if (selling && entry.sellPrice === undefined) throw new Error('Vendor does not buy item: ' + itemKey);
    const unitPrice = selling ? entry.sellPrice : entry.buyPrice;
    const total = quantity(unitPrice * count);
    const balance = this.#ledger.currency(data.currencyKey);
    const remaining = this.#remaining(entry);
    // Every ordinary failure precedes even the tentative depletion write.
    if (selling) {
      if (this.#ledger.count(itemKey) < count) throw new RangeError('Insufficient item count: ' + itemKey);
      quantity(balance + total, 0);
    } else {
      if (balance < total) throw new RangeError('Insufficient currency: ' + data.currencyKey);
      if (!this.#ledger.canAdd(itemKey, count)) throw new RangeError('Inventory capacity exceeded');
      if (remaining !== null && remaining < count) throw new RangeError('Vendor stock unavailable: ' + itemKey);
    }
    const previous = this.#sold.get(itemKey);
    const nextRemaining = selling || remaining === null ? remaining : remaining - count;
    const payload = freezeData({ vendorKey: this.#key, itemKey, count, unitPrice, total,
      currencyKey: data.currencyKey, remainingStock: nextRemaining });
    this.#busy = true;
    try {
      if (!selling && remaining !== null) this.#sold.set(itemKey, (previous ?? 0) + count);
      try {
        this.#ledger.exchangeStack(itemKey, selling ? -count : count, data.currencyKey, selling ? total : -total);
      } catch (error) {
        // The ledger seam throws only before committing. Restore the exact absent
        // entry too, so a failed buy has byte-for-byte identical persisted state.
        if (previous === undefined) this.#sold.delete(itemKey);
        else this.#sold.set(itemKey, previous);
        throw error;
      }
      this.#events.publish(selling ? 'trade.sold' : 'trade.bought', payload);
      return payload;
    } finally { this.#busy = false; }
  }
  /**
   * Buy units at the authored buyPrice, debiting currency and depleting finite stock.
   * @param {string} itemKey Stock key. @param {number} count Positive safe integer.
   * @returns {object} Frozen trade receipt. @throws {Error} Invalid/unknown/unique
   * item, insufficient currency, capacity, stock, overflow or reentry; no changes.
   */
  buy(itemKey, count = 1) { return this.#trade(itemKey, count, false); }
  /**
   * Sell owned stack units for the authored sellPrice; never replenish stock.
   * @param {string} itemKey Accepted stock key. @param {number} count Positive units.
   * @returns {object} Frozen receipt. @throws {Error} Unaccepted/unique item,
   * invalid count, insufficient holdings, currency overflow or reentry; no changes.
   */
  sell(itemKey, count = 1) { return this.#trade(itemKey, count, true); }
  /**
   * Save only changed finite entries; prices and balances live with their owners.
   * @returns {object} Detached {vendorKey, sold:[{itemKey,count}]} JSON.
   * @throws {Error} A trade is in progress; save between complete operations.
   */
  snapshot() {
    this.#idle();
    return { vendorKey: this.#key, sold: [...this.#sold].map(([itemKey, count]) => ({ itemKey, count })) };
  }
  /**
   * Restore depletion without moving inventory or publishing events.
   * @param {object} snapshot Plain unversioned depletion snapshot.
   * @param {object} services Registry, events and ledger restored from the SAME save.
   * @returns {Vendor} New runtime. @throws {Error} Missing services, malformed
   * state, unknown/duplicate/unlimited entries or depletion above authored stock.
   */
  static restore(snapshot, services) {
    const state = copyData(snapshot);
    fields(state, ['vendorKey', 'sold']); assertKey(state.vendorKey);
    if (!Array.isArray(state.sold)) throw new TypeError('Vendor sold array required');
    const vendor = new Vendor({ ...services, key: state.vendorKey });
    for (const row of state.sold) {
      fields(row, ['itemKey', 'count']); quantity(row.count);
      const entry = vendor.#entry(row.itemKey);
      if (entry.count === undefined || row.count > entry.count || vendor.#sold.has(row.itemKey)) throw new Error('Invalid vendor depletion: ' + row.itemKey);
      vendor.#sold.set(row.itemKey, row.count);
    }
    return vendor;
  }
}
