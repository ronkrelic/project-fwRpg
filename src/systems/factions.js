/**
 * Per-character numeric reputation, changed ONLY by explicit game calls.
 * The standing map is the single authority; ranks are derived, never saved.
 * Definitions are open JSON {key, name, description?}; extra game data is opaque.
 * Like talents/crafting, helper registration indexes keys per registry only.
 * Generic registry users pass keys for enumeration; directly changed/restored
 * keys are also listed. Reads never insert state or publish notifications.
 *
 * ranks is {default: [{min:null,label}, {min:number,label}, ...], factionKey: table}.
 * null on the first row means no lower bound; later minima strictly increase.
 * Ranges are lower-inclusive, upper-exclusive (the next row's minimum). Every
 * finite standing has exactly one label. Overrides replace a whole table, as
 * authored overrides in talents replace a default, rather than merging ranges.
 * initial is {default:0, factionKey:number}; bounds is {default:{min?,max?},
 * factionKey:{min?,max?}}. Omitted bounds are unbounded. A faction override replaces
 * the default bounds pair. The reserved config key default is the fallback;
 * a faction named default uses that fallback. Config is copied and deeply frozen.
 *
 * Valid change calls always publish faction.changed, even for zero or a clamp
 * no-op. delta is REQUESTED; previous/current show the actual bounded result.
 * previousRank/rank/rankChanged expose transitions without a second authority.
 * Commit before notification; reentrant writes/saves are rejected, reads allowed.
 * Arithmetic overflow rejects BEFORE clamping; finite numbers are not safe integer
 * counters and normal floating-point addition applies. Negative zero normalizes
 * to zero so snapshots survive JSON round-trips without changing numeric meaning.
 *
 * Snapshot only standings, including untouched known factions at their authored
 * initial values. Restore constructs fresh, validates all rows, never clamps a
 * malformed save and never emits. Definitions/config are injected, not persisted.
 * Save between whole operations, with the same authored definitions and bounds.
 * Hand-editors: changing rank labels affects reads immediately after reload;
 * changing bounds may reject a save. Do not add cached labels or implicit writes.
 *
 * FUTURE SEAMS ONLY: cross-faction politics/allied-hostile webs and spillover,
 * timed decay, crime/response, and faction-gated prerequisites in other systems.
 * Quest rewards and dialogue conditions/effects retain their existing vocabulary;
 * game wiring may explicitly call changeRep, but this module subscribes to nothing
 * and never republishes another authority's events. No seam is implemented here.
 * @module systems/factions
 */
import { assertKey, copyData, freezeData } from '../core/data.js';

// Definition keys only: never character state, never shared between registries.
const catalogs = new WeakMap();

/** Default authored lower boundaries; null means negative infinity as plain JSON. */
export const DEFAULT_RANKS = freezeData({ default: [
  { min: null, label: 'hostile' }, { min: -50, label: 'wary' },
  { min: 0, label: 'neutral' }, { min: 50, label: 'friendly' },
  { min: 100, label: 'honored' }
] });

