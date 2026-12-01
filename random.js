/** Reproducible Mulberry32 generator; not suitable for cryptography. */
export class SeededRandom {
  #state;
  /** @param {number} seed Unsigned 32-bit integer, including zero. */
  constructor(seed) { this.restore(seed); }
  /** @returns {number} Next sample in [0, 1). */
  next() {
    this.#state = (this.#state + 0x6D2B79F5) >>> 0;
    let value = this.#state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  }
  /** @returns {number} State to persist for replay. */
  snapshot() { return this.#state; }
  /** @param {number} state Previously saved unsigned 32-bit state. */
  restore(state) {
    if (!Number.isInteger(state) || state < 0 || state > 0xFFFFFFFF) throw new RangeError('Seed must be a uint32');
    this.#state = state;
  }
}
