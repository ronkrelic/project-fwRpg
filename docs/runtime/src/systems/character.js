/**
 * Permanent identity for one character: name, race and class, and nothing else.
 * Packages contain flat stat adjustments only. Stats remains the sole arithmetic
 * authority; learning and talents consult identity but never receive auto-grants.
 * Appearance, background, age, gender, racial talents and future identity-change
 * policies are game seams, deliberately not fields or behaviors in this framework.
 * Reserve race:<key> and class:<key> modifier IDs/sources on the linked StatBlock;
 * use another stats generator prefix. Never share one block between characters.
 *
 * Creation stages identity before the single atomic stat commit so synchronous
 * observers see the complete character. A rejected commit clears that candidate.
 * Observers may read, not mutate linked authorities; snapshots reject while busy.
 * Restore only reconstructs identity: stats saves its own recipes separately.
 * Reapplying packages during restore would duplicate power and break save ordering.
 * @module systems/character
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { StatBlock } from './stats.js';

// Catalogs index authored definitions, not character state; weak ownership matches talents.
const races = new WeakMap(); const classes = new WeakMap();
/** Require exact records after copyData has rejected accessors and non-JSON input. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Character object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown character field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing character field: ' + key);
}
/** Trim only the ends; preserve internal spacing and case for hand-authored names. */
function name(value) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError('Character name must be nonempty text');
  return value.trim();
}
/** Package vocabulary is intentionally closed: no grants, pools or growth rules. */
function definition(data) {
  fields(data, ['key', 'name', 'description', 'modifiers'], ['key', 'name', 'modifiers']);
  assertKey(data.key); assertKey(data.name);
  if (data.description !== undefined && typeof data.description !== 'string') throw new TypeError('Package description must be text');
  if (!Array.isArray(data.modifiers)) throw new TypeError('Package modifiers required');
  for (const modifier of data.modifiers) {
    fields(modifier, ['stat', 'value']); assertKey(modifier.stat);
    if (!Number.isFinite(modifier.value)) throw new TypeError('Package modifier must be finite');
  }
  return data;
}
/** Index only successful registry writes, so invalid or duplicate data leaves no catalog row. */
function register(registry, data, catalog) {
  const stored = definition(copyData(data)); const result = registry.register(stored.key, stored);
  if (!catalog.has(registry)) catalog.set(registry, new Set());
  catalog.get(registry).add(stored.key); return result;
}
/**
 * Register one race package; stat existence is checked against the character at creation.
 * @param {object} registry DefinitionRegistry. @param {object} data Authored package.
 * @returns {object} Isolated frozen definition. @throws {Error} Invalid data or duplicate key; no insertion.
 */
export function registerRace(registry, data) { return register(registry, data, races); }
/**
 * Register one class package. A classless start is simply an empty commoner package.
 * @param {object} registry DefinitionRegistry. @param {object} data Authored package.
 * @returns {object} Isolated frozen definition. @throws {Error} Invalid data or duplicate key; no insertion.
 */
export function registerClass(registry, data) { return register(registry, data, classes); }

