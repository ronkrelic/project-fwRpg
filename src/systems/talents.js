/**
 * Permanent, per-character choices over immutable talent definitions. Stats owns
 * ALL modifier arithmetic; leveling owns the current level. This ledger owns only
 * owned keys and earned/spent points, never a copied level or derived stat value.
 *
 * Register through registerTalent so available() can enumerate definitions:
 * DefinitionRegistry intentionally has no enumeration method. The weak catalog
 * contains keys only, scoped to the registry, never character ownership. Games
 * using registry.register directly may supply keys in the constructor instead.
 *
 * Points table: positive integer property names map reached levels to points;
 * 'default' is the fallback per level. Level one counts. Sync computes a cumulative
 * entitlement from the LIVE LevelState, then credits only above the saved high
 * water mark. Lowering a table never revokes points; raising it can grant more.
 * Hand-editors: keep the same authored table on load unless changing entitlement
 * intentionally. Custom awards are a separate saved total and cannot be erased
 * by sync. Sync is explicit, not a subscription or a second level authority.
 *
 * Each talent costs exactly one point. Effects are StatBlock recipes only. One
 * reserved 'talent:<key>' modifier holds ALL effects, installed in one atomic
 * replaceModifiers transaction. Reserve this namespace AND a different stats ID
 * generator prefix. Empty effects are valid narrative choices and install none.
 * Observers may read, but must not mutate linked authorities during a commit.
 * Reentrant talent mutations and snapshots are rejected until notifications end.
 *
 * No respec: ownership is permanent. A future respec policy must explicitly undo
 * recipes and settle the spent ledger; deleting keys by hand is not that policy.
 * Optional grants:[abilityKey] honor the learned-ability seam, not stat effects.
 * Bind the character's LearnedSystem explicitly with bindLearned after constructing
 * both authorities. choose stages ownership/points, then grantAll stages knowledge
 * and commits the validated stat recipe. Any rejected grant rolls back ownership
 * and points before any stat write; every observer sees the complete choice.
 * Restore NEVER replays grants: learned knowledge is restored separately afterwards.
 *
 * Restore stats BEFORE talents and talents BEFORE pools (stat-derived maxima).
 * Leveling must also be restored before talents binds it. Existing exact recipes
 * are retained in order; absent recipes are atomically reapplied. Conflicts and
 * orphan talent recipes reject the save, rather than stacking or silently fixing
 * inconsistent authorities. Restore does NOT recheck historical prerequisites:
 * temporary stat buffs may have expired since a legitimate permanent choice.
 * Saves are plain unversioned data, taken between complete operations.
 * @module systems/talents
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { StatBlock } from './stats.js';
import { LevelState } from './leveling.js';

// Immutable definitions are shared; this weak index cannot leak keys to another registry.
const catalogs = new WeakMap();

/** Default authored entitlement: one point at every reached level, including one. */
export const DEFAULT_POINTS_BY_LEVEL = freezeData({ default: 1 });

/** Require exact plain-data fields; typos must fail before any state changes. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Talent object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown talent field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing talent field: ' + key);
}

/** Safe integer ledger arithmetic prevents silent precision loss, including sums. */
function points(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Points must be a nonnegative safe integer');
  return value;
}

