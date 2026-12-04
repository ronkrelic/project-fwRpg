/**
 * Sole entity placement and transit authority (one instance per world). No terrain, renderer or ambient time.
 * Trusted composition enrolls an existing population identity once; controllers
 * submit routes, never coordinates to assign. All public pictures are detached
 * and deeply frozen. Clock deltas are milliseconds; speed is world units/second.
 * @module systems/movement
 */
import { copyData, freezeData } from '../core/data.js';

/** Plain bootstrap policy; not canon. Games may explicitly override these data. */
export const MOVEMENT_DEFAULTS = freezeData({ defaultSpeed: 1, maxSpeed: 10000,
  maxCoordinate: 1000000, maxWaypoints: 256 });
/** Closed shapes fail on typos and position/transit injection, never silently ignore. */
function shape(value, keys) {
  return value && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}
/** Resolve only finite, bounded 3D points; 2D games explicitly use z:0. */
function point(p, policy) {
  return shape(p, ['x', 'y', 'z']) && ['x', 'y', 'z'].every(k =>
    Number.isFinite(p[k]) && Math.abs(p[k]) <= policy.maxCoordinate);
}
/** Positive speeds only; zero is cancellation, not an immortal transit. */
function speed(n, limit) { return Number.isFinite(n) && n > 0 && n <= limit; }
/** Required opaque controller/intent identifiers are never coerced. */
function key(v) { return typeof v === 'string' && v.length > 0; }
/** Detached event/API boundaries must not lend callers mutable state. */
function picture(v) { return freezeData(copyData(v)); }

