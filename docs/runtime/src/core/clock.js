/**
 * Injectable millisecond time boundary. Consumers receive a clock rather than creating one. RealClock wraps the runtime source; ManualClock gives tests and replay explicit control. Only the manual clock guarantees nondecreasing time; keep all units in milliseconds.
 * @module core/clock
 */
/** Runtime clock boundary; consumers receive an injected clock with now(). */
export class RealClock {
  #source;
  /**
   * Wrap a provider without sampling it during construction.
   * @param {Function} source Millisecond provider; default is the runtime clock.
   * @returns {RealClock} New clock. @throws {TypeError} Nonfunction source.
   */
  constructor(source = () => Date.now()) {
    if (typeof source !== 'function') throw new TypeError('Time source must be a function');
    // Retain the provider, not a sample, so each read is fresh.
    this.#source = source;
  }
  /**
   * Sample and validate the source on every read.
   * @returns {number} Finite timestamp in milliseconds.
   * @throws {TypeError} Nonfinite result; provider exceptions propagate unchanged.
   */
  now() {
    // Validate at the boundary before time can enter gameplay rules.
    const value = this.#source();
    if (!Number.isFinite(value)) throw new TypeError('Time must be finite');
    return value;
  }
}

/** Deterministic monotonic millisecond clock. */
export class ManualClock {
  #time;
  /**
   * Start a controllable clock; negative finite epochs are valid.
   * @param {number} initial Millisecond timestamp. @returns {ManualClock} New clock.
   * @throws {TypeError} Nonfinite initial value.
   */
  constructor(initial = 0) {
    if (!Number.isFinite(initial)) throw new TypeError('Time must be finite');
    // This object owns time; advance() is its only mutation path.
    this.#time = initial;
  }
  /** Read without advancing. @returns {number} Timestamp. @throws {Error} None. */
  now() { /* Reads do not advance deterministic time. */ return this.#time; }
  /**
   * Move monotonically forward; zero is allowed.
   * @param {number} milliseconds Nonnegative finite delta. @returns {number} Updated timestamp.
   * @throws {RangeError} Negative/nonfinite delta or overflowing sum; leaves state unchanged.
   */
  advance(milliseconds) {
    // Finite inputs may still overflow, so validate the sum before committing it.
    const next = this.#time + milliseconds;
    if (!Number.isFinite(milliseconds) || milliseconds < 0 || !Number.isFinite(next)) {
      throw new RangeError('Advance must be nonnegative and finite');
    }
    this.#time = next;
    return next;
  }
}
