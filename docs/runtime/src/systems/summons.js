/**
 * Temporary authored packages, not persons: characters are permanent identity-
 * bearing beings; summons are weather. Reuse stats/pools/conditions/abilities,
 * refuse name/race/class identity, growth and learning. A package's optional
 * name is catalog text, never a character name. Extra block fields are a future
 * seam, not permission to smuggle another character model into this ledger.
 *
 * Owner ruling: stateful but deliberately UNSAVED. No snapshot, restore or save
 * manifest entry. On load games discard the old roster and construct an empty
 * one alongside restored persons. The companion arc (a package earning
 * personhood) is the future seam where this ruling could change.
 *
 * Duration mirrors conditions: rounds move ONLY in advanceRounds; clock reads
 * hide elapsed entries without deleting them; settle removes elapsed entries.
 * Refresh resets from now, not extends. No peer is ticked automatically: games
 * advance a summon's conditions and abilities themselves in their heartbeat.
 * Death is the fight's judgment: even zero health never triggers removal here.
 *
 * Recall is a policy string or {policy, maxActive?}. Copies is the default,
 * deliberately unlike conditions' refresh: re-inflicting poison commonly
 * refreshes it; calling a wolf commonly births another. Both are overridable.
 * A copies cap refuses, never silently replaces an individually targeted animal.
 * Global caps gate BIRTHS only, per summoner; refresh/reject resolve without a
 * birth. Absent caps mean no rules at all. Expired hidden entries occupy no cap.
 *
 * Birth costs belong to game wiring: cast on the summoner, then call, just as
 * consumption exposes verbs rather than owning game actions. Any summoner key
 * is accepted, including an instance id: recursive ownership is game policy.
 * No cascading dismissal or special recursion machinery is implied.
 * @module systems/summons
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { SerialIdGenerator } from '../core/identity.js';
import { StatBlock } from './stats.js';
import { PoolSystem } from './pools.js';
import { ConditionSystem } from './conditions.js';
import { AbilitySystem, registerAbility } from './abilities.js';

/** Close the authored vocabulary; copyData has already rejected hostile JSON. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Summon object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown summon field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing summon field: ' + key);
}
/** Finite arithmetic is required even when an injected clock is malformed. */
function finite(value) {
  if (!Number.isFinite(value)) throw new RangeError('Finite summon number required');
  return value;
}
/** Round counts and caps never admit fractions or unsafe arithmetic. */
function count(value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Invalid summon count');
  return value;
}
/** Reasons remain descriptive text, never live object references. */
function reason(value) {
  if (value !== null && typeof value !== 'string') throw new TypeError('Summon reason must be text');
}
/** Normalize syntax only; the registry remains the sole authored authority. */
function policy(data) {
  return typeof data.recall === 'string' ? { policy: data.recall } : data.recall ?? { policy: 'copies' };
}
/** Validate everything local before registry insertion; cross-references wait for birth. */
function definition(data) {
  fields(data, ['key', 'name', 'description', 'duration', 'block', 'recall'], ['key', 'block']);
  assertKey(data.key);
  if (data.name !== undefined) assertKey(data.name);
  if (data.description !== undefined && typeof data.description !== 'string') throw new TypeError('Summon description must be text');
  if (data.duration !== undefined) {
    fields(data.duration, ['rounds', 'ms'], []);
    if (Object.keys(data.duration).length !== 1) throw new TypeError('Exactly one duration domain required');
    if (data.duration.rounds !== undefined) count(data.duration.rounds, 1);
    else if (finite(data.duration.ms) <= 0) throw new RangeError('Positive summon duration required');
  }
  const recall = policy(data);
  fields(recall, ['policy', 'maxActive'], ['policy']);
  if (!['copies', 'refresh', 'reject'].includes(recall.policy)) throw new TypeError('Invalid recall policy');
  if (recall.maxActive !== undefined) {
    if (recall.policy !== 'copies') throw new TypeError('maxActive requires copies');
    count(recall.maxActive, 1);
  }
  fields(data.block, ['stats', 'pools', 'abilities'], []);
  for (const kind of ['stats', 'pools']) if (data.block[kind] !== undefined) {
    const values = data.block[kind]; fields(values, Object.keys(values));
    for (const [key, value] of Object.entries(values)) {
      assertKey(key); finite(value);
      if (kind === 'pools' && value < 0) throw new RangeError('Nonnegative pool maximum required');
    }
  }
  if (data.block.abilities !== undefined) {
    if (!Array.isArray(data.block.abilities)) throw new TypeError('Ability keys required');
    data.block.abilities.forEach(assertKey);
    if (new Set(data.block.abilities).size !== data.block.abilities.length) throw new Error('Duplicate summon ability');
  }
  return data;
}
/**
 * Register an isolated package in its own DefinitionRegistry, atomically.
 * @param {object} registry Package registry. @param {object} data Authored package.
 * @returns {object} Frozen stored definition. @throws {Error} Invalid/duplicate data; no insertion.
 */
