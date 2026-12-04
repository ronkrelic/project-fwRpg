/**
 * Version-one replication envelopes, independent of transport and world state.
 * Global sequence numbers identify publication boundaries. Each event links to
 * the previous SENT boundary for this view: filtering is intentional omission,
 * not packet loss. A missing visible message therefore breaks the chain loudly.
 * Start a new receiver for each connection; snapshots are never silent resets.
 * @module hosts/replication
 */
import { copyData, freezeData } from '../core/data.js';
import { synchronous } from './tick-runner.js';

/** @param {number} n Nonnegative safe stream boundary. @returns {number} n. */
function sequence(n) {
  if (!Number.isSafeInteger(n) || n < 0) throw new RangeError('Invalid replication sequence');
  return n;
}

/**
 * Validate exact wire shape before callbacks. Never invoke caller accessors.
 * @param {object} input Envelope. @returns {object} Detached deeply frozen data.
 * @throws {TypeError|RangeError} Unsupported version, shape, data or sequence.
 */
export function copyMessage(input) {
  const m = copyData(input);
  if (!m || Array.isArray(m) || typeof m !== 'object' || m.version !== 1) throw new TypeError('Invalid replication version');
  const keys = m.type === 'snapshot' ? ['version', 'type', 'sequence', 'data']
    : m.type === 'event' ? ['version', 'type', 'sequence', 'previous', 'data'] : [];
  if (!keys.length || Object.keys(m).length !== keys.length || keys.some(k => !Object.hasOwn(m, k))) throw new TypeError('Invalid replication envelope');
  sequence(m.sequence);
  if (m.type === 'event' && sequence(m.previous) >= m.sequence) throw new RangeError('Invalid previous replication sequence');
  return freezeData(m);
}

/** @param {number} at Snapshot boundary. @param {*} data Authored projection. @returns {object} Wire data. */
export function snapshotMessage(at, data) {
  return copyMessage({ version: 1, type: 'snapshot', sequence: at, data });
}
/** @param {number} at Publication boundary. @param {number} previous Last sent boundary. @param {*} data Event. @returns {object} Wire data. */
export function eventMessage(at, previous, data) {
  return copyMessage({ version: 1, type: 'event', sequence: at, previous, data });
}

/**
 * Client-side ordering gate; pictures of truth belong to authored callbacks.
 * Errors poison this connection: callback partial effects cannot safely retry.
 * The caller must reconnect for a fresh snapshot, not continue a torn stream.
 */
export class ReplicationReceiver {
  #snapshot; #event; #sequence = null; #busy = false; #failed = false;
  /** @param {object} options Synchronous {snapshot(data, message), event(data, message)} callbacks. */
  constructor({ snapshot, event }) {
    if (typeof snapshot !== 'function' || typeof event !== 'function') throw new TypeError('Replication callbacks required');
    this.#snapshot = snapshot; this.#event = event;
  }
  /** Last successfully applied boundary, or null before the initial snapshot. */
  get sequence() { return this.#sequence; }
  /**
   * @param {object} input Wire message. @returns {number} Applied boundary.
   * @throws {Error} Gap, duplicate, out-of-order, reentry or callback failure.
   */
  receive(input) {
    if (this.#busy || this.#failed) throw new Error('Replication receiver requires reconnect');
    this.#busy = true;
    try {
      const m = copyMessage(input);
      if (m.type === 'snapshot' ? this.#sequence !== null
        : this.#sequence === null || m.previous !== this.#sequence || m.sequence <= this.#sequence) {
        throw new Error('Replication gap or out-of-order message');
      }
      synchronous((m.type === 'snapshot' ? this.#snapshot : this.#event)(m.data, m));
      this.#sequence = m.sequence;
      return m.sequence;
    } catch (error) { this.#failed = true; throw error; }
    finally { this.#busy = false; }
  }
}
