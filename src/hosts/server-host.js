/**
 * Authoritative Node-only online host: one process, one world, initially 30-40
 * players. This is NOT the future 2-4 player WebRTC ConsensusHost. Services own
 * all world truth; this module owns only a FIFO, live bindings and subscriptions.
 * No loop, timer, authentication scheme or durable authority is introduced.
 * @module hosts/server-host
 */
import { canon as sharedCanon } from '../storage/default-canon.js';
import { copyWish } from './contract.js';
import { TickRunner, synchronous } from './tick-runner.js';
import { SessionManager } from './sessions.js';
import { attachWebSocketServer, jsonTransport, encodeClose } from './transport/websocket.js';

/** Host contract plus explicit Node transport lifecycle. Callbacks are synchronous. */
export class ServerHost {
  /** Shared read-only authored canon; never saved, replicated or host-owned. */
  get canon() { return sharedCanon; }
  #events; #savegame; #runner; #sessions; #validate;
  #busy = false; #stopped = false; #detach = null;
  #connections = new Map(); #off = [];
  /**
   * @param {object} options {events, savegame, clock, entities, applyWish,
   * validateWish(wish,binding|null), snapshotRecords(), view(record,binding,kind),
   * hooks?, topics?:string[]}. Unlike solo, validation and view policy are REQUIRED.
   * Validation receives detached frozen data and trusted binding, never wire identity.
   * topics explicitly selects ordinary committed bus events for replication as
   * {topic,payload}. snapshotRecords projects granular pictures, NOT the full save.
   * @throws {TypeError} Invalid services or policy. No network is opened here.
   */
  constructor({ events, savegame, clock, entities, applyWish, validateWish,
    snapshotRecords, view, hooks = [], topics = [] }) {
    if (typeof events?.subscribe !== 'function' || typeof savegame?.save !== 'function') throw new TypeError('Event bus and SaveGame required');
    if ([validateWish, snapshotRecords, view].some(f => typeof f !== 'function')) throw new TypeError('Authored validation, snapshot and view required');
    if (!Array.isArray(topics) || topics.some(t => typeof t !== 'string' || !t) || new Set(topics).size !== topics.length) throw new TypeError('Unique replication topics required');
    this.#events = events; this.#savegame = savegame; this.#validate = validateWish;
    this.#runner = new TickRunner({ clock, applyWish, hooks });
    this.#sessions = new SessionManager({ entities, snapshot: () => {
      this.#idle();
      this.#busy = true;
      try { return synchronous(snapshotRecords()); } finally { this.#busy = false; }
    }, view: (record, binding, kind) => {
      // Pure authored interest policy cannot reenter host mutation/lifecycle.
      if (this.#busy) throw new Error('ServerHost policy reentry');
      this.#busy = true;
      try { return synchronous(view(record, binding, kind)); } finally { this.#busy = false; }
    }, receiveWish: (wish, binding) => this.#submit(wish, binding) });
    // Explicit topics avoid a second ledger and accidental replication of save events.
    try {
      for (const topic of topics) this.#off.push(events.subscribe(topic, payload => this.publish({ topic, payload })));
    } catch (error) { for (const off of this.#off) off(); throw error; }
  }
  /** Idle-boundary operations must not observe half a tick or a policy callback. */
  #idle() {
    if (this.#busy || this.#runner.busy) throw new Error('ServerHost requires an idle boundary');
  }
  /** One validation lane for trusted local submissions AND every bound client. */
  #submit(input, binding) {
 * Authoritative Node-only online host: one process, one world, initially 30-40
 * players. This is NOT the future 2-4 player WebRTC ConsensusHost. Services own
 * all world truth; this module owns only a FIFO, live bindings and subscriptions.
 * No loop, timer, authentication scheme or durable authority is introduced.
 * @module hosts/server-host
 */
import { canon as sharedCanon } from '../storage/default-canon.js';
import { copyWish } from './contract.js';
import { TickRunner, synchronous } from './tick-runner.js';
import { SessionManager } from './sessions.js';
import { attachWebSocketServer, jsonTransport, encodeClose } from './transport/websocket.js';

/** Host contract plus explicit Node transport lifecycle. Callbacks are synchronous. */
export class ServerHost {
  /** Shared read-only authored canon; never saved, replicated or host-owned. */
  get canon() { return sharedCanon; }
  #events; #savegame; #runner; #sessions; #validate;
  #busy = false; #stopped = false; #detach = null;
  #connections = new Map(); #off = [];
  /**
   * @param {object} options {events, savegame, clock, entities, applyWish,
   * validateWish(wish,binding|null), snapshotRecords(), view(record,binding,kind),
   * hooks?, topics?:string[], movement?}. Unlike solo, validation and view policy are REQUIRED.
   * Validation receives detached frozen data and trusted binding, never wire identity.
   * topics explicitly selects ordinary committed bus events for replication as
   * {topic,payload}. snapshotRecords projects granular pictures, NOT the full save.
   * @throws {TypeError} Invalid services or policy. No network is opened here.
   */
  constructor({ events, savegame, clock, entities, applyWish, validateWish,
    snapshotRecords, view, hooks = [], topics = [], movement = null }) {
    if (typeof events?.subscribe !== 'function' || typeof savegame?.save !== 'function') throw new TypeError('Event bus and SaveGame required');
    if ([validateWish, snapshotRecords, view].some(f => typeof f !== 'function')) throw new TypeError('Authored validation, snapshot and view required');
    if (!Array.isArray(topics) || topics.some(t => typeof t !== 'string' || !t) || new Set(topics).size !== topics.length) throw new TypeError('Unique replication topics required');
    this.#events = events; this.#savegame = savegame; this.#validate = validateWish;
    // Optional authority scheduling only: authored applyWish still owns dispatch and
    // authentication. Appending preserves the relative order of existing hooks.
    if (movement !== null && typeof movement?.tick !== 'function') throw new TypeError('Movement tick required');
    this.#runner = new TickRunner({ clock, applyWish,
      hooks: movement === null ? hooks : [...hooks, () => movement.tick()] });
    this.#sessions = new SessionManager({ entities, snapshot: () => {
      this.#idle();
      this.#busy = true;
      try { return synchronous(snapshotRecords()); } finally { this.#busy = false; }
    }, view: (record, binding, kind) => {
      // Pure authored interest policy cannot reenter host mutation/lifecycle.
      if (this.#busy) throw new Error('ServerHost policy reentry');
      this.#busy = true;
      try { return synchronous(view(record, binding, kind)); } finally { this.#busy = false; }
    }, receiveWish: (wish, binding) => this.#submit(wish, binding) });
    // Explicit topics avoid a second ledger and accidental replication of save events.
    try {
      for (const topic of topics) this.#off.push(events.subscribe(topic, payload => this.publish({ topic, payload })));
    } catch (error) { for (const off of this.#off) off(); throw error; }
  }
  /** Idle-boundary operations must not observe half a tick or a policy callback. */
  #idle() {
    if (this.#busy || this.#runner.busy) throw new Error('ServerHost requires an idle boundary');
  }
  /** One validation lane for trusted local submissions AND every bound client. */
  #submit(input, binding) {
    if (this.#stopped) throw new Error('ServerHost stopped');
    if (this.#busy) throw new Error('ServerHost submission during validation or snapshot');
    const wish = copyWish(input);
    this.#busy = true;
    try {
      let accepted;
      try {
        accepted = synchronous(this.#validate(wish, binding));
        if (typeof accepted !== 'boolean') throw new TypeError('Wish validator must return boolean');
      } catch (cause) { throw new Error('Wish validation failed: ' + wish.operation, { cause }); }
      if (accepted) this.#runner.enqueue(wish);
      return Object.freeze({ accepted, operation: wish.operation });
    } finally { this.#busy = false; }
  }
  /** @param {object} wish Plain data. @returns {object} Frozen named receipt. */
  submit(wish) { return this.#submit(wish, null); }
  /** @returns {Function} Ordinary bus unsubscribe; no synthetic event authority. */
  subscribe(topic, listener) { return this.#events.subscribe(topic, listener); }
  /**
   * @param {number} milliseconds Explicit public-clock delta. @returns {number}
   * Starting FIFO batch count. Reentrant submissions wait for next tick, as solo.
   * After stop this remains callable to drain already accepted work; no new work
   * accepts. Prefer tick then stop then snapshot for a completed shutdown save.
   */
  tick(milliseconds) {
    if (this.#busy) throw new Error('ServerHost tick during validation or snapshot');
    return this.#runner.tick(milliseconds);
  }
  /** @returns {object} Detached SaveGame output only, including after shutdown. */
  snapshot() {
    this.#idle(); this.#busy = true;
    try { return this.#savegame.save(); } finally { this.#busy = false; }
  }
  /**
   * Restore through SaveGame, then construct a FRESH host around fresh authorities.
   * @param {object} save World-only save. @param {object} options
   * {savegame, services?, compose(restored): constructorOptions}. compose must
   * rebuild ALL callbacks/adapters, including SaveGame, against the fresh graph.
   * Clock/random restoration remains game policy, exactly as for LocalHost.
   * @returns {ServerHost} No sessions, queues or replication cursor survive.
   */
  static restore(save, { savegame, services = {}, compose }) {
    if (typeof savegame?.restore !== 'function' || typeof compose !== 'function') throw new TypeError('SaveGame restore and composition required');
    return new ServerHost(synchronous(compose(savegame.restore(save, services))));
  }
  /** @returns {object|null} Detached ephemeral session diagnostic. */
  session(id) { return this.#sessions.lookup(id); }
  /**
   * Publish a game-authored committed picture; sender-side view filtering and
   * snapshot-plus-tail ordering belong to SessionManager, not a second protocol.
   * @returns {number} Publication boundary. After stop there are no recipients,
   * but draining accepted work may still publish. @throws {Error} Busy or bad data.
   */
  publish(event) {
    if (this.#busy) throw new Error('ServerHost publication unavailable');
    const sequence = this.#sessions.publish(event);
    // A failed projection/send revokes a session; close only its actual socket.
    for (const [c, id] of this.#connections) {
      if (!this.#sessions.lookup(id)?.connected) this.#close(c, 1011, 'Replication failed');
    }
    return sequence;
  }
  /** A destroyed/overloaded socket must never turn shutdown into a world failure. */
  #close(connection, code, reason) {
    try { connection.close(code, reason); } catch { connection.terminate(); }
  }
  /**
   * @param {object} server Caller-owned HTTP server. @param {object} options
   * {identify(req):{id,character}, transport?: transportOptions}. identify MUST
   * authenticate and authorize existing-character ownership; never trust query
   * strings/client claims in a deployment. Return false/throw to reject upgrade.
   * No wire join command bypasses this boundary. Reconnect uses the same trusted
   * identity and a new receiver: current snapshot then subsequent visible tail.
   * @returns {void} Caller listens/closes HTTP itself. No ambient loop is installed.
   */
  attach(server, { identify, transport = {} }) {
    this.#idle();
    if (this.#stopped || this.#detach) throw new Error('ServerHost already attached or stopped');
    if (typeof identify !== 'function') throw new TypeError('Authenticated identity callback required');
    const identities = new WeakMap();
    this.#detach = attachWebSocketServer(server, (connection, req) => {
      const identity = identities.get(req);
      const seam = jsonTransport(connection);
      // Register close before join can send, and guard old generations by socket.
      connection.on('close', ({ clean }) => {
        const id = this.#connections.get(connection);
        this.#connections.delete(connection);
        if (id !== undefined) this.#sessions.disconnect(id, clean ? 'clean' : 'unclean');
      });
      try {
        this.#sessions.join(identity.id, identity.character, {
          send: message => seam.send(message),
          onReceive: receive => seam.onReceive(input => {
            let refusal;
            try {
              const receipt = receive(input);
              if (!receipt.accepted) refusal = receipt.operation;
            } catch {
              // Refusals and policy exceptions are PRIVATE, never bus events.
              // Do not expose validator internals or trust claimed identity fields.
              refusal = typeof input?.operation === 'string' ? input.operation : '<invalid>';
            }
            // Sending is OUTSIDE validation catch: never retry a failed send.
            if (refusal !== undefined) seam.send({ type: 'refusal', operation: refusal });
          })
        });
        this.#connections.set(connection, identity.id);
        if (!this.#sessions.lookup(identity.id)?.connected) this.#close(connection, 1011, 'Snapshot failed');
      } catch { this.#close(connection, 1008, 'Session binding refused'); }
    }, { ...transport, authorize: req => {
      if (this.#stopped) return false;
      const identity = synchronous(identify(req));
      if (!identity || typeof identity.id !== 'string' || typeof identity.character !== 'string') return false;
      identities.set(req, Object.freeze({ id: identity.id, character: identity.character }));
      return true;
    } });
  }
  /**
   * Revoke upgrades/submissions and close live views, never destroy authorities.
   * @param {number} code RFC close code (default 1001 going away).
   * @param {string} reason Wire reason. @returns {boolean} True only once.
   * Call at an idle boundary. Transport alone bounds its close handshake; this
   * host installs no timers. Caller still owns closing the HTTP listener.
   */
  stop(code = 1001, reason = 'Server stopping') {
    this.#idle(); encodeClose(code, reason); // Validate BEFORE any side effects.
    if (this.#stopped) return false;
    this.#stopped = true;
    if (this.#detach) { this.#detach(); this.#detach = null; }
    for (const off of this.#off) off(); this.#off.length = 0;
    for (const [connection, id] of this.#connections) {
      this.#sessions.disconnect(id, 'clean');
      this.#close(connection, code, reason);
    }
    this.#connections.clear();
    return true;
  }
}
    