/** Validate only this fixed vocabulary; stat existence/arithmetic stays with stats. */
function definition(data) {
  fields(data, ['key', 'name', 'description', 'prerequisites', 'effects', 'grants'], ['key', 'name', 'prerequisites', 'effects']);
  assertKey(data.key); assertKey(data.name);
  if (data.description !== undefined && typeof data.description !== 'string') throw new TypeError('Talent description must be text');
  const p = data.prerequisites;
  fields(p, ['minLevel', 'statAtLeast', 'talents'], []);
  if (p.minLevel !== undefined && (!Number.isSafeInteger(p.minLevel) || p.minLevel < 1)) throw new RangeError('Invalid minLevel');
  if (p.statAtLeast !== undefined) {
    fields(p.statAtLeast, ['stat', 'value']); assertKey(p.statAtLeast.stat);
    if (!Number.isFinite(p.statAtLeast.value)) throw new TypeError('Stat threshold must be finite');
  }
  if (p.talents !== undefined) {
    if (!Array.isArray(p.talents)) throw new TypeError('Prerequisite talents required');
    const seen = new Set();
    for (const key of p.talents) {
      assertKey(key);
      if (key === data.key || seen.has(key)) throw new Error('Self or duplicate talent prerequisite');
      seen.add(key);
    }
  }
  // Missing grants preserves the original stat-only path exactly; empty grants is inert.
  if (data.grants !== undefined) {
    if (!Array.isArray(data.grants)) throw new TypeError('Talent grants must be an array');
    const seen = new Set();
    for (const key of data.grants) {
      assertKey(key);
      if (seen.has(key)) throw new Error('Duplicate talent ability grant');
      seen.add(key);
    }
  }
  if (!Array.isArray(data.effects)) throw new TypeError('Talent effects required');
  for (const effect of data.effects) {
    fields(effect, ['key', 'type', 'value']); assertKey(effect.key);
    if (!['flat', 'percent'].includes(effect.type) || !Number.isFinite(effect.value)) throw new TypeError('Invalid talent stat effect');
  }
  return data;
}

/** Validate and isolate authored level-to-points data, not saved character levels. */
function table(input) {
  const data = copyData(input);
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.hasOwn(data, 'default')) throw new TypeError('Points table default required');
  for (const [key, value] of Object.entries(data)) {
    if (key !== 'default' && (!/^[1-9][0-9]*$/.test(key) || !Number.isSafeInteger(Number(key)))) throw new TypeError('Invalid points table level');
    points(value);
  }
  return freezeData(data);
}

/**
 * Register isolated JSON and index its key for enumeration in this registry only.
 * @param {object} registry DefinitionRegistry. @param {object} data Talent definition.
 * @returns {object} Frozen definition. @throws {Error} Invalid data or duplicate key; no insertion on failure.
 */
