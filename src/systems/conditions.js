/**
 * One character's lingering afflictions and blessings, never encounter-owned.
 * Stats owns recipes; pools owns currents; this ledger owns lifetimes/stacks only.
 * Reserve condition:<key> IDs AND source tags on the linked character StatBlock.
 * Stacks are copies: every numeric effect multiplies by stacks; prevention is a
 * boolean union, so three copies of 'act' still answer true, not three actions.
 *
 * Time never advances itself. Reads are PURE, including at clock expiry: they
 * hide elapsed entries but do not uninstall recipes or settle damage. Call settle
 * before consulting stats directly. Round entries move ONLY in advanceRounds.
 * Indefinite entries participate in BOTH explicit tick domains; games choosing
 * only one cadence should call only that cadence for their indefinite effects.
 *
 * Refresh resets the whole authored duration FROM NOW (not extends), preserves
 * stacks, and resets the settlement anchor, discarding unsettled clock time.
 * Stack adds one copy up to maxStacks and refreshes even at cap; reject throws
 * without mutation. Settle before reapplication if pending doses must be paid.
 *
 * Round ticks are ordered round-first, then ledger insertion order, then authored
 * pool-effect order. The final round ticks BEFORE expiry. All expiries uninstall
 * together at the END of one advance; ticks use pre-advance stat maxima. This
 * deliberately avoids intermediate modifier removal changing later tick maxima.
 * Clock settlement uses whole tickMs intervals (constructor cadence, default
 * 1000ms), capped at each deadline; partial intervals carry, including across
 * saves. No final fractional dose. Nothing regenerates pools implicitly.
 *
 * Each mutation preflights ALL stat arithmetic and pool edits before installing
 * its candidate ledger. Disposable pool validation uses poolRegistry (defaults
 * to registry); it is not another current authority. Pool notifications retain
 * their normal per-edit order; observers see the complete committed condition
 * ledger. Observers may read but must NOT mutate linked authorities during a
 * transaction. Reentry/saving during publication fails, matching character.
 *
 * Cure potion policy: game code consumes its item and calls remove(key, reason).
 * Fight-end clearing policy: game code calls remove; no encounter integration.
 * Resistance, movement, fear/AI, triggers and condition interactions are seams
 * for future game policy, NOT extra effect kinds here. Prevention is queried,
 * never enforced: the fight runner decides whether an action may proceed.
 * @module systems/conditions
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { StatBlock } from './stats.js';
import { PoolSystem } from './pools.js';

/** Closed records catch authored typos before any state or definition is stored. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Condition object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown condition field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing condition field: ' + key);
}
/** Finite arithmetic is checked before constructing any transaction. */
function finite(value) {
  if (!Number.isFinite(value)) throw new RangeError('Finite condition number required');
  return value;
}
/** Rounds/counts are safe integers; milliseconds may be fractional. */
function count(value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Invalid condition count');
  return value;
}
/** A reason is descriptive text, not an arbitrary object with shared references. */
function reason(value) {
  if (value !== null && typeof value !== 'string') throw new TypeError('Condition reason must be text');
  return value;
}
/** Validate only the three settled effect kinds; references resolve on application. */
function definition(data) {
  fields(data, ['key', 'name', 'description', 'duration', 'effects', 'stacking', 'maxStacks'], ['key', 'name', 'effects']);
  assertKey(data.key); assertKey(data.name);
  if (data.description !== undefined && typeof data.description !== 'string') throw new TypeError('Condition description must be text');
  if (data.duration !== undefined) {
    fields(data.duration, ['rounds', 'ms'], []);
    if (Object.keys(data.duration).length !== 1) throw new TypeError('Exactly one duration domain required');
    if (data.duration.rounds !== undefined) count(data.duration.rounds, 1);
    else if (finite(data.duration.ms) <= 0) throw new RangeError('Positive condition duration required');
  }
  if (!['refresh', 'reject', 'stack'].includes(data.stacking ?? 'refresh')) throw new TypeError('Invalid condition stacking');
  if (data.stacking === 'stack') count(data.maxStacks, 1);
  else if (data.maxStacks !== undefined) throw new TypeError('maxStacks requires stack policy');
  fields(data.effects, ['statModifiers', 'poolPerTick', 'prevents'], []);
  for (const kind of Object.keys(data.effects)) {
    if (!Array.isArray(data.effects[kind])) throw new TypeError('Condition effect array required');
    for (const effect of data.effects[kind]) {
      if (kind === 'prevents') { assertKey(effect); continue; }
      const key = kind === 'statModifiers' ? 'stat' : 'pool';
      const number = kind === 'statModifiers' ? 'value' : 'amount';
      fields(effect, [key, number]); assertKey(effect[key]); finite(effect[number]);
    }
  }
  return data;
}
/**
 * Register one isolated authored package; anything may inflict it, without gates.
 * @param {object} registry DefinitionRegistry. @param {object} data Condition data.
 * @returns {object} Frozen stored definition. @throws {Error} Invalid data/duplicate key; no insertion.
 */
