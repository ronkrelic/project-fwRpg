/**
 * D&D 5e-style d20 resolution, not configurable combat formulas. A game wanting
 * different rules should write a parallel resolution system, not configure this
 * one. StatBlock owns computed numbers; PoolSystem alone owns current resources.
 * Inject the same seeded random service used by the rest of the simulation.
 *
 * Attack JSON: {key, name, attackStat, defenseStat, pool,
 * damage: {count, sides, flat}, damageStats?: [key, ...], damageType?, metadata?}.
 * Save JSON replaces attackStat/defenseStat with saveStat and dc. The presence of
 * saveStat selects a save; mixing the two shapes is an error. All stat/pool keys
 * resolve at use, so definitions can be authored before their dependencies.
 * Damage stats belong to the attacker even for saves; duplicates are errors.
 * count is 0..5000 (flat-only is valid), sides >= 2, flat is signed integral.
 * The count ceiling reserves room for critical doubling in core rollDice.
 * Computed combat stats must be safe integers: 5e uses whole bonuses and AC/DC.
 * Damage type is log data ONLY; no resistance or vulnerability processing exists.
 *
 * Meet-or-beat hits AC and succeeds on saves. Attack natural 1 always misses;
 * natural 20 always hits and crits. Crits roll twice the number of damage dice,
 * never twice the flat/stat bonuses. Saves have NO automatic natural-1 failure,
 * natural-20 success or critical damage. A successful save halves nonnegative
 * full damage, rounded down; a failed save takes full damage. This fixed 5e
 * convention is intentional; a later spell system owns other spell outcomes.
 * Advantage/disadvantage apply to the resolution's d20 (defender for saves).
 * Both flags together cancel; tied dice keep the first, consuming both samples.
 *
 * resolve() has no persistent combat state: no snapshot/restore is appropriate.
 * Save the injected random and owning authorities between operations instead.
 * Their snapshots stay plain; versioning is deferred until the rendering era.
 * Future encounter/turn/AI systems choose WHEN and WHOM to resolve and own any
 * persistent combat bookkeeping; none is implemented or stubbed here.
 *
 * Misses never call pools at all. A hit/save requires an already-open target pool
 * and throws clearly if absent; it never creates one. PoolSystem.read may apply
 * its existing lazy maximum clamp before damage. Pool events publish first,
 * followed by exactly one combat.attack for every completed resolution and one
 * combat.damage for a hit/save, including zero damage; misses emit only attack.
 * Both combat topics carry the complete frozen result for independent log use.
 * No pool/stat topics are republished. Keep observers read-only during operations.
 *
 * PoolSystem's source contract is a string. Preserve it: source is 'combat:' plus
 * JSON.stringify({attacker, attackKey, crit}), an unambiguous reversible encoding
 * even for identities containing punctuation. Combat payloads also expose these
 * fields directly. Hand-editors: do not replace this with delimiter concatenation
 * or silently change RNG consumption (d20 first, then damage only when needed).
 * Validation/stat reads precede dice. A later pool error may consume the d20 but
 * emits no combat events; failed resolutions are not implicit RNG transactions.
 * @module systems/combat
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { rollDice } from '../core/random.js';
import { StatBlock } from './stats.js';

/** Reject misspelled fields at authoring and at generic-registry consumption. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Combat object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown combat field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing combat field: ' + key);
}
/** Whole safe numbers make comparisons, sums and half rounding unambiguous. */
function integer(value) {
  if (!Number.isSafeInteger(value)) throw new RangeError('Combat number must be a safe integer');
  return value;
}
/** Validate structure, not referenced authorities: preserve authoring order. */
function definition(data) {
  const save = Object.hasOwn(data, 'saveStat');
  const mode = save ? ['saveStat', 'dc'] : ['attackStat', 'defenseStat'];
  fields(data, ['key', 'name', 'pool', 'damage', 'damageStats', 'damageType', 'metadata', ...mode],
    ['key', 'name', 'pool', 'damage', ...mode]);
  for (const key of ['key', 'name', 'pool', ...(save ? ['saveStat'] : mode)]) assertKey(data[key]);
  if (save) integer(data.dc);
  fields(data.damage, ['count', 'sides', 'flat']);
  const { count, sides, flat } = data.damage;
  integer(count); integer(sides); integer(flat);
  if (count < 0 || count > 5000 || sides < 2) throw new RangeError('Invalid combat dice count/sides');
  integer(count * sides * 2);
  if (data.damageStats !== undefined) {
    if (!Array.isArray(data.damageStats)) throw new TypeError('damageStats array required');
    data.damageStats.forEach(assertKey);
    if (new Set(data.damageStats).size !== data.damageStats.length) throw new Error('Duplicate damage stat');
  }
  if (data.damageType !== undefined) assertKey(data.damageType);
  if (data.metadata !== undefined && (!data.metadata || typeof data.metadata !== 'object' || Array.isArray(data.metadata))) {
    throw new TypeError('Combat metadata object required');
  }
  return data;
}

/**
 * Register isolated immutable attack or save JSON in the existing registry.
 * @param {object} registry DefinitionRegistry dedicated to attack definitions.
 * @param {object} data Attack/save shape described in the module header.
 * @returns {object} Frozen stored definition. @throws {Error} Invalid fields/JSON,
 * duplicate key, unsafe dice bounds; unknown stat/pool keys are deferred to use.
 */
export function registerAttack(registry, data) {
  const stored = copyData(data);
  // Check the outer object before selecting its mode, for useful null errors.
  fields(stored, ['key', 'name', 'pool', 'damage', 'damageStats', 'damageType', 'metadata',
    'attackStat', 'defenseStat', 'saveStat', 'dc'], ['key', 'name', 'pool', 'damage']);
  definition(stored);
  return registry.register(stored.key, stored);
}