export function registerTalent(registry, data) {
 * Permanent, per-character choices over immutable talent definitions. Stats owns
 * ALL modifier arithmetic; leveling owns the current level. This ledger owns only
 * owned keys and earned/spent points, never a copied level or derived stat value.
 *
 * Register through registerTalent so available() can enumerate definitions:
 * DefinitionRegistry intentionally has no enumeration method. The weak catalog
 * contains keys only, scoped to the registry, never character ownership. Games
 * using registry.register directly may supply keys in the constructor instead.
 *
 * Points table: positive integer property names map reached levels to points;
 * 'default' is the fallback per level. Level one counts. Sync computes a cumulative
 * entitlement from the LIVE LevelState, then credits only above the saved high
 * water mark. Lowering a table never revokes points; raising it can grant more.
 * Hand-editors: keep the same authored table on load unless changing entitlement
 * intentionally. Custom awards are a separate saved total and cannot be erased
 * by sync. Sync is explicit, not a subscription or a second level authority.
 *
 * Each talent costs exactly one point. Effects are StatBlock recipes only. One
 * reserved 'talent:<key>' modifier holds ALL effects, installed in one atomic
 * replaceModifiers transaction. Reserve this namespace AND a different stats ID
 * generator prefix. Empty effects are valid narrative choices and install none.
 * Observers may read, but must not mutate linked authorities during a commit.
 * Reentrant talent mutations and snapshots are rejected until notifications end.
 *
 * No respec: ownership is permanent. A future respec policy must explicitly undo
 * recipes and settle the spent ledger; deleting keys by hand is not that policy.
 * Optional grants:[abilityKey] honor the learned-ability seam, not stat effects.
 * Bind the character's LearnedSystem explicitly with bindLearned after constructing
 * both authorities. choose stages ownership/points, then grantAll stages knowledge
 * and commits the validated stat recipe. Any rejected grant rolls back ownership
 * and points before any stat write; every observer sees the complete choice.
 * Restore NEVER replays grants: learned knowledge is restored separately afterwards.
 *
 * Restore stats BEFORE talents and talents BEFORE pools (stat-derived maxima).
 * Leveling must also be restored before talents binds it. Existing exact recipes
 * are retained in order; absent recipes are atomically reapplied. Conflicts and
 * orphan talent recipes reject the save, rather than stacking or silently fixing
 * inconsistent authorities. Restore does NOT recheck historical prerequisites:
 * temporary stat buffs may have expired since a legitimate permanent choice.
 * Saves are plain unversioned data, taken between complete operations.
 * @module systems/talents
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { StatBlock } from './stats.js';
import { CharacterSystem } from './character.js';
import { LevelState } from './leveling.js';

// Immutable definitions are shared; this weak index cannot leak keys to another registry.
const catalogs = new WeakMap();

/** Default authored entitlement: one point at every reached level, including one. */
export const DEFAULT_POINTS_BY_LEVEL = freezeData({ default: 1 });

/** Require exact plain-data fields; typos must fail before any state changes. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Talent object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown talent field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing talent field: ' + key);
}

/** Safe integer ledger arithmetic prevents silent precision loss, including sums. */
function points(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Points must be a nonnegative safe integer');
  return value;
}

/** Validate only this fixed vocabulary; stat existence/arithmetic stays with stats. */
function definition(data) {
  fields(data, ['key', 'name', 'description', 'prerequisites', 'effects', 'grants'], ['key', 'name', 'prerequisites', 'effects']);
  assertKey(data.key); assertKey(data.name);
  if (data.description !== undefined && typeof data.description !== 'string') throw new TypeError('Talent description must be text');
  const p = data.prerequisites;
  fields(p, ['minLevel', 'statAtLeast', 'talents', 'race', 'class'], []);
  // Identity restrictions are single keys, not arrays: each character has exactly one.
  for (const kind of ['race', 'class']) if (p[kind] !== undefined) assertKey(p[kind]);
  if (p.minLevel !== undefined && (!Number.isSafeInteger(p.minLevel) || p.minLevel < 1)) throw new RangeError('Invalid minLevel');
  if (p.statAtLeast !== undefined) {
    fields(p.statAtLeast, ['stat', 'value']); assertKey(p.statAtLeast.stat);
    if (!Number.isFinite(p.statAtLeast.value)) throw new TypeError('Stat threshold must be finite');
  }
  if (p.talents !== undefined) {
    if (!Array.isArray(p.talents)) throw new TypeError('Prerequisite talents required');
    const seen = new Set();
    for (const key of p.talents) {
      assertKey(key);
      if (key === data.key || seen.has(key)) throw new Error('Self or duplicate talent prerequisite');
      seen.add(key);
    }
  }
  // Missing grants preserves the original stat-only path exactly; empty grants is inert.
  if (data.grants !== undefined) {
    if (!Array.isArray(data.grants)) throw new TypeError('Talent grants must be an array');
    const seen = new Set();
    for (const key of data.grants) {
      assertKey(key);
      if (seen.has(key)) throw new Error('Duplicate talent ability grant');
      seen.add(key);
    }
  }
  if (!Array.isArray(data.effects)) throw new TypeError('Talent effects required');
  for (const effect of data.effects) {
    fields(effect, ['key', 'type', 'value']); assertKey(effect.key);
    if (!['flat', 'percent'].includes(effect.type) || !Number.isFinite(effect.value)) throw new TypeError('Invalid talent stat effect');
  }
  return data;
}

/** Validate and isolate authored level-to-points data, not saved character levels. */
function table(input) {
  const data = copyData(input);
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Object.hasOwn(data, 'default')) throw new TypeError('Points table default required');
  for (const [key, value] of Object.entries(data)) {
    if (key !== 'default' && (!/^[1-9][0-9]*$/.test(key) || !Number.isSafeInteger(Number(key)))) throw new TypeError('Invalid points table level');
    points(value);
  }
  return freezeData(data);
}