/** Require an ordinary record after copying; arrays/null are not key maps. */
function record(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Faction object required');
}
/** Check exact owned fields for tables/saves, not open game definitions. */
function fields(value, names) {
  record(value);
  if (Object.keys(value).length !== names.length || names.some(key => !Object.hasOwn(value, key))) throw new TypeError('Invalid faction fields: expected ' + names.join(', '));
}
/** Reject coercion and non-finite arithmetic; canonicalize signed zero for JSON. */
function finite(value) {
  if (!Number.isFinite(value)) throw new TypeError('Reputation must be finite');
  return value === 0 ? 0 : value;
}
/** Validate minimal faction vocabulary while leaving extra authored data open. */
function definition(value) {
  record(value); assertKey(value.key); assertKey(value.name);
  if (value.description !== undefined && typeof value.description !== 'string') throw new TypeError('Faction description must be text');
  return value;
}
/** Validate a total ordered range partition; no gaps, overlaps or implicit sorting. */
function rankTable(rows) {
  if (!Array.isArray(rows) || !rows.length) throw new TypeError('Nonempty rank table required');
  const labels = new Set();
  rows.forEach((row, i) => {
    fields(row, ['min', 'label']); assertKey(row.label);
    if (labels.has(row.label)) throw new Error('Duplicate rank label');
    labels.add(row.label);
    if (i === 0) {
      if (row.min !== null) throw new TypeError('First rank minimum must be null');
    } else {
      finite(row.min);
      if (i > 1 && row.min <= rows[i - 1].min) throw new RangeError('Rank minima must increase');
    }
  });
}
/** Validate optional finite clamp endpoints; each override is a complete pair. */
function boundPair(value) {
  record(value);
  for (const key of Object.keys(value)) {
    if (!['min', 'max'].includes(key)) throw new TypeError('Unknown reputation bound: ' + key);
    finite(value[key]);
  }
  if (value.min !== undefined && value.max !== undefined && value.min > value.max) throw new RangeError('Invalid reputation bounds');
}
/** Copy before validation/freezing so neither input edits nor accessors leak in. */
function config(input, validate) {
  const value = copyData(input); record(value);
  if (!Object.hasOwn(value, 'default')) throw new TypeError('Faction config default required');
  for (const [key, entry] of Object.entries(value)) { assertKey(key); validate(entry); }
  return freezeData(value);
}
/**
 * Register minimal, isolated faction data and index only a successful insertion.
 * @param {object} registry DefinitionRegistry. @param {object} data Open faction data.
 * @returns {object} Frozen registered definition. @throws {Error} Bad JSON/fields,
 * missing registry or duplicate key; neither registry nor catalog changes on failure.
 */
export function registerFaction(registry, data) {
  if (typeof registry?.register !== 'function') throw new TypeError('Faction registry required');
  const stored = definition(copyData(data));
  const result = registry.register(stored.key, stored);
  if (!catalogs.has(registry)) catalogs.set(registry, new Set());
  catalogs.get(registry).add(stored.key);
  return result;
}

