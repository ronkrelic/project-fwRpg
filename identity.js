/** Deterministic serial IDs within one persisted namespace. */
export class SerialIdGenerator {
  #prefix;
  #next;
  /** @param {string} prefix Namespace without colons. @param {number} nextSerial Next positive safe integer. */
  constructor(prefix = 'instance', nextSerial = 1) {
    if (typeof prefix !== 'string' || !prefix || prefix.includes(':')) throw new TypeError('Invalid ID prefix');
    if (!Number.isSafeInteger(nextSerial) || nextSerial < 1) throw new RangeError('Invalid next serial');
    this.#prefix = prefix;
    this.#next = nextSerial;
  }
  /** @returns {string} New ID; throws rather than losing integer precision. */
  next() {
    if (this.#next >= Number.MAX_SAFE_INTEGER) throw new RangeError('Serial space exhausted');
    return this.#prefix + ':' + this.#next++;
  }
  /** @returns {{prefix: string, nextSerial: number}} Persist alongside authoritative instance state. */
  snapshot() { return { prefix: this.#prefix, nextSerial: this.#next }; }
}
