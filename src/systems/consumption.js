/**
 * Stateless consumption verb over item, pool and condition authorities.
 * Cooking is DATA: register a normal crafting recipe producing the edible item.
 * This module owns only authored packages, never counts, currents or lifetimes.
 * Like crafting/calendar it has no snapshot/restore and no save manifest entry:
 * the sixteen saved authorities already persist every consequence of eating.
 *
 * Packages use their ITEM key in a SEPARATE registry. As with learned gates,
 * composition data must not expand the item definition or duplicate its ledger.
 * Exactly two effect kinds: conditions (lingering, including indefinite elixirs)
 * and pools (instant signed deltas). Empty effects are legal flavor-only water.
 * Scroll teaching belongs to learned; granted abilities belong to talents.
 * Protected/undispellable elixirs are a future conditions amendment, not a flag
 * here. Teleportation and all other effect kinds remain deliberate extension seams.
 *
 * Transactions assume stable injected time and correctly linked authorities.
 * Observers may read but MUST NOT mutate linked authorities during publication.
 * No arbitrary callbacks execute between preflight and commit. Listener errors
 * belong to EventBus, which returns them rather than throwing. Violating these
 * service/observer contracts is not a supported rollback or scripting facility.
 * @module systems/consumption
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { InventoryLedger } from './items.js';
import { PoolSystem } from './pools.js';
import { StatBlock } from './stats.js';
import { ConditionSystem } from './conditions.js';

// Catalogs contain definition keys only, never per-character state.
const catalogs = new WeakMap();

/** Reject misspelled fields rather than silently inventing another effect kind. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Consumable object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown consumable field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing consumable field: ' + key);
}
/** References resolve at use, so authoring order does not become a dependency. */
function definition(data) {
  fields(data, ['key', 'name', 'description', 'effects'], ['key', 'effects']); assertKey(data.key);
  if (data.name !== undefined) assertKey(data.name);
  if (data.description !== undefined && typeof data.description !== 'string') throw new TypeError('Consumable description must be text');
  fields(data.effects, ['conditions', 'pools'], []);
  if (data.effects.conditions !== undefined) {
    if (!Array.isArray(data.effects.conditions)) throw new TypeError('Consumable conditions must be an array');
    // Repetitions are ordered apply calls, not an implicit override of stacking.
    for (const key of data.effects.conditions) assertKey(key);
  }
  if (data.effects.pools !== undefined) {
    if (!Array.isArray(data.effects.pools)) throw new TypeError('Consumable pools must be an array');
    for (const effect of data.effects.pools) {
      fields(effect, ['pool', 'amount']); assertKey(effect.pool);
      if (!Number.isFinite(effect.amount)) throw new RangeError('Finite consumable pool delta required');
    }
  }
  return data;
}
/**
 * Register an isolated, frozen package in the consumption-only registry.
 * @param {object} registry DefinitionRegistry. @param {object} data Item-keyed package.
 * @returns {object} Frozen package. @throws {Error} Invalid JSON/data or duplicate; no insertion.
 */
export function registerConsumable(registry, data) {
  const stored = definition(copyData(data)); const result = registry.register(stored.key, stored);
  if (!catalogs.has(registry)) catalogs.set(registry, new Set());
  catalogs.get(registry).add(stored.key); return result;
}

