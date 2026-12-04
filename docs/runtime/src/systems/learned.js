/**
 * Permanent per-character knowledge, separate from ability definitions and casting.
 * AbilitySystem still owns effects, costs and cooldowns, and its behavior is unchanged.
 * Knowing is the only knowledge gate: no slots, preparation or second eligibility
 * check at cast time. Games consult knows() before routing casts to AbilitySystem.
 * A future slot policy may layer on top; it must not become another knowledge ledger.
 *
 * abilities.js deliberately rejects a prerequisites field. Authored learning gates
 * therefore live here in a weak, registry-scoped table, registered alongside abilities.
 * Omission means ungated. Gates use ONLY the talents/crafting vocabulary. Register
 * definitions with registerAbility, then registerLearningGate; no ability rewrite or
 * metadata convention is required. Generic registry users are validated through that
 * SAME registration helper in a disposable registry, never a duplicated validator.
 * keys supports enumeration of ungated abilities because registries do not enumerate.
 *
 * No charges, currency, point budget, unlearn, respec or revocation live here.
 * Trainers may use trading; any future unlearning policy needs an explicit game rule.
 * Restore trusts historical eligibility, like talents: expired buffs do not erase
 * legitimate permanent knowledge. Only registered keys and snapshot shape revalidate.
 * Reasons are saved as small provenance strings (or null), not copied talent/ability
 * data. They explain grants after a round trip without creating another authority.
 *
 * Talent wiring: create talents, create learned with those talents, then call
 * talents.bindLearned(learned). grantAll stages knowledge before the stat commit so
 * synchronous observers see a coherent choice. All validation precedes writes;
 * failed stat commits roll back the staged knowledge. Callbacks are trusted internal
 * fail-before-write commits, never arbitrary effects. Observers may read, not mutate
 * linked authorities. Save only between operations; no lifecycle events on restore.
 * @module systems/learned
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { DefinitionRegistry } from '../core/registry.js';
import { registerAbility } from './abilities.js';
import { LevelState } from './leveling.js';
import { StatBlock } from './stats.js';
import { CharacterSystem } from './character.js';
import { TalentSystem } from './talents.js';

// Authored gates only, never character knowledge. Weak ownership isolates registries.
const gates = new WeakMap();

/** Require exact plain fields; copyData at each public boundary rejects accessors. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Learning object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown learning field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing learning field: ' + key);
}
/** Delegate ability shape checks instead of maintaining a rival definition schema. */
function ability(registry, key) {
  assertKey(key);
  const data = registry.get(key);
  if (data.key !== key) throw new Error('Ability definition key mismatch');
  return registerAbility(new DefinitionRegistry(), data);
}
/** Validate the fixed gate vocabulary before inserting any authored table row. */
function prerequisites(p) {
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
      if (seen.has(key)) throw new Error('Duplicate talent prerequisite');
      seen.add(key);
    }
  }
  return p;
}
/** Reasons are provenance only; null is the minimal explicit no-reason value. */
function reason(value) { if (value !== null) assertKey(value); return value; }

/**
 * Register one immutable authored gate after its ability, without altering the ability.
 * @param {object} registry Ability DefinitionRegistry. @param {object} data {key, prerequisites}.
 * @returns {object} Frozen gate. @throws {Error} Invalid data, unknown ability or duplicate gate; no insertion.
 */
export function registerLearningGate(registry, data) {
  const stored = copyData(data); fields(stored, ['key', 'prerequisites']);
  ability(registry, stored.key); prerequisites(stored.prerequisites);
  if (gates.get(registry)?.has(stored.key)) throw new Error('Duplicate learning gate: ' + stored.key);
  if (!gates.has(registry)) gates.set(registry, new Map());
  gates.get(registry).set(stored.key, freezeData(stored));
  return stored;
}