/** Single authority; inject the same population, clock and bus used by the world. */
export class MovementSystem {
  #entities; #clock; #events; #policy; #records = new Map(); #busy = false;
  /**
   * @param {object} options {entities, clock, events, policy?}. No subscriptions or timers.
   * @throws {TypeError} Invalid services or unsafe plain-data policy.
   */
  constructor({ entities, clock, events, policy = MOVEMENT_DEFAULTS } = {}) {
    if (typeof entities?.exists !== 'function' || typeof clock?.now !== 'function'
      || typeof events?.publish !== 'function') throw new TypeError('Movement services required');
    if (!shape(policy, Object.keys(MOVEMENT_DEFAULTS))
      || !speed(policy.maxSpeed, 1000000) || !speed(policy.defaultSpeed, policy.maxSpeed)
      || !speed(policy.maxCoordinate, 1000000000000)
      || !Number.isSafeInteger(policy.maxWaypoints) || policy.maxWaypoints < 1
      || policy.maxWaypoints > 10000) throw new TypeError('Invalid movement policy');
    this.#entities = entities; this.#clock = clock; this.#events = events;
    this.#policy = picture(policy);
    this.#now();
    // Own-property assignment cannot shadow the authority API or create position state.
    Object.freeze(this);
  }
  /** Validate the injected clock at every boundary before changing state. */
  #now() {
    const now = this.#clock.now();
    if (!Number.isSafeInteger(now) || now < 0) throw new RangeError('Invalid movement clock');
    return now;
  }
  /** Commit-before-notify; busy stays set through synchronous listeners. */
  #event(topic, record, extra = {}) {
    this.#events.publish('movement.' + topic, picture({ identity: record.identity,
      position: record.position, ...extra }));
  }
  /** Plain reasons, including reentry; rejection listeners cannot recursively reject. */
  #reject(identity, reason) {
    const result = picture({ accepted: false, reason });
    if (!this.#busy) {
      this.#busy = true;
      try { this.#events.publish('movement.rejected', picture({ identity: key(identity) ? identity : null, reason })); }
      finally { this.#busy = false; }
    }
    return result;
  }
  /**
   * Trusted spawn-time enrollment ONLY, not a controller operation or reposition API.
   * @param {string} identity Existing entity. @param {object} options
   * {controller, position:{x,y,z}, maxSpeed?}. Reenrollment always refuses.
   * @returns {object} {accepted, reason?}; no second population is created.
   */
  register(identity, { controller, position, maxSpeed = this.#policy.defaultSpeed } = {}) {
    if (this.#busy) return this.#reject(identity, 'Movement busy');
    if (!this.#entities.exists(identity)) return this.#reject(identity, 'Unknown entity');
    if (this.#records.has(identity)) return this.#reject(identity, 'Already registered');
    if (!key(controller)) return this.#reject(identity, 'Controller required');
    if (!point(position, this.#policy)) return this.#reject(identity, 'Invalid or out-of-range position');
    if (!speed(maxSpeed, this.#policy.maxSpeed)) return this.#reject(identity, 'Invalid speed bound');
    const now = this.#now();
    this.#records.set(identity, { identity, controller, position: copyData(position),
      maxSpeed, transit: null, intentIds: [], updated: now });
    return picture({ accepted: true });
  }
  /**
   * @param {string} controller Trusted authenticated identity, NOT a wire claim.
   * @param {object} intent {identity, id, destination} OR {identity, id, waypoints},
   * plus optional speed (defaults to entity bound). Routes are never pathfinding.
   * @returns {object} Plain acceptance/refusal. Duplicate IDs are remembered per entity
   * for its lifetime, including after later intents, cancellation and restore.
   */
  move(controller, input) {
    let intent;
    try { intent = copyData(input); } catch { return this.#reject(null, 'Invalid movement intent'); }
    const identity = intent?.identity;
    if (this.#busy) return this.#reject(identity, 'Movement busy');
    const r = this.#records.get(identity);
    if (!r || !this.#entities.exists(identity)) return this.#reject(identity, 'Unknown mover');
    if (controller !== r.controller) return this.#reject(identity, 'Wrong controller');
    const routeKey = Object.hasOwn(intent, 'destination') ? 'destination' : 'waypoints';
    const keys = ['identity', 'id', routeKey, ...(Object.hasOwn(intent, 'speed') ? ['speed'] : [])];
    if (!shape(intent, keys) || !key(intent.id)) return this.#reject(identity, 'Invalid movement intent');
    if (r.intentIds.includes(intent.id)) return this.#reject(identity, 'Duplicate intent');
    if (r.transit) return this.#reject(identity, 'Movement conflict');
    const route = routeKey === 'destination' ? [intent.destination] : intent.waypoints;
    if (!Array.isArray(route) || !route.length || route.length > this.#policy.maxWaypoints
      || !route.every(p => point(p, this.#policy))) return this.#reject(identity, 'Invalid or out-of-range waypoints');
    const velocity = Object.hasOwn(intent, 'speed') ? intent.speed : r.maxSpeed;
    if (!speed(velocity, r.maxSpeed)) return this.#reject(identity, 'Speed exceeds bound or is invalid');
    const now = this.#now();
    if (now < r.updated) return this.#reject(identity, 'Clock moved backwards');
    this.#busy = true;
    try {
      r.transit = { id: intent.id, waypoints: copyData(route), speed: velocity };
      r.intentIds.push(intent.id); r.updated = now;
      this.#event('started', r, { transit: r.transit });
      return picture({ accepted: true });
    } finally { this.#busy = false; }
  }
  /** @returns {object} Always refused: neither hosts nor peers may teleport an entity. */
  setPosition(identity) { return this.#reject(identity, 'Position is movement-authoritative; submit an intent'); }
  /** @returns {object} Always refused: transit can only start through validated move(). */
  setTransit(identity) { return this.#reject(identity, 'Transit is movement-authoritative; submit an intent'); }
  /** @returns {object|null} Read-only, detached position, bound and remaining route. */
  lookup(identity) {
    const r = this.#records.get(identity);
    if (!r || !this.#entities.exists(identity)) return null;
    const { updated, ...state } = r;
    return picture(state);
  }
  /** @returns {object} Owner-only cancellation leaves the last simulated position intact. */
  cancel(controller, identity) {
    if (this.#busy) return this.#reject(identity, 'Movement busy');
    const r = this.#records.get(identity);
    if (!r || !this.#entities.exists(identity)) return this.#reject(identity, 'Unknown mover');
    if (controller !== r.controller) return this.#reject(identity, 'Wrong controller');
    if (!r.transit) return this.#reject(identity, 'Not in transit');
    this.#busy = true;
    try {
      const id = r.transit.id; r.transit = null;
      this.#event('cancelled', r, { id, reason: 'Controller cancelled' });
      return picture({ accepted: true });
    } finally { this.#busy = false; }
  }
  /**
   * Advance once at an explicit clock boundary (host hooks call this after clock.advance).
   * @returns {number} Movers advanced. Repeated tick at identical time spends no distance.
   * @throws {Error} Reentry/backwards time. All validation precedes any advancement.
   */
  tick() {
    if (this.#busy) throw new Error('Movement busy');
    const now = this.#now();
    if ([...this.#records.values()].some(r => now < r.updated)) throw new RangeError('Clock moved backwards');
    this.#busy = true;
    let moved = 0;
    try {
      // Stable insertion order and a single sample make replay deterministic.
      for (const [identity, r] of this.#records) {
        if (!this.#entities.exists(identity)) {
          this.#records.delete(identity);
          if (r.transit) this.#event('cancelled', r, { id: r.transit.id, reason: 'Entity retired' });
          continue;
        }
        let budget = r.transit ? r.transit.speed * ((now - r.updated) / 1000) : 0;
        r.updated = now;
        if (!r.transit || budget === 0) continue;
        moved++;
        const notices = [];
        // A single distance budget spans waypoints; unused distance is never banked.
        while (r.transit.waypoints.length) {
          const target = r.transit.waypoints[0];
          const dx = target.x - r.position.x, dy = target.y - r.position.y, dz = target.z - r.position.z;
          const distance = Math.hypot(dx, dy, dz);
          if (distance > budget) {
            const fraction = budget / distance;
            r.position = { x: r.position.x + dx * fraction, y: r.position.y + dy * fraction, z: r.position.z + dz * fraction };
            break;
          }
          r.position = r.transit.waypoints.shift(); budget -= distance;
          notices.push({ position: r.position, remaining: r.transit.waypoints.length });
        }
        const id = r.transit.id;
        const arrived = r.transit.waypoints.length === 0;
        if (arrived) r.transit = null;
        // Finish state first; listeners cannot interrupt or replace a route mid-tick.
        for (const n of notices) this.#event('waypointReached', r, { id, ...n });
        if (arrived) this.#event('arrived', r, { id });
      }
      return moved;
    } finally { this.#busy = false; }
  }
  /** @returns {object} Detached placement/transit, no wall-clock time or offline progress. */
  snapshot() {
    if (this.#busy) throw new Error('Movement snapshot requires an idle boundary');
    return copyData({ policy: this.#policy, records: [...this.#records.keys()]
      .map(id => this.lookup(id)).filter(Boolean) });
  }
  /**
   * @param {object} snapshot Exact saved movement data. @param {object} services
   * Fresh entities/events/clock. Rebase elapsed time to this clock, silently.
   * @returns {MovementSystem} New authority; a malformed save never alters live state.
   */
  static restore(snapshot, services) {
    const state = copyData(snapshot);
    if (!shape(state, ['policy', 'records']) || !Array.isArray(state.records)) throw new TypeError('Invalid movement snapshot');
    const result = new MovementSystem({ ...services, policy: state.policy });
    for (const r of state.records) {
      if (!shape(r, ['identity', 'controller', 'position', 'maxSpeed', 'transit', 'intentIds'])
        || !Array.isArray(r.intentIds) || !r.intentIds.every(key)
        || new Set(r.intentIds).size !== r.intentIds.length) throw new TypeError('Invalid movement record');
      // Preflight directly: do not call public enrollment and emit rejection events.
      if (!key(r.identity) || !result.#entities.exists(r.identity) || result.#records.has(r.identity)
        || !key(r.controller) || !point(r.position, state.policy) || !speed(r.maxSpeed, state.policy.maxSpeed)) throw new TypeError('Invalid movement identity/placement');
      if (r.transit !== null && (!shape(r.transit, ['id', 'waypoints', 'speed'])
        || !key(r.transit.id) || r.intentIds.at(-1) !== r.transit.id || !speed(r.transit.speed, r.maxSpeed)
        || !Array.isArray(r.transit.waypoints) || !r.transit.waypoints.length
        || r.transit.waypoints.length > state.policy.maxWaypoints
        || !r.transit.waypoints.every(p => point(p, state.policy)))) throw new TypeError('Invalid movement transit');
      result.#records.set(r.identity, { ...r, updated: result.#now() });
    }
    return result;
  }
}

/**
 * Opt-in SaveGame manifest adapter. Keeps DEFAULT_MANIFEST and all old saves exact.
 * @param {object} manifest Existing manifest containing entities. @param {MovementSystem} movement
 * @returns {object} New manifest; restore resolves FRESH population and injected clock.
 */
export function withMovement(manifest, movement) {
  if (!manifest?.entries?.some(e => e.key === 'entities')
    || manifest.entries.some(e => e.key === 'movement') || !(movement instanceof MovementSystem)) throw new TypeError('Movement manifest requires entities and unique movement');
  const restoreOrder = [...manifest.restoreOrder];
  restoreOrder.splice(restoreOrder.indexOf('entities') + 1, 0, 'movement');
  return { entries: [...manifest.entries, { key: 'movement', snapshot: () => movement.snapshot(),
    restore: (state, c) => MovementSystem.restore(state, { entities: c.restored.entities,
      events: c.events, clock: c.services.movement.clock }) }],
    saveOrder: [...manifest.saveOrder, 'movement'], restoreOrder };
}
