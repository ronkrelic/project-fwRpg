/**
 * Stateless recipe execution over the existing inventory authority. Items owns
 * counts, leveling owns levels, stats owns numbers and talents owns choices.
 * Crafting owns no persistent state: no snapshot/restore or save manifest entry.
 * Every registered recipe is usable; there is deliberately no learned-recipe list.
 *
 * Definition: {key, name, description?, inputs:[{item, quantity}],
 * output:{item, quantity}, prerequisites?:{minLevel, statAtLeast:{stat,value}, talents:[key]}}.
 * The prerequisite vocabulary and live checks mirror talents.js. Optional services
 * are checked only when used, so ungated games need only registry/items/events.
 * Bad references or missing services are authoring/wiring errors, not unmet gates.
 *
 * Only stackable items are supported. Unique outputs need an explicit identity
 * policy, not guessed instance data. All inputs must exist BEFORE granting output,
 * even when output is also an input. Duplicate inputs reject rather than hiding
 * authored mistakes through aggregation. Item references resolve at use so recipe
 * registration never depends on item registration order.
 *
 * InventoryLedger.exchangeStack stages removals then addition and validates final
 * capacity before one commit. canCraft uses its validation-only path; it never
 * installs a draft, creates counters or emits events. No arithmetic is duplicated.
 * Synchronous observers may read but must not mutate linked authorities during
 * publication. The transient busy guard rejects recursive crafts, not save state.
 *
 * Register via registerRecipe for enumeration; generic registry users can supply
 * keys, like TalentSystem. The weak catalog indexes definitions per registry only.
 * Stations, durability, quality tiers and recipe discovery/learning are FUTURE
 * SEAMS ONLY. Hand-editors: give any future learned-recipe or durability state a
 * single authority before adding those policies; do not smuggle it into this act.
 * @module systems/crafting
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { InventoryLedger } from './items.js';
import { LevelState } from './leveling.js';
import { StatBlock } from './stats.js';
import { TalentSystem } from './talents.js';

// Keys only, never counts or character choices, and never shared across registries.
const catalogs = new WeakMap();

/** Reject unknown contract fields before registration or any authority is touched. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Recipe object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown recipe field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing recipe field: ' + key);
}
/** Positive safe counts keep authored costs exact rather than silently rounded. */
function pair(value) {
  fields(value, ['item', 'quantity']); assertKey(value.item);
  if (!Number.isSafeInteger(value.quantity) || value.quantity < 1) throw new RangeError('Invalid recipe quantity');
}
/** Validate the same fixed gates as talents, without introducing effects or formulas. */
function definition(data) {
  fields(data, ['key', 'name', 'description', 'inputs', 'output', 'prerequisites'], ['key', 'name', 'inputs', 'output']);
  assertKey(data.key); assertKey(data.name);
  if (data.description !== undefined && typeof data.description !== 'string') throw new TypeError('Recipe description must be text');
  if (!Array.isArray(data.inputs) || !data.inputs.length) throw new TypeError('Recipe inputs required');
  const seen = new Set();
  for (const input of data.inputs) {
    pair(input);
    if (seen.has(input.item)) throw new Error('Duplicate recipe input: ' + input.item);
    seen.add(input.item);
  }
  pair(data.output);
  const p = data.prerequisites ?? {};
  // Explicit null is malformed, not shorthand for absent prerequisites.
  if (Object.hasOwn(data, 'prerequisites') && data.prerequisites === null) throw new TypeError('Recipe prerequisites required');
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
      // Recipe and talent namespaces are independent; equal keys are NOT self gates.
      if (keys.has(key)) throw new Error('Duplicate talent prerequisite');
      keys.add(key);
    }
  }
  return data;
}

/**
 * Register isolated immutable recipe data and index it only after successful insertion.
 * @param {object} registry DefinitionRegistry. @param {object} data Authored recipe.
 * @returns {object} Frozen recipe. @throws {Error} Invalid data/JSON or duplicate key; no insertion.
 */
export function registerRecipe(registry, data) {
  const stored = definition(copyData(data));
  const result = registry.register(stored.key, stored);
  if (!catalogs.has(registry)) catalogs.set(registry, new Set());
  catalogs.get(registry).add(stored.key);
  return result;
}

