/**
 * Opt-in perception/execution companion to MindSystem, NOT a second mind.
 * Minds owns the sole behavior cursor; TargetingSystem owns volatile targets.
 * This adapter owns enrollment, deterministic intent serials and patrol indices
 * only. Positions, transit, vitals and cooldowns are ALWAYS live authority reads.
 * No clock, randomness, game content, renderer or autonomous loop lives here.
 * @module systems/behavior
 */
import { assertKey, copyData, freezeData } from '../core/data.js';

const picture = value => freezeData(copyData(value));
const distance = (a, b) => Math.hypot(...['x', 'y', 'z'].map(k => a[k] - b[k]));
const order = (a, b) => a < b ? -1 : a > b ? 1 : 0;
/** Closed authoring/save shapes catch typos and authority-state injection. */
function shape(value, keys) {
  if (!value || Object.getPrototypeOf(value) !== Object.prototype
    || Object.keys(value).length !== keys.length || keys.some(k => !Object.hasOwn(value, k))) throw new TypeError('Invalid behavior fields');
}
function amount(value) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Behavior amount must be finite and nonnegative');
}
function point(value) {
  shape(value, ['x', 'y', 'z']);
  if (!Object.values(value).every(Number.isFinite)) throw new TypeError('Behavior point must be finite');
}
/** Profiles are keyed by entity kind, just like minds; no per-entity graph overrides. */
function profiles(data) {
  const stored = copyData(data);
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) throw new TypeError('Behavior profiles required');
  for (const [key, p] of Object.entries(stored)) {
    assertKey(key); shape(p, ['radius', 'targetKinds', 'poolKey']); amount(p.radius); assertKey(p.poolKey);
    if (!Array.isArray(p.targetKinds) || new Set(p.targetKinds).size !== p.targetKinds.length) throw new TypeError('Unique target kinds required');
    p.targetKinds.forEach(assertKey);
  }
  return picture(stored);
}
/** Only the executor opts into this grammar; ordinary MindSystem intents stay opaque. */
function action(data) {
  switch (data?.type) {
    case 'wait': shape(data, ['type']); break;
    case 'move': shape(data, ['type', 'destination']); point(data.destination); break;
    case 'follow': shape(data, ['type', 'stopDistance']); amount(data.stopDistance); break;
    case 'retreat': shape(data, ['type', 'distance']); amount(data.distance); break;
    case 'attack': shape(data, ['type', 'attackKey']); assertKey(data.attackKey); break;
    case 'patrol':
      shape(data, ['type', 'waypoints']);
      if (!Array.isArray(data.waypoints) || !data.waypoints.length) throw new TypeError('Patrol waypoints required');
      data.waypoints.forEach(point); break;
    default: throw new TypeError('Unknown behavior action');
  }
  return data;
}

