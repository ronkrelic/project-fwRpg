/**
 * Deterministic gathering is crafting's supply side, not a second inventory.
 * Node definitions belong to the registry; items, levels, numbers and choices
 * remain owned by their existing authorities. This system IS stateful, narrowly:
 * one instance owns one character's harvest timestamps for authored cooldowns.
 * No-cooldown nodes need no clock and retain no useless history. Use separate
 * instances for separate characters, even when they share a definition registry.
 *
 * Node: {key,name,description?,yields:[{item,quantity}],prerequisites?:
 * {minLevel,statAtLeast:{stat,value},talents:[key]},cooldownMs?}.
 * Optional services resolve only when used, as in crafting. Item references resolve
 * at use, not registration; only stackable yields have a defined identity policy.
 * Duplicate yields reject rather than silently combining authoring mistakes.
 * Register via registerNode, or supply generic registry keys for enumeration.
 * Catalogs are weak, registry-local indexes, never character state.
 *
 * Abilities says: "Remaining durations/cooldowns are rebased onto the injected
 * clock". Match its exact cooldown representation: snapshot only positive
 * [key, remaining] pairs; restore against load now, rejecting remaining greater
 * than the authored duration. Savegame says: "time spent off-line is NOT
 * automatically elapsed gameplay." The clock is NOT saved. Timestamps are runtime
 * data only, reconstructed from remaining time; equality at expiry is ready.
 * Hand-editors: keep this policy aligned with abilities.js, not absolute epochs.
 *
 * InventoryLedger.exchangeStack's additive plural-output form owns all capacity
 * and overflow checks. One draft, one commit, never a loop of live grants. The
 * timestamp is provisionally installed before ledger publication so observers see
 * a coherent cooldown; a rejected exchange restores the previous timestamp.
 * Observers may read but must not mutate linked authorities during publication.
 * Saves/reentrant harvests reject while busy; save only between whole operations.
 *
 * Future seams ONLY: tools, depletion/respawn counts, skills/XP, rare rolls,
 * weather/time-of-day gating and world placement. Yields are deterministic data;
 * a game wanting rare rolls can layer an explicit random policy later. Give each
 * future kind of state one authority before adding it, not hidden fields here.
 * @module systems/gathering
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { assertTransactionWritable } from '../core/transactions.js';
import { InventoryLedger } from './items.js';
import { LevelState } from './leveling.js';
import { StatBlock } from './stats.js';
import { TalentSystem } from './talents.js';

// Definition indexes never leak across registries or hold mutable harvest state.
const catalogs = new WeakMap();
/** Reject unknown fields before any insertion, grant or timestamp change. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Node object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown node field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing node field: ' + key);
}
/** Durations mirror abilities: finite, nonnegative milliseconds, not rounded. */
function duration(value) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Invalid cooldown duration');
  return value;
}
/** Negative clock epochs are legal, but time arithmetic must remain finite. */
function deadline(now, ms) {
  const end = now + ms;
  if (!Number.isFinite(end)) throw new RangeError('Cooldown deadline overflow');
  return end;
}
/** Validate plain node data and the established, fixed prerequisite vocabulary. */
function definition(data) {
  fields(data, ['key', 'name', 'description', 'yields', 'prerequisites', 'cooldownMs'], ['key', 'name', 'yields']);
  assertKey(data.key); assertKey(data.name);
  if (data.description !== undefined && typeof data.description !== 'string') throw new TypeError('Node description must be text');
  if (!Array.isArray(data.yields) || !data.yields.length) throw new TypeError('Node yields required');
  const seen = new Set();
  for (const value of data.yields) {
    fields(value, ['item', 'quantity']); assertKey(value.item);
    if (!Number.isSafeInteger(value.quantity) || value.quantity < 1) throw new RangeError('Invalid yield quantity');
    if (seen.has(value.item)) throw new Error('Duplicate node yield: ' + value.item);
    seen.add(value.item);
  }
  if (data.cooldownMs !== undefined) duration(data.cooldownMs);
  const p = data.prerequisites ?? {};
  // Explicit null must not turn malformed authored gates into an ungated node.
  if (Object.hasOwn(data, 'prerequisites') && data.prerequisites === null) throw new TypeError('Node prerequisites required');
  fields(p, ['minLevel', 'statAtLeast', 'talents'], []);
  if (p.minLevel !== undefined && (!Number.isSafeInteger(p.minLevel) || p.minLevel < 1)) throw new RangeError('Invalid minLevel');
  if (p.statAtLeast !== undefined) {
    fields(p.statAtLeast, ['stat', 'value']); assertKey(p.statAtLeast.stat);
    if (!Number.isFinite(p.statAtLeast.value)) throw new TypeError('Stat threshold must be finite');
  }
  if (p.talents !== undefined) {
    if (!Array.isArray(p.talents)) throw new TypeError('Prerequisite talents required');
    const keys = new Set();
    for (const key of p.talents) {
      assertKey(key);
      if (keys.has(key)) throw new Error('Duplicate talent prerequisite');
      keys.add(key);
    }
  }
  return data;
}

