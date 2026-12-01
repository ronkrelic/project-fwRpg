/**
 * Uniform character experience and permanent stat growth, with no game classes.
 * Curves are registry-owned JSON: thresholds[i] is cumulative XP for level i + 1.
 * The first threshold is 0; length is maximum level, including starting level 1.
 * Explicit lists, not formulas, let a hand-editor see every boundary and reward.
 * Keep thresholds strictly increasing nonnegative safe integers, growth the same
 * length, and growth[0] empty (starting bases already belong to StatBlock).
 * growth[i] lists ordered {key, amount} raw base deltas for reaching level i + 1.
 * Signed finite deltas and repeated keys are intentional; order affects rounding
 * of floating-point additions. Empty reward lists are valid for any later level.
 * XP is integral and capped at the last threshold; excess is discarded, not banked.
 *
 * Save stats and level state together only outside grantXp. Restore StatBlock
 * first, then LevelState with the SAME curve definition: saved bases already
 * contain growth. Restore never applies rewards or replays events. Curve edits
 * may change snapshot shapes freely at this stage; no history can prove a
 * separately edited base. Version numbering and migration labels are deliberately
 * deferred until the rendering era, per the owner.
 * Reserve one LevelState per linked StatBlock. During synchronous grant events,
 * observers may read but must not mutate the linked stats or their definitions.
 * Level/XP reads show the grant's final destination; stat writes and level.gained
 * notifications follow the authored reward order. Save only after grant returns.
 * @module systems/leveling
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { StatBlock } from './stats.js';

/** Reject coercion and precision loss at every XP boundary. */
function xpNumber(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('XP must be a nonnegative safe integer');
  return value;
}

/** Validate only curve-owned fields; the registry handles extra JSON metadata. */
function definition(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Curve definition required');
  assertKey(data.key); assertKey(data.name);
  if (!Array.isArray(data.thresholds) || !data.thresholds.length) throw new TypeError('Curve thresholds must be nonempty');
  for (let i = 0; i < data.thresholds.length; i++) {
    const value = xpNumber(data.thresholds[i]);
    if ((i === 0 && value !== 0) || (i > 0 && value <= data.thresholds[i - 1])) {
      throw new RangeError('Curve thresholds must start at zero and strictly increase');
    }
  }
  if (!Array.isArray(data.growth) || data.growth.length !== data.thresholds.length) throw new TypeError('Growth must match curve length');
  for (let i = 0; i < data.growth.length; i++) {
    const rewards = data.growth[i];
    if (!Array.isArray(rewards) || (i === 0 && rewards.length)) throw new TypeError('Growth lists required; level one must be empty');
    for (const reward of rewards) {
      if (!reward || typeof reward !== 'object' || Array.isArray(reward)) throw new TypeError('Growth reward required');
      assertKey(reward.key);
      if (typeof reward.amount !== 'number' || !Number.isFinite(reward.amount)) throw new TypeError('Growth amount must be finite');
    }
  }
  return data;
}

/**
 * Register an isolated immutable curve in the existing DefinitionRegistry.
 * @param {object} registry Curve registry. @param {object} data Key, name, thresholds and growth.
 * @returns {object} Frozen registered definition. @throws {Error} Invalid curve/JSON or duplicate key.
 */
export function registerCurve(registry, data) {
  const stored = copyData(data);
  definition(stored);
  return registry.register(stored.key, stored);
}

/** One character's monotonic XP; StatBlock alone owns permanent numeric bases. */
export class LevelState {
  #registry;
  #stats;
  #events;
  #curve;
  #level = 1;
  #xp = 0;
  #busy = false;

  /**
   * Begin at level one and zero XP; no rewards apply during construction.
   * @param {{registry: object, stats: StatBlock, events: object, curve: string}} options Inject authorities.
   * @returns {LevelState} Independent character state.
   * @throws {Error} Missing services, invalid/unknown curve or any reward stat absent from the block.
   */
  constructor({ registry, stats, events, curve }) {
    if (!registry || typeof registry.get !== 'function') throw new TypeError('Curve registry required');
    if (!(stats instanceof StatBlock)) throw new TypeError('StatBlock required');
    if (!events || typeof events.publish !== 'function') throw new TypeError('Event bus required');
    assertKey(curve);
    const data = definition(registry.get(curve));
    if (data.key !== curve) throw new Error('Curve definition key mismatch');
    // Fail near authoring, not several hours later when the player reaches a reward.
    for (const rewards of data.growth) for (const reward of rewards) stats.getBase(reward.key);
    this.#registry = registry; this.#stats = stats; this.#events = events; this.#curve = curve;
  }

  /** Resolve through the registry; no second definition store is maintained. */
  #definition() { return this.#registry.get(this.#curve); }

