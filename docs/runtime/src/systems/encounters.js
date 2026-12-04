/**
 * Encounter order and lifecycle, not combat resolution or a second health ledger.
 * Register {key, name, initiativeStat, sides: [opaqueSide], sideNames?: {side: name}}.
 * begin(key, [{identity, side, poolKey, stats, pools}]) binds live authorities.
 * Bindings follow CombatSystem's identity/StatBlock pattern; a PoolSystem may be
 * shared by many participants or supplied separately for each one.
 *
 * Initiative consumes one d20 per authored participant ONCE, including initially
 * depleted participants. Add the computed initiative stat, then sort by descending
 * total, descending captured stat, authored index. Ties never consume extra dice.
 * Captured initiative numbers are historical rolls, not a second stat authority.
 * A round is a pass through that initial order minus permanently removed entries.
 *
 * Only begin/advance detect depletion. Reads expose live aliveness but do not
 * advance the lifecycle. advance scans ALL remaining entries, emits down once
 * per removal, and drops them permanently. Revivals do NOT re-enter this order;
 * a future rules layer may own reinsertion. Victory still counts live pools of
 * ALL participants, including removed/revived ones: removal is not death.
 * If only removed/revived actors remain on multiple sides, the encounter stays
 * active with no scheduled turn (null cursor). advance may reconcile a later
 * side victory but emits no imaginary turn. The game can end this waiting fight
 * explicitly; do not silently reinsert actors or mislabel multiple sides a win.
 * At most one living side ends the encounter: sideVictory with that side, or
 * side null if everyone is down. A transition that ends emits no turn/round.
 * Started is always first; down events follow initiative order; then either
 * ended or round (on wrap) and turn. First turn is round 1 and emits turn too.
 *
 * Games call combat.resolve themselves. No turn gating, action economy, targeting,
 * rewards or death policy belongs here. A future rules layer can enforce whose
 * turn permits an action without changing the stateless combat resolver.
 *
 * Save BETWEEN operations. Snapshots are plain and unversioned; versioning is
 * deferred until the rendering era. Restore stats and pools from the SAME save
 * before restoring here; rebind each saved identity through services.combatants
 * Map<identity, {stats, pools}>. poolKey is saved with each participant. Restore
 * never rerolls, reconciles depletion, advances, or emits events: the exact saved
 * turn and round survive, even when depletion was not yet detected. No RNG state
 * is owned here after begin, so a resumed random need not match the save's seed.
 * Restore needs valid participant sides and the same initiativeStat; names may change.
 *
 * Hand-editors: keep order, cursor and removed identities consistent. Validate
 * before installing state; publish only after committing it. Listeners may read
 * but must not mutate linked stats/pools during operations. Pool reads may apply
 * the pool authority's lazy max clamp; this module never republishes its events.
 * Reentrant mutations/snapshots are rejected, including from lazy-clamp listeners.
 * A failing custom random may consume earlier samples, but cannot install half an
 * encounter. Injected services retain responsibility for their own failures.
 * @module systems/encounters
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { rollDice } from '../core/random.js';
import { StatBlock } from './stats.js';
import { PoolSystem } from './pools.js';

/** Reject unknown fields and absent required fields at every data boundary. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Encounter object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown encounter field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing encounter field: ' + key);
}
/** Keep round counters and initiative arithmetic safe; negatives are valid stats. */
function integer(value, minimum = Number.MIN_SAFE_INTEGER) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Invalid encounter integer');
  return value;
}
/** Opaque strings remain open; expected labels are nevertheless template-owned. */
function definition(data) {
  fields(data, ['key', 'name', 'initiativeStat', 'sides', 'sideNames'], ['key', 'name', 'initiativeStat', 'sides']);
  assertKey(data.key); assertKey(data.name); assertKey(data.initiativeStat);
  if (!Array.isArray(data.sides) || !data.sides.length) throw new TypeError('Encounter sides required');
  const seen = new Set();
  for (const side of data.sides) {
    assertKey(side);
    if (seen.has(side)) throw new Error('Duplicate encounter side');
    seen.add(side);
  }
  if (data.sideNames !== undefined) {
    fields(data.sideNames, data.sides, []);
    for (const name of Object.values(data.sideNames)) assertKey(name);
  }
  return data;
}
/** Deterministic historical rank; authored index is the final explicit tie-break. */
function rank(a, b) {
  // Comparisons avoid unsafe subtraction at the extremes of safe integer stats.
  return a.initiative === b.initiative
    ? a.initiativeStat === b.initiativeStat ? a.authoredIndex - b.authoredIndex : a.initiativeStat > b.initiativeStat ? -1 : 1
    : a.initiative > b.initiative ? -1 : 1;
}

