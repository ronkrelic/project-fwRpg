/** Runtime clock boundary; consumers receive an injected clock with now(). */
export class RealClock {
  #source;
  /** @param {Function} source Millisecond time provider; defaults to the runtime clock. */
  constructor(source = () => Date.now()) {
    if (typeof source !== 'function') throw new TypeError('Time source must be a function');
    this.#source = source;
  }
  /** @returns {number} Current finite timestamp in milliseconds. */
  now() {
    const value = this.#source();
    if (!Number.isFinite(value)) throw new TypeError('Time must be finite');
    return value;
  }
}

/** Deterministic monotonic millisecond clock. */
export class ManualClock {
  #time;
  /** @param {number} initial Initial finite timestamp. */
  constructor(initial = 0) {
    if (!Number.isFinite(initial)) throw new TypeError('Time must be finite');
    this.#time = initial;
  }
  /** @returns {number} Current timestamp. */
  now() { return this.#time; }
  /** @param {number} milliseconds Nonnegative finite delta. @returns {number} Updated timestamp. */
  advance(milliseconds) {
    const next = this.#time + milliseconds;
    if (!Number.isFinite(milliseconds) || milliseconds < 0 || !Number.isFinite(next)) {
      throw new RangeError('Advance must be nonnegative and finite');
    }
    this.#time = next;
    return next;
  }
}
