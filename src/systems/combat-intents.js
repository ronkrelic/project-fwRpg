/**
 * Generic deterministic attack intents, independent of the legacy d20 resolver.
 * This authority owns only cooldowns and accepted attack history. Movement owns
 * placement AND controller enrollment; PoolSystem owns currents; StatBlock owns
 * maxima. No HP shadow, random service, renderer, canon lookup or ambient time.
 * @module systems/combat-intents
 */
import { copyData, freezeData } from '../core/data.js';

/** Bootstrap data only: makers replace the entire keyed attacks catalog. Units
 * are movement world units, pool units and clock milliseconds respectively. */
export const ATTACK_DEFAULTS = freezeData({ damage: 1, range: 1, cooldown: 1000 });
const key = value => typeof value === 'string' && value.length > 0;
const picture = value => freezeData(copyData(value));
/** Closed plain shapes reject misspellings and attempts to inject authority data. */
function shape(value, keys) {
  return value && Object.getPrototypeOf(value) === Object.prototype
    && Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}
const amount = value => Number.isFinite(value) && value >= 0 && value <= 1e12;
const duration = value => Number.isSafeInteger(value) && value >= 0;
const point = value => shape(value, ['x', 'y', 'z'])
  && ['x', 'y', 'z'].every(k => Number.isFinite(value[k]) && Math.abs(value[k]) <= 1e12);
/** Validate already-copied data; never evaluate caller getters at a boundary. */
function catalog(input) {
  const data = copyData(input);
  if (!data || Object.getPrototypeOf(data) !== Object.prototype || !Object.keys(data).length) throw new TypeError('Attack catalog required');
  const entries = [];
  for (const [id, supplied] of Object.entries(data)) {
    if (!key(id) || !supplied || Object.getPrototypeOf(supplied) !== Object.prototype
      || Object.keys(supplied).some(k => !Object.hasOwn(ATTACK_DEFAULTS, k))) throw new TypeError('Invalid attack definition');
    const def = { ...ATTACK_DEFAULTS, ...supplied };
    if (!amount(def.damage) || !amount(def.range) || !duration(def.cooldown)) throw new TypeError('Invalid attack values');
    entries.push([id, picture(def)]);
  }
  return new Map(entries);
}

