/**
 * Resource currents, not character numbers. StatBlock alone owns every maximum
 * (base plus modifiers); this coordinator owns ONLY current and regen timing.
 * Maxima are resolved on every interaction, never cached or copied into state.
 * A targets Map supplies stable identities, just as in AbilitySystem.
 *
 * Default max policy is lazy: increases leave current alone; decreases clamp at
 * the next interaction, attributed to pool.max unless an explicit source is given.
 * An unobserved shrink followed by growth has no historical effect. For immediate
 * clamping, forward each entity's stat.changed to read(); the shared stat payload
 * has no identity, so subscribing here would guess which entity changed.
 * followMaxChange() explicitly opts into delta-following, e.g. only for growth.
 * Pass the event's previous computed maximum; no second maximum ledger is needed.
 *
 * Regen amount is per millisecond, fractional values allowed. Only tick() applies
 * regen; reads and spending never advance it implicitly. Tick abilities FIRST,
 * then pools, before reading game state. Regen uses the resulting max for the
 * entire elapsed interval, not historical buff integration. Subdivide simulation
 * steps at expiry boundaries if the game needs that different policy. No loop is
 * hidden here. Amounts are finite/nonnegative; negative damage is NOT healing.
 *
 * Save between operations: tick abilities, tick pools, save stats and pools at
 * the same clock sample. Restore stats FIRST, then pools, then ability lifetimes.
 * Saved current above restored max clamps silently; restore publishes no events.
 * Snapshots are plain, unversioned; versioning is deferred until rendering era.
 * Observers may read but must not mutate linked authorities during transactions.
 * Depletion/revival are seams only: no death, combat formula or respawn rules.
 * @module systems/pools
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { StatBlock } from './stats.js';

/** Reject misspellings and missing fields before touching an authority. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected pool object');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing field: ' + key);
}
/** Validate amounts and overflow; zero is intentional and never emits a change. */
function amount(value) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Expected nonnegative finite pool amount');
  return value;
}
/** Resolve stat references at use, not registration, matching authored abilities. */
function definition(data) {
  fields(data, ['key', 'name', 'stat', 'regen', 'metadata'], ['key', 'name', 'stat']);
  assertKey(data.key); assertKey(data.name); assertKey(data.stat);
  if (data.regen !== undefined) amount(data.regen);
  return data;
}

/**
 * Register immutable pool JSON; the referenced stat may be registered later.
 * @param {object} registry DefinitionRegistry. @param {object} data key/name/stat, optional regen/metadata.
 * @returns {object} Frozen stored definition. @throws {Error} Invalid JSON/fields or duplicate key.
 */
export function registerPool(registry, data) {
  const stored = copyData(data); definition(stored);
  return registry.register(stored.key, stored);
}