/** Stateless bridge over the injected number, random, resource and event services. */
export class CombatSystem {
  #registry; #targets; #random; #pools; #events;
  /**
   * Link authorities without owning bases, currents, identities or RNG state.
   * @param {object} services registry, targets Map of distinct StatBlocks, random,
   * pools (PoolSystem), events (EventBus). No clock is needed for resolution math.
   * @returns {CombatSystem} Resolver. @throws {TypeError} Missing/invalid services.
   */
  constructor({ registry, targets, random, pools, events }) {
    if (typeof registry?.get !== 'function' || typeof random?.next !== 'function'
      || typeof pools?.damage !== 'function' || typeof pools?.read !== 'function'
      || typeof events?.publish !== 'function' || !(targets instanceof Map)) throw new TypeError('Combat services required');
    const blocks = new Set();
    for (const [identity, block] of targets) {
      assertKey(identity);
      if (!(block instanceof StatBlock) || blocks.has(block)) throw new TypeError('Distinct combat StatBlocks required');
      blocks.add(block);
    }
    this.#registry = registry; this.#targets = new Map(targets);
    this.#random = random; this.#pools = pools; this.#events = events;
  }
  /** Resolve identity only; team, range and target-selection rules belong elsewhere. */
  #target(identity) {
    assertKey(identity);
    const block = this.#targets.get(identity);
    if (!block) throw new Error('Unknown combat identity: ' + identity);
    return block;
  }
  /**
   * Resolve one registered attack/save against one explicit target.
   * @param {string} attackKey Definition key. @param {string} attacker Stable identity.
   * @param {string} target Stable identity. @param {object} options Optional boolean
   * advantage/disadvantage flags; both true cancel per 5e, neither means one d20.
   * @returns {object} Frozen complete roll/outcome/damage/source report. hit is null
   * for saves, saved is null for attacks; crit is always false for saves. Damage
   * amount is requested damage, applied is actual pool loss after its clamps.
   * @throws {Error} Invalid options/definition/identity/stat, unsafe arithmetic,
   * missing pool on hit/save or injected service failure. Misses never touch pools.
   */
  resolve(attackKey, attacker, target, options = {}) {
    options = copyData(options);
    fields(options, ['advantage', 'disadvantage'], []);
    for (const flag of Object.values(options)) if (typeof flag !== 'boolean') throw new TypeError('Combat roll flags must be boolean');
    const def = definition(this.#registry.get(attackKey));
    if (def.key !== attackKey) throw new Error('Combat definition key mismatch');
    const actor = this.#target(attacker); const defender = this.#target(target);
    const save = Object.hasOwn(def, 'saveStat');
    const bonus = integer((save ? defender : actor).get(save ? def.saveStat : def.attackStat));
    const difficulty = integer(save ? def.dc : defender.get(def.defenseStat));
    const stats = (def.damageStats ?? []).map(key => ({ key, value: integer(actor.get(key)) }));
    let fixed = def.damage.flat;
    for (const stat of stats) fixed = integer(fixed + stat.value);
    // Reject possible overflow before consuming random, even if this roll misses.
    integer(fixed + def.damage.count * def.damage.sides * 2);
    integer(bonus + 20);
    const advantage = options.advantage ?? false; const disadvantage = options.disadvantage ?? false;
    const mode = advantage === disadvantage ? 'normal' : advantage ? 'advantage' : 'disadvantage';
    const rolls = rollDice(this.#random, mode === 'normal' ? 1 : 2, 20);
    let keptIndex = 0;
    if (mode === 'advantage' && rolls[1] > rolls[0]) keptIndex = 1;
    if (mode === 'disadvantage' && rolls[1] < rolls[0]) keptIndex = 1;
    const kept = rolls[keptIndex]; const total = integer(kept + bonus);
    const crit = !save && kept === 20;
    const hit = save ? null : kept !== 1 && (crit || total >= difficulty);
    const saved = save ? total >= difficulty : null;
    const source = 'combat:' + JSON.stringify({ attacker, attackKey, crit });
    const damage = { rolled: false, rolls: [], diceTotal: 0, flat: def.damage.flat, stats,
      raw: null, full: null, multiplier: 0, amount: 0, applied: 0, type: def.damageType ?? null };
    if (save || hit) {
      // Read only on a damaging resolution: a miss cannot even trigger a lazy clamp.
      const before = this.#pools.read(target, def.pool);
      damage.rolled = true;
      damage.rolls = rollDice(this.#random, def.damage.count * (crit ? 2 : 1), def.damage.sides);
      for (const die of damage.rolls) damage.diceTotal = integer(damage.diceTotal + die);
      damage.raw = integer(damage.diceTotal + fixed);
      // Negative ability modifiers cannot turn damage into healing.
      damage.full = Math.max(0, damage.raw);
      damage.multiplier = saved ? 0.5 : 1;
      damage.amount = Math.floor(damage.full * damage.multiplier);
      const after = this.#pools.damage(target, def.pool, damage.amount, source);
      damage.applied = before.current - after.current;
    }
    const result = freezeData({ attackKey, attacker, target, poolKey: def.pool,
      kind: save ? 'save' : 'attack', roll: { mode, rolls, keptIndex, kept,
        discarded: rolls.filter((_, index) => index !== keptIndex), bonus, total, difficulty },
      hit, miss: save ? false : !hit, crit, saved, damage, source });
    // PoolSystem has committed before combat observers see the result. Reusing the
    // frozen report is safe; no live service references or second ledger escapes.
    this.#events.publish('combat.attack', result);
    if (save || hit) this.#events.publish('combat.damage', result);
    return result;
  }
}