/** One lifetime, independent from every other character using the same definitions. */
export class CharacterSystem {
  #races; #classes; #stats; #events; #raceKeys; #classKeys; #identity = null; #busy = false;
  /**
   * Bind package registries; stats is needed only by create, never by inert restore.
   * @param {object} options races/classes registries, events, optional stats/raceKeys/classKeys.
   * @returns {CharacterSystem} Uncreated authority. @throws {Error} Invalid services or enumeration keys.
   */
  constructor({ races, classes, stats, events, raceKeys = [], classKeys = [] } = {}) {
    if (typeof races?.get !== 'function' || typeof classes?.get !== 'function') throw new TypeError('Race and class registries required');
    if (typeof events?.publish !== 'function') throw new TypeError('Event bus required');
    if (stats !== undefined && !(stats instanceof StatBlock)) throw new TypeError('StatBlock required');
    this.#races = races; this.#classes = classes; this.#stats = stats; this.#events = events;
    for (const [registry, keys] of [[races, raceKeys], [classes, classKeys]]) {
      if (!Array.isArray(keys) || new Set(keys).size !== keys.length) throw new TypeError('Unique package keys required');
      for (const key of keys) this.#definition(registry, key);
    }
    this.#raceKeys = [...raceKeys]; this.#classKeys = [...classKeys];
  }
  /** Generic registry users receive exactly the helper's validation at consumption. */
  #definition(registry, key) {
    assertKey(key); const data = definition(copyData(registry.get(key)));
    if (data.key !== key) throw new Error('Package definition key mismatch');
    return freezeData(data);
  }
  /** Reject recursive creation/saving until every synchronous notification finishes. */
  #idle() { if (this.#busy) throw new Error('Character operation already in progress'); }
  /** Union helper registrations with explicit generic keys, without copying identity. */
  #list(registry, catalog, keys) {
    return freezeData([...new Set([...(catalog.get(registry) ?? []), ...keys])].map(key => this.#definition(registry, key)));
  }
  /**
   * List race packages in registration order.
   * @returns {object[]} Frozen definitions. @throws {Error} Invalid generic definition.
   */
  races() { return this.#list(this.#races, races, this.#raceKeys); }
  /**
   * List class packages in registration order.
   * @returns {object[]} Frozen definitions. @throws {Error} Invalid generic definition.
   */
  classes() { return this.#list(this.#classes, classes, this.#classKeys); }
  /**
   * Read identity without permitting edits; null means not yet created.
   * @returns {object|null} Frozen {name,race,class} or null. @throws {Error} None.
   */
  who() { return this.#identity; }
  /**
   * Choose identity once and install both flat-stat packages in ONE transaction.
   * Both keys are required: commoner is plain class data, not a special classless mode.
   * @param {object} input Exact {name,race,class}; name ends are trimmed.
   * @returns {object} Frozen identity receipt. @throws {Error} Already created, missing/invalid
   * services, fields, packages, stats or arithmetic; failed validation changes nothing.
   */
  create(input) {
    this.#idle(); if (this.#identity) throw new Error('Character identity is permanent; already created');
    const data = copyData(input); fields(data, ['name', 'race', 'class']);
    const identity = freezeData({ name: name(data.name), race: data.race, class: data.class });
    const race = this.#definition(this.#races, identity.race);
    const job = this.#definition(this.#classes, identity.class);
    if (!this.#stats) throw new Error('Stats service required by character creation');
    // Empty packages need no recipe (StatBlock deliberately rejects empty effects).
    // Keep package order for reproducible recipe snapshots; let stats validate all arithmetic.
    const recipes = [['race', race], ['class', job]].filter(([, p]) => p.modifiers.length).map(([kind, p]) => ({
      id: kind + ':' + p.key, source: kind + ':' + p.key,
      effects: p.modifiers.map(m => ({ key: m.stat, type: 'flat', value: m.value }))
    }));
    this.#stats.validateModifierChanges([], recipes);
    this.#busy = true; this.#identity = identity;
    try {
      try { this.#stats.replaceModifiers([], recipes); }
      catch (error) { this.#identity = null; throw error; }
      this.#events.publish('character.created', identity); return identity;
    } finally { this.#busy = false; }
  }
  /**
   * Reject renaming: a future game may author a policy, but this authority is permanent.
   * @param {string} value Proposed name (never applied). @returns {never} No receipt.
   * @throws {Error} Always; no identity or stat mutation.
   */
  rename(value) { throw new Error('Character name is permanent'); }
  /**
   * Reject changing race; no package removal/respec policy exists in this framework.
   * @param {string} key Proposed race (never applied). @returns {never} No receipt.
   * @throws {Error} Always; no identity or stat mutation.
   */
  rerace(key) { throw new Error('Character race is permanent'); }
  /**
   * Reject changing class; multiclass and respec belong to future game policy.
   * @param {string} key Proposed class (never applied). @returns {never} No receipt.
   * @throws {Error} Always; no identity or stat mutation.
   */
  reclass(key) { throw new Error('Character class is permanent'); }
  /**
   * Save only the three identity facts, never recipes owned by stats.
   * @returns {object} Detached unversioned identity. @throws {Error} Busy or uncreated.
   */
  snapshot() {
    this.#idle(); if (!this.#identity) throw new Error('Character has not been created');
    return copyData(this.#identity);
  }
  /**
   * Restore identity FIRST without stat reads, recipe replay, gates or lifecycle events.
   * @param {object} input Exact identity snapshot. @param {object} services Constructor options.
   * @returns {CharacterSystem} Fresh permanent identity. @throws {Error} Invalid shape/name,
   * unknown package or invalid services. The original character and stats are untouched.
   */
  static restore(input, services) {
    const data = copyData(input); fields(data, ['name', 'race', 'class']);
    // Saves are canonical; accept creation's trim policy but reject noncanonical saved names.
    if (name(data.name) !== data.name) throw new TypeError('Snapshot name must be trimmed');
    const result = new CharacterSystem(services);
    result.#definition(result.#races, data.race); result.#definition(result.#classes, data.class);
    result.#identity = freezeData(data); return result;
  }
}
