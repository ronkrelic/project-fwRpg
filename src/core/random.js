/**
 * Deterministic randomness boundary for gameplay and replay. Persist the uint32 state with its consuming system. Mulberry32 is not for security. Constants, bit coercions and operation order define the replay sequence; changing them breaks saved replay compatibility.
 * @module core/random
 */
/** Reproducible Mulberry32 generator; not suitable for cryptography. */
export class SeededRandom {
  #state;
  /**
   * Construct with the same validation used by replay restore.
   * @param {number} seed Uint32, including zero. @returns {SeededRandom} New generator.
   * @throws {RangeError} Invalid seed.
   */
  constructor(seed) { /* Use one validation path for fresh seeds and saved states. */ this.restore(seed); }
  /** Advance exactly once. @returns {number} Sample in [0, 1). @throws {Error} None. */
  next() {
    // Coerce to uint32 after advancing. The mix sequence is the algorithm, not balancing data.
    this.#state = (this.#state + 0x6D2B79F5) >>> 0;
    let value = this.#state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }
  /** Read without consuming a sample. @returns {number} Replay state. @throws {Error} None. */
  snapshot() { /* Reading state must not consume randomness. */ return this.#state; }
  /**
   * Resume before requesting more samples.
   * @param {number} state Saved uint32. @returns {void} No result.
   * @throws {RangeError} Invalid state; the previous state is unchanged.
   */
  restore(state) {
    // Validate before assignment so a bad save cannot corrupt a working generator.
    if (!Number.isInteger(state) || state < 0 || state > 0xFFFFFFFF) throw new RangeError('Seed must be a uint32');
    this.#state = state;
  }
}

/**
 * Roll ordinary dice through the injected sample authority, in authored order.
 * Keeping sample-to-die conversion here prevents consumers inventing subtly
 * different replay arithmetic. Zero dice supports flat-only damage. The 10,000
 * dice ceiling is an authoring-error guard, not a gameplay balancing rule; keep
 * it synchronized with callers that may double dice for critical hits.
 * @param {object} random Injected service exposing next() in [0, 1).
 * @param {number} count Integer 0..10000. @param {number} sides Safe integer >= 2.
 * @returns {number[]} Individual results in consumption order; no hidden sum.
 * @throws {TypeError|RangeError} Invalid arguments/sample; earlier valid samples
 * remain consumed if a custom generator violates its contract mid-roll.
 */
export function rollDice(random, count, sides) {
  if (typeof random?.next !== 'function') throw new TypeError('Random next() required');
  if (!Number.isSafeInteger(count) || count < 0 || count > 10000) throw new RangeError('Dice count must be 0..10000');
  if (!Number.isSafeInteger(sides) || sides < 2) throw new RangeError('Dice sides must be a safe integer >= 2');
  const rolls = [];
  for (let i = 0; i < count; i++) {
    const sample = random.next();
    if (!Number.isFinite(sample) || sample < 0 || sample >= 1) throw new RangeError('Random sample must be in [0, 1)');
    // Floor then offset maps [0,1) onto the inclusive faces without rerolls.
    rolls.push(Math.floor(sample * sides) + 1);
  }
  return rolls;
}