/** One opt-in combat authority per world. Definitions are immutable plain data. */
export class CombatIntentSystem {
  #entities; #movement; #pools; #clock; #events; #attacks; #healthPool;
  #records = new Map(); #busy = false; #observed = 0;
  /**
   * @param {object} options {entities,movement,pools,clock,events,attacks?,healthPool?}.
   * The healthPool key is authored, never inferred from a game or canon shelf.
   * @throws {TypeError} Invalid services or data. Existing pools must be opened by
   * composition; combat never enrolls identities, stats or resources implicitly.
   */
  constructor({ entities, movement, pools, clock, events,
    attacks = { default: ATTACK_DEFAULTS }, healthPool = 'health' } = {}) {
    if (typeof entities?.exists !== 'function' || typeof movement?.lookup !== 'function'
      || typeof pools?.read !== 'function' || typeof pools?.damage !== 'function'
      || typeof clock?.now !== 'function' || typeof events?.publish !== 'function'
      || !key(healthPool)) throw new TypeError('Combat intent services required');
    this.#attacks = catalog(attacks); this.#healthPool = healthPool;
    this.#entities = entities; this.#movement = movement; this.#pools = pools;
    this.#clock = clock; this.#events = events; this.#now(); Object.freeze(this);
  }
  /** Monotonic safe clock arithmetic; offline time is never inferred. */
  #now() {
    const now = this.#clock.now();
    if (!duration(now) || now < this.#observed) throw new RangeError('Invalid or backwards combat clock');
    this.#observed = now; return now;
  }
  #emit(topic, data) { this.#events.publish('combat.' + topic, picture(data)); }
  /** Rejection notifications cannot recursively reject from their own listener. */
  #reject(intent, reason) {
    const result = picture({ accepted: false, reason });
    if (!this.#busy) {
      this.#busy = true;
      try { this.#emit('rejected', { attacker: key(intent?.identity) ? intent.identity : null,
        target: key(intent?.target) ? intent.target : null, id: key(intent?.id) ? intent.id : null, reason }); }
      finally { this.#busy = false; }
    }
    return result;
  }
  /**
   * @param {string} controller Authenticated by the host, NEVER trusted from wire data.
   * @param {object} input Exact {identity,target,id,attackKey}. Positions, damage,
   * HP and cooldowns cannot be supplied by a controller. Unique IDs are retained
   * per attacker for replay protection, including after save/restore.
   * @returns {object} Frozen accepted strike, or {accepted:false,reason} on failure.
   * No hit dice: an in-range valid intent always lands, including zero damage.
   */
  attack(controller, input) {
    let intent;
    try { intent = copyData(input); } catch { return this.#reject(null, 'Invalid attack intent'); }
    if (this.#busy) return this.#reject(intent, 'Combat busy');
    if (!shape(intent, ['identity', 'target', 'id', 'attackKey'])
      || !Object.values(intent).every(key)) return this.#reject(intent, 'Invalid attack intent');
    // Hold the lock across pool reads too: lazy maximum clamps may notify listeners.
    this.#busy = true;
    let failure = null, result;
    try {
      const now = this.#now();
      const def = this.#attacks.get(intent.attackKey);
      const actor = this.#movement.lookup(intent.identity), target = this.#movement.lookup(intent.target);
      const record = this.#records.get(intent.identity);
      if (!def) failure = 'Unknown attack';
      else if (!this.#entities.exists(intent.identity) || !actor) failure = 'Unknown attacker or position';
      else if (!key(controller) || actor.controller !== controller) failure = 'Wrong controller';
      else if (!this.#entities.exists(intent.target)) failure = 'Unknown target';
      else if (!target || !point(actor.position) || !point(target.position)) failure = 'Missing or invalid position';
      else if (record?.intentIds.includes(intent.id)) failure = 'Duplicate attack intent';
      else if (record?.readyAt !== null && record?.readyAt > now) failure = 'Cooldown active';
      else if (!Number.isSafeInteger(now + def.cooldown)) failure = 'Cooldown time overflow';
      else if (Math.hypot(...['x', 'y', 'z'].map(k => actor.position[k] - target.position[k])) > def.range) failure = 'Out of range';
      if (!failure) {
        const actorHP = this.#pools.read(intent.identity, this.#healthPool);
        const before = this.#pools.read(intent.target, this.#healthPool);
        if (actorHP.current <= 0) failure = 'Attacker defeated';
        else if (before.current <= 0) failure = 'Target defeated';
        else {
          // Only PoolSystem applies damage. Its changed/depleted events commit
          // first; combat observes the returned transition, never writes HP.
          const strike = { attacker: intent.identity, target: intent.target, id: intent.id,
            attackKey: intent.attackKey, poolKey: this.#healthPool, amount: def.damage,
            attackerPosition: actor.position, targetPosition: target.position };
          const source = 'combat.intent:' + JSON.stringify({ attacker: intent.identity, id: intent.id, attackKey: intent.attackKey });
          const after = this.#pools.damage(intent.target, this.#healthPool, def.damage, source);
          const landed = picture({ ...strike, applied: before.current - after.current });
          const next = record ?? { identity: intent.identity, intentIds: [], lastAttack: null, readyAt: null };
          next.intentIds.push(intent.id); next.lastAttack = landed;
          next.readyAt = def.cooldown ? now + def.cooldown : null;
          this.#records.set(intent.identity, next);
          // Observers see complete committed HP, cooldown and history together.
          this.#emit('accepted', landed); this.#emit('landed', landed);
          this.#emit('damageDealt', landed);
          if (def.cooldown) this.#emit('cooldownStarted', { ...landed, remaining: def.cooldown });
          if (after.current === 0) this.#emit('defeated', landed);
          result = picture({ accepted: true, ...landed });
        }
      }
    } catch (error) { failure = 'Combat service failure: ' + error.message; }
    finally { this.#busy = false; }
    return failure ? this.#reject(intent, failure) : result;
  }
  /**
   * Expire cooldown notifications on explicit simulation ticks (not timers).
   * @returns {number} Count made ready; no duplicate notifications at one time.
   * Attack also permits an elapsed cooldown without requiring a tick first.
   */
  tick() {
    if (this.#busy) throw new Error('Combat busy');
    const now = this.#now(); this.#busy = true; let count = 0;
    try {
      for (const record of this.#records.values()) if (record.readyAt !== null && record.readyAt <= now) {
        record.readyAt = null; count++;
        this.#emit('cooldownReady', { ...record.lastAttack, remaining: 0 });
      }
      return count;
    } finally { this.#busy = false; }
  }
  /** Detached combat-only state. No health or placement is persisted here. */
  lookup(identity) {
    const record = this.#records.get(identity);
    if (!record) return null;
    const now = this.#now(); const { readyAt, ...data } = record;
    return picture({ ...data, remaining: readyAt === null ? null : Math.max(0, readyAt - now) });
  }
  /** Save between operations; remaining milliseconds rebase to the load clock. */
  snapshot() {
    if (this.#busy) throw new Error('Combat busy');
    return picture({ attacks: Object.fromEntries(this.#attacks), healthPool: this.#healthPool,
      records: [...this.#records.keys()].map(id => this.lookup(id)) });
  }
  /**
   * @param {object} snapshot Plain combat-only state. @param {object} services
   * Fresh population, movement and pools, plus events/clock. Silent construction
   * preflights all records and never edits any of the injected authorities.
   * @returns {CombatIntentSystem} Fresh combat authority; no offline catch-up.
   */
  static restore(snapshot, services) {
    const state = copyData(snapshot);
    if (!shape(state, ['attacks', 'healthPool', 'records']) || !Array.isArray(state.records)) throw new TypeError('Invalid combat snapshot');
    const system = new CombatIntentSystem({ ...services, attacks: state.attacks, healthPool: state.healthPool });
    const now = system.#now();
    for (const r of state.records) {
      const hit = r?.lastAttack;
      if (!shape(r, ['identity', 'intentIds', 'lastAttack', 'remaining']) || !key(r.identity)
        || !system.#entities.exists(r.identity) || !system.#movement.lookup(r.identity)
        || system.#records.has(r.identity) || !Array.isArray(r.intentIds) || !r.intentIds.length
        || !r.intentIds.every(key) || new Set(r.intentIds).size !== r.intentIds.length
        || (r.remaining !== null && (!duration(r.remaining) || !Number.isSafeInteger(now + r.remaining)))
        || !shape(hit, ['attacker', 'target', 'id', 'attackKey', 'poolKey', 'amount', 'attackerPosition', 'targetPosition', 'applied'])
        || hit.attacker !== r.identity || !key(hit.target) || hit.id !== r.intentIds.at(-1)
        || !system.#attacks.has(hit.attackKey) || hit.poolKey !== state.healthPool
        || hit.amount !== system.#attacks.get(hit.attackKey).damage
        || !amount(hit.applied) || hit.applied > hit.amount
        || !point(hit.attackerPosition) || !point(hit.targetPosition)
        || (r.remaining !== null && r.remaining > system.#attacks.get(hit.attackKey).cooldown)) throw new TypeError('Invalid combat record');
      system.#records.set(r.identity, { identity: r.identity, intentIds: r.intentIds,
        lastAttack: hit, readyAt: r.remaining === null ? null : now + r.remaining });
    }
    return system;
  }
}

/**
 * Opt-in SaveGame adapter: existing manifests/saves stay unchanged. Caller owns
 * the ordinary pools/stats adapters; this helper never installs another vitals.
 * @param {object} manifest Must already compose entities, movement and pools.
 * @param {CombatIntentSystem} combat Active combat authority.
 * @returns {object} New manifest. Restore uses services.combat.clock and FRESH
 * restored authorities. Preserve encounters-last when that optional key exists.
 */
export function withCombat(manifest, combat) {
  const keys = manifest?.entries?.map(e => e.key) ?? [];
  if (!(combat instanceof CombatIntentSystem) || keys.includes('combat')
    || !['entities', 'movement', 'pools'].every(k => keys.includes(k))) throw new TypeError('Combat manifest requires entities, movement, pools and unique combat');
  const restoreOrder = [...manifest.restoreOrder];
  const index = restoreOrder.includes('encounters') ? restoreOrder.indexOf('encounters') : restoreOrder.length;
  if (['entities', 'movement', 'pools'].some(k => restoreOrder.indexOf(k) >= index)) throw new TypeError('Combat restore dependency order');
  restoreOrder.splice(index, 0, 'combat');
  return { entries: [...manifest.entries, { key: 'combat', snapshot: () => combat.snapshot(),
    restore: (state, c) => CombatIntentSystem.restore(state, { entities: c.restored.entities,
      movement: c.restored.movement, pools: c.restored.pools, events: c.events, clock: c.services.combat.clock }) }],
    saveOrder: [...manifest.saveOrder, 'combat'], restoreOrder };
}
