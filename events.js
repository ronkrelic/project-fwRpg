/** Synchronous event bus with isolated listener failures. */
export class EventBus {
  #topics = new Map();

  /** @param {string} topic @param {Function} listener @returns {Function} Idempotent unsubscribe. */
  subscribe(topic, listener) {
    if (typeof topic !== 'string' || !topic) throw new TypeError('Topic must be a nonempty string');
    if (typeof listener !== 'function') throw new TypeError('Listener must be a function');
    const entry = { listener };
    if (!this.#topics.has(topic)) this.#topics.set(topic, new Set());
    this.#topics.get(topic).add(entry);
    return () => {
      const entries = this.#topics.get(topic);
      const removed = entries?.delete(entry) ?? false;
      if (entries?.size === 0) this.#topics.delete(topic);
      return removed;
    };
  }

  /** @param {string} topic @param {*} payload @returns {Array<*>} Caught listener errors. Listeners must be synchronous. */
  publish(topic, payload) {
    const errors = [];
    for (const { listener } of [...(this.#topics.get(topic) ?? [])]) {
      try { listener(payload); } catch (error) { errors.push(error); }
    }
    return errors;
  }
}
