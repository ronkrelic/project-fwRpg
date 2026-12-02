/**
 * Living settlements own authored records, unweighted many-to-many rosters and
 * immutable service catalogs. Towns are not population entities. Only membership
 * refers to the population; provider names are never resolved or owned here.
 * Record cargo and service parameters are copied as plain data, never interpreted.
 * Gates use dialogue conditions against ephemeral, game-authored facts. A gate is
 * an array of ANDed conditions; omission means always available. No roles, history,
 * timers, rewards, transactions or other authorities are hidden in this module.
 * @module systems/settlements
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { SerialIdGenerator } from '../core/identity.js';

/** Exact owned fields reject typos before mutation or definition insertion. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Settlements object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown settlements field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing settlements field: ' + key);
}
/** Match dialogue flag semantics: strict JSON scalar equality, never truthiness. */
function scalar(value) {
  if (value !== null && !['string', 'boolean', 'number'].includes(typeof value)) throw new TypeError('Settlement flag must be a scalar');
  if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('Settlement flag must be finite');
}
/** Counts stay exact; stat thresholds may be any finite number. */
function quantity(value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Settlement quantity must be a safe integer >= ' + minimum);
}
/** The same fixed condition grammar as dialogue, evaluated against facts only. */
function condition(value) {
  const shapes = {
    questActive: ['quest'], questCompleted: ['quest'], questNotStarted: ['quest'],
    statAtLeast: ['stat', 'value'], statAtMost: ['stat', 'value'],
    hasItem: ['item', 'count'],
    currencyAtLeast: ['currency', 'amount'], flag: ['flag', 'value']
  };
  if (!value || !Object.hasOwn(shapes, value.type)) throw new TypeError('Unknown settlement condition type');
  const names = ['type', ...shapes[value.type]];
  fields(value, names, value.type === 'flag' ? ['type', 'flag'] : names);
  for (const key of ['quest', 'stat', 'item', 'currency', 'flag']) if (Object.hasOwn(value, key)) assertKey(value[key]);
  if (value.type === 'flag') { if (Object.hasOwn(value, 'value')) scalar(value.value); }
  else if (Object.hasOwn(value, 'value') && !Number.isFinite(value.value)) throw new TypeError('Settlement threshold must be finite');
  if (Object.hasOwn(value, 'count')) quantity(value.count, 1);
  if (Object.hasOwn(value, 'amount')) quantity(value.amount);
}
/** Validate even unused facts: malformed data never hides behind a failed guard. */
function perception(data) {
  fields(data, ['flags', 'stats', 'items', 'currencies', 'activeQuests', 'completedQuests'], []);
  for (const field of ['flags', 'stats', 'items', 'currencies']) if (Object.hasOwn(data, field)) {
    const map = data[field];
    if (!map || typeof map !== 'object' || Array.isArray(map)) throw new TypeError('Settlement fact map required: ' + field);
    for (const [key, value] of Object.entries(map)) {
      assertKey(key);
      if (field === 'flags') scalar(value);
      else if (field === 'stats') { if (!Number.isFinite(value)) throw new TypeError('Settlement stat fact must be finite'); }
      else quantity(value);
    }
  }
  for (const field of ['activeQuests', 'completedQuests']) if (Object.hasOwn(data, field)) {
    if (!Array.isArray(data[field])) throw new TypeError('Settlement quest facts must be arrays');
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
    default: throw new TypeError('Unknown settlement condition type');
  }
}

/** Validate only record envelope; authored cargo has no framework semantics. */
function record(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)
    || typeof data.name !== 'string' || !Object.hasOwn(data, 'kind')) throw new TypeError('Settlement record requires name and kind');
  return freezeData(data);
}
/** Validate owned catalog fields, never read provider targets or parameters. */
function service(data) {
  fields(data, ['name', 'gate', 'providers', 'parameters'], ['name']);
  assertKey(data.name);
  if (Object.hasOwn(data, 'gate')) {
    if (!Array.isArray(data.gate)) throw new TypeError('Settlement gate must be conditions array');
    for (const guard of data.gate) condition(guard);
  }
  if (Object.hasOwn(data, 'providers')) {
    if (!Array.isArray(data.providers)) throw new TypeError('Settlement providers must be names');
    for (const name of data.providers) assertKey(name);
  }
  return freezeData(data);
}