/**
 * Register thin immutable encounter JSON, never service objects or live parties.
 * @param {object} registry DefinitionRegistry. @param {object} data Template above.
 * @returns {object} Frozen stored template. @throws {Error} Invalid data or duplicate key.
 */
export function registerEncounter(registry, data) {
  const stored = definition(copyData(data));
  return registry.register(stored.key, stored);
}

/** One lifetime per coordinator; create another for the next independent fight. */
export class EncounterSystem {
  #registry; #events; #random; #bindings = new Map(); #state = null; #busy = false;
  /**
   * Bind core services; participants are supplied at begin, not registered as data.
   * @param {object} services registry, events and random.next (required even on restore).
   * @returns {EncounterSystem} Never-begun coordinator. @throws {TypeError} Missing services.
   */
  constructor({ registry, events, random } = {}) {
    if (typeof registry?.get !== 'function' || typeof events?.publish !== 'function'
      || typeof random?.next !== 'function') throw new TypeError('Encounter registry, events and random required');
    this.#registry = registry; this.#events = events; this.#random = random;
  }
  /** Preserve one transition at a time even through synchronous pool callbacks. */
  #idle() { if (this.#busy) throw new Error('Encounter operation already in progress'); }
  /** A missing lifetime is distinct from an ended one; neither may advance. */
  #begun() { if (!this.#state) throw new Error('Encounter has not begun'); }
  /** Resolve generic registry entries with the same checks used at authoring. */
  #definition(key) {
    assertKey(key);
    const data = definition(copyData(this.#registry.get(key)));
    if (data.key !== key) throw new Error('Encounter definition key mismatch');
    return data;
  }
  /** Do not accept lookalikes that hide a duplicated stat or pool implementation. */
  #binding(value) {
    fields(value, ['stats', 'pools']);
    if (!(value.stats instanceof StatBlock) || !(value.pools instanceof PoolSystem)) throw new TypeError('Encounter StatBlock and PoolSystem required');
    return { stats: value.stats, pools: value.pools };
  }
  /** Pool current is the sole aliveness authority; there is no local health flag. */
  #alive(state, bindings = this.#bindings) {
    return new Map(state.participants.map(p => [p.identity, bindings.get(p.identity).pools.read(p.identity, p.poolKey).current > 0]));
  }
  /** Freeze a detached view; saved historical rolls and current aliveness differ. */
  #view(state, alive) {
    return freezeData({ ...copyData(state), whoseTurn: state.active && state.order.length ? state.order[state.turnIndex] : null,
      participants: state.participants.map(p => ({ ...p, alive: alive.get(p.identity), removed: state.removed.includes(p.identity) })) });
  }
  /** Stage removal and automatic ending without touching installed encounter state. */
  #reconcile(state, alive, events) {
    const down = state.order.filter(id => !alive.get(id));
    for (const identity of down) {
      state.removed.push(identity);
      const p = state.participants.find(p => p.identity === identity);
      events.push(['encounter.combatantDown', { encounterKey: state.encounterKey, identity, side: p.side, round: state.round }]);
    }
    state.order = state.order.filter(id => alive.get(id));
    const sides = [...new Set(state.participants.filter(p => alive.get(p.identity)).map(p => p.side))];
    if (sides.length <= 1) {
      state.active = false; state.ended = true; state.turnIndex = null;
      state.endReason = { type: 'sideVictory', side: sides[0] ?? null };
      events.push(['encounter.ended', { encounterKey: state.encounterKey, round: state.round, reason: state.endReason }]);
    }
  }
  /** Install before notifying; retain the guard while observers inspect final state. */
  #commit(state, bindings, alive, events) {
    const view = this.#view(state, alive);
    this.#state = state; this.#bindings = bindings;
    for (const [topic, payload] of events) this.#events.publish(topic, freezeData(copyData(payload)));
    return view;
  }
  /** A turn payload always contains the scheduled identity, opaque side and round. */
  #turn(state) {
    const identity = state.order[state.turnIndex];
    return ['encounter.turn', { encounterKey: state.encounterKey, identity,
      side: state.participants.find(p => p.identity === identity).side, round: state.round }];
  }
  /**
   * Roll once, detect initial depletion and start round 1 (or end immediately).
   * @param {string} key Template key. @param {object[]} combatants Authored order of
   * {identity, side, poolKey, stats: StatBlock, pools: PoolSystem}; nonempty list.
   * @returns {object} Frozen opening view, possibly ended with no first turn.
   * @throws {Error} Already begun, invalid definitions/participants/services/stats/pools,
   * unsafe arithmetic, reentrancy or bad random. Failed validation installs no state.
   */
  begin(key, combatants) {
    this.#idle();
    if (this.#state) throw new Error('Encounter already begun');
    this.#busy = true;
    try {
      const def = this.#definition(key);
      if (!Array.isArray(combatants) || !combatants.length) throw new TypeError('Encounter combatants required');
      const bindings = new Map(); const blocks = new Set();
      // Complete ALL validation and authority reads before consuming any samples.
      const participants = combatants.map((p, authoredIndex) => {
        fields(p, ['identity', 'side', 'poolKey', 'stats', 'pools']);
        assertKey(p.identity); assertKey(p.poolKey); assertKey(p.side);
        if (!def.sides.includes(p.side)) throw new Error('Unknown encounter side: ' + p.side);
        if (bindings.has(p.identity)) throw new Error('Duplicate encounter identity: ' + p.identity);
        const binding = this.#binding({ stats: p.stats, pools: p.pools });
        if (blocks.has(p.stats)) throw new Error('Distinct encounter StatBlocks required');
        blocks.add(p.stats); bindings.set(p.identity, binding);
        const initiativeStat = integer(p.stats.get(def.initiativeStat));
        integer(initiativeStat + 20);
        return { identity: p.identity, side: p.side, poolKey: p.poolKey, authoredIndex, initiativeStat };
      });
      const state = { encounterKey: key, initiativeStat: def.initiativeStat, participants,
        order: [], removed: [], round: 1, turnIndex: 0, active: true, ended: false, endReason: null };
      const alive = this.#alive(state, bindings);
      for (const p of participants) {
        p.roll = rollDice(this.#random, 1, 20)[0]; p.initiative = integer(p.roll + p.initiativeStat);
      }
      const ranked = [...participants].sort(rank);
      state.order = ranked.map(p => p.identity);
      // Started includes EVERY original roll, even for participants removed below.
      const events = [['encounter.started', { encounterKey: key, round: 1, order: copyData(ranked) }]];
      this.#reconcile(state, alive, events);
      if (state.active) events.push(this.#turn(state));
      return this.#commit(state, bindings, alive, events);
    } finally { this.#busy = false; }
  }
  /**
   * Read live pools without removing entries or advancing the lifecycle.
   * @returns {object} Frozen state with full historical participants, surviving order,
   * removed identities, round/cursor, flags, reason and live aliveness.
   * @throws {Error} Never begun, missing pool/stat or linked service failure.
   */
  currentState() {
    this.#begun();
    return this.#view(this.#state, this.#alive(this.#state));
  }
  /**
   * Read the scheduled turn, not a permission to call the separate combat resolver.
   * A newly depleted current combatant stays scheduled until advance detects it.
   * @returns {string|null} Identity, or null after ending/while no turns remain.
   * @throws {Error} Never begun.
   */
  whoseTurn() { this.#begun(); return this.#state.active && this.#state.order.length ? this.#state.order[this.#state.turnIndex] : null; }
  /**
   * Detect down entries, then schedule the next survivor after the old cursor.
   * With no scheduled survivors, reconcile sides but emit no turn; see revival seam.
   * @returns {object} Frozen resulting view. @throws {Error} Never begun/ended,
   * reentrant operation, pool failure or round overflow; encounter state unchanged.
   */
  advanceTurn() {
    this.#idle(); this.#begun();
    if (!this.#state.active) throw new Error('Encounter ended');
    this.#busy = true;
    try {
      const state = copyData(this.#state); const alive = this.#alive(state); const events = [];
      const previous = [...state.order]; const cursor = state.turnIndex;
      this.#reconcile(state, alive, events);
      if (state.active && state.order.length) {
        // Search the old pass, not a compacted cursor: removing the current or any
        // earlier entry must never skip its successor or invent a round wrap.
        let offset = 1;
        while (offset <= previous.length && !alive.get(previous[(cursor + offset) % previous.length])) offset++;
        if (offset > previous.length) throw new Error('Encounter has no scheduled survivor');
        const index = (cursor + offset) % previous.length;
        if (cursor + offset >= previous.length) {
          state.round = integer(state.round + 1, 1);
          events.push(['encounter.round', { encounterKey: state.encounterKey, round: state.round }]);
        }
        state.turnIndex = state.order.indexOf(previous[index]);
        events.push(this.#turn(state));
      } else if (state.active) {
        // All remaining living actors were previously removed. Keep their sides
        // alive, but never grant an unearned re-entry or duplicate down event.
        state.turnIndex = null;
      }
      return this.#commit(state, this.#bindings, alive, events);
    } finally { this.#busy = false; }
  }
  /**
   * End for game-owned fleeing/cutscenes; never grants rewards or edits pools.
   * @param {string} reason Nonempty game explanation, default 'explicit'.
   * @returns {object} Frozen ended view. @throws {Error} Never begun/ended,
   * invalid reason, reentrancy or pool read failure; no encounter change on error.
   */
  end(reason = 'explicit') {
    this.#idle(); this.#begun(); assertKey(reason);
    if (!this.#state.active) throw new Error('Encounter ended');
    this.#busy = true;
    try {
      const state = copyData(this.#state); const alive = this.#alive(state);
      state.active = false; state.ended = true; state.turnIndex = null;
      state.endReason = { type: 'explicit', reason };
      return this.#commit(state, this.#bindings, alive, [['encounter.ended', {
        encounterKey: state.encounterKey, round: state.round, reason: state.endReason }]]);
    } finally { this.#busy = false; }
  }
  /**
   * Save historical rolls and lifecycle only; never serialize service objects.
   * @returns {object} Detached plain unversioned {encounter}; null means never begun.
   * @throws {Error} Operation in progress. Does not read pools or consume randomness.
   */
  snapshot() { this.#idle(); return { encounter: copyData(this.#state) }; }
  /**
   * Rebind identities AFTER restoring linked stats and pools from the same save.
   * @param {object} input snapshot(). @param {object} services Constructor services
   * plus combatants Map<identity, {stats, pools}>. Extra bindings are harmless.
   * @returns {EncounterSystem} Independent continuation; no events or rerolls.
   * @throws {Error} Malformed/inconsistent save, changed template, missing binding,
   * wrong service type, unopened pool or absent initiative stat. See module contract.
   */
  static restore(input, services) {
    const saved = copyData(input); fields(saved, ['encounter']);
    const system = new EncounterSystem(services);
    if (saved.encounter === null) return system;
    const state = saved.encounter;
    fields(state, ['encounterKey', 'initiativeStat', 'participants', 'order', 'removed', 'round', 'turnIndex', 'active', 'ended', 'endReason']);
    const def = system.#definition(state.encounterKey);
    if (state.initiativeStat !== def.initiativeStat) throw new Error('Encounter initiative stat changed');
    integer(state.round, 1);
    if (typeof state.active !== 'boolean' || typeof state.ended !== 'boolean' || state.active === state.ended) throw new Error('Invalid encounter lifecycle');
    if (!Array.isArray(state.participants) || !state.participants.length || !Array.isArray(state.order) || !Array.isArray(state.removed)) throw new TypeError('Encounter snapshot arrays required');
    if (!(services.combatants instanceof Map)) throw new TypeError('Restore combatants Map required');
    const bindings = new Map(); const blocks = new Set();
    for (const [index, p] of state.participants.entries()) {
      fields(p, ['identity', 'side', 'poolKey', 'authoredIndex', 'initiativeStat', 'roll', 'initiative']);
      assertKey(p.identity); assertKey(p.poolKey); assertKey(p.side);
      if (bindings.has(p.identity)) throw new Error('Duplicate snapshot identity');
      if (!def.sides.includes(p.side) || p.authoredIndex !== index) throw new Error('Invalid snapshot participant');
      integer(p.initiativeStat); integer(p.initiativeStat + 20); integer(p.roll, 1); integer(p.initiative);
      if (p.roll > 20 || p.initiative !== p.roll + p.initiativeStat) throw new Error('Invalid snapshot initiative');
      const binding = system.#binding(services.combatants.get(p.identity));
      if (blocks.has(binding.stats)) throw new Error('Distinct encounter StatBlocks required');
      blocks.add(binding.stats); bindings.set(p.identity, binding);
      // Validate membership without comparing current stats to historical bonuses.
      integer(binding.stats.get(def.initiativeStat));
    }
    const all = new Set();
    for (const id of [...state.order, ...state.removed]) {
      assertKey(id);
      if (!bindings.has(id) || all.has(id)) throw new Error('Invalid snapshot order/removed partition');
      all.add(id);
    }
    if (all.size !== state.participants.length) throw new Error('Incomplete snapshot order/removed partition');
    const ranked = [...state.participants].sort(rank).map(p => p.identity).filter(id => !state.removed.includes(id));
    if (ranked.some((id, index) => id !== state.order[index])) throw new Error('Snapshot order differs from initiative');
    if (state.active) {
      if (state.order.length) {
        integer(state.turnIndex, 0);
        if (state.turnIndex >= state.order.length) throw new Error('Invalid active encounter cursor');
      } else if (state.turnIndex !== null) throw new Error('Empty encounter order has a turn');
      if (state.endReason !== null) throw new Error('Active encounter has an end reason');
    } else {
      if (state.turnIndex !== null) throw new Error('Ended encounter has a turn');
      if (state.endReason?.type === 'explicit') {
        fields(state.endReason, ['type', 'reason']); assertKey(state.endReason.reason);
      } else {
        fields(state.endReason, ['type', 'side']);
        if (state.endReason.type !== 'sideVictory' || (state.endReason.side !== null && !def.sides.includes(state.endReason.side))) throw new Error('Invalid encounter end reason');
      }
    }
    // This checks pools only; it intentionally does not reconcile a pending down.
    // Restore publishes no encounter events. Pool lazy clamps remain pool-owned.
    system.#alive(state, bindings);
    system.#state = state; system.#bindings = bindings;
    return system;
  }
}
