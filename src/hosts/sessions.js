/**
 * Ephemeral identity bindings and per-view replication over an injected seam.
 * No durable state, world mutation, authentication, sockets, timers or platform
 * APIs. Authenticated application code calls join; never trust a wire-supplied
 * session/character identity. The game alone authorizes wishes and writes truth.
 * @module hosts/sessions
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { copyWish } from './contract.js';
import { synchronous } from './tick-runner.js';
import { snapshotMessage, eventMessage } from './replication.js';

/**
 * Machinery, not a ServerHost. The game explicitly publishes committed events
 * and supplies a synchronous projection of snapshot records at an idle boundary.
 * A policy predicate receives (record, binding, 'snapshot'|'event'); it MUST be
 * pure and return boolean. Snapshot records are filtered individually, before
 * sending. Author sufficiently granular records; never put private data inside a
 * shared record. Policy changes require reconnect/snapshot to remove old pictures.
 */
export class SessionManager {
  #entities; #snapshot; #wish; #view; #sessions = new Map();
  #sequence = 0; #planning = false; #draining = false;
  /**
   * @param {object} options {entities, snapshot:()=>record[], receiveWish,
   * view?:(record,binding,kind)=>boolean}. receiveWish(wish,binding) is authored
   * authorization/dispatch, normally forwarding to the host's wish validator.
   * Every callback and seam method is synchronous. No promise scheduling here.
   */
  constructor({ entities, snapshot, receiveWish, view = () => true }) {
    if (typeof entities?.exists !== 'function' || [snapshot, receiveWish, view].some(f => typeof f !== 'function')) throw new TypeError('Session services required');
    this.#entities = entities; this.#snapshot = snapshot; this.#wish = receiveWish; this.#view = view;
  }
  /** Global publication high-water mark; not saved. */
  get sequence() { return this.#sequence; }
  /** @param {string} id Trusted session key. @returns {object|null} Detached diagnostic, never a live session. */
  lookup(id) {
    const s = this.#sessions.get(id);
    return s ? freezeData({ ...s.binding, connected: s.connected, reason: s.reason }) : null;
  }
  /** Reject mutations during authored projection/policy/registration callbacks. */
  #idle() { if (this.#planning) throw new Error('Session projection/publication in progress'); }
  /** Strict authored predicate: undefined and promises are bugs, not permission. */
  #visible(data, binding, kind) {
    const yes = synchronous(this.#view(data, binding, kind));
    if (typeof yes !== 'boolean') throw new TypeError('View predicate must return boolean');
    return yes;
  }
  /**
   * @param {string} id Trusted authenticated session identity (not a credential).
   * @param {string} character Existing entity identity; never spawned here.
   * @param {object} transport {send(message), onReceive(callback):unsubscribe}.
   * send must accept/enqueue in order or throw, not acknowledge remote delivery.
   * @returns {object} Frozen binding. Reconnect with same id/character and a NEW
   * receiver. A disconnected reservation survives until this manager is discarded.
   * @throws {Error} Duplicate ownership, missing entity, bad seam/projection.
   */
  join(id, character, transport) {
    this.#idle(); assertKey(id); assertKey(character);
    if (!this.#entities.exists(character)) throw new Error('Session character does not exist');
    const prior = this.#sessions.get(id);
    if (prior?.connected || (prior && prior.binding.character !== character)) throw new Error('Session binding conflict');
    for (const [key, s] of this.#sessions) {
      if (key !== id && s.binding.character === character) throw new Error('Character already bound');
    }
    if (typeof transport?.send !== 'function' || typeof transport?.onReceive !== 'function') throw new TypeError('Transport send/onReceive required');
    const binding = freezeData({ id, character });
    const s = { binding, transport, connected: true, reason: null, queue: [], last: this.#sequence, off: null };
    this.#planning = true;
    try {
      // Capture before any send: publications triggered by send become the tail,
      // never history replay or events preceding their own snapshot boundary.
      const records = freezeData(copyData(synchronous(this.#snapshot())));
      if (!Array.isArray(records)) throw new TypeError('Snapshot projection must return records');
      const visible = records.filter(r => this.#visible(r, binding, 'snapshot'));
      s.queue.push(snapshotMessage(this.#sequence, visible));
      s.off = synchronous(transport.onReceive(input => {
        // Generation check revokes callbacks retained by an old/broken adapter.
        if (this.#sessions.get(id) !== s || !s.connected) throw new Error('Disconnected session');
        this.#idle();
        if (!this.#entities.exists(character)) throw new Error('Session character no longer exists');
        return synchronous(this.#wish(copyWish(input), binding));
      }));
      if (typeof s.off !== 'function') throw new TypeError('Transport unsubscribe required');
      this.#sessions.set(id, s);
    } catch (error) {
      s.connected = false;
      if (typeof s.off === 'function') { try { synchronous(s.off()); } catch { /* No world effect. */ } }
      throw error;
    } finally { this.#planning = false; }
    this.#flush();
    return binding;
  }
  /**
   * End only the session view. Both paths preserve the entity, all authorities
   * and the reconnect reservation. Adapter teardown failures cannot harm peers.
   * @param {string} id Session. @param {string} reason 'clean' or 'unclean'.
   * @returns {boolean} True once. Already accepted host wishes remain accepted.
   */
  disconnect(id, reason = 'clean') {
    this.#idle();
    if (reason !== 'clean' && reason !== 'unclean') throw new TypeError('Invalid disconnect reason');
    const s = this.#sessions.get(id);
    if (!s?.connected) return false;
    this.#end(s, reason);
    return true;
  }
  /** Revoke before invoking adapter code; failed sends are never retried. */
  #end(s, reason) {
    s.connected = false; s.reason = reason; s.queue.length = 0;
    const off = s.off; s.off = null;
    try { if (off) synchronous(off()); } catch { /* Broken teardown is connection-local. */ }
  }
  /**
   * Publish one committed plain-data event. No event history is retained.
   * @param {*} input Event. @returns {number} Global sequence, even if nobody sees it.
   * @throws {Error} Invalid data, reentrant policy or exhausted sequence space.
   */
  publish(input) {
    this.#idle();
    const data = freezeData(copyData(input));
    if (this.#sequence === Number.MAX_SAFE_INTEGER) throw new RangeError('Replication sequence exhausted');
    const at = ++this.#sequence;
    this.#planning = true;
    const failed = [];
    try {
      // Stage ALL recipients before sends. A send can publish recursively without
      // putting event N+1 ahead of N in another client's queue. Map order is join order.
      for (const s of this.#sessions.values()) {
        if (!s.connected) continue;
        try {
          if (this.#visible(data, s.binding, 'event')) {
            s.queue.push(eventMessage(at, s.last, data)); s.last = at;
          }
        } catch { failed.push(s); }
      }
    } finally { this.#planning = false; }
    for (const s of failed) this.#end(s, 'unclean');
    this.#flush();
    return at;
  }
  /** Drain without recursion. Transport errors disconnect that view, never peers. */
  #flush() {
    if (this.#draining) return;
    this.#draining = true;
    try {
      let pending;
      do {
        pending = false;
        for (const s of this.#sessions.values()) {
          if (!s.connected || !s.queue.length) continue;
          pending = true;
          const message = s.queue.shift();
          try { synchronous(s.transport.send(message)); }
          catch { this.#end(s, 'unclean'); }
        }
      } while (pending);
    } finally { this.#draining = false; }
  }
}
