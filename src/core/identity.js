/**
 * Deterministic identity boundary for unique gameplay instances. Persist prefix and nextSerial with the owning state, even after all instances are removed. Never derive nextSerial from collection length: removals leave gaps. Independent owners need distinct prefixes.
 * @module core/identity
 */
/** Deterministic serial IDs within one persisted namespace. */
export class SerialIdGenerator {
  #prefix;
  #next;
  /**
   * Create a fresh namespace or resume both fields from snapshot().
   * @param {string} prefix Nonempty namespace without colons.
   * @param {number} nextSerial Next unused positive safe integer, not the last issued number.
   * @returns {SerialIdGenerator} New generator.
   * @throws {TypeError|RangeError} Invalid prefix or next serial.
   */
  constructor(prefix = 'instance', nextSerial = 1) {
    if (typeof prefix !== 'string' || !prefix || prefix.includes(':')) throw new TypeError('Invalid ID prefix');
    if (!Number.isSafeInteger(nextSerial) || nextSerial < 1) throw new RangeError('Invalid next serial');
    // Prefix and counter are the entire authority; no global allocator coordinates them.
    this.#prefix = prefix;
    this.#next = nextSerial;
  }
  /**
   * Allocate one identity and move the high-water mark forward.
   * @returns {string} Canonical prefix:serial. @throws {RangeError} Exhaustion; never wraps.
   */
  next() {
    // Reserve a representable nextSerial for snapshots; never issue the limit itself.
    if (this.#next >= Number.MAX_SAFE_INTEGER) throw new RangeError('Serial space exhausted');
    return this.#prefix + ':' + this.#next++;
  }
  /**
   * Read a detached continuation token without allocating an ID.
   * @returns {{prefix: string, nextSerial: number}} Persist alongside owning instance state.
   * @throws {Error} None. Resume by passing both fields to the constructor.
   */
  snapshot() { /* Return data, not a mutable generator reference. */ return { prefix: this.#prefix, nextSerial: this.#next }; }
}