  /** @returns {string} Registered curve key. @throws {Error} None. */
  get curve() { return this.#curve; }

  /** @returns {number} One-based current level. @throws {Error} None. */
  get level() { return this.#level; }

  /** @returns {number} Cumulative accepted XP. @throws {Error} None. */
  get xp() { return this.#xp; }

  /** @returns {number} Maximum level defined by the curve length. @throws {Error} Missing curve. */
  get maxLevel() { return this.#definition().thresholds.length; }

  /** @returns {number|null} Cumulative XP for the next level, or null at maximum. @throws {Error} Missing curve. */
  get nextThreshold() { return this.#definition().thresholds[this.#level] ?? null; }

  /**
   * Fraction of this level's XP interval, not of the whole curve; maximum is 1.
   * @returns {number} Value in [0, 1]. @throws {Error} Missing curve.
   */
  get progress() {
    const next = this.nextThreshold;
    if (next === null) return 1;
    const start = this.#definition().thresholds[this.#level - 1];
    return (this.#xp - start) / (next - start);
  }

  /**
   * Grant monotonic XP and apply every crossed level's ordered growth exactly once.
   * There is deliberately no setter or negative adjustment: deleveling would need
   * reward reversal/history semantics, not just subtracting from current bases.
   * Preflight all raw sums and StatBlock arithmetic before any authoritative write.
   * On success, stat.changed comes from setBase, then level.gained per reached
   * level, then one xp.changed for the accepted grant. Zero/capped grants emit none.
   * @param {number} amount Nonnegative safe integer. @returns {number} Accepted XP, excluding cap overflow.
   * @throws {Error} Invalid XP, reentrant mutation, or nonfinite growth/stat arithmetic; no changes on validation error.
   */
  grantXp(amount) {
    if (this.#busy) throw new Error('Level mutation already in progress');
    xpNumber(amount);
    const data = this.#definition();
    // Subtract first: adding two valid safe integers could itself lose precision.
    const accepted = Math.min(amount, data.thresholds.at(-1) - this.#xp);
    if (!accepted) return 0;
    const previous = this.#xp;
    const target = previous + accepted;
    let level = this.#level;
    const bases = new Map(); const changes = []; const gains = [];
    while (level < data.thresholds.length && target >= data.thresholds[level]) {
      const growth = [];
      for (const reward of data.growth[level]) {
        const before = bases.has(reward.key) ? bases.get(reward.key) : this.#stats.getBase(reward.key);
        const base = before + reward.amount;
        if (!Number.isFinite(base)) throw new RangeError('Nonfinite growth base');
        bases.set(reward.key, base);
        changes.push({ key: reward.key, value: base });
        growth.push({ key: reward.key, amount: reward.amount, previous: before, base });
      }
      level++;
      gains.push({ curve: this.#curve, level, xp: target, growth });
    }
    this.#stats.validateBaseChanges(changes);
    this.#busy = true;
    try {
      // Observers see final XP/level, never a transient threshold mismatch.
      this.#xp = target; this.#level = level;
      for (const gain of gains) {
        for (const reward of gain.growth) this.#stats.setBase(reward.key, reward.base);
        this.#events.publish('level.gained', freezeData(gain));
      }
      this.#events.publish('xp.changed', freezeData({ curve: this.#curve, previous,
        xp: target, delta: accepted, level, nextThreshold: this.nextThreshold, progress: this.progress }));
    } finally { this.#busy = false; }
    return accepted;
  }

  /**
   * Save level metadata alongside the linked StatBlock, outside grant observers.
   * @returns {object} Detached plain JSON; versioning is deferred. @throws {Error} A grant is still in progress.
   */
  snapshot() {
    if (this.#busy) throw new Error('Cannot save during level mutation');
    return { curve: this.#curve, level: this.#level, xp: this.#xp };
  }

  /**
   * Restore metadata only after restoring the associated, already-grown StatBlock.
   * No growth or XP/level events replay; the game must keep the two saves paired.
   * @param {object} input Snapshot. @param {object} services Registry, restored stats and event bus.
   * @returns {LevelState} Validated independent state. @throws {Error} Malformed save, missing curve/stat or inconsistent level/XP.
   */
  static restore(input, services) {
    const state = copyData(input);
    if (!state || Object.keys(state).sort().join(',') !== 'curve,level,xp') {
      throw new TypeError('Invalid level snapshot');
    }
    xpNumber(state.xp);
    const result = new LevelState({ ...services, curve: state.curve });
    const thresholds = result.#definition().thresholds;
    let expected = 1;
    while (expected < thresholds.length && state.xp >= thresholds[expected]) expected++;
    if (!Number.isSafeInteger(state.level) || state.level !== expected || state.xp > thresholds.at(-1)) {
      throw new RangeError('Inconsistent level snapshot');
    }
    result.#level = state.level; result.#xp = state.xp;
    return result;
  }
}