/** One trusted decision executor per world, sharing the existing mind and target authorities. */
export class BehaviorSystem {
  #s; #profiles; #records = new Map(); #busy = false;
  /**
   * @param {object} services {minds,targeting,entities,movement,combat,pools,events,profiles}.
   * Sight MUST already be game-declared; proximity is not a raycast or hostility test.
   * Every candidate of an eligible kind must have the profile's vital pool open.
   */
  constructor(services = {}) {
    const required = { minds: ['think', 'snapshot'], targeting: ['currentTarget', 'canSee', 'acquire', 'clear', 'sightLines'],
      entities: ['lookup'], movement: ['lookup', 'move', 'cancel'], combat: ['attack', 'lookup'], pools: ['read'], events: ['publish'] };
    for (const [key, methods] of Object.entries(required)) if (methods.some(m => typeof services[key]?.[m] !== 'function')) throw new TypeError('Behavior service required: ' + key);
    this.#profiles = profiles(services.profiles); this.#s = { ...services };
  }
  #idle() { if (this.#busy) throw new Error('Behavior busy'); }
  #emit(topic, data) { this.#s.events.publish('behavior.' + topic, picture(data)); }
  #profile(identity) {
    const entity = this.#s.entities.lookup(identity);
    const p = entity && Object.hasOwn(this.#profiles, entity.kind) && this.#profiles[entity.kind];
    if (!p) throw new Error('Behavior profile missing for live kind');
    return p;
  }
  /**
   * Explicit trusted enrollment. Controller must already own movement enrollment.
   * @param {string} identity Live entity. @param {object} options {controller}.
   * @returns {void} Duplicate or invalid enrollment throws without changing peers.
   */
  register(identity, options) {
    this.#idle(); assertKey(identity); shape(options, ['controller']); assertKey(options.controller);
    this.#profile(identity);
    if (this.#records.has(identity) || this.#s.movement.lookup(identity)?.controller !== options.controller) throw new Error('Behavior duplicate or wrong controller');
    this.#records.set(identity, { identity, controller: options.controller, sequence: 0, waypoint: 0 });
  }
  /** Explicitly release decisions and cancel the owned route/target; never retire population. */
  unregister(identity) {
    this.#idle(); const r = this.#records.get(identity);
    if (!r) throw new Error('Unknown behavior enrollment');
    this.#busy = true;
    try {
      if (this.#s.movement.lookup(identity)?.transit) this.#s.movement.cancel(r.controller, identity);
      if (this.#s.targeting.currentTarget(identity) !== null) this.#s.targeting.clear(identity);
      this.#records.delete(identity);
    } finally { this.#busy = false; }
  }
  /** Read the sole cursor authority, never cache a parallel current-behavior field. */
  #cursor(identity) { return this.#s.minds.snapshot().states.find(pair => pair[0] === identity)?.[1] ?? null; }
  /** Nearest eligible visible living candidate, with codepoint identity tie-breaks. */
  #target(identity, p, actor) {
    const candidates = [];
    for (const { observer, target } of this.#s.targeting.sightLines()) {
      const entity = this.#s.entities.lookup(target), placed = this.#s.movement.lookup(target);
      if (observer !== identity || target === identity || !entity || !placed || !p.targetKinds.includes(entity.kind)) continue;
      const d = distance(actor.position, placed.position);
      if (d <= p.radius && this.#s.pools.read(target, p.poolKey).current > 0) candidates.push({ identity: target, distance: d });
    }
    candidates.sort((a, b) => a.distance - b.distance || order(a.identity, b.identity));
    return candidates[0]?.identity ?? null;
  }
  /** Generate globally namespaced, saved serials; callers must reserve behavior: IDs. */
  #id(r) {
    if (!Number.isSafeInteger(r.sequence + 1)) throw new RangeError('Behavior serial exhausted');
    return 'behavior:' + r.identity + ':' + ++r.sequence;
  }
  /** Execute ONE selected verb through authorities. Rejections remain plain receipts. */
  #act(r, intent, actor, target) {
    const s = this.#s, identity = r.identity;
    if (intent.type === 'wait') return { accepted: true, reason: 'Waiting' };
    if (intent.type === 'attack') {
      if (target === null) return { accepted: false, reason: 'No eligible target' };
      if ((s.combat.lookup(identity)?.remaining ?? 0) > 0) return { accepted: false, reason: 'Cooldown active' };
      return s.combat.attack(r.controller, { identity, target, attackKey: intent.attackKey, id: this.#id(r) });
    }
    if (actor.transit) return { accepted: false, reason: 'Route in progress' };
    let destination;
    if (intent.type === 'move') destination = intent.destination;
    if (intent.type === 'patrol') destination = intent.waypoints[r.waypoint % intent.waypoints.length];
    if (intent.type === 'follow' || intent.type === 'retreat') {
      if (target === null) return { accepted: false, reason: 'No eligible target' };
      const other = s.movement.lookup(target).position, d = distance(actor.position, other);
      if (intent.type === 'follow') {
        if (d <= intent.stopDistance) return { accepted: true, reason: 'Within stop distance' };
        destination = Object.fromEntries(['x', 'y', 'z'].map(k => [k, other[k] + (actor.position[k] - other[k]) * intent.stopDistance / d]));
      } else {
        // Exact overlap has no geometric direction: deterministic +x, not random.
        destination = Object.fromEntries(['x', 'y', 'z'].map(k => [k, actor.position[k] + (d === 0 ? (k === 'x' ? 1 : 0) : (actor.position[k] - other[k]) / d) * intent.distance]));
      }
    }
    if (distance(actor.position, destination) === 0) {
      if (intent.type === 'patrol') r.waypoint = (r.waypoint + 1) % intent.waypoints.length;
      return { accepted: true, reason: 'Already at destination' };
    }
    const result = s.movement.move(r.controller, { identity, id: this.#id(r), destination });
    if (result.accepted && intent.type === 'patrol') r.waypoint = (r.waypoint + 1) % intent.waypoints.length;
    return result;
  }
  /**
   * One perception/think/action per enrollment in identity order. No cascading.
   * Facts: flags.hasTarget; stats.poolCurrent/poolMaximum/poolFraction and, only
   * with an eligible target, targetDistance. MindSystem discards these facts.
   * Tick is not a transaction: prior authority commits survive a later failure.
   * @returns {object[]} Detached decision receipts; call after movement/combat ticks.
   */
  tick() {
    this.#idle(); this.#busy = true;
    try {
      const results = [], s = this.#s;
      for (const identity of [...this.#records.keys()].sort(order)) {
        // No subscriptions to leak on restore. Retired enrollments disappear at tick.
        if (!s.entities.lookup(identity)) {
          if (s.targeting.currentTarget(identity) !== null) s.targeting.clear(identity);
          this.#records.delete(identity); continue;
        }
        const r = this.#records.get(identity), p = this.#profile(identity);
        let actor = s.movement.lookup(identity);
        if (!actor || actor.controller !== r.controller) throw new Error('Behavior movement enrollment changed');
        const vital = s.pools.read(identity, p.poolKey);
        const oldTarget = s.targeting.currentTarget(identity);
        const target = vital.current > 0 ? this.#target(identity, p, actor) : null;
        if (target !== oldTarget) {
          if (oldTarget !== null) { s.targeting.clear(identity); this.#emit('targetLost', { identity, target: oldTarget, reason: 'No longer selected by perception' }); }
          if (target !== null) { s.targeting.acquire(identity, target); this.#emit('targetAcquired', { identity, target, reason: 'Nearest eligible visible target within radius' }); }
        }
        // Dead actors stop their owned routes, but never mutate HP or mind cursors.
        if (vital.current <= 0) {
          if (actor.transit) s.movement.cancel(r.controller, identity);
          continue;
        }
        const facts = { flags: { hasTarget: target !== null }, stats: {
          poolCurrent: vital.current, poolMaximum: vital.max,
          poolFraction: vital.max > 0 ? vital.current / vital.max : 0 } };
        if (target !== null) facts.stats.targetDistance = distance(actor.position, s.movement.lookup(target).position);
        const previous = this.#cursor(identity), intent = action(s.minds.think(identity, facts));
        const state = this.#cursor(identity);
        if (previous !== state) {
          r.waypoint = 0;
          this.#emit(previous === null ? 'started' : 'changed', { identity, previous, state, reason: 'Authored mind transition' });
        }
        // Cancel only through the real controller API; do not edit saved transit.
        if ((previous !== state || (oldTarget !== null && oldTarget !== target) || intent.type === 'wait' || intent.type === 'attack') && actor.transit) {
          s.movement.cancel(r.controller, identity); actor = s.movement.lookup(identity);
        }
        const result = this.#act(r, intent, actor, target);
        const receipt = { identity, state, action: intent.type, ...result };
        this.#emit('decided', receipt); results.push(receipt);
      }
      return picture(results);
    } finally { this.#busy = false; }
  }
  /** Save between operations; no cursor, target, position, HP or cooldown copies. */
  snapshot() {
    this.#idle();
    return picture({ profiles: this.#profiles, records: [...this.#records.values()].filter(r => this.#s.entities.lookup(r.identity)).sort((a,b) => order(a.identity,b.identity)) });
  }
  /**
   * Silent fresh construction against restored minds/movement/pools/combat.
   * Targeting MUST be a fresh empty authority; the game re-declares sight before
   * the next tick, exactly like an uninterrupted run's next perception boundary.
   * @param {object} state Exact snapshot. @param {object} services Fresh peers.
   * @returns {BehaviorSystem} New executor; no events, thinking or intent replay.
   */
  static restore(state, services) {
    const data = copyData(state); shape(data, ['profiles', 'records']);
    if (!Array.isArray(data.records)) throw new TypeError('Behavior records required');
    const system = new BehaviorSystem({ ...services, profiles: data.profiles });
    if (services.targeting.sightLines().length || data.records.some(r => services.targeting.currentTarget(r.identity) !== null)) throw new Error('Restore requires fresh empty targeting');
    for (const r of data.records) {
      shape(r, ['identity', 'controller', 'sequence', 'waypoint']);
      if (![r.sequence, r.waypoint].every(n => Number.isSafeInteger(n) && n >= 0)) throw new TypeError('Invalid behavior progress');
      system.register(r.identity, { controller: r.controller });
      system.#records.set(r.identity, r);
    }
    return system;
  }
}

/**
 * Opt-in SaveGame companion. DEFAULT_MANIFEST and MindSystem's adapter stay exact.
 * @param {object} manifest Contains entities,minds,movement,pools,combat.
 * @param {BehaviorSystem} behavior Live executor.
 * @returns {object} New manifest; services.behavior(r) supplies fresh targeting.
 */
export function withBehavior(manifest, behavior) {
  const dependencies = ['entities', 'minds', 'movement', 'pools', 'combat'];
  if (!(behavior instanceof BehaviorSystem) || !dependencies.every(k => manifest?.entries?.some(e => e.key === k))
    || manifest.entries.some(e => e.key === 'behavior')) throw new TypeError('Behavior manifest requires unique behavior and all dependencies');
  return { entries: [...manifest.entries, { key: 'behavior', snapshot: () => behavior.snapshot(),
    restore: (state, c) => {
      const options = typeof c.services.behavior === 'function' ? c.services.behavior(c.restored) : c.services.behavior;
      return BehaviorSystem.restore(state, { ...options, ...Object.fromEntries(dependencies.map(k => [k, c.restored[k]])), events: c.events });
    } }], saveOrder: [...manifest.saveOrder, 'behavior'], restoreOrder: [...manifest.restoreOrder, 'behavior'] };
}
