/**
 * Synchronous notification plumbing shared by gameplay systems. Producers own state and commit before publishing. The bus owns subscriptions only. Keep snapshot order and isolated listener failures when editing; these are gameplay behavior contracts.
 * @module core/events
 */
/**
 * Synchronous event bus with isolated listener failures. Construct with no arguments.
 * @class EventBus
 * @throws {Error} Construction has no application-level failure conditions.
 */
export class EventBus {
  #topics = new Map();

  /**
   * Subscribe once per call, even when the same function is passed twice.
   * @param {string} topic Nonempty topic. @param {Function} listener Synchronous callback.
   * @returns {Function} Idempotent unsubscribe; returns whether this entry was removed.
   * @throws {TypeError} Invalid topic or nonfunction listener.
   */
  subscribe(topic, listener) {
    if (typeof topic !== 'string' || !topic) throw new TypeError('Topic must be a nonempty string');
    if (typeof listener !== 'function') throw new TypeError('Listener must be a function');
    // Wrap each callback so duplicate subscriptions remain independent.
    const entry = { listener };
    if (!this.#topics.has(topic)) this.#topics.set(topic, new Set());
    this.#topics.get(topic).add(entry);
    return () => {
      // Resolve the current set, rather than retaining a stale set after deletion.
      const entries = this.#topics.get(topic);
      const removed = entries?.delete(entry) ?? false;
      if (entries?.size === 0) this.#topics.delete(topic);
      return removed;
    };
  }

  /**
   * Publish in subscription order; nested publishes run immediately.
   * @param {string} topic Topic to notify. @param {*} payload Producer-owned data, not copied here.
   * @returns {Array<*>} Listener errors in order; no subscribers gives [].
   * @throws {Error} No listener error escapes. Async listeners are not awaited.
   */
  publish(topic, payload) {
    const errors = [];
    // Copy before callbacks run: edits to subscriptions affect only the next publish.
    for (const { listener } of [...(this.#topics.get(topic) ?? [])]) {
      try { listener(payload); } catch (error) { errors.push(error); }
    }
    return errors;
  }
}
