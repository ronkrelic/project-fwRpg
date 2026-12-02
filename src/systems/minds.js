/**
 * Explicit, deterministic state-machine minds over the live entity population.
 * Definitions follow dialogue/crafting: registerBehavior(registry, data), then
 * inject that DefinitionRegistry. A behavior key IS its entity kind; individual
 * variation belongs in kinds, never per-entity overrides or another population.
 * DefinitionRegistry keys are strings: other JSON kinds stay valid population
 * data, but cannot think without an addressable behavior and refuse at use.
 *
 * Shape: {key, name?, entry, states:[{key, intent, transitions?:[{next,
 * conditions?:[...]}]}]}. A key-to-state object is also accepted, like dialogue.
 * Conditions use dialogue's plain-data vocabulary, ANDed in authored order.
 * Perception is game-authored JSON: flags, stats, items, currencies are key maps;
 * activeQuests/completedQuests are key arrays.
 * Missing facts do not match. questNotStarted requires BOTH quest arrays so an
 * omitted perception cannot silently assert a negative fact about the world.
 *
 * One think evaluates at most one transition, first matching edge wins (including
 * on the first call, starting from entry). No cascading, timers, random calls or
 * autonomous loop. Only the state name persists per identity: no perception,
 * intent, history or memories accumulate. Minds choose the verb, the world
 * chooses the object: intents are static JSON, NOT fact templates/parameters.
 * Minds never execute an intent or consult combat, targeting or dialogue.
 *
 * A stored state removed by edited behavior data refuses loudly, never resets:
 * silently choosing entry could repeat an action the saved world already saw.
 * Retire cleanup uses the ordinary EventBus subscription supported by the core;
 * it silently deletes state after the population commits its exit. No changes
 * to entities/events are needed. Thinking is single-authority, not a transaction.
 * @module systems/minds
 */
import { assertKey, copyData, freezeData } from '../core/data.js';