/**
 * Register isolated immutable node data, indexing only successful insertions.
 * @param {object} registry DefinitionRegistry. @param {object} data Authored node.
 * @returns {object} Frozen definition. @throws {Error} Invalid JSON/data or duplicate key; no insertion.
 */
export function registerNode(registry, data) {
  const stored = definition(copyData(data)); const result = registry.register(stored.key, stored);
  if (!catalogs.has(registry)) catalogs.set(registry, new Set());
  catalogs.get(registry).add(stored.key);
  return result;
}

/** Per-character timestamp authority; all other state stays with injected peers. */
export class GatheringSystem {
  #registry; #items; #events; #clock; #leveling; #stats; #talents; #keys;
  #harvests = new Map(); #busy = false;
  #plans = new WeakMap();
  /**
   * Bind services without changing any linked authority or subscribing to events.
   * @param {object} options Registry/items/events, optional clock/leveling/stats/talents/keys.
   * @returns {GatheringSystem} Empty independent timestamp authority.
   * @throws {Error} Invalid services/keys; optional services are required only at use.
   */
  constructor({ registry, items, events, clock, leveling, stats, talents, keys = [] } = {}) {
    if (!registry || typeof registry.get !== 'function') throw new TypeError('Node registry required');
    if (!(items instanceof InventoryLedger)) throw new TypeError('InventoryLedger required');
    if (!events || typeof events.publish !== 'function') throw new TypeError('Event bus required');
    if (clock !== undefined && (!clock || typeof clock.now !== 'function')) throw new TypeError('Clock required');
    if (leveling !== undefined && !(leveling instanceof LevelState)) throw new TypeError('LevelState required');
    if (stats !== undefined && !(stats instanceof StatBlock)) throw new TypeError('StatBlock required');
    if (talents !== undefined && !(talents instanceof TalentSystem)) throw new TypeError('TalentSystem required');
    if (!Array.isArray(keys) || new Set(keys).size !== keys.length) throw new TypeError('Unique node keys required');
    for (const key of keys) { assertKey(key); definition(copyData(registry.get(key))); }
    this.#registry = registry; this.#items = items; this.#events = events; this.#clock = clock;
    this.#leveling = leveling; this.#stats = stats; this.#talents = talents; this.#keys = [...keys];
  }
  /** Resolve fresh data so generic registration cannot bypass validation. */
  #definition(key) {
    const data = definition(copyData(this.#registry.get(key)));
    if (data.key !== key) throw new Error('Node definition key mismatch');
    return data;
  }
  /** Sample injected time only; as in abilities, any finite epoch is valid. */
  #now() {
    if (!this.#clock) throw new Error('Clock required by node cooldown');
    const now = this.#clock.now();
    if (!Number.isFinite(now)) throw new RangeError('Invalid clock time');
    return now;
  }
  /**
   * List immutable definitions, never timestamp history or inventory copies.
   * @returns {object[]} Frozen nodes in registration order.
   * @throws {Error} Malformed generic definition.
   */
  nodes() {
    const keys = new Set([...(catalogs.get(this.#registry) ?? []), ...this.#keys]);
    return freezeData([...keys].map(key => this.#definition(key)));
  }
  /** Evaluate every live gate, remaining time and the ledger's whole-batch policy. */
  #check(data, now, checkInventory = true) {
    const unmet = []; const p = data.prerequisites ?? {};
    if (p.minLevel !== undefined) {
      if (!this.#leveling) throw new Error('Leveling service required by node');
      if (this.#leveling.level < p.minLevel) unmet.push({ type: 'minLevel', reason: 'Requires level ' + p.minLevel });
    }
    if (p.statAtLeast !== undefined) {
      if (!this.#stats) throw new Error('Stats service required by node');
      if (this.#stats.get(p.statAtLeast.stat) < p.statAtLeast.value) unmet.push({ type: 'statAtLeast',
        reason: 'Requires ' + p.statAtLeast.stat + ' at least ' + p.statAtLeast.value });
    }
    if (p.talents?.length) {
      if (!this.#talents) throw new Error('Talents service required by node');
      const available = this.#talents.available(); const owned = this.#talents.owned();
      for (const key of p.talents) {
        if (!available.some(value => value.key === key)) throw new Error('Unknown talent prerequisite: ' + key);
        if (!owned.includes(key)) unmet.push({ type: 'talents', key, reason: 'Requires talent ' + key });
      }
    }
    let remainingMs = 0;
    if (data.cooldownMs !== undefined) {
      // Check even a fresh deadline before a grant can overflow the time domain.
      deadline(now, data.cooldownMs);
      if (this.#harvests.has(data.key)) remainingMs = Math.max(0, deadline(this.#harvests.get(data.key), data.cooldownMs) - now);
      if (!Number.isFinite(remainingMs)) throw new RangeError('Cooldown remaining overflow');
      if (remainingMs > 0) unmet.push({ type: 'cooldown', remainingMs, reason: 'Node on cooldown: ' + remainingMs + 'ms remaining' });
    }
    for (const value of data.yields) {
      if (!this.#items.isStackable(value.item)) throw new Error('Node requires stackable item: ' + value.item);
    }
    // Validation-only uses the very same ledger draft, not duplicate slot math.
    if (checkInventory) {
      try { this.#items.exchangeStack({ inputs: [], outputs: data.yields }, { validateOnly: true }); }
      catch (error) { unmet.push({ type: 'exchange', reason: error.message }); }
    }
    return freezeData({ key: data.key, available: unmet.length === 0, unmet, remainingMs });
  }
  /**
   * Explain all unmet requirements without changing inventory or timestamps.
   * @param {string} nodeKey Registered key. @returns {object} Frozen {key,available,unmet,remainingMs}.
   * @throws {Error} Unknown/malformed references or missing required services/invalid clock.
   */
  canHarvest(nodeKey) {
    const data = this.#definition(nodeKey);
    return this.#check(data, data.cooldownMs === undefined ? null : this.#now());
  }
  /**
   * Grant every yield atomically and publish gathering.gathered after commit.
   * @param {string} nodeKey Registered key.
   * @returns {object} Frozen receipt {key,yields,cooldownExpiresAt}; null expiry means no cooldown.
   * @throws {Error} Invalid wiring/data, unmet requirements, capacity or reentry; no partial grant/cooldown.
   */
  harvest(nodeKey) {
    assertTransactionWritable(this);
    if (this.#busy) throw new Error('Gathering operation already in progress');
    const data = this.#definition(nodeKey); const timed = data.cooldownMs !== undefined;
    const now = timed ? this.#now() : null; const status = this.#check(data, now);
    if (!status.available) throw new Error('Unmet gathering requirements: ' + status.unmet.map(value => value.reason).join('; '));
    const payload = freezeData({ key: data.key, yields: data.yields, cooldownExpiresAt: timed ? deadline(now, data.cooldownMs) : null });
    const previous = this.#harvests.get(data.key); const hadPrevious = this.#harvests.has(data.key);
    this.#busy = true;
    try {
      // Install before the ledger's first notification; rollback only a rejection.
      if (timed) this.#harvests.set(data.key, now);
      try { this.#items.exchangeStack({ inputs: [], outputs: data.yields }); }
      catch (error) {
        if (hadPrevious) this.#harvests.set(data.key, previous);
        else this.#harvests.delete(data.key);
        throw error;
      }
      this.#events.publish('gathering.gathered', payload);
      return payload;
    } finally { this.#busy = false; }
  }
  /**
   * Plan the gathering half of a compound harvest without touching live state.
   * Owner ruling: gathering is the first gameplay system enrolled for a cast,
   * because its cooldown commit and the ledger commit are ONE act. The ledger
   * remains sole owner of yields: enroll its add commands for these exact authored
   * yields alongside any game-owned costs in the SAME runTransaction call.
   * Hand-editors: this low-level half is not a standalone replacement for harvest.
   * It owns only cooldowns and the ordinary receipt, never an inventory draft.
   * @param {object} request {nodeKey}; no bait fields enter the node schema.
   * @param {object} previousPlan Optional earlier token for this authority.
   * @returns {object} Frozen opaque cumulative cooldown plan.
   * @throws {Error} Invalid request, gate, cooldown, capacity, or foreign token.
   */
  planTransaction(request, previousPlan) {
    if (this.#busy) throw new Error('Gathering operation already in progress');
    const input = copyData(request); fields(input, ['nodeKey']);
    const prior = previousPlan === undefined ? null : this.#plans.get(previousPlan);
    if (previousPlan !== undefined && !prior) throw new TypeError('Unknown gathering plan');
    // A disposable authority reuses every live prerequisite check; repeated
    // enrollment copies prior cooldowns rather than editing an earlier token.
    const draft = new GatheringSystem({ registry: this.#registry, items: this.#items,
      events: this.#events, clock: this.#clock, leveling: this.#leveling,
      stats: this.#stats, talents: this.#talents, keys: this.#keys });
    draft.#harvests = new Map(prior?.harvests ?? this.#harvests);
    const data = draft.#definition(input.nodeKey); const timed = data.cooldownMs !== undefined;
    // The paired ledger plan validates the FINAL inventory, including space freed
    // by bait. A separate pre-cost capacity probe would falsely refuse full packs.
    const now = timed ? draft.#now() : null; const status = draft.#check(data, now, false);
    if (!status.available) throw new Error('Unmet gathering requirements: ' + status.unmet.map(value => value.reason).join('; '));
    if (timed) draft.#harvests.set(data.key, now);
    const payload = freezeData({ key: data.key, yields: data.yields,
      cooldownExpiresAt: timed ? deadline(now, data.cooldownMs) : null });
    const token = Object.freeze({});
    this.#plans.set(token, { harvests: draft.#harvests, payload });
    return token;
  }

  /**
   * Install only validated cooldown state; every refusal belongs in planning.
   * @param {object} plan Immediate opaque token. @returns {void} No events.
   * @throws {Error} Only a programmer bug (unknown token); never compensate.
   */
  installTransaction(plan) {
    this.#harvests = this.#plans.get(plan).harvests;
  }

  /**
   * Publish the normal frozen receipt after ALL enrolled state is installed.
   * Hand-editors: the coordinator guards harvest through the last publication;
   * observers may read the final cooldown and ledger but must not mutate peers.
   * @param {object} plan Immediate opaque token. @returns {void} No new tx event.
   * @throws {Error} Only a broken token or event-service contract.
   */
  publishTransaction(plan) {
    this.#events.publish('gathering.gathered', this.#plans.get(plan).payload);
  }

  /**
   * Save positive remaining cooldowns, exactly like abilities.snapshot().
   * @returns {object} Detached unversioned {cooldowns:[[key,remaining],...]}.
   * @throws {Error} Busy operation or invalid injected time/data; no snapshot side effects.
   */
  snapshot() {
    if (this.#busy) throw new Error('Gathering operation already in progress');
    if (!this.#harvests.size) return { cooldowns: [] };
    const now = this.#now(); const cooldowns = [];
    for (const [key, at] of this.#harvests) {
      const remaining = deadline(at, this.#definition(key).cooldownMs) - now;
      if (!Number.isFinite(remaining)) throw new RangeError('Cooldown remaining overflow');
      if (remaining > 0) cooldowns.push([key, remaining]);
    }
    return { cooldowns };
  }
  /**
   * Restore inert timestamps without granting items, checking gates or emitting events.
   * @param {object} input Plain snapshot. @param {object} services Constructor options.
   * @returns {GatheringSystem} Fresh authority rebased to the injected load clock.
   * @throws {Error} Malformed/duplicate/unknown cooldown, impossible remaining time or invalid services.
   */
  static restore(input, services) {
    const state = copyData(input); fields(state, ['cooldowns']);
    if (!Array.isArray(state.cooldowns)) throw new TypeError('Invalid gathering snapshot');
    const system = new GatheringSystem(services);
    // Empty state needs no clock, matching genuinely untimed games.
    const now = state.cooldowns.length ? system.#now() : null;
    for (const pair of state.cooldowns) {
      if (!Array.isArray(pair) || pair.length !== 2) throw new TypeError('Invalid cooldown entry');
      const [key, remaining] = pair; const data = system.#definition(key);
      if (system.#harvests.has(key) || duration(remaining) === 0 || data.cooldownMs === undefined || remaining > data.cooldownMs) throw new Error('Invalid cooldown');
      const end = deadline(now, remaining); const at = end - data.cooldownMs;
      if (!Number.isFinite(at)) throw new RangeError('Harvest timestamp overflow');
      system.#harvests.set(key, at);
    }
    return system;
  }
}