/** Stateless bridge reusable across consumers, with a transient publication guard. */
export class ConsumptionSystem {
  #registry; #events; #keys; #busy = false;
  /**
   * Link authored data and events only; consumers supply their own authorities.
   * @param {object} options registry, events; keys for generic registry writes.
   * @returns {ConsumptionSystem} Stateless verb. @throws {Error} Invalid services/keys.
   */
  constructor({ registry, events, keys = [] } = {}) {
    if (typeof registry?.get !== 'function' || typeof events?.publish !== 'function') throw new TypeError('Consumption services required');
    if (!Array.isArray(keys) || new Set(keys).size !== keys.length) throw new TypeError('Unique consumable keys required');
    this.#registry = registry; this.#events = events; this.#keys = [...keys];
    for (const key of keys) this.#definition(key);
  }
  /** Revalidate generic writes and ensure the registry key really is the item key. */
  #definition(key) {
    assertKey(key); const data = definition(copyData(this.#registry.get(key)));
    if (data.key !== key) throw new Error('Consumable definition key mismatch');
    return data;
  }
  /**
   * List authored packages in registration order; not inventory availability.
   * @returns {object[]} Detached deeply frozen packages. @throws {Error} Malformed generic writes.
   */
  consumables() {
    const keys = new Set([...(catalogs.get(this.#registry) ?? []), ...this.#keys]);
    return freezeData([...keys].map(key => this.#definition(key)));
  }
  /**
   * Probe only this registry's catalog, never the item ledger or a condition ledger.
   * @param {string} itemKey Item key. @returns {boolean} Registered as consumable.
   * @throws {Error} Invalid key or malformed catalog definition; no changes.
   */
  isConsumable(itemKey) { assertKey(itemKey); return this.consumables().some(data => data.key === itemKey); }
  /**
   * Read the two authored effect arrays without applying or ticking anything.
   * @param {string} itemKey Registered key. @returns {object} Detached frozen effects.
   * @throws {Error} Unknown/malformed package; no changes.
   */
  effects(itemKey) { return freezeData(this.#definition(itemKey).effects); }
  /** Delegate signed deltas to the pool authority; negatives are damage, not healing. */
  #edit(pools, self, effect, source) {
    return effect.amount < 0 ? pools.damage(self, effect.pool, -effect.amount, source)
      : pools.heal(self, effect.pool, effect.amount, source);
  }
  /**
   * Destroy exactly ONE unit and apply its authored package to this consumer.
   * @param {InventoryLedger} itemsSystem Consumer's sole item ledger.
   * @param {string} itemKey Registered consumable item key.
   * @param {object} opts For conditions: conditions. For pools: pools, self, stats,
   * poolRegistry, clock (same stable services used by pools). For unique items:
   * serial, required explicitly so the bridge never guesses which instance to eat.
   * @returns {object} Frozen {key, effects:{pools:[{pool,amount,current}],conditions:[receipts]}}.
   * @throws {Error} Any preflight failure/reentry leaves every authority untouched.
   */
  consume(itemsSystem, itemKey, opts = {}) {
    if (this.#busy) throw new Error('Consumption operation already in progress');
    if (!(itemsSystem instanceof InventoryLedger)) throw new TypeError('InventoryLedger required');
    fields(opts, ['conditions', 'pools', 'self', 'stats', 'poolRegistry', 'clock', 'serial'], []);
    const data = this.#definition(itemKey); const source = 'consumption:' + itemKey;
    if (itemsSystem.count(itemKey) < 1) throw new Error('Insufficient item count: ' + itemKey);
    const stackable = itemsSystem.isStackable(itemKey);
    if (!stackable) {
      assertKey(opts.serial);
      if (itemsSystem.getInstance(opts.serial)?.key !== itemKey) throw new Error('Consumable instance mismatch');
    } else if (opts.serial !== undefined) throw new Error('Stackable consumable has no serial');
    const conditionKeys = data.effects.conditions ?? []; const poolEffects = data.effects.pools ?? [];
    // TRANSACTION BOUNDARY: all reference, stacking and arithmetic proofs finish
    // before the first live removal. Reads do not settle conditions or clamp pools.
    if (conditionKeys.length) {
      if (!(opts.conditions instanceof ConditionSystem)) throw new TypeError('ConditionSystem required');
      opts.conditions.validateApplications(conditionKeys, source);
    }
    if (poolEffects.length) {
      if (!(opts.pools instanceof PoolSystem) || !(opts.stats instanceof StatBlock)) throw new TypeError('PoolSystem and StatBlock required');
      assertKey(opts.self);
      if (conditionKeys.length && opts.conditions.snapshot().self !== opts.self) throw new Error('Consumable consumer mismatch');
      // Exercise the REAL pool edits against disposable currents; never use read()
      // on the live authority as a preflight because read can lazily clamp it.
      const state = opts.pools.snapshot(); state.pools = state.pools.filter(e => e.identity === opts.self);
      const probe = PoolSystem.restore(state, { registry: opts.poolRegistry, clock: opts.clock,
        targets: new Map([[opts.self, opts.stats]]), events: { publish: () => [] } });
      for (const effect of poolEffects) this.#edit(probe, opts.self, effect, source);
    }
    this.#busy = true;
    try {
      // Commit: remove -> instant pools -> conditions -> consumed notification.
      // Removal cannot fail after the ledger proof; pool edits cannot fail after
      // their exact dry run. Conditions publish last, so their observers see paid
      // inventory and instant healing. Each apply keeps its OWN refresh/reject/stack
      // policy; eating two stews is two applies, never a bridge-owned duration.
      // No catch/rollback: after proof only a broken service/observer contract can
      // throw, and replaying notifications or undoing peers would be dishonest.
      if (stackable) itemsSystem.remove(itemKey, 1); else itemsSystem.removeInstance(opts.serial);
      const pools = poolEffects.map(effect => ({ ...effect, current: this.#edit(opts.pools, opts.self, effect, source).current }));
      const conditions = conditionKeys.map(key => opts.conditions.apply(key, source));
      const receipt = freezeData({ key: itemKey, effects: { pools, conditions } });
      this.#events.publish('consumption.consumed', receipt); return receipt;
    } finally { this.#busy = false; }
  }
}