/**
 * Register isolated JSON and index its key for enumeration in this registry only.
 * @param {object} registry DefinitionRegistry. @param {object} data Talent definition.
 * @returns {object} Frozen definition. @throws {Error} Invalid data or duplicate key; no insertion on failure.
 */
export function registerTalent(registry, data) {
  const stored = definition(copyData(data));
  const result = registry.register(stored.key, stored);
  if (!catalogs.has(registry)) catalogs.set(registry, new Set());
  catalogs.get(registry).add(stored.key);
  return result;
}

/** Per-character choice ledger; no automatic leveling/event subscriptions. */
export class TalentSystem {
  #character; #registry; #stats; #leveling; #events; #table; #keys; #learned;
  #owned = new Set(); #synced = 0; #awarded = 0; #spent = 0; #busy = false;

  /**
   * Bind existing authorities, without awarding starting points implicitly.
   * @param {object} options Registry, stats, leveling, events; optional character, pointsByLevel and generic-registration keys.
   * @returns {TalentSystem} Empty independent ledger. @throws {Error} Invalid services, table or keys.
   */
  constructor({ character, registry, stats, leveling, events, pointsByLevel = DEFAULT_POINTS_BY_LEVEL, keys = [] } = {}) {
    if (!registry || typeof registry.get !== 'function') throw new TypeError('Talent registry required');
    if (!(stats instanceof StatBlock)) throw new TypeError('StatBlock required');
    if (!(leveling instanceof LevelState)) throw new TypeError('LevelState required');
    if (!events || typeof events.publish !== 'function') throw new TypeError('Event bus required');
    if (!Array.isArray(keys) || new Set(keys).size !== keys.length) throw new TypeError('Unique talent keys required');
    for (const key of keys) { assertKey(key); definition(registry.get(key)); }
    if (character !== undefined && !(character instanceof CharacterSystem)) throw new TypeError('CharacterSystem required');
    this.#character = character;
    this.#registry = registry; this.#stats = stats; this.#leveling = leveling; this.#events = events;
    this.#table = table(pointsByLevel); this.#keys = [...keys];
  }