export function registerSummon(registry, data) {
  const stored = definition(copyData(data)); return registry.register(stored.key, stored);
}

/** Live rosters for independent summoner keys, with one authoritative id ledger. */
export class SummonSystem {
  #registry; #services; #ids; #cap; #entries = new Map(); #busy = false;
  /**
   * Bind package and global machinery registries; each birth gets fresh authorities.
   * @param {object} options registry, stats, pools, conditions, abilities, effects,
   * events, clock; optional ids, maxActiveTotal and targets (external combat blocks).
   * Registries are separate parameters even when a game shares one global registry.
   * @returns {SummonSystem} Empty unsaved roster. @throws {Error} Invalid services/cap.
   * Hand-editors: give independent systems distinct ids prefixes, as with items.
   */
  constructor({ registry, stats, pools, conditions, abilities, effects, events, clock,
    ids = new SerialIdGenerator('summon'), maxActiveTotal, targets = new Map() } = {}) {
    for (const service of [registry, stats, pools, conditions, abilities, effects]) if (typeof service?.get !== 'function') throw new TypeError('Summon registries required');
    if (typeof events?.publish !== 'function' || typeof clock?.now !== 'function' || !(ids instanceof SerialIdGenerator) || !(targets instanceof Map)) throw new TypeError('Summon services required');
    if (maxActiveTotal !== undefined) count(maxActiveTotal);
    this.#registry = registry; this.#ids = ids; this.#cap = maxActiveTotal;
    this.#services = { stats, pools, conditions, abilities, effects, events, clock, targets: new Map(targets) };
  }
  /** Guard publication too: observers may read, never reenter roster mutation. */
  #idle() { if (this.#busy) throw new Error('Summon operation already in progress'); }
  /** Validate generic registry writes on every call, not just wrapper registration. */
  #definition(key) {
    assertKey(key); const data = definition(copyData(this.#registry.get(key)));
    if (data.key !== key) throw new Error('Summon definition key mismatch');
    return data;
  }
  /** Sample injected time only; pure reads do not update any anchor. */
  #now() { return finite(this.#services.clock.now()); }
  /** Hidden elapsed entries remain addressable by explicit remove until swept. */
  #live(entry, now) { return entry.end === null || entry.end > now; }
  /** Detached data detail, deliberately separate from live authority handles. */
  #view(entry, now) {
    return freezeData({ id: entry.id, summonerKey: entry.summonerKey, summonKey: entry.summonKey,
      remaining: entry.rounds !== null ? { rounds: entry.rounds } : entry.end !== null ? { ms: Math.max(0, finite(entry.end - now)) } : null,
      reason: entry.reason });
  }
  /** Reset the entire duration, never identity, currents, conditions or cooldowns. */
  #duration(data, now) {
    return { rounds: data.duration?.rounds ?? null,
      end: data.duration?.ms === undefined ? null : finite(now + data.duration.ms), started: now };
  }
  /** One door for dismissal, caller-declared death and both expiry domains. */
  #remove(next, id, why, expired, notices, now) {
    const entry = next.get(id); if (!entry) return null;
    next.delete(id); const receipt = freezeData({ ...this.#view(entry, now), reason: why });
    notices.push([expired ? 'summon.expired' : 'summon.removed', receipt]); return receipt;
  }
  /** Install the whole ledger before notifications; no partially swept roster escapes. */
  #commit(next, notices) {
    this.#busy = true;
    try {
      this.#entries = next;
      for (const [topic, payload] of notices) this.#services.events.publish(topic, payload);
    } finally { this.#busy = false; }
  }
  /**
   * Stage fresh authorities with silent construction, not a second live state.
   * Pool maxima map through global pool definitions to StatBlock bases. Conflicts
   * fail rather than invent precedence between two authored maxima. Clamping must
   * not silently change an authored maximum. Additional stat formulas are a seam.
   */
  #birth(id, data) {
    const s = this.#services; let live = false;
    const events = { publish: (topic, payload) => live ? s.events.publish(topic, payload) : [] };
    const bases = new Map(Object.entries(data.block.stats ?? {}));
    for (const [key, value] of Object.entries(data.block.pools ?? {})) {
      const pool = s.pools.get(key); assertKey(pool.stat);
      if (bases.has(pool.stat) && bases.get(pool.stat) !== value) throw new Error('Conflicting summon pool maximum: ' + key);
      bases.set(pool.stat, value);
    }
    // Prefixes contain no colons; encode the instance id for independent peers.
    const prefix = id.replaceAll(':', '-');
    const stats = new StatBlock({ registry: s.stats, events, ids: new SerialIdGenerator(prefix + '-stat'), keys: [...bases.keys()] });
    for (const [key, value] of bases) stats.setBase(key, value);
    const targets = new Map(s.targets);
    if (targets.has(id)) throw new Error('Summon target identity collision');
    targets.set(id, stats);
    const pools = new PoolSystem({ registry: s.pools, targets: new Map([[id, stats]]), clock: s.clock, events });
    for (const [key, value] of Object.entries(data.block.pools ?? {})) {
      if (stats.get(s.pools.get(key).stat) !== value) throw new Error('Summon maximum clamped: ' + key);
      pools.open(id, key);
    }
    const conditions = new ConditionSystem({ registry: s.conditions, poolRegistry: s.pools, clock: s.clock, events, self: id, stats, pools });
    const allowed = new Set(data.block.abilities ?? []);
    // Reuse the public validator without copying global ability definitions into
    // another authority. The disposable sink validates JSON before any birth.
    for (const key of allowed) {
      const ability = s.abilities.get(key);
      if (ability.key !== key) throw new Error('Summon ability key mismatch');
      registerAbility({ register: () => null }, ability);
    }
    const abilities = new AbilitySystem({ effects: s.effects, abilities: { get: key => {
      if (!allowed.has(key)) throw new Error('Ability not in summon package: ' + key);
      return s.abilities.get(key);
    } }, targets, self: id, clock: s.clock, events, ids: new SerialIdGenerator(prefix + '-effect'), pools });
    // Handles are shallow-frozen capabilities, NOT serializable views. Do not
    // deep-freeze class instances: their private state must remain operational.
    const handle = Object.freeze({ id, stats, pools, conditions, abilities });
    return { handle, activate: () => { live = true; } };
  }
  /**
   * Call a package, or refresh its existing instance without paying birth costs.
   * @param {string} summonerKey Any owner key. @param {string} summonKey Package.
   * @param {string|null} why Attribution. @returns {object} Frozen detail plus refreshed flag.
   * @throws {Error} Unknown data/ability, cap, reject or invalid time; no mutation/events/ID allocation.
   */
  call(summonerKey, summonKey, why = null) {
    this.#idle(); assertKey(summonerKey); reason(why);
    const data = this.#definition(summonKey); const now = this.#now(); const recall = policy(data);
    const active = [...this.#entries.values()].filter(e => e.summonerKey === summonerKey && this.#live(e, now));
    const same = active.filter(e => e.summonKey === summonKey); const old = same.at(-1);
    const refresh = old && recall.policy === 'refresh';
    // The global wall is consulted only for births. Reject still reports reject,
    // not capacity, and refresh always works even while the roster is full.
    if (old && recall.policy === 'reject') throw new Error('Summon recall rejected: ' + summonKey);
    if (!refresh && this.#cap !== undefined && active.length >= this.#cap) throw new Error('Summon global cap reached');
    if (!refresh && recall.maxActive !== undefined && same.length >= recall.maxActive) throw new Error('Summon copies cap reached');
    const duration = this.#duration(data, now);
    const token = this.#ids.snapshot(); const candidate = new SerialIdGenerator(token.prefix, token.nextSerial);
    const id = refresh ? old.id : candidate.next();
    const birth = refresh ? null : this.#birth(id, data);
    const entry = { id, summonerKey, summonKey, ...duration, reason: why, handle: refresh ? old.handle : birth.handle };
    const next = new Map(this.#entries); const notices = [];
    // Successful calls settle hidden elapsed animals for this owner only. Failed
    // calls do not sweep: atomic preflight includes expired-but-unsettled entries.
    for (const e of next.values()) if (e.summonerKey === summonerKey && !this.#live(e, now)) this.#remove(next, e.id, 'expired', true, notices, now);
    next.set(id, entry); const receipt = freezeData({ ...this.#view(entry, now), refreshed: Boolean(refresh) });
    if (birth) { this.#ids.next(); birth.activate(); }
    notices.push(['summon.called', receipt]); this.#commit(next, notices); return receipt;
  }
  /**
   * Read an owner's active roster in birth order, without settlement or peer reads.
   * @param {string} summonerKey Owner key. @returns {object[]} Deeply frozen details.
   * @throws {Error} Invalid key/time.
   */
  roster(summonerKey) {
    assertKey(summonerKey); const now = this.#now();
    return freezeData([...this.#entries.values()].filter(e => e.summonerKey === summonerKey && this.#live(e, now)).map(e => this.#view(e, now)));
  }
  /**
   * Read one active instance, never its mutable peers.
   * @param {string} id Instance id. @returns {object|null} Frozen detail or absent.
   * @throws {Error} Invalid id/time.
   */
  detail(id) { assertKey(id); const e = this.#entries.get(id); const now = this.#now(); return e && this.#live(e, now) ? this.#view(e, now) : null; }
  /**
   * Obtain live capabilities {id,stats,pools,conditions,abilities}; stale held
   * handles remain usable after removal, but are no longer roster membership.
   * @param {string} id Instance id. @returns {object|null} Shallow-frozen handle.
   * @throws {Error} Invalid id/time. Games must check membership before acting.
   */
  handle(id) { return this.detail(id) ? this.#entries.get(id).handle : null; }
  /**
   * Count all active animals for one owner, optionally one package only.
   * @param {string} summonerKey Owner. @param {string|null} summonKey Optional filter.
   * @returns {number} Count without writes. @throws {Error} Invalid keys/time.
   */
  count(summonerKey, summonKey = null) {
    if (summonKey !== null) assertKey(summonKey);
    return this.roster(summonerKey).filter(e => summonKey === null || e.summonKey === summonKey).length;
  }
  /**
   * Dismiss or declare death explicitly; no health watcher exists.
   * @param {string} id Exact instance. @param {string|null} why e.g. 'dismissed' or 'death'.
   * @returns {object|null} Frozen removal receipt. @throws {Error} Invalid input/reentry/time.
   */
  remove(id, why = null) {
    this.#idle(); assertKey(id); reason(why); const next = new Map(this.#entries); const notices = [];
    const receipt = this.#remove(next, id, why, false, notices, this.#now()); this.#commit(next, notices); return receipt;
  }
  /**
   * Advance ONLY round-domain lifetimes; never tick conditions or sweep clocks.
   * @param {number} n Nonnegative safe rounds. @returns {object[]} Frozen expired receipts.
   * @throws {Error} Invalid count/time/reentry; no partial mutation.
   */
  advanceRounds(n) {
    this.#idle(); count(n); const now = this.#now(); const next = new Map(); const notices = [];
    for (const [id, entry] of this.#entries) next.set(id, { ...entry, rounds: entry.rounds === null ? null : Math.max(0, entry.rounds - n) });
    for (const e of next.values()) if (e.rounds === 0) this.#remove(next, e.id, 'expired', true, notices, now);
    this.#commit(next, notices); return freezeData(notices.map(([, payload]) => payload));
  }
  /**
   * Sweep elapsed clock animals only; equality expires, indefinite never does.
   * @returns {object[]} Frozen expiry receipts. @throws {Error} Invalid/backward time/reentry.
   */
  settle() {
    this.#idle(); const now = this.#now(); const next = new Map(this.#entries); const notices = [];
    for (const e of next.values()) {
      if (now < e.started) throw new RangeError('Summon clock moved backward');
      if (!this.#live(e, now)) this.#remove(next, e.id, 'expired', true, notices, now);
    }
    this.#commit(next, notices); return freezeData(notices.map(([, payload]) => payload));
  }
}
