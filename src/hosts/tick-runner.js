/**
 * Explicit rhythm, not game logic or a timer. No ambient time/randomness, DOM,
 * Node or transport. Systems still have no loop: the game authors every hook.
 * Only a transient queue lives here. Calendar interprets the injected clock;
 * advancing clock.advance(ms) is the public time mutation, not a second clock.
 * @module hosts/tick-runner
 */
import { copyWish } from './contract.js';

/** Fail loudly on an accidentally asynchronous game adapter. No work is awaited. */
export function synchronous(value) {
  if (value && typeof value.then === 'function') throw new TypeError('Host callbacks must be synchronous');
  return value;
}

/** Explicit FIFO scheduler. It owns no world, random generator or saved state. */
export class TickRunner {
  #clock; #apply; #hooks; #queue = []; #busy = false;
  /**
   * @param {object} options {clock:{now,advance}, applyWish, hooks?:Function[]}.
   * Hooks receive milliseconds, after wishes and time advancement, in array order.
   * @returns {TickRunner} New transient scheduler. @throws {TypeError} Bad services.
   */
  constructor({ clock, applyWish, hooks = [] }) {
    if (typeof clock?.now !== 'function' || typeof clock?.advance !== 'function') throw new TypeError('Advanceable clock required');
    if (typeof applyWish !== 'function' || !Array.isArray(hooks) || hooks.some(h => typeof h !== 'function')) throw new TypeError('Synchronous game callbacks required');
    this.#clock = clock; this.#apply = applyWish; this.#hooks = [...hooks];
  }
  /**
   * Queue data, never a closure. Calls during a tick join the NEXT tick's batch.
   * @param {object} wish Plain named operation. @returns {void} No gameplay result.
   * @throws {TypeError} Invalid data; queue unchanged.
   */
  enqueue(wish) { this.#queue.push(copyWish(wish)); }
  /** True only while applying a batch/clock/hooks; not serialized. */
  get busy() { return this.#busy; }
  /**
   * Drain starting batch FIFO, advance public clock, then run authored hooks.
   * @param {number} milliseconds Nonnegative safe whole delta, including zero.
   * @returns {number} Wishes applied. @throws {Error} Bad delta, reentry or callback
   * failure. No rollback: attempted wish is consumed, unattempted wishes remain
   * ahead of new arrivals; failed ticks skip remaining phases. Never auto-retry.
   */
  tick(milliseconds) {
    if (this.#busy) throw new Error('Host tick already in progress');
    const now = this.#clock.now();
    if (!Number.isSafeInteger(milliseconds) || milliseconds < 0 || !Number.isSafeInteger(now) || now < 0 || !Number.isSafeInteger(now + milliseconds)) throw new RangeError('Host time must be nonnegative safe whole milliseconds');
    this.#busy = true;
    try {
      // Fix the boundary before callbacks: recursive submission cannot starve time.
      const count = this.#queue.length;
      for (let i = 0; i < count; i++) synchronous(this.#apply(this.#queue.shift()));
      this.#clock.advance(milliseconds);
      for (const hook of this.#hooks) synchronous(hook(milliseconds));
      return count;
    } finally { this.#busy = false; }
  }
}