/** Stateless coordinator bound to one character's live authorities. */
export class CraftingSystem {
  #registry; #items; #leveling; #stats; #talents; #events; #keys; #busy = false;
  /**
   * Bind services without changing inventory, subscribing or installing anything.
   * @param {object} options Registry, items and events; optional leveling/stats/talents and generic keys.
   * @returns {CraftingSystem} Independent coordinator. @throws {Error} Invalid services or keys.
   */
  constructor({ registry, items, leveling, stats, talents, events, keys = [] } = {}) {
    if (!registry || typeof registry.get !== 'function') throw new TypeError('Recipe registry required');
    if (!(items instanceof InventoryLedger)) throw new TypeError('InventoryLedger required');
    if (!events || typeof events.publish !== 'function') throw new TypeError('Event bus required');
    if (leveling !== undefined && !(leveling instanceof LevelState)) throw new TypeError('LevelState required');
    if (stats !== undefined && !(stats instanceof StatBlock)) throw new TypeError('StatBlock required');
    if (talents !== undefined && !(talents instanceof TalentSystem)) throw new TypeError('TalentSystem required');
    if (!Array.isArray(keys) || new Set(keys).size !== keys.length) throw new TypeError('Unique recipe keys required');
    for (const key of keys) { assertKey(key); definition(copyData(registry.get(key))); }
    this.#registry = registry; this.#items = items; this.#events = events;
    this.#leveling = leveling; this.#stats = stats; this.#talents = talents; this.#keys = [...keys];
  }
  /** Resolve fresh data so generic registration cannot bypass gameplay validation. */
  #definition(key) {
    const data = definition(copyData(this.#registry.get(key)));
    if (data.key !== key) throw new Error('Recipe definition key mismatch');
    return data;
  }
  /**
   * List immutable definitions in registration order, without learning or character state.
   * @returns {object[]} Frozen recipes. @throws {Error} Invalid generic definitions.
   */
  recipes() {
    const keys = new Set([...(catalogs.get(this.#registry) ?? []), ...this.#keys]);
    return freezeData([...keys].map(key => this.#definition(key)));
  }
  /** Evaluate every gate and ingredient against its sole live authority. */
  #check(data) {
    const unmet = []; const p = data.prerequisites ?? {};
    if (p.minLevel !== undefined) {
      if (!this.#leveling) throw new Error('Leveling service required by recipe');
      if (this.#leveling.level < p.minLevel) unmet.push({ type: 'minLevel', reason: 'Requires level ' + p.minLevel });
    }
    if (p.statAtLeast !== undefined) {
      if (!this.#stats) throw new Error('Stats service required by recipe');
      if (this.#stats.get(p.statAtLeast.stat) < p.statAtLeast.value) unmet.push({ type: 'statAtLeast',
        reason: 'Requires ' + p.statAtLeast.stat + ' at least ' + p.statAtLeast.value });
    }
    if (p.talents?.length) {
      if (!this.#talents) throw new Error('Talents service required by recipe');
      const available = this.#talents.available(); const owned = this.#talents.owned();
      for (const key of p.talents) {
        if (!available.some(value => value.key === key)) throw new Error('Unknown talent prerequisite: ' + key);
        if (!owned.includes(key)) unmet.push({ type: 'talents', key, reason: 'Requires talent ' + key });
      }
    }
    for (const value of [...data.inputs, data.output]) {
      if (!this.#items.isStackable(value.item)) throw new Error('Recipe requires stackable item: ' + value.item);
    }
    for (const input of data.inputs) {
      const present = this.#items.count(input.item);
      if (present < input.quantity) unmet.push({ type: 'ingredient', key: input.item,
        required: input.quantity, present, reason: 'Requires ' + input.quantity + ' of ' + input.item });
    }
    // Stock failures are already explained individually. Otherwise ask the ledger
    // about final capacity and overflow; never reproduce its slot calculations here.
    if (!unmet.some(value => value.type === 'ingredient')) {
      try { this.#items.exchangeStack({ inputs: data.inputs, output: data.output }, { validateOnly: true }); }
      catch (error) { unmet.push({ type: 'exchange', reason: error.message }); }
    }
    return freezeData({ key: data.key, available: unmet.length === 0, unmet });
  }
  /**
   * Explain all unmet gates/ingredients and the ledger's final-capacity policy, without writes.
   * @param {string} recipeKey Registered key. @returns {object} Frozen {key, available, unmet}.
   * @throws {Error} Unknown/malformed recipe, item, talent/stat reference or missing required service.
   */
  canCraft(recipeKey) { return this.#check(this.#definition(recipeKey)); }
  /**
   * Consume all inputs and grant the single output in one inventory transaction.
   * @param {string} recipeKey Registered key. @returns {object} Frozen receipt {key, inputs, output}.
   * @throws {Error} Invalid data/wiring, unmet requirements, ledger failure or reentry; no partial craft.
   */
  craft(recipeKey) {
    if (this.#busy) throw new Error('Crafting operation already in progress');
    const data = this.#definition(recipeKey); const status = this.#check(data);
    if (!status.available) throw new Error('Unmet crafting requirements: ' + status.unmet.map(value => value.reason).join('; '));
    const payload = freezeData({ key: data.key, inputs: data.inputs, output: data.output });
    this.#busy = true;
    try {
      // Exactly one committing exchange. Only the ledger publishes item events.
      this.#items.exchangeStack({ inputs: data.inputs, output: data.output });
      this.#events.publish('crafting.succeeded', payload);
      return payload;
    } finally { this.#busy = false; }
  }
}