/** One character's ordered ledger; immutable definitions may be shared by characters. */
export class LearnedSystem {
  #character; #registry; #leveling; #stats; #talents; #events; #keys;
  #known = new Map(); #busy = false;
  /**
   * Bind live services without learning, subscribing or modifying another authority.
   * @param {object} options Registry/events, optional character/leveling/stats/talents and enumeration keys.
   * @returns {LearnedSystem} Empty ledger. @throws {Error} Invalid services, keys or definitions.
   */
  constructor({ character, registry, leveling, stats, talents, events, keys = [] } = {}) {
    if (!registry || typeof registry.get !== 'function') throw new TypeError('Ability registry required');
    if (!events || typeof events.publish !== 'function') throw new TypeError('Event bus required');
    if (leveling !== undefined && !(leveling instanceof LevelState)) throw new TypeError('LevelState required');
    if (stats !== undefined && !(stats instanceof StatBlock)) throw new TypeError('StatBlock required');
    if (talents !== undefined && !(talents instanceof TalentSystem)) throw new TypeError('TalentSystem required');
    if (!Array.isArray(keys) || new Set(keys).size !== keys.length) throw new TypeError('Unique ability keys required');
    for (const key of keys) ability(registry, key);
    if (character !== undefined && !(character instanceof CharacterSystem)) throw new TypeError('CharacterSystem required');
    this.#character = character;
    this.#registry = registry; this.#leveling = leveling; this.#stats = stats;
    this.#talents = talents; this.#events = events; this.#keys = [...keys];
  }
  /** Incomplete transactions cannot be recursively mutated or persisted. */
  #idle() { if (this.#busy) throw new Error('Learning operation already in progress'); }
  /** Resolve all gates against live authorities, never cached levels or stat values. */
  #unmet(key) {
    const p = gates.get(this.#registry)?.get(key)?.prerequisites ?? {}; const unmet = [];
    if (p.minLevel !== undefined) {
      if (!this.#leveling) throw new Error('Leveling service required by ability');
      if (this.#leveling.level < p.minLevel) unmet.push({ type: 'minLevel', reason: 'Requires level ' + p.minLevel });
    }
    if (p.statAtLeast !== undefined) {
      if (!this.#stats) throw new Error('Stats service required by ability');
      if (this.#stats.get(p.statAtLeast.stat) < p.statAtLeast.value) unmet.push({ type: 'statAtLeast',
        reason: 'Requires ' + p.statAtLeast.stat + ' at least ' + p.statAtLeast.value });
    }
    if (p.talents?.length) {
      if (!this.#talents) throw new Error('Talents service required by ability');
      const available = this.#talents.available(); const owned = this.#talents.owned();
      for (const talent of p.talents) {
        if (!available.some(entry => entry.key === talent)) throw new Error('Unknown talent prerequisite: ' + talent);
        if (!owned.includes(talent)) unmet.push({ type: 'talents', key: talent, reason: 'Requires talent ' + talent });
      }
    }
    // Match learned/crafting's optional-service policy: absent authority is an
    // explicit configuration error at use, not a passing gate or invented identity.
    // No identity reads occur for old data, preserving the original ungated path.
    for (const kind of ['race', 'class']) {
      if (p[kind] === undefined) continue;
      if (!this.#character) throw new Error('Character service required by ability ' + kind + ' prerequisite');
      if (this.#character.who()?.[kind] !== p[kind]) unmet.push({ type: kind, key: p[kind], reason: 'Requires ' + kind + ' ' + p[kind] });
    }
    return unmet;
  }
  /**
   * Read known keys in original learn order, without exposing the ledger.
   * @returns {string[]} Frozen keys. @throws {Error} None.
   */
  known() { return freezeData([...this.#known.keys()]); }
  /**
   * Probe knowledge only; no eligibility or casting policy is reapplied.
   * @param {string} key Ability key. @returns {boolean} Whether known. @throws {TypeError} Invalid key.
   */
  knows(key) { assertKey(key); return this.#known.has(key); }
  /**
   * Explain each known ability's minimal saved provenance in learn order.
   * @returns {object[]} Frozen {key, reason} entries. @throws {Error} None.
   */
  list() { return freezeData([...this.#known].map(([key, reason]) => ({ key, reason }))); }
  /**
   * Enumerate gate/helper keys, explicit generic keys and learned keys without mutation.
   * @returns {object[]} Frozen {key, known, available, unmet} rows.
   * @throws {Error} Missing gated service or invalid authored reference.
   */
  available() {
    const keys = new Set([...(gates.get(this.#registry)?.keys() ?? []), ...this.#keys, ...this.#known.keys()]);
    return freezeData([...keys].map(key => {
      ability(this.#registry, key); const known = this.knows(key);
      // Historical knowledge stays available without rechecking expired prerequisites.
      const unmet = known ? [] : this.#unmet(key);
      return { key, known, available: known || unmet.length === 0, unmet };
    }));
  }
  /**
   * Permanently learn one registered ability after validating every live prerequisite.
   * @param {string} abilityKey Registered key. @param {string|null} why Optional grant reason.
   * @returns {object} Frozen {key, reason} receipt. @throws {Error} Invalid/known key, gates or reentry; no mutation.
   */
  learn(abilityKey, why = null) { return this.grantAll([abilityKey], why)[0]; }
  /**
   * Internal integration seam: commit a complete talent grant batch or none.
   * @param {string[]} keys Unique keys. @param {string|null} why Provenance.
   * @param {Function} commit Synchronous fail-before-write stat commit; must not throw AFTER writing.
   * @returns {object[]} Frozen receipts. @throws {Error} Invalid batch/gates or callback failure; staged knowledge rolls back.
   * Hand-editors: never pass async callbacks or effects that partly commit. The
   * StatBlock contract is essential; this is not a general distributed transaction.
   */
  grantAll(keys, why = null, commit = () => {}) {
    this.#idle(); const batch = copyData(keys); reason(why);
    if (!Array.isArray(batch) || new Set(batch).size !== batch.length) throw new TypeError('Unique ability grant keys required');
    if (typeof commit !== 'function' || commit.constructor.name === 'AsyncFunction') throw new TypeError('Synchronous commit required');
    for (const key of batch) {
      ability(this.#registry, key);
      if (this.knows(key)) throw new Error('Ability already known: ' + key);
      const unmet = this.#unmet(key);
      if (unmet.length) throw new Error('Unmet learning prerequisites: ' + unmet.map(entry => entry.reason).join('; '));
    }
    const receipts = freezeData(batch.map(key => ({ key, reason: why })));
    this.#busy = true;
    try {
      for (const key of batch) this.#known.set(key, why);
      try { commit(); }
      catch (error) { for (const key of batch) this.#known.delete(key); throw error; }
      // Every observer sees the entire batch, not a partially learned talent.
      for (const receipt of receipts) this.#events.publish('ability.learned', receipt);
      return receipts;
    } finally { this.#busy = false; }
  }
  /**
   * Save only ordered knowledge/provenance, never definitions or prerequisite copies.
   * @returns {object} Detached unversioned {known:[{key,reason}]} data. @throws {Error} Operation in progress.
   */
  snapshot() { this.#idle(); return { known: copyData(this.list()) }; }
  /**
   * Construct a fresh ledger without replaying grants or checking historical gates.
   * @param {object} input Snapshot. @param {object} services Constructor options.
   * @returns {LearnedSystem} Restored ledger. @throws {Error} Malformed data, duplicate/unknown key or invalid services; no live mutation.
   */
  static restore(input, services) {
    const state = copyData(input); fields(state, ['known']);
    if (!Array.isArray(state.known)) throw new TypeError('Known abilities array required');
    const result = new LearnedSystem(services); const staged = new Map();
    for (const row of state.known) {
      fields(row, ['key', 'reason']); ability(result.#registry, row.key); reason(row.reason);
      if (staged.has(row.key)) throw new Error('Duplicate known ability: ' + row.key);
      staged.set(row.key, row.reason);
    }
    // No eligibility recheck, talent.choose call, stat effect or notification here.
    result.#known = staged;
    return result;
  }
}