/** Exact owned fields reject typos before mutation or definition insertion. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Minds object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown minds field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing minds field: ' + key);
}
/** Match dialogue flag semantics: strict JSON scalar equality, never truthiness. */
function scalar(value) {
  if (value !== null && !['string', 'boolean', 'number'].includes(typeof value)) throw new TypeError('Mind flag must be a scalar');
  if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('Mind flag must be finite');
}
/** Counts stay exact; stat thresholds may be any finite number. */
function quantity(value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Mind quantity must be a safe integer >= ' + minimum);
}
/** The same fixed condition grammar as dialogue, evaluated against facts only. */
function condition(value) {
  const shapes = {
    questActive: ['quest'], questCompleted: ['quest'], questNotStarted: ['quest'],
    statAtLeast: ['stat', 'value'], statAtMost: ['stat', 'value'],
    hasItem: ['item', 'count'],
    currencyAtLeast: ['currency', 'amount'], flag: ['flag', 'value']
  };
  if (!value || !Object.hasOwn(shapes, value.type)) throw new TypeError('Unknown mind condition type');
  const names = ['type', ...shapes[value.type]];
  fields(value, names, value.type === 'flag' ? ['type', 'flag'] : names);
  for (const key of ['quest', 'stat', 'item', 'currency', 'flag']) if (Object.hasOwn(value, key)) assertKey(value[key]);
  if (value.type === 'flag') { if (Object.hasOwn(value, 'value')) scalar(value.value); }
  else if (Object.hasOwn(value, 'value') && !Number.isFinite(value.value)) throw new TypeError('Mind threshold must be finite');
  if (Object.hasOwn(value, 'count')) quantity(value.count, 1);
  if (Object.hasOwn(value, 'amount')) quantity(value.amount);
}
/** Resolve and validate the complete graph before any state can be installed. */
function definition(data) {
  fields(data, ['key', 'name', 'entry', 'states'], ['key', 'entry', 'states']);
  assertKey(data.key); assertKey(data.entry);
  if (Object.hasOwn(data, 'name') && typeof data.name !== 'string') throw new TypeError('Mind name must be text');
  if (!data.states || typeof data.states !== 'object') throw new TypeError('Mind states required');
  const states = Array.isArray(data.states) ? data.states : Object.entries(data.states).map(([key, state]) => {
    if (state?.key !== key) throw new Error('Mind state map key mismatch: ' + key);
    return state;
  });
  const seen = new Set();
  for (const state of states) {
    fields(state, ['key', 'intent', 'transitions'], ['key', 'intent']); assertKey(state.key);
    if (seen.has(state.key)) throw new Error('Duplicate mind state: ' + state.key);
    seen.add(state.key);
    // copyData at the outer boundary already proved every intent is static JSON.
    if (Object.hasOwn(state, 'transitions') && !Array.isArray(state.transitions)) throw new TypeError('Mind transitions must be an array');
    for (const edge of state.transitions ?? []) {
      fields(edge, ['next', 'conditions'], ['next']); assertKey(edge.next);
      if (Object.hasOwn(edge, 'conditions') && !Array.isArray(edge.conditions)) throw new TypeError('Mind conditions must be an array');
      for (const guard of edge.conditions ?? []) condition(guard);
    }
  }
  if (!seen.has(data.entry)) throw new Error('Missing mind entry: ' + data.entry);
  for (const state of states) for (const edge of state.transitions ?? []) if (!seen.has(edge.next)) throw new Error('Dangling mind state: ' + edge.next);
  return data;
}
/** Validate even unused facts: malformed data never hides behind a failed guard. */
function perception(data) {
  fields(data, ['flags', 'stats', 'items', 'currencies', 'activeQuests', 'completedQuests'], []);
  for (const field of ['flags', 'stats', 'items', 'currencies']) if (Object.hasOwn(data, field)) {
    const map = data[field];
    if (!map || typeof map !== 'object' || Array.isArray(map)) throw new TypeError('Mind fact map required: ' + field);
    for (const [key, value] of Object.entries(map)) {
      assertKey(key);
      if (field === 'flags') scalar(value);
      else if (field === 'stats') { if (!Number.isFinite(value)) throw new TypeError('Mind stat fact must be finite'); }
      else quantity(value);
    }
  }
  for (const field of ['activeQuests', 'completedQuests']) if (Object.hasOwn(data, field)) {
    if (!Array.isArray(data[field])) throw new TypeError('Mind quest facts must be arrays');
    for (const key of data[field]) assertKey(key);
  }
  return data;
}
/** Own-property reads distinguish missing facts from explicit false, zero or null. */
function holds(guard, facts) {
  const has = (map, key) => map !== undefined && Object.hasOwn(map, key);
  switch (guard.type) {
    case 'flag': return has(facts.flags, guard.flag) && facts.flags[guard.flag] === (Object.hasOwn(guard, 'value') ? guard.value : true);
    case 'statAtLeast': return has(facts.stats, guard.stat) && facts.stats[guard.stat] >= guard.value;
    case 'statAtMost': return has(facts.stats, guard.stat) && facts.stats[guard.stat] <= guard.value;
    case 'hasItem': return has(facts.items, guard.item) && facts.items[guard.item] >= guard.count;
    case 'currencyAtLeast': return has(facts.currencies, guard.currency) && facts.currencies[guard.currency] >= guard.amount;
    case 'questActive': return facts.activeQuests?.includes(guard.quest) ?? false;
    case 'questCompleted': return facts.completedQuests?.includes(guard.quest) ?? false;
    case 'questNotStarted': return facts.activeQuests !== undefined && facts.completedQuests !== undefined && !facts.activeQuests.includes(guard.quest) && !facts.completedQuests.includes(guard.quest);
    default: throw new TypeError('Unknown mind condition type');
  }
}
/**
 * Register validated immutable behavior under its kind, exactly like dialogue.
 * @param {object} registry DefinitionRegistry. @param {object} data Authored graph.
 * @returns {object} Frozen behavior. @throws {Error} Invalid JSON/graph or duplicate.
 */
export function registerBehavior(registry, data) {
  const stored = definition(copyData(data));
  return registry.register(stored.key, stored);
}