/** Single authority: a map of live records, each with its roster and catalog. */
export class SettlementSystem {
  #records = new Map(); #ids; #entities; #events; #busy = false;
  /** Inject ordinary population/events, with a dedicated durable serial namespace. */
  constructor({ entities, events, ids = new SerialIdGenerator('settlement') } = {}) {
    if (typeof entities?.lookup !== 'function' || typeof events?.publish !== 'function'
      || typeof events?.subscribe !== 'function') throw new TypeError('Settlements population and subscription bus required');
    if (typeof ids?.next !== 'function' || typeof ids?.snapshot !== 'function') throw new TypeError('Settlements generator required');
    this.#entities = entities; this.#events = events; this.#ids = ids;
    // Ordinary retirement is already committed. Remove only matching memberships,
    // silently, even during a receipt listener: no second population or tombstone.
    events.subscribe('entity.retired', ({ identity }) => {
      for (const town of this.#records.values()) town.members.delete(identity);
    });
  }
  /** Unknown settlement errors identify the calling operation. */
  #town(identity, operation) {
    const town = this.#records.get(identity);
    if (!town) throw new Error('settlements.' + operation + ': unknown settlement ' + String(identity));
    return town;
  }
  /** Serialize mutations across ordinary observers; receipts follow committed state. */
  #mutate(operation, action) {
    if (this.#busy) throw new Error('settlements.' + operation + ': mutation already in progress');
    this.#busy = true;
    try { return action(); } finally { this.#busy = false; }
  }
  /** Publish a deeply frozen, detached ordinary receipt, not another state store. */
  #emit(topic, data) { this.#events.publish('settlement.' + topic, freezeData(copyData(data))); }
  /** Mint only after validating/copying data; returns the fresh settlement identity. */
  found(data) {
    return this.#mutate('found', () => {
      const authored = record(copyData(data)); const identity = this.#ids.next();
      this.#records.set(identity, { data: authored, members: new Set(), catalog: new Map() });
      this.#emit('founded', { identity, data: authored }); return identity;
    });
  }
  /** Replace authored record in place; membership and catalog retain identity. */
  update(identity, data) {
    return this.#mutate('update', () => {
      const town = this.#town(identity, 'update'); const authored = record(copyData(data));
      const previous = town.data; town.data = authored;
      this.#emit('updated', { identity, previous, data: authored });
    });
  }
  /** Delete the entire live settlement, not its durable allocator high-water mark. */
  dissolve(identity) {
    return this.#mutate('dissolve', () => {
      const town = this.#town(identity, 'dissolve'); this.#records.delete(identity);
      this.#emit('dissolved', { identity, data: town.data });
    });
  }
  /** Join once, only with a live population identity; no roles or exclusivity. */
  join(settlement, identity) {
    return this.#mutate('join', () => {
      const town = this.#town(settlement, 'join');
      if (!this.#entities.lookup(identity)) throw new Error('settlements.join: identity is not in live population: ' + String(identity));
      if (town.members.has(identity)) throw new Error('settlements.join: already a member');
      town.members.add(identity); this.#emit('joined', { settlement, identity });
    });
  }
  /** Leave loudly when absent, preventing unnoticed membership authoring mistakes. */
  leave(settlement, identity) {
    return this.#mutate('leave', () => {
      const town = this.#town(settlement, 'leave');
      if (!town.members.delete(identity)) throw new Error('settlements.leave: not a member');
      this.#emit('left', { settlement, identity });
    });
  }
  /** Offer a unique service name; remove then offer to re-author an entry. */
  offer(settlement, data) {
    return this.#mutate('offer', () => {
      const town = this.#town(settlement, 'offer'); const entry = service(copyData(data));
      if (town.catalog.has(entry.name)) throw new Error('settlements.offer: duplicate service ' + entry.name);
      town.catalog.set(entry.name, entry); this.#emit('offered', { settlement, service: entry });
    });
  }
  /** Explicitly withdraw one catalog entry; no provider authority is consulted. */
  remove(settlement, name) {
    return this.#mutate('remove', () => {
      const town = this.#town(settlement, 'remove'); const entry = town.catalog.get(name);
      if (!entry) throw new Error('settlements.remove: unknown service ' + String(name));
      town.catalog.delete(name); this.#emit('removed', { settlement, service: entry });
    });
  }
  /** Return immutable authored data, or null for an absent settlement. */
  lookup(identity) { return this.#records.get(identity)?.data ?? null; }
  /** Read roster in join order, detached and frozen. */
  members(settlement) { return Object.freeze([...this.#town(settlement, 'members').members]); }
  /** Reverse membership is derived from the sole roster authority, never cached. */
  settlements(identity) { return Object.freeze([...this.#records].filter(([, town]) => town.members.has(identity)).map(([id]) => id)); }
  /** Count live settlements, or members when a settlement identity is supplied. */
  count(settlement) { return settlement === undefined ? this.#records.size : this.#town(settlement, 'count').members.size; }
  /** Counts derived on demand: settlement, membership-edge and offered-service totals. */
  counts() {
    let members = 0; let services = 0;
    for (const town of this.#records.values()) { members += town.members.size; services += town.catalog.size; }
    return Object.freeze({ settlements: this.#records.size, members, services });
  }
  /** Filter gates only. Parameters and provider names are returned unchanged. */
  services(settlement, facts = {}) {
    const town = this.#town(settlement, 'services'); const input = perception(copyData(facts));
    return Object.freeze([...town.catalog.values()].filter(entry => (entry.gate ?? []).every(guard => holds(guard, input))));
  }
  /** Persist only live state and the independent allocator; no historical debris. */
  snapshot() {
    return copyData({ identity: this.#ids.snapshot(), records: [...this.#records].map(([identity, town]) => ({
      identity, data: town.data, members: [...town.members], catalog: [...town.catalog.values()]
    })) });
  }
  /**
   * Validate into detached maps before subscribing. Restore constructs a fresh,
   * silent authority with future ordinary retirement cleanup, never replays joins.
   * Population must already be restored. Malformed saves leave live peers alone.
   */
  static restore(snapshot, services = {}) {
    const state = copyData(snapshot); fields(state, ['identity', 'records']);
    fields(state.identity, ['prefix', 'nextSerial']);
    const ids = new SerialIdGenerator(state.identity.prefix, state.identity.nextSerial);
    if (!Array.isArray(state.records)) throw new TypeError('Invalid settlements records');
    const records = new Map();
    for (const row of state.records) {
      fields(row, ['identity', 'data', 'members', 'catalog']);
      const serial = typeof row.identity === 'string' ? Number(row.identity.slice(state.identity.prefix.length + 1)) : NaN;
      if (row.identity !== state.identity.prefix + ':' + serial || !Number.isSafeInteger(serial)
        || serial < 1 || serial >= state.identity.nextSerial || records.has(row.identity)) throw new Error('settlements.restore: invalid identity');
      if (!Array.isArray(row.members) || !Array.isArray(row.catalog)) throw new TypeError('Invalid settlement roster/catalog');
      const town = { data: record(row.data), members: new Set(), catalog: new Map() };
      for (const identity of row.members) {
        if (!services.entities?.lookup(identity) || town.members.has(identity)) throw new Error('settlements.restore: duplicate or non-population member');
        town.members.add(identity);
      }
      for (const data of row.catalog) {
        const entry = service(data);
        if (town.catalog.has(entry.name)) throw new Error('settlements.restore: duplicate service');
        town.catalog.set(entry.name, entry);
      }
      records.set(row.identity, town);
    }
    const restored = new SettlementSystem({ ...services, ids }); restored.#records = records;
    return restored;
  }
}