  /**
   * Bind one character's learned authority after both sides of the graph exist.
   * @param {object} learned LearnedSystem with atomic grantAll.
   * @returns {void} No result. @throws {Error} Invalid service, reentry or conflicting rebind.
   * No import is needed: like abilities' pool seam, this accepts its exact service
   * contract. Never wire a partial-write substitute. SaveGame binds staged instances.
   */
  bindLearned(learned) {
    this.#idle();
    if (!learned || typeof learned.grantAll !== 'function') throw new TypeError('Learned authority required');
    if (this.#learned && this.#learned !== learned) throw new Error('Learned authority already bound');
    this.#learned = learned;
  }

  /** Reject mutation or saving from synchronous observers of an incomplete operation. */
  #idle() { if (this.#busy) throw new Error('Talent operation already in progress'); }

  /** Resolve immutable data even when a game registered without the helper. */
  #definition(key) {
    assertKey(key); const data = definition(this.#registry.get(key));
    if (data.key !== key) throw new Error('Talent definition key mismatch');
    return data;
  }

  /** Explain each failed live condition; affordability/ownership are separate facts. */
  #unmet(data) {
    const result = []; const p = data.prerequisites;
    if (p.minLevel !== undefined && this.#leveling.level < p.minLevel) result.push({ type: 'minLevel', reason: 'Requires level ' + p.minLevel });
    if (p.statAtLeast !== undefined && this.#stats.get(p.statAtLeast.stat) < p.statAtLeast.value) result.push({ type: 'statAtLeast', reason: 'Requires ' + p.statAtLeast.stat + ' at least ' + p.statAtLeast.value });
    for (const key of p.talents ?? []) {
      this.#definition(key); // Missing authored references are errors, not unmet ownership.
      if (!this.#owned.has(key)) result.push({ type: 'talents', key, reason: 'Requires talent ' + key });
    }
    // Match learned/crafting's optional-service policy: absent authority is an
    // explicit configuration error at use, not a passing gate or invented identity.
    // No identity reads occur for old data, preserving the original ungated path.
    for (const kind of ['race', 'class']) {
      if (p[kind] === undefined) continue;
      if (!this.#character) throw new Error('Character service required by talent ' + kind + ' prerequisite');
      if (this.#character.who()?.[kind] !== p[kind]) result.push({ type: kind, key: p[kind], reason: 'Requires ' + kind + ' ' + p[kind] });
    }
    return result;
  }

  /** Build one complete deterministic recipe, preserving authored effect order. */
  #recipe(data) { return { id: 'talent:' + data.key, source: 'talent:' + data.key, effects: data.effects }; }

  /**
   * Read a detached immutable ownership list in choice order.
   * @returns {string[]} Owned keys. @throws {Error} None.
   */
  owned() { return freezeData([...this.#owned]); }

  /** Available unspent points; computed only from this ledger, never from level. @returns {number} Balance. @throws {Error} None. */
  get pointsAvailable() { return this.#synced + this.#awarded - this.#spent; }

  /** Total permanently spent points. @returns {number} Spent. @throws {Error} None. */
  get pointsSpent() { return this.#spent; }

  /**
   * List every definition and each unmet prerequisite, including owned/affordability facts.
   * @returns {object[]} Frozen entries with key, owned, affordable, available, unmet.
   * @throws {Error} Invalid definitions or missing referenced authority keys.
   */
  available() {
    const keys = new Set([...(catalogs.get(this.#registry) ?? []), ...this.#keys]);
    return freezeData([...keys].map(key => {
      const unmet = this.#unmet(this.#definition(key));
      const owned = this.#owned.has(key); const affordable = this.pointsAvailable >= 1;
      return { key, owned, affordable, available: !owned && affordable && unmet.length === 0, unmet };
    }));
  }

  /** Commit one points credit before notifying; zero credits emit nothing. */
  #credit(amount, kind, reason) {
    points(this.#synced + this.#awarded + amount);
    if (amount === 0) return 0;
    this.#busy = true;
    try {
      if (kind === 'leveling') this.#synced += amount; else this.#awarded += amount;
      this.#events.publish('talent.pointsAwarded', freezeData({ amount, kind, reason, available: this.pointsAvailable, spent: this.#spent }));
      return amount;
    } finally { this.#busy = false; }
  }

  /**
   * Credit only new entitlement from the current LevelState; repeated sync is inert.
   * @returns {number} Newly credited points. @throws {Error} Reentrancy or unsafe entitlement; no mutation.
   */
  syncFromLeveling() {
    this.#idle(); let total = 0;
    for (let level = 1; level <= this.#leveling.level; level++) total = points(total + (this.#table[level] ?? this.#table.default));
    return this.#credit(Math.max(0, total - this.#synced), 'leveling', 'syncFromLeveling');
  }

  /**
   * Explicit game reward seam; custom awards survive sync and persistence independently.
   * @param {number} amount Nonnegative safe integer. @param {string} reason Nonempty authored reason.
   * @returns {number} Credited points. @throws {Error} Invalid amount/reason, overflow or reentrancy; no mutation.
   */
  awardPoints(amount, reason) { this.#idle(); points(amount); assertKey(reason); return this.#credit(amount, 'custom', reason); }

  /**
   * Permanently choose one registered talent for one point, with all effects or none.
   * @param {string} key Talent key. @returns {string} Chosen key.
   * @throws {Error} Unknown/owned talent, unmet prerequisites, insufficient points,
   * invalid stat recipe/overflow or reentrancy. No modifier or point is changed on failure.
   */
  choose(key) {
    this.#idle(); const data = this.#definition(key);
    if (this.#owned.has(key)) throw new Error('Talent already owned: ' + key);
    const unmet = this.#unmet(data);
    if (unmet.length) throw new Error('Unmet talent prerequisites: ' + unmet.map(value => value.reason).join('; '));
    if (this.pointsAvailable < 1) throw new Error('Insufficient talent points');
    if (data.grants?.length && !this.#learned) throw new Error('Learned authority required for talent grants');
    const recipes = data.effects.length ? [this.#recipe(data)] : [];
    this.#stats.validateModifierChanges([], recipes);
    this.#busy = true;
    // Publish coherent ownership/balance to stat observers. Roll back the ledger
    // if the stat authority rejects; it guarantees fail-before-write semantics.
    this.#owned.add(key); this.#spent++;
    try {
      try {
        if (data.grants?.length) {
          // Knowledge preflights the WHOLE batch before any grant or stat write.
          // Staged ownership lets a granted ability require this same talent.
          this.#learned.grantAll(data.grants, 'talent:' + key, () => this.#stats.replaceModifiers([], recipes));
        } else this.#stats.replaceModifiers([], recipes);
      }
      catch (error) { this.#owned.delete(key); this.#spent--; throw error; }
      this.#events.publish('talent.chosen', freezeData({ key, available: this.pointsAvailable, spent: this.#spent }));
      return key;
    } finally { this.#busy = false; }
  }

  /**
   * Save ownership plus BOTH earned totals; no levels, formulas or services are copied.
   * @returns {object} Detached unversioned JSON. @throws {Error} Operation in progress.
   */
  snapshot() {
    this.#idle();
    return { owned: [...this.#owned], ledger: { synced: this.#synced, awarded: this.#awarded, spent: this.#spent } };
  }

  /**
   * Validate all data and recipes before atomically reconciling the restored stats.
   * @param {object} input Snapshot. @param {object} services Constructor options with restored stats/leveling.
   * @returns {TalentSystem} Fresh ledger. @throws {Error} Malformed save, overspend,
   * duplicates, missing definitions, conflicting/orphan recipes or stat failure; no mutation on rejection.
   */
  static restore(input, services) {
    const state = copyData(input); fields(state, ['owned', 'ledger']);
    fields(state.ledger, ['synced', 'awarded', 'spent']);
    if (!Array.isArray(state.owned) || new Set(state.owned).size !== state.owned.length) throw new TypeError('Unique owned talents required');
    const { synced, awarded, spent } = state.ledger;
    points(synced); points(awarded); points(spent); points(synced + awarded);
    if (spent !== state.owned.length || spent > synced + awarded) throw new RangeError('Inconsistent talent point ledger');
    const result = new TalentSystem(services);
    const expected = new Map();
    for (const key of state.owned) {
      const data = result.#definition(key);
      if (data.effects.length) expected.set('talent:' + key, result.#recipe(data));
    }
    const present = new Set();
    for (const mod of services.stats.snapshot().modifiers) {
      if (!mod.id.startsWith('talent:') && !mod.source.startsWith('talent:')) continue;
      const recipe = expected.get(mod.id);
      // Compare semantic fields, not JSON object property insertion order.
      if (!recipe || mod.source !== recipe.source || Object.keys(mod).sort().join(',') !== 'effects,id,source'
        || mod.effects.length !== recipe.effects.length || mod.effects.some((effect, i) => {
          const wanted = recipe.effects[i];
          return Object.keys(effect).sort().join(',') !== 'key,type,value' || effect.key !== wanted.key || effect.type !== wanted.type || effect.value !== wanted.value;
        })) throw new Error('Conflicting or orphan talent modifier: ' + mod.id);
      present.add(mod.id);
    }
    const missing = [...expected.values()].filter(recipe => !present.has(recipe.id));
    services.stats.validateModifierChanges([], missing);
    result.#owned = new Set(state.owned); result.#synced = synced; result.#awarded = awarded; result.#spent = spent;
    // One batch means even a late invalid effect cannot leave earlier talents installed.
    services.stats.replaceModifiers([], missing);
    return result;
  }
}
  