export function registerCondition(registry, data) {
  const stored = definition(copyData(data)); return registry.register(stored.key, stored);
}

/** Independent ledger for one character, optionally bound after inert restore. */
export class ConditionSystem {
  #registry; #poolRegistry; #clock; #events; #tickMs; #self; #stats; #pools;
  #entries = new Map(); #busy = false;
  /**
   * Bind authored data, injected time and optional current authorities.
   * @param {object} options registry, events, clock, self, tickMs=1000; optional stats/pools/poolRegistry.
   * @returns {ConditionSystem} Empty ledger. @throws {Error} Invalid services/cadence.
   */
  constructor({ registry, events, clock, self, tickMs = 1000, stats, pools, poolRegistry = registry } = {}) {
    if (typeof registry?.get !== 'function' || typeof poolRegistry?.get !== 'function' || typeof events?.publish !== 'function' || typeof clock?.now !== 'function') throw new TypeError('Condition services required');
    assertKey(self); if (finite(tickMs) <= 0) throw new RangeError('Positive tickMs required');
    if (stats !== undefined && !(stats instanceof StatBlock)) throw new TypeError('StatBlock required');
    if (pools !== undefined && !(pools instanceof PoolSystem)) throw new TypeError('PoolSystem required');
    this.#registry = registry; this.#poolRegistry = poolRegistry; this.#clock = clock; this.#events = events;
    this.#self = self; this.#tickMs = tickMs; this.#stats = stats; this.#pools = pools;
  }
  /** Validate even generic registry writes at every use, like character packages. */
  #definition(key) {
    assertKey(key); const data = definition(copyData(this.#registry.get(key)));
    if (data.key !== key) throw new Error('Condition definition key mismatch');
    return data;
  }
  /** Never sample ambient time or permit nonfinite injected epochs. */
  #now() { return finite(this.#clock.now()); }
  /** Busy guards cover notifications too, so no nested mutation sees half a plan. */
  #idle() { if (this.#busy) throw new Error('Condition operation already in progress'); }
  /** Derive a domain tag from authored data; it is not another saved policy. */
  #domain(data) { return data.duration === undefined ? 'indefinite' : data.duration.rounds === undefined ? 'clock' : 'rounds'; }
  /** Remaining is null for indefinite, a domain-tagged record otherwise. */
  #remaining(entry, now) {
    if (entry.domain === 'indefinite') return null;
    return entry.domain === 'rounds' ? { rounds: entry.rounds } : { ms: Math.max(0, finite(entry.end - now)) };
  }
  /** Expired clock entries stay in the ledger until explicit removal/settlement. */
  #live(entry, now) { return entry.domain !== 'clock' || entry.end > now; }
  /** Detached, frozen public detail; no internal timestamp or mutable entry escapes. */
  #view(entry, now) {
    return freezeData({ key: entry.key, stacks: entry.stacks, remaining: this.#remaining(entry, now), reason: entry.reason });
  }
  /** One flat recipe per condition; stacks are copies, including duplicate stat rows. */
  #recipe(entry) {
    const effects = (this.#definition(entry.key).effects.statModifiers ?? []).map(m => ({ key: m.stat, type: 'flat', value: finite(m.value * entry.stacks) }));
    return effects.length ? { id: 'condition:' + entry.key, source: 'condition:' + entry.key, effects } : null;
  }
  /**
   * Bind fresh authorities AFTER stats/pools restore, checking recipes without replay.
   * @param {object} services {stats,pools}; pools may be omitted for stat-only games.
   * @returns {void} No events/writes to peers. @throws {Error} Busy, bad services or inconsistent saved recipes.
   */
  bind({ stats, pools } = {}) {
    this.#idle();
    if (!(stats instanceof StatBlock) || (pools !== undefined && !(pools instanceof PoolSystem))) throw new TypeError('Condition authorities required');
    const expected = [...this.#entries.values()].map(e => this.#recipe(e)).filter(Boolean);
    const actual = stats.snapshot().modifiers.filter(m => m.id.startsWith('condition:') || m.source.startsWith('condition:'));
    const canonical = m => JSON.stringify([m.id, m.source, m.effects.map(e => [e.key, e.type, e.value])]);
    if (expected.length !== actual.length || expected.some(m => !actual.some(a => canonical(a) === canonical(m)))) throw new Error('Conflicting condition modifiers');
    this.#stats = stats; this.#pools = pools;
  }
  /**
   * Read all currently active conditions in application order, without settling.
   * @returns {object[]} Deeply frozen views. @throws {Error} Invalid injected time.
   */
  active() { const now = this.#now(); return freezeData([...this.#entries.values()].filter(e => this.#live(e, now)).map(e => this.#view(e, now))); }
  /**
   * Read one registered condition, null when absent/elapsed; never mutates peers.
   * @param {string} key Registered key. @returns {object|null} Frozen detail.
   * @throws {Error} Unknown/malformed definition or clock.
   */
  detail(key) { this.#definition(key); const e = this.#entries.get(key); const now = this.#now(); return e && this.#live(e, now) ? this.#view(e, now) : null; }
  /**
   * Test current presence without curing elapsed entries.
   * @param {string} key Registered key. @returns {boolean} Active now. @throws {Error} Invalid key/time.
   */
  has(key) { return this.detail(key) !== null; }
  /**
   * Read remaining duration; null means indefinite OR absent (use has to distinguish).
   * @param {string} key Registered key. @returns {object|null} Frozen domain duration. @throws {Error} Invalid key/time.
   */
  remaining(key) { return this.detail(key)?.remaining ?? null; }
  /**
   * Answer markers only: this authority never blocks a cast or turn itself.
   * @param {string} marker Action marker. @returns {boolean} Any active copy prevents it.
   * @throws {Error} Invalid marker/definition/time.
   */
  isPrevented(marker) { assertKey(marker); return this.active().some(e => (this.#definition(e.key).effects.prevents ?? []).includes(marker)); }
  /** Stage a detached mutable ledger; original entries never change during preflight. */
  #candidate() { return new Map([...this.#entries].map(([key, e]) => [key, { ...e }])); }
  /** Route both damage and healing through the current authority, never stat bases. */
  #edit(pools, operation) {
    const [key, pool, amount] = operation;
    if (amount < 0) pools.damage(this.#self, pool, -amount, 'condition:' + key);
    else pools.heal(this.#self, pool, amount, 'condition:' + key);
  }
  /** Build one dose in authored order; finite checks happen before any live edit. */
  #dose(entry, operations) {
    for (const effect of this.#definition(entry.key).effects.poolPerTick ?? []) operations.push([entry.key, effect.pool, finite(effect.amount * entry.stacks)]);
  }
  /** Shared removal path used by cures AND both expiry domains. */
  #remove(next, key, why, expired, notices, now) {
    const entry = next.get(key); if (!entry) return null;
    next.delete(key);
    const payload = freezeData({ ...this.#view(entry, now), reason: why });
    notices.push([expired ? 'condition.expired' : 'condition.removed', payload]); return payload;
  }
  /**
   * Preflight complete batches; only then publish a complete candidate ledger.
   * Pool effects are validated on a disposable restore of THIS actor's currents.
   * Expiring modifiers are removed once, after all doses, preserving tick maxima.
   */
  #commit(next, operations, notices) {
    const remove = []; const inputs = [];
    for (const [key, e] of this.#entries) if (!next.has(key) || next.get(key).stacks !== e.stacks) {
      if (this.#recipe(e)) remove.push('condition:' + key);
    }
    for (const [key, e] of next) if (!this.#entries.has(key) || this.#entries.get(key).stacks !== e.stacks) {
      const recipe = this.#recipe(e); if (recipe) inputs.push(recipe);
    }
    if (remove.length || inputs.length) {
      if (!this.#stats) throw new Error('Condition stats required');
      this.#stats.validateModifierChanges(remove, inputs);
    }
    if (operations.length) {
      if (!this.#pools || !this.#stats) throw new Error('Condition pools and stats required');
      const state = this.#pools.snapshot(); state.pools = state.pools.filter(e => e.identity === this.#self);
      const probe = PoolSystem.restore(state, { registry: this.#poolRegistry, targets: new Map([[this.#self, this.#stats]]), clock: this.#clock, events: { publish: () => [] } });
      for (const operation of operations) this.#edit(probe, operation);
    }
    const previous = this.#entries; this.#busy = true; this.#entries = next;
    try {
      // Apply uses no pool operations: a rejected atomic stat commit can roll its ledger back.
      // Advances have already proved every edit and removal; observers must not mutate peers.
      try {
        for (const operation of operations) this.#edit(this.#pools, operation);
        if (remove.length || inputs.length) this.#stats.replaceModifiers(remove, inputs);
      } catch (error) { this.#entries = previous; throw error; }
      for (const [topic, payload] of notices) this.#events.publish(topic, payload);
    } finally { this.#busy = false; }
  }
  /**
   * Additive bridge seam: prove an ORDERED batch of apply calls without writes.
   * @param {string[]} keys Condition keys, including intentional repetitions.
   * @param {string|null} why Same attribution that the committing caller will use.
   * @returns {void} No ledger/stat changes or notifications.
   * @throws {Error} Any application, stacking, time or intermediate stat failure.
   *
   * Keep this simulation aligned with apply: each prefix is checked against the
   * original StatBlock using cumulative replacements, NOT each key in isolation.
   * Thus two individually finite modifiers that overflow together still reject.
   * A hand-editor adding apply behavior must extend this preflight too. The clock
   * must stay stable and observers must not mutate peers between proof and apply,
   * exactly as for the existing synchronous bridges. This is no new state owner.
   */
  validateApplications(keys, why = null) {
    this.#idle(); reason(why);
    if (!Array.isArray(keys)) throw new TypeError('Condition keys required');
    const now = this.#now(); const next = this.#candidate();
    for (const key of keys) {
      const data = this.#definition(key); const old = next.get(key);
      const live = old && this.#live(old, now);
      if (live && data.stacking === 'reject') throw new Error('Condition reapplication rejected: ' + key);
      const stacks = live ? (data.stacking === 'stack' ? Math.min(old.stacks + 1, data.maxStacks) : old.stacks) : 1;
      const domain = this.#domain(data);
      // Expired entries are replaced, never settled; apply discards pending time too.
      const entry = { key, stacks, domain, rounds: domain === 'rounds' ? data.duration.rounds : null,
        end: domain === 'clock' ? finite(now + data.duration.ms) : null, last: now, reason: why };
      next.set(key, entry); this.#view(entry, now);
      const remove = []; const inputs = [];
      for (const [originalKey, original] of this.#entries) {
        if (!next.has(originalKey) || next.get(originalKey).stacks !== original.stacks) {
          if (this.#recipe(original)) remove.push('condition:' + originalKey);
        }
      }
      for (const [nextKey, candidate] of next) {
        if (!this.#entries.has(nextKey) || this.#entries.get(nextKey).stacks !== candidate.stacks) {
          const recipe = this.#recipe(candidate); if (recipe) inputs.push(recipe);
        }
      }
      // Validate EVERY prefix: a later offset must not conceal an earlier overflow.
      if (remove.length || inputs.length) {
        if (!this.#stats) throw new Error('Condition stats required');
        this.#stats.validateModifierChanges(remove, inputs);
      }
    }
  }
  /**
   * Inflict a registered package and apply the authored stacking policy atomically.
   * @param {string} key Registered condition. @param {string|null} why Optional reason.
   * @returns {object} Frozen applied receipt. @throws {Error} Reject policy, invalid recipe/data/time; no partial apply.
   */
  apply(key, why = null) {
    this.#idle(); reason(why); const data = this.#definition(key); const now = this.#now();
    const next = this.#candidate(); const old = next.get(key); const live = old && this.#live(old, now);
    if (live && data.stacking === 'reject') throw new Error('Condition reapplication rejected: ' + key);
    const stacks = live ? (data.stacking === 'stack' ? Math.min(old.stacks + 1, data.maxStacks) : old.stacks) : 1;
    const domain = this.#domain(data); const notices = [];
    if (old && !live) this.#remove(next, key, 'expired', true, notices, now);
    const entry = { key, stacks, domain, rounds: domain === 'rounds' ? data.duration.rounds : null,
      end: domain === 'clock' ? finite(now + data.duration.ms) : null, last: now, reason: why };
    next.set(key, entry); const receipt = this.#view(entry, now);
    notices.push(['condition.applied', receipt]); this.#commit(next, [], notices); return receipt;
  }
  /**
   * Cure/dispel a whole condition (all copies); expiry uses this same internal path.
   * @param {string} key Registered key. @param {string|null} why Optional attribution.
   * @returns {object|null} Frozen removal receipt, null if absent. @throws {Error} Invalid key/reason or stat removal.
   */
  remove(key, why = null) {
    this.#idle(); reason(why); this.#definition(key); const next = this.#candidate(); const notices = [];
    const receipt = this.#remove(next, key, why, false, notices, this.#now());
    this.#commit(next, [], notices); return receipt;
  }
  /**
   * Advance ONLY rounds and indefinite doses, in one preflighted transaction.
   * @param {number} n Safe nonnegative round count. @returns {object[]} Frozen expiry receipts.
   * @throws {Error} Invalid count or any invalid effect/authority; failed preflight changes nothing.
   */
  advanceRounds(n) {
    this.#idle(); count(n); const next = this.#candidate(); const operations = []; const notices = []; const now = this.#now();
    for (let round = 0; round < n; round++) for (const entry of next.values()) {
      if (entry.domain === 'clock' || (entry.domain === 'rounds' && entry.rounds === 0)) continue;
      this.#dose(entry, operations); if (entry.domain === 'rounds') entry.rounds--;
    }
    for (const entry of next.values()) if (entry.domain === 'rounds' && entry.rounds === 0) this.#remove(next, entry.key, 'expired', true, notices, now);
    this.#commit(next, operations, notices); return freezeData(notices.map(([, payload]) => payload));
  }
  /**
   * Settle whole elapsed clock intervals; cap at deadline, carry fractional remainder.
   * @returns {object[]} Frozen expiry receipts. @throws {Error} Backward/invalid time, overflow or bad pool edit; no partial preflight.
   */
  settle() {
    this.#idle(); const now = this.#now(); const next = this.#candidate(); const operations = []; const notices = [];
    for (const entry of next.values()) {
      if (entry.domain === 'rounds') continue;
      const until = entry.end === null ? now : Math.min(now, entry.end);
      const elapsed = finite(until - entry.last); if (elapsed < 0) throw new RangeError('Condition clock moved backward');
      const ticks = count(Math.floor(elapsed / this.#tickMs));
      for (let i = 0; i < ticks; i++) this.#dose(entry, operations);
      entry.last = finite(entry.last + finite(ticks * this.#tickMs));
      if (entry.domain === 'clock' && entry.end <= now) this.#remove(next, entry.key, 'expired', true, notices, now);
    }
    this.#commit(next, operations, notices); return freezeData(notices.map(([, payload]) => payload));
  }
  /**
   * Save the ledger purely, INCLUDING elapsed-but-unsettled entries and doses.
   * Policy mirrors abilities/gathering: 'remaining durations are rebased to the
   * load clock; offline time is NOT elapsed gameplay'. Elapsed settlement time
   * is capped at expiry and saved, not the original epoch. Rebase last=now-elapsed
   * so even pending whole doses survive; no offline interval can become a dose.
   * @returns {object} Detached unversioned {self,tickMs,entries}. @throws {Error} Busy/backward/overflow clock.
   */
  snapshot() {
    this.#idle(); const now = this.#now();
    return { self: this.#self, tickMs: this.#tickMs, entries: [...this.#entries.values()].map(e => {
      const elapsed = e.domain === 'rounds' ? 0 : finite((e.end === null ? now : Math.min(now, e.end)) - e.last);
      if (elapsed < 0) throw new RangeError('Condition clock moved backward');
      return { ...this.#view(e, now), elapsed };
    }) };
  }
  /**
   * Rebuild inert lifetimes WITHOUT reinstalling recipes, exactly like character.
   * Identity restores first, conditions second; stats later restores its own copy.
   * Savegame binds/checks fresh stats and pools once those authorities exist.
   * A zero-ms entry is legal: reads hid it, but settlement/removal still owes its
   * recipe uninstall and possibly pending whole doses. No events replay on load.
   * @param {object} input Exact ledger snapshot. @param {object} services Constructor services.
   * @returns {ConditionSystem} Fresh rebased authority. @throws {Error} Malformed, duplicate, unknown or impossible entry/time.
   */
  static restore(input, services) {
    const state = copyData(input); fields(state, ['self', 'tickMs', 'entries']);
    if (!Array.isArray(state.entries)) throw new TypeError('Condition entries required');
    const system = new ConditionSystem({ ...services, self: state.self, tickMs: state.tickMs }); const now = system.#now();
    for (const e of state.entries) {
      fields(e, ['key', 'stacks', 'remaining', 'reason', 'elapsed']); reason(e.reason);
      const data = system.#definition(e.key); const domain = system.#domain(data); count(e.stacks, 1);
      if (system.#entries.has(e.key) || e.stacks > (data.stacking === 'stack' ? data.maxStacks : 1)) throw new Error('Invalid condition stacks/duplicate');
      if (finite(e.elapsed) < 0) throw new RangeError('Invalid settlement elapsed');
      let rounds = null; let end = null;
      if (domain === 'indefinite') { if (e.remaining !== null) throw new Error('Indefinite remaining must be null'); }
      else {
        const kind = domain === 'rounds' ? 'rounds' : 'ms'; fields(e.remaining, [kind]); const value = finite(e.remaining[kind]);
        if (value < 0 || value > data.duration[kind]) throw new RangeError('Invalid remaining duration');
        if (domain === 'rounds') { rounds = count(value, 1); if (e.elapsed !== 0) throw new Error('Rounds cannot carry clock elapsed'); }
        else { end = finite(now + value); if (e.elapsed > data.duration.ms - value) throw new Error('Impossible settlement elapsed'); }
      }
      system.#entries.set(e.key, { key: e.key, stacks: e.stacks, reason: e.reason, domain, rounds, end, last: finite(now - e.elapsed) });
    }
    return system;
  }
}
