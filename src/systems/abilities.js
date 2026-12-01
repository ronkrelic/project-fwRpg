/**
 * Data-driven abilities and timed stat recipes. The injected StatBlock remains
 * the only number authority; this coordinator owns lifetimes and cooldowns only.
 * Separate registries let abilities and effects share keys without collisions.
 *
 * Time is milliseconds. Expiry is interaction-driven because clocks expose only
 * now(), not subscriptions. Call tick() after advancing simulation time and BEFORE
 * reading stats directly. Every public interaction also ticks. Deadlines expire
 * at now >= deadline, including equality; no timers or ambient time are used.
 *
 * One coordinator owns the reserved effect: modifier namespace on its targets.
 * Targets are an injected Map of stable game identities to StatBlocks; identity
 * resolution is not targeting rules. No range, team, damage or healing logic lives
 * here. Optional costs belong to the injected PoolSystem, never stat bases.
 * Costs use {pool, amount}, distinct pools, paid by self only. Every effect and
 * numeric replacement preflights before spending. PoolSystem.pay installs ALL
 * currents, commits this cast, then emits pool/cost events. A failed preflight
 * spends nothing; callback exceptions roll currents back without cost events.
 * As before, observers must not mutate linked authorities during commits.
 * No-cost casts take the unchanged commit path and require no pool service.
 * Tick abilities then pools explicitly; activation does not regenerate pools.
 *
 * Save only between operations: tick/snapshot this coordinator FIRST, then save
 * all target StatBlocks and the clock epoch together. The core clock has no
 * snapshot method: save clock.now(), rebuild ManualClock(epoch) if replay needs it.
 * Restore stats FIRST, then restore here using the same definitions and target
 * identities. Recipes must already match exactly: no reapplication, stat events,
 * or lifecycle events on restore. Remaining durations/cooldowns are rebased onto
 * the injected clock, so another finite epoch works too. Snapshots are plain and
 * unversioned; versioning is deliberately deferred until the rendering era.
 *
 * Stat validation is a preflight, not a reservation. Observers must not mutate
 * linked StatBlocks during a coordinator operation. Reentrant coordinator calls
 * fail clearly. Hand-editors: keep validation before any mutation and state
 * installation before publication; callbacks must see a complete lifetime state.
 * @module systems/abilities
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { SerialIdGenerator } from '../core/identity.js';
import { StatBlock } from './stats.js';

/** Reject misspellings instead of silently dropping authored fields. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Expected object');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing field: ' + key);
}
/** Time arithmetic must stay finite, including sums at extreme epochs. */
function time(value) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Expected nonnegative finite duration');
  return value;
}
/** Keep overflow checks separate: an injected epoch may legitimately be negative. */
function deadline(now, duration) {
  const result = now + duration;
  if (!Number.isFinite(result)) throw new RangeError('Deadline overflow');
  return result;
}
/** Validate immutable effect data without resolving stats yet (as equipment does). */
function effectDefinition(data) {
  fields(data, ['key', 'name', 'effects', 'duration', 'stacking', 'maxStacks', 'metadata'], ['key', 'name', 'effects', 'stacking']);
  assertKey(data.key); assertKey(data.name);
  if (!Array.isArray(data.effects) || !data.effects.length) throw new TypeError('Effect stat effects required');
  for (const effect of data.effects) {
    fields(effect, ['key', 'type', 'value']); assertKey(effect.key);
    if (!['flat', 'percent'].includes(effect.type) || !Number.isFinite(effect.value)) throw new TypeError('Invalid stat effect');
  }
  if (!['refresh', 'extend', 'ignore', 'stack'].includes(data.stacking)) throw new TypeError('Invalid stacking policy');
  if (data.duration !== undefined && time(data.duration) === 0) throw new RangeError('Duration must be positive');
  if (data.maxStacks !== undefined && (data.stacking !== 'stack' || !Number.isSafeInteger(data.maxStacks) || data.maxStacks < 1)) throw new RangeError('Invalid maxStacks');
  return data;
}
/** Validate applications, deliberately deferring effect lookup until use. */
function abilityDefinition(data) {
  fields(data, ['key', 'name', 'applications', 'cooldown', 'costs', 'metadata'], ['key', 'name', 'applications', 'cooldown']);
  assertKey(data.key); assertKey(data.name); time(data.cooldown);
  if (!Array.isArray(data.applications) || !data.applications.length) throw new TypeError('Ability applications required');
  for (const app of data.applications) {
    fields(app, ['effect', 'to']); assertKey(app.effect);
    if (!['self', 'targets'].includes(app.to)) throw new TypeError('Application to must be self or targets');
  }
  if (data.costs !== undefined) {
    if (!Array.isArray(data.costs)) throw new TypeError('Ability costs array required');
    const pools = new Set();
    for (const cost of data.costs) {
      fields(cost, ['pool', 'amount']); assertKey(cost.pool); time(cost.amount);
      if (pools.has(cost.pool)) throw new Error('Duplicate cost pool: ' + cost.pool);
      pools.add(cost.pool);
    }
  }
  return data;
}