/** Independent character authority; shares only immutable authored definitions. */
export class FactionSystem {
  #registry; #events; #ranks; #initial; #bounds; #keys; #standing = new Map(); #busy = false;
  /**
   * Bind services and validate authored policies without emitting or subscribing.
   * @param {object} options Registry/events; optional ranks, initial, bounds and keys
   * use the plain-data shapes above. keys lists generic-registered factions.
   * @returns {FactionSystem} Fresh per-character state. @throws {Error} Invalid
   * services/config/definitions/keys or initial outside bounds; no external writes.
   */
  constructor({ registry, events, ranks = DEFAULT_RANKS, initial = { default: 0 }, bounds = { default: {} }, keys = [] } = {}) {
    if (typeof registry?.get !== 'function' || typeof events?.publish !== 'function') throw new TypeError('Faction registry and events required');
    this.#registry = registry; this.#events = events;
    this.#ranks = config(ranks, rankTable); this.#initial = config(initial, finite); this.#bounds = config(bounds, boundPair);
    if (!Array.isArray(keys) || new Set(keys).size !== keys.length) throw new TypeError('Unique faction keys required');
    keys.forEach(assertKey); this.#keys = [...keys];
    // Config typos must fail now; newly registered definitions are validated on use.
    const configured = [this.#ranks, this.#initial, this.#bounds].flatMap(value => Object.keys(value).filter(key => key !== 'default'));
    for (const key of new Set([...this.#known(), ...configured])) this.rep(key);
  }
  /** Resolve generic registrations too, never trusting the wrapper was used. */
  #definition(key) {
    assertKey(key); const data = definition(copyData(this.#registry.get(key)));
    if (data.key !== key) throw new Error('Faction definition key mismatch');
    return data;
  }
  /** Preserve helper order, explicit keys, then directly changed/restored keys. */
  #known() { return new Set([...(catalogs.get(this.#registry) ?? []), ...this.#keys, ...this.#standing.keys()]); }
  /** Own-property lookup handles keys such as constructor and __proto__ safely. */
  #policy(table, key) { return Object.hasOwn(table, key) ? table[key] : table.default; }
  /** Clamp only requested changes; initial/restore errors must never be hidden. */
  #clamp(key, value) {
    const bounds = this.#policy(this.#bounds, key);
    return Math.max(bounds.min ?? -Infinity, Math.min(bounds.max ?? Infinity, value));
  }
  /** Derive a label afresh using inclusive lower boundaries and no cached state. */
  #rank(key, value) {
    const rows = this.#policy(this.#ranks, key);
    let label = rows[0].label;
    for (const row of rows.slice(1)) { if (value < row.min) break; label = row.label; }
    return label;
  }
  /** Saves and recursive writes cannot split a synchronous notification sequence. */
  #idle() { if (this.#busy) throw new Error('Faction operation already in progress'); }
  /**
   * Read a standing or its authored initial without inserting a ledger entry.
   * @param {string} factionKey Registered faction. @returns {number} Finite standing.
   * @throws {Error} Unknown/malformed faction or authored initial outside bounds.
   */
  rep(factionKey) {
    this.#definition(factionKey);
    const value = finite(this.#standing.has(factionKey) ? this.#standing.get(factionKey) : this.#policy(this.#initial, factionKey));
    if (this.#clamp(factionKey, value) !== value) throw new RangeError('Reputation outside bounds: ' + factionKey);
    return value;
  }
  /**
   * Consult the current authored table, without storing rank state.
   * @param {string} factionKey Registered faction. @returns {string} Derived label.
   * @throws {Error} Same definition/initial errors as rep.
   */
  rank(factionKey) { return this.#rank(factionKey, this.rep(factionKey)); }
  /**
   * List all known standings in stable registration order, including untouched ones.
   * @returns {object[]} Deeply frozen {key, reputation, rank} rows.
   * @throws {Error} Invalid generic faction or authored initial/bounds.
   */
  standings() {
    return freezeData([...this.#known()].map(key => ({ key, reputation: this.rep(key), rank: this.rank(key) })));
  }
  /**
   * Atomically apply one explicit bounded change, then publish its frozen receipt.
   * @param {string} factionKey Registered key. @param {number} delta Finite signed change.
   * @param {string} reason Nonempty game-authored reason, never interpreted here.
   * @returns {object} Frozen faction.changed payload including old/new ranks.
   * @throws {Error} Reentry, bad faction/delta/reason or overflow; state unchanged.
   */
  changeRep(factionKey, delta, reason) {
    this.#idle(); delta = finite(delta); assertKey(reason);
    const previous = this.rep(factionKey);
    const current = finite(this.#clamp(factionKey, finite(previous + delta)));
    const previousRank = this.#rank(factionKey, previous); const rank = this.#rank(factionKey, current);
    const payload = freezeData({ factionKey, delta, reason, previous, current, previousRank, rank, rankChanged: previousRank !== rank });
    this.#busy = true;
    try {
      // Exactly one map write. No cross-faction edits or other-system notifications.
      this.#standing.set(factionKey, current);
      this.#events.publish('faction.changed', payload);
      return payload;
    } finally { this.#busy = false; }
  }
  /**
   * Save numbers only; materialize known initial values so they survive reload.
   * @returns {object} Detached plain unversioned {standings:[{key,value}]}.
   * @throws {Error} Operation in progress or invalid newly registered faction.
   */
  snapshot() {
    this.#idle();
    return { standings: [...this.#known()].map(key => ({ key, value: this.rep(key) })) };
  }
  /**
   * Validate a complete input into a fresh independent runtime without events.
   * @param {object} input Numeric snapshot. @param {object} services Constructor config.
   * @returns {FactionSystem} Fresh restored authority. @throws {Error} Malformed
   * JSON/shape, duplicate/unknown keys, non-finite/out-of-bounds values or bad services;
   * neither existing characters nor injected services change on failure.
   */
  static restore(input, services) {
    const state = copyData(input); fields(state, ['standings']);
    if (!Array.isArray(state.standings)) throw new TypeError('Faction standings array required');
    const result = new FactionSystem(services); const staged = new Map();
    for (const row of state.standings) {
      fields(row, ['key', 'value']); result.#definition(row.key); const value = finite(row.value);
      if (staged.has(row.key)) throw new Error('Duplicate faction standing: ' + row.key);
      if (result.#clamp(row.key, value) !== value) throw new RangeError('Reputation outside bounds: ' + row.key);
      staged.set(row.key, value);
    }
    // Install only after every row passes. Ranks are always derived from services.
    result.#standing = staged;
    return result;
  }
}