/** Per-identity current authority; no copied stat bases, recipes or maxima. */
export class PoolSystem {
  #registry; #targets; #clock; #events; #state = []; #busy = false;
  /**
   * Link services without opening pools implicitly (unknown identities are errors).
   * @param {object} services registry, targets Map of StatBlocks, clock and events.
   * @returns {PoolSystem} Empty coordinator. @throws {Error} Invalid services or duplicate blocks.
   */
  constructor({ registry, targets, clock, events }) {
    if (!registry?.get || !clock?.now || !events?.publish || !(targets instanceof Map)) throw new TypeError('Pool services required');
    const blocks = new Set();
    for (const [identity, block] of targets) {
      assertKey(identity);
      if (!(block instanceof StatBlock) || blocks.has(block)) throw new TypeError('Distinct target StatBlocks required');
      blocks.add(block);
    }
    this.#registry = registry; this.#targets = new Map(targets); this.#clock = clock; this.#events = events;
    this.#now();
  }
  /** Custom clocks must be finite; negative epochs remain valid. */
  #now() {
    const now = this.#clock.now();
    if (!Number.isFinite(now)) throw new TypeError('Clock must return finite time');
    return now;
  }
  /** StatBlock handles missing definitions/membership and all stat arithmetic. */
  #resolve(identity, poolKey) {
    assertKey(identity); assertKey(poolKey);
    const def = definition(this.#registry.get(poolKey));
    if (def.key !== poolKey) throw new Error('Pool definition key mismatch');
    const block = this.#targets.get(identity);
    if (!block) throw new Error('Unknown pool identity: ' + identity);
    const max = amount(block.get(def.stat));
    return { def, max };
  }
  /** Missing pools never silently materialize as a side effect of a read/cost. */
  #entry(identity, poolKey, state = this.#state) {
    const entry = state.find(item => item.identity === identity && item.poolKey === poolKey);
    if (!entry) throw new Error('Pool not open: ' + identity + '/' + poolKey);
    return entry;
  }
  /** Every changed event uses the same detached payload, including lifecycle seams. */
  #update(entry, current, source, events) {
    const previous = entry.current;
    if (previous === current) return;
    entry.current = current;
    const payload = { identity: entry.identity, poolKey: entry.poolKey, previous, current, delta: current - previous, source };
    events.push(['pool.changed', payload]);
    if (previous > 0 && current === 0) events.push(['pool.depleted', { ...payload }]);
    if (previous === 0 && current > 0) events.push(['pool.revived', { ...payload }]);
  }
  /** Stage entire batches; a late invalid entry cannot partially regenerate/pay. */
  #change(operation) {
    if (this.#busy) throw new Error('Pool mutation already in progress');
    this.#busy = true;
    try {
      const state = copyData(this.#state); const events = [];
      const result = operation(state, events);
      this.#state = state;
      for (const [topic, payload] of events) this.#events.publish(topic, freezeData(payload));
      return result;
    } finally { this.#busy = false; }
  }
  /**
   * Open a pool explicitly, initially full unless current is supplied; emits no events.
   * @param {string} identity Target. @param {string} poolKey Definition. @param {number} current Optional initial current.
   * @returns {object} Frozen current/max/missing/percentage view. @throws {Error} Duplicate, unknown stat/identity or invalid amount.
   */
  open(identity, poolKey, current = undefined) {
    return this.#change(state => {
      const { max } = this.#resolve(identity, poolKey);
      if (state.some(item => item.identity === identity && item.poolKey === poolKey)) throw new Error('Pool already open');
      const entry = { identity, poolKey, current: current === undefined ? max : Math.min(amount(current), max), lastTick: this.#now() };
      state.push(entry); return this.#view(entry, max);
    });
  }
  /** Views derive everything except current; percentage is 0..1, zero for max zero. */
  #view(entry, max) {
    return freezeData({ identity: entry.identity, poolKey: entry.poolKey, current: entry.current, max,
      missing: max - entry.current, percentage: max === 0 ? 0 : entry.current / max });
  }
  /**
   * Read and lazily clamp; deliberately does NOT process regen.
   * @param {string} identity Target. @param {string} poolKey Pool. @param {string} source Clamp attribution.
   * @returns {object} Frozen derived view. @throws {Error} Unknown pool/stat or invalid maximum/source.
   */
  read(identity, poolKey, source = 'pool.max') {
    assertKey(source);
    // Read-only observation during a transaction must not start a nested write.
    if (this.#busy) {
      const { max } = this.#resolve(identity, poolKey);
      const entry = this.#entry(identity, poolKey);
      return this.#view({ ...entry, current: Math.min(entry.current, max) }, max);
    }
    return this.#change((state, events) => {
      const { max } = this.#resolve(identity, poolKey); const entry = this.#entry(identity, poolKey, state);
      this.#update(entry, Math.min(entry.current, max), source, events); return this.#view(entry, max);
    });
  }
  /** Central direct edit path; clamp before the requested operation for honest logs. */
  #edit(identity, poolKey, source, operation) {
    assertKey(source);
    return this.#change((state, events) => {
      const { max } = this.#resolve(identity, poolKey); const entry = this.#entry(identity, poolKey, state);
      this.#update(entry, Math.min(entry.current, max), source, events);
      this.#update(entry, Math.min(amount(operation(entry.current, max)), max), source, events);
      return this.#view(entry, max);
    });
  }
  /**
   * Apply direct damage, without mitigation or targeting rules.
   * @param {string} identity Target. @param {string} poolKey Pool. @param {number} value Nonnegative amount. @param {string} source Attribution.
   * @returns {object} Result view. @throws {Error} Invalid amount/source or unknown pool/stat.
   */
  damage(identity, poolKey, value, source) {
    amount(value); return this.#edit(identity, poolKey, source, current => Math.max(0, current - value));
  }
  /**
   * Heal directly; subtract missing first to avoid overflow on large finite amounts.
   * @param {string} identity Target. @param {string} poolKey Pool. @param {number} value Nonnegative amount. @param {string} source Attribution.
   * @returns {object} Result view. @throws {Error} Invalid amount/source or unknown pool/stat.
   */
  heal(identity, poolKey, value, source) {
    amount(value); return this.#edit(identity, poolKey, source, (current, max) => current + Math.min(value, max - current));
  }
  /**
   * Drain to zero; no death rule is implied.
   * @param {string} identity Target. @param {string} poolKey Pool. @param {string} source Attribution.
   * @returns {object} Result view. @throws {Error} Invalid source or unknown pool/stat.
   */
  drain(identity, poolKey, source) { return this.#edit(identity, poolKey, source, () => 0); }
  /**
   * Fill to the live stat maximum; no arbitrary setter is needed for normal play.
   * @param {string} identity Target. @param {string} poolKey Pool. @param {string} source Attribution.
   * @returns {object} Result view. @throws {Error} Invalid source or unknown pool/stat.
   */
  fill(identity, poolKey, source) { return this.#edit(identity, poolKey, source, (_, max) => max); }
  /**
   * Opt into delta-following from an entity-bound stat.changed listener after commit.
   * Filter the desired stat/cause in game code; do not forward another entity's events.
   * @param {string} identity Target. @param {string} poolKey Pool. @param {number} previousMax Event previous value. @param {string} source Attribution.
   * @returns {object} Result view. @throws {Error} Invalid previous max/source or unresolved pool.
   */
  followMaxChange(identity, poolKey, previousMax, source) {
    amount(previousMax);
    const { max } = this.#resolve(identity, poolKey);
    return max > previousMax ? this.heal(identity, poolKey, max - previousMax, source) : this.read(identity, poolKey, source);
  }
  /**
   * Regenerate all open pools atomically at one sample; even full pools consume time.
   * @returns {number} Number of changed entries. @throws {Error} Backward/nonfinite clock, overflow, unresolved stat.
   */
  tick() {
    const now = this.#now();
    return this.#change((state, events) => {
      let changed = 0;
      for (const entry of state) {
        const { def, max } = this.#resolve(entry.identity, entry.poolKey);
        const elapsed = amount(now - entry.lastTick); const regen = amount(elapsed * (def.regen ?? 0));
        const before = entry.current;
        this.#update(entry, Math.min(entry.current, max), 'pool.max', events);
        this.#update(entry, entry.current + Math.min(regen, max - entry.current), 'pool.regen', events);
        entry.lastTick = now; if (entry.current !== before) changed++;
      }
      return changed;
    });
  }
  /**
   * Validate ALL costs, install currents, run a preflighted cast, then publish costs.
   * The callback is a synchronous transaction seam, not arbitrary game scripting:
   * it must preflight every stat/effect first and never mutate these pools. On an
   * unexpected callback exception, currents roll back and no cost events escape.
   * Listener mutation of linked stats is forbidden, as in AbilitySystem preflight.
   * @param {string} identity Payer. @param {object[]} costs Distinct {pool, amount} entries.
   * @param {string} source Attribution. @param {Function} commit Preflighted synchronous cast.
   * @returns {*} Callback result. @throws {Error} Invalid/insufficient costs or callback failure.
   */
  pay(identity, costs, source, commit) {
    assertKey(source);
    if (!Array.isArray(costs) || typeof commit !== 'function') throw new TypeError('Costs and synchronous commit required');
    return this.#change((state, events) => {
      const keys = new Set();
      for (const cost of costs) {
        fields(cost, ['pool', 'amount']); assertKey(cost.pool); amount(cost.amount);
        if (keys.has(cost.pool)) throw new Error('Duplicate cost pool'); keys.add(cost.pool);
        const { max } = this.#resolve(identity, cost.pool); const entry = this.#entry(identity, cost.pool, state);
        const current = Math.min(entry.current, max);
        if (current < cost.amount) throw new Error('Insufficient pool: ' + cost.pool);
        this.#update(entry, current, source, events);
        this.#update(entry, current - cost.amount, source, events);
      }
      // Install before callback so stat/effect listeners observe paid currents.
      const previous = this.#state; this.#state = state;
      let result;
      try { result = commit(); } catch (error) { this.#state = previous; throw error; }
      for (const cost of costs) events.push(['cost.paid', { identity, poolKey: cost.pool, amount: cost.amount, source }]);
      return result;
    });
  }
  /**
   * Save currents and pending elapsed regen, not computed maxima or stat copies.
   * @returns {object} Detached plain unversioned snapshot. @throws {Error} Invalid clock or backward elapsed time.
   */
  snapshot() {
    const now = this.#now();
    return { pools: this.#state.map(({ lastTick, ...entry }) => ({ ...entry, elapsed: amount(now - lastTick) })) };
  }
  /**
   * Restore AFTER stats; excess saved current clamps silently to restored max.
   * @param {object} input Plain snapshot. @param {object} services Constructor services.
   * @returns {PoolSystem} Restored authority. @throws {Error} Malformed/duplicate/unresolved entries or time overflow.
   */
  static restore(input, services) {
    const state = copyData(input); fields(state, ['pools']);
    if (!Array.isArray(state.pools)) throw new TypeError('Pool snapshot array required');
    const system = new PoolSystem(services); const now = system.#now();
    for (const entry of state.pools) {
      fields(entry, ['identity', 'poolKey', 'current', 'elapsed']); amount(entry.elapsed);
      system.open(entry.identity, entry.poolKey, amount(entry.current));
      const lastTick = now - entry.elapsed;
      if (!Number.isFinite(lastTick)) throw new RangeError('Pool time overflow');
      system.#entry(entry.identity, entry.poolKey).lastTick = lastTick;
    }
    return system;
  }
}