/** Sole authority for the current behavior state of each thinking live entity. */
export class MindSystem {
  #registry; #entities; #events; #states = new Map(); #busy = false;
  /**
   * @param {object} services Behavior registry, EntityRegistry, ordinary EventBus.
   * @throws {TypeError} Missing services, including ordinary subscription support.
   */
  constructor({ registry, entities, events } = {}) {
    if (typeof registry?.get !== 'function' || typeof entities?.lookup !== 'function'
      || typeof events?.publish !== 'function' || typeof events?.subscribe !== 'function') throw new TypeError('Minds registry, entities and subscription event bus required');
    this.#registry = registry; this.#entities = entities; this.#events = events;
    events.subscribe('entity.retired', ({ identity }) => {
      // No mind event on cleanup: this is not a behavior transition or a tombstone.
      this.#states.delete(identity);
    });
  }
  /**
   * Explicitly perceive and choose, never act. First call starts at entry; first
   * matching outgoing edge may advance it once. Self edges emit no transition.
   * @param {string} identity Live population identity, not a stat/item serial.
   * @param {object} facts Game-authored perception, discarded after this call.
   * @returns {*} Detached frozen intent, exactly the selected state's authored JSON.
   * @throws {Error} Unknown population/kind/state, malformed facts or reentrancy;
   * refusals do not install state or publish. No silent reset after data edits.
   */
  think(identity, facts = {}) {
    if (this.#busy) throw new Error('minds.think: mutation already in progress');
    this.#busy = true;
    try {
      const entity = this.#entities.lookup(identity);
      if (!entity) throw new Error('minds.think: identity is not in live population: ' + String(identity));
      let behavior;
      try { behavior = definition(copyData(this.#registry.get(entity.kind))); }
      catch (cause) { throw new Error('minds.think: behavior for kind ' + JSON.stringify(entity.kind) + ': ' + cause.message, { cause }); }
      if (behavior.key !== entity.kind) throw new Error('minds.think: behavior kind mismatch');
      const states = Array.isArray(behavior.states) ? behavior.states : Object.values(behavior.states);
      const previous = this.#states.get(identity) ?? null;
      const current = previous ?? behavior.entry;
      const state = states.find(value => value.key === current);
      if (!state) throw new Error('minds.think: stored state missing from behavior: ' + current);
      const perceived = perception(copyData(facts));
      const edge = (state.transitions ?? []).find(value => (value.conditions ?? []).every(guard => holds(guard, perceived)));
      const next = edge?.next ?? current;
      const intent = freezeData(copyData(states.find(value => value.key === next).intent));
      // Commit first; isolated ordinary observers see the complete chosen state.
      this.#states.set(identity, next);
      if (previous !== next) this.#events.publish('mind.transitioned', freezeData({ identity, kind: entity.kind, previous, state: next }));
      return intent;
    } finally { this.#busy = false; }
  }
  /** @returns {object} Detached JSON cursor pairs only; no definitions or perceptions. */
  snapshot() { return { states: [...this.#states].map(([identity, state]) => [identity, state]) }; }
  /**
   * Construct silently against the restored population, without thinking or
   * validating current authored graphs: edited/missing states refuse at think.
   * @param {object} snapshot Exact {states:[[identity,state],...]}, no duplicates.
   * @param {object} services Fresh entities, behavior registry and ordinary bus.
   * @returns {MindSystem} Fresh authority with no events replayed.
   * @throws {Error} Malformed cursors or references outside the live population.
   */
  static restore(snapshot, services = {}) {
    const data = copyData(snapshot); fields(data, ['states']);
    if (!Array.isArray(data.states)) throw new TypeError('Invalid mind states');
    const restored = new Map();
    for (const pair of data.states) {
      if (!Array.isArray(pair) || pair.length !== 2) throw new TypeError('Invalid mind cursor');
      const [identity, state] = pair; assertKey(identity); assertKey(state);
      if (restored.has(identity) || !services.entities?.lookup(identity)) throw new Error('minds.restore: duplicate or non-population identity: ' + identity);
      restored.set(identity, state);
    }
    // Validate before subscribing, so malformed snapshots leave no observer behind.
    const minds = new MindSystem(services); minds.#states = restored;
    return minds;
  }
}