/**
 * Register authored effect JSON; stat keys resolve on application, not here.
 * @param {object} registry Existing DefinitionRegistry. @param {object} data Effect definition.
 * @returns {object} Frozen stored definition. @throws {Error} Invalid JSON, fields or duplicate key.
 */
export function registerEffect(registry, data) {
  const stored = copyData(data); effectDefinition(stored);
  return registry.register(stored.key, stored);
}

/**
 * Register ability JSON; referenced effects may be registered later.
 * @param {object} registry Existing DefinitionRegistry. @param {object} data Ability definition.
 * @returns {object} Frozen stored definition. @throws {Error} Invalid JSON, fields or duplicate key.
 */
export function registerAbility(registry, data) {
  const stored = copyData(data); abilityDefinition(stored);
  return registry.register(stored.key, stored);
}

/** Lifetime/cooldown coordinator; never a second numeric authority. */
export class AbilitySystem {
  #effects; #abilities; #targets; #self; #clock; #events; #ids; #pools;
  #active = []; #cooldowns = new Map(); #busy = false;
  /**
   * Link authorities without taking ownership of target identities or stat bases.
   * @param {object} services effects/abilities registries, targets Map, self identity,
   * clock, events, optional pools coordinator and dedicated SerialIdGenerator (do not share that allocator).
   * @returns {AbilitySystem} Empty coordinator. @throws {Error} Missing/invalid services.
   */
  constructor({ effects, abilities, targets, self, clock, events, ids, pools }) {
    if (!effects?.get || !abilities?.get || !clock?.now || !events?.publish) throw new TypeError('Ability services required');
    if (!(targets instanceof Map) || !(ids instanceof SerialIdGenerator)) throw new TypeError('Targets Map and SerialIdGenerator required');
    assertKey(self);
    const blocks = new Set();
    for (const [key, block] of targets) {
      assertKey(key);
      if (!(block instanceof StatBlock) || blocks.has(block)) throw new TypeError('Distinct target StatBlocks required');
      blocks.add(block);
    }
    if (!targets.has(self)) throw new Error('Self target missing');
    this.#effects = effects; this.#abilities = abilities; this.#targets = new Map(targets);
    if (pools !== undefined && typeof pools.pay !== 'function') throw new TypeError('Pool coordinator required');
    this.#pools = pools;
    this.#self = self; this.#clock = clock; this.#events = events; this.#ids = ids;
    this.#now();
  }
  /** Validate time at the boundary even for custom injected clocks. */
  #now() {
    const now = this.#clock.now();
    if (!Number.isFinite(now)) throw new TypeError('Clock must return finite time');
    return now;
  }
  /** Registry bypasses cannot skip system validation or mismatch the lookup key. */
  #definition(registry, key, validate) {
    const data = validate(registry.get(key));
    if (data.key !== key) throw new Error('Definition key mismatch: ' + key);
    return data;
  }
  /** Resolve an explicit identity; this is not a selection or targeting rule. */
  #target(key) {
    assertKey(key);
    if (!this.#targets.has(key)) throw new Error('Unknown target: ' + key);
    return this.#targets.get(key);
  }
  /** Ordered repeats preserve StatBlock percentage compounding per stack. */
  #recipe(instance) {
    const def = this.#definition(this.#effects, instance.effectKey, effectDefinition);
    const effects = [];
    for (let i = 0; i < instance.stacks; i++) effects.push(...def.effects.map(effect => ({ ...effect })));
    return { id: instance.source, source: instance.source, effects };
  }
  /** Detached UI payloads never leak internal arrays or mutable lifetimes. */
  #view(instance, now) {
    return { ...instance, remaining: instance.expiresAt === null ? null : Math.max(0, instance.expiresAt - now),
      duration: this.#effects.get(instance.effectKey).duration ?? null };
  }
  /**
   * Stage identities and recipes before any real authority changes. Preflight all
   * affected blocks, then commit. Ignore/refresh do not reorder unchanged recipes:
   * percentage multiplication order belongs to StatBlock, not lifetime bookkeeping.
   */
  #change(operation) {
    if (this.#busy) throw new Error('Ability mutation already in progress');
    this.#busy = true;
    try {
      const now = this.#now();
      const identity = this.#ids.snapshot();
      const plan = { active: copyData(this.#active), cooldowns: new Map(this.#cooldowns),
        ids: new SerialIdGenerator(identity.prefix, identity.nextSerial), events: [], now };
      const result = operation(plan);
      const changes = [];
      for (const [target, block] of this.#targets) {
        const old = this.#active.filter(item => item.target === target).map(item => this.#recipe(item));
        const next = plan.active.filter(item => item.target === target).map(item => this.#recipe(item));
        const removed = old.filter(mod => !next.some(other => JSON.stringify(other) === JSON.stringify(mod))).map(mod => mod.id);
        const added = next.filter(mod => !old.some(other => JSON.stringify(other) === JSON.stringify(mod)));
        if (removed.length || added.length) {
          block.validateModifierChanges(removed, added);
          changes.push({ block, removed, added });
        }
      }
      // Reserve the namespace: direct stat edits must never collide with a new effect.
      for (const item of plan.active) {
        if (!this.#active.some(old => old.source === item.source)) {
          const collision = this.#target(item.target).snapshot().modifiers.some(mod => mod.id === item.source || mod.source === item.source);
          if (collision) throw new Error('Effect source collision: ' + item.source);
        }
      }
      // Keep the no-cost commit behavior intact; payment wraps only costed casts.
      const commit = () => {
        this.#active = plan.active; this.#cooldowns = plan.cooldowns; this.#ids = plan.ids;
        for (const { block, removed, added } of changes) block.replaceModifiers(removed, added);
        for (const [topic, payload] of plan.events) this.#events.publish(topic, freezeData(payload));
        return result;
      };
      if (plan.costs?.length) {
        if (!this.#pools) throw new Error('Ability costs require pool coordinator');
        return this.#pools.pay(this.#self, plan.costs, 'ability:' + plan.abilityKey, commit);
      }
      return commit();
    } finally { this.#busy = false; }
  }
  /** Stage one application. Policies coalesce by effect key and target, not caster. */
  #apply(plan, effectKey, target, abilityKey) {
    const def = this.#definition(this.#effects, effectKey, effectDefinition);
    const block = this.#target(target);
    // Stats may be authored after effects. Resolving here rejects typos before commit.
    for (const effect of def.effects) block.getBase(effect.key);
    let item = plan.active.find(entry => entry.effectKey === effectKey && entry.target === target);
    const previousStacks = item?.stacks ?? 0;
    if (item && (def.stacking === 'ignore' || (def.stacking === 'stack' && item.stacks >= (def.maxStacks ?? Number.MAX_SAFE_INTEGER)))) return item.source;
    if (item) {
      if (def.stacking === 'stack') item.stacks++;
      // Stack increments refresh a shared deadline; a capped stack is a pure no-op.
      // Extend adds to the old deadline; permanent effects remain permanent.
      if (def.duration !== undefined) item.expiresAt = deadline(def.stacking === 'extend' ? item.expiresAt : plan.now, def.duration);
      item.abilityKey = abilityKey;
    } else {
      item = { source: 'effect:' + plan.ids.next(), effectKey, target, abilityKey, stacks: 1,
        expiresAt: def.duration === undefined ? null : deadline(plan.now, def.duration) };
      plan.active.push(item);
    }
    plan.events.push(['effect.applied', { ...this.#view(item, plan.now), previousStacks }]);
    return item.source;
  }
  /**
   * Expire all due instances in insertion order. Call after simulation time moves.
   * @returns {number} Expired instance count. @throws {Error} Invalid clock or linked stat state.
   */
  tick() {
    return this.#change(plan => {
      const expired = plan.active.filter(item => item.expiresAt !== null && plan.now >= item.expiresAt);
      plan.active = plan.active.filter(item => !expired.includes(item));
      for (const item of expired) plan.events.push(['effect.expired', this.#view(item, plan.now)]);
      return expired.length;
    });
  }
  /**
   * Apply directly, independently of an ability. A policy may return an existing source.
   * @param {string} effectKey Registered effect. @param {string} target Stable target identity; defaults self.
   * @returns {string} Exact removable instance source. @throws {Error} Unknown definitions/stats/target or overflow.
   */
  apply(effectKey, target = this.#self) {
    this.tick();
    return this.#change(plan => this.#apply(plan, effectKey, target, null));
  }
  /**
   * Remove one entire instance including all stacks; unrelated sources survive.
   * @param {string} source Exact source returned by apply or list.
   * @returns {boolean} Whether removed (already expired returns false). @throws {Error} Invalid source or linked state.
   */
  remove(source) {
    assertKey(source); this.tick();
    return this.#change(plan => {
      const item = plan.active.find(entry => entry.source === source);
      if (!item) return false;
      plan.active = plan.active.filter(entry => entry !== item);
      plan.events.push(['effect.removed', this.#view(item, plan.now)]);
      return true;
    });
  }
  /**
   * Cast all applications after preflighting every target; failure spends no cooldown.
   * @param {string} key Ability key. @param {Array<string|StatBlock>} targets Explicit registered blocks or identities.
   * @returns {object} Frozen activation payload. @throws {Error} Cooldown, missing targets or invalid effect/stat.
   */
  activate(key, targets = []) {
    this.tick();
    return this.#change(plan => {
      const def = this.#definition(this.#abilities, key, abilityDefinition);
      if (!Array.isArray(targets)) throw new TypeError('Targets array required');
      // A game may pass blocks directly; persist stable identities, never object references.
      targets = targets.map(target => {
        if (!(target instanceof StatBlock)) return target;
        const entry = [...this.#targets].find(([, block]) => block === target);
        if (!entry) throw new Error('Unregistered target StatBlock');
        return entry[0];
      });
      if (new Set(targets).size !== targets.length) throw new TypeError('Distinct targets required');
      for (const target of targets) this.#target(target);
      if ((plan.cooldowns.get(key) ?? -Infinity) > plan.now) throw new Error('Ability on cooldown: ' + key);
      plan.costs = def.costs; plan.abilityKey = key;
      const sources = [];
      for (const app of def.applications) {
        const recipients = app.to === 'self' ? [this.#self] : targets;
        if (!recipients.length) throw new Error('Ability requires explicit targets');
        for (const target of recipients) sources.push(this.#apply(plan, app.effect, target, key));
      }
      const cooldownUntil = deadline(plan.now, def.cooldown);
      plan.cooldowns.set(key, cooldownUntil);
      const payload = { abilityKey: key, target: this.#self, targets: [...targets], cooldown: def.cooldown,
        cooldownUntil, applications: sources.map(source => this.#view(plan.active.find(item => item.source === source), plan.now)) };
      plan.events.push(['ability.activated', payload]);
      return freezeData(copyData(payload));
    });
  }
  /**
   * Inspect current instances after deterministic expiry processing.
   * @returns {object[]} Frozen detached views with identity, stacks and remaining time.
   * @throws {Error} Invalid clock or linked state.
   */
  list() { this.tick(); return freezeData(this.#active.map(item => this.#view(item, this.#now()))); }
  /**
   * Query remaining cooldown without creating a second time authority.
   * @param {string} key Registered ability key. @returns {number} Remaining milliseconds, zero if ready.
   * @throws {Error} Unknown ability or invalid clock.
   */
  cooldownRemaining(key) {
    this.tick(); this.#definition(this.#abilities, key, abilityDefinition);
    return Math.max(0, (this.#cooldowns.get(key) ?? this.#now()) - this.#now());
  }
  /**
   * Save lifetimes FIRST, then target stats at the same simulation time.
   * @returns {object} Detached unversioned state; durations relative to this sample.
   * @throws {Error} Invalid clock or stat state during expiry.
   */
  snapshot() {
    this.tick(); const now = this.#now();
    return { self: this.#self, identity: this.#ids.snapshot(), instances: this.#active.map(item => {
      const { expiresAt, ...rest } = item;
      return { ...rest, remaining: expiresAt === null ? null : Math.max(0, expiresAt - now) };
    }), cooldowns: [...this.#cooldowns].filter(([, end]) => end > now).map(([key, end]) => [key, end - now]) };
  }
  /**
   * Reconcile saved lifetimes with already-restored stats, never install recipes.
   * @param {object} input Plain snapshot. @param {object} services Constructor services except self/ids.
   * @returns {AbilitySystem} Restored coordinator. @throws {Error} Malformed, duplicate, orphan or conflicting state.
   */
  static restore(input, services) {
    const state = copyData(input);
    fields(state, ['self', 'identity', 'instances', 'cooldowns']);
    fields(state.identity, ['prefix', 'nextSerial']);
    if (!Array.isArray(state.instances) || !Array.isArray(state.cooldowns)) throw new TypeError('Invalid ability snapshot');
    const system = new AbilitySystem({ ...services, self: state.self, ids: new SerialIdGenerator(state.identity.prefix, state.identity.nextSerial) });
    const now = system.#now(); const sources = new Set(); const pairs = new Set();
    for (const item of state.instances) {
      fields(item, ['source', 'effectKey', 'target', 'abilityKey', 'stacks', 'remaining']);
      assertKey(item.source); system.#target(item.target);
      const def = system.#definition(system.#effects, item.effectKey, effectDefinition);
      if (item.abilityKey !== null) system.#definition(system.#abilities, item.abilityKey, abilityDefinition);
      const prefix = 'effect:' + state.identity.prefix + ':';
      const serial = Number(item.source.slice(prefix.length));
      if (!item.source.startsWith(prefix) || !Number.isSafeInteger(serial) || serial < 1 || serial >= state.identity.nextSerial || item.source !== prefix + serial) throw new Error('Invalid effect source');
      const pair = JSON.stringify([item.target, item.effectKey]);
      if (sources.has(item.source) || pairs.has(pair)) throw new Error('Duplicate effect instance');
      sources.add(item.source); pairs.add(pair);
      if (!Number.isSafeInteger(item.stacks) || item.stacks < 1 || item.stacks > (def.stacking === 'stack' ? def.maxStacks ?? Number.MAX_SAFE_INTEGER : 1)) throw new Error('Invalid stacks');
      if ((def.duration === undefined) !== (item.remaining === null)) throw new Error('Duration mismatch');
      if (item.remaining !== null && time(item.remaining) === 0) throw new Error('Expired snapshot instance');
      if (item.remaining !== null && def.stacking !== 'extend' && item.remaining > def.duration) throw new Error('Invalid remaining duration');
      const { remaining, ...rest } = item;
      system.#active.push({ ...rest, expiresAt: remaining === null ? null : deadline(now, remaining) });
    }
    for (const pair of state.cooldowns) {
      if (!Array.isArray(pair) || pair.length !== 2) throw new TypeError('Invalid cooldown entry');
      const [key, remaining] = pair;
      const def = system.#definition(system.#abilities, key, abilityDefinition);
      if (system.#cooldowns.has(key) || time(remaining) === 0 || remaining > def.cooldown) throw new Error('Invalid cooldown');
      system.#cooldowns.set(key, deadline(now, remaining));
    }
    for (const [target, block] of system.#targets) {
      const expected = system.#active.filter(item => item.target === target).map(item => system.#recipe(item));
      const actual = block.snapshot().modifiers.filter(mod => mod.id.startsWith('effect:') || mod.source.startsWith('effect:'));
      // Compare properties semantically: hand-editing JSON property order is harmless.
      const canonical = mod => JSON.stringify([mod.id, mod.source, mod.effects.map(effect => [effect.key, effect.type, effect.value])]);
      if (expected.length !== actual.length || expected.some(mod => !actual.some(other => canonical(other) === canonical(mod)))) throw new Error('Missing, orphan or conflicting effect modifiers');
    }
    return system;
  }
}
