/**
 * Sole headless interface-state authority. Renders nothing; hosts supply views.
 * Hotbar is the first section: quick-access pointers, never another ability,
 * inventory or casting authority. No DOM, layout, HUD or menu implementation.
 * OWNER RULING: FREE REBINDING is player agency. Any slot may become either
 * kind at any time; no locks, type locks, preparation or clear-first ceremony.
 * The honesty laws alone apply: known ability, present serial, one thing per
 * slot and one slot per thing within each character's belt.
 *
 * LearnedSystem is already PER CHARACTER. Inject a Map from character keys to
 * their real LearnedSystem instances; knows(key) means castable knowledge there.
 * Knowledge is permanent: learned has no unlearn, respec or revocation path.
 * Ability pointers therefore cannot go stale by construction. This belt never
 * casts; callers still route execution through the existing casting gates.
 *
 * Item slots are pointers into ONE watched ledger, never copies of inventory.
 * Referential integrity is not a hidden gameplay cascade: a pointer must not
 * lie when its serial departs. Real consumption and banking both publish the
 * underlying item.removed; banking installs BOTH ledgers before that event.
 * Check the watched ledger, not merely an event serial: shared buses also carry
 * other ledgers' notices, and a transaction may remove several serials at once.
 *
 * Selection is volatile like targeting: which button the thumb is on does not
 * survive a save. Bindings and authored slot count do. Slot indices are zero
 * based. Hand-editors: save between verbs; swap all restored peers together.
 * Observers may read but MUST NOT mutate linked authorities during publication.
 * Notifications are synchronous after commit; listener failure is not rollback.
 * @module systems/ui
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { InventoryLedger } from './items.js';
import { LearnedSystem } from './learned.js';

/** Closed records catch hand-edited typos before they become silent policy. */
function fields(value, names) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== names.length
    || names.some(key => !Object.hasOwn(value, key))) throw new TypeError('Invalid hotbar fields');
}
/** Positive safe sizes keep every authored slot address exact. */
function size(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError('Hotbar slot count must be a positive safe integer');
}
/** Compare identity within kind; an ability key is never an item serial alias. */
function same(left, right) {
  return left !== null && left.kind === right.kind
    && (right.kind === 'ability' ? left.key === right.key : left.serial === right.serial);
}

/** Sole belt authority; linked knowledge and ledger services retain their state. */
export class UISystem {
  // The section view is behavior only; all persistent/volatile state remains here.
  #sections;
  /** Stable headless section capabilities; never a renderer or a second state copy. */
  get sections() { return this.#sections; }
  /** First interface section, also reachable through section('hotbar'). */
  get hotbar() { return this.#sections.hotbar; }
  /** Resolve an authored section explicitly; unknown names never create state. */
  section(name) {
    assertKey(name);
    if (!Object.hasOwn(this.#sections, name)) throw new Error('Unknown UI section: ' + name);
    return this.#sections[name];
  }
  #events; #ledger; #learned; #slotCount; #bars = new Map(); #selected = new Map(); #busy = false;
  /**
   * Author one size for each character's independent belt; start with empty slots.
   * @param {object} options {slotCount,ledger,learned:Map<character,LearnedSystem>,events:EventBus}.
   * @returns {UISystem} Empty belts. @throws {Error} Invalid size, peers or keys.
   * The events bus must receive the watched ledger's ordinary notifications.
   */
  constructor({ slotCount, ledger, learned, events } = {}) {
    // Section capability objects contain no mutable data. Future sections join this
    // table and the closed save envelope, each with one owner and explicit verbs.
    const hotbar = Object.freeze(Object.fromEntries(
      ['bind', 'unbind', 'select', 'cycle', 'list', 'ready', 'occupied', 'free']
        .map(name => [name, (...args) => this[name](...args)])));
    this.#sections = Object.freeze({ hotbar });
    size(slotCount);
    if (!(ledger instanceof InventoryLedger)) throw new TypeError('Hotbar InventoryLedger required');
    if (!(learned instanceof Map)) throw new TypeError('Hotbar per-character learned Map required');
    if (typeof events?.publish !== 'function' || typeof events?.subscribe !== 'function') throw new TypeError('Hotbar events require publish and subscribe');
    this.#learned = new Map(learned);
    for (const [character, authority] of this.#learned) {
      assertKey(character);
      if (!(authority instanceof LearnedSystem)) throw new TypeError('Hotbar LearnedSystem required for ' + character);
      this.#bars.set(character, Array(slotCount).fill(null));
    }
    this.#slotCount = slotCount; this.#ledger = ledger; this.#events = events;
    // Subscribe once, after service validation. Permanent knowledge needs no listener.
    events.subscribe('item.removed', () => this.#clearMissing());
  }
  /** Refuse recursive mutation and snapshots of an in-flight publication. */
  #idle() { if (this.#busy) throw new Error('Hotbar operation already in progress'); }
  /** Resolve exact characters; pure reads never create an empty belt as a side effect. */
  #bar(character) {
    assertKey(character);
    if (!this.#bars.has(character)) throw new Error('Unknown hotbar character: ' + character);
    return this.#bars.get(character);
  }
  /** Unknown, fractional and out-of-range slots all refuse before any mutation. */
  #slot(character, slot) {
    const bar = this.#bar(character);
    if (!Number.isSafeInteger(slot) || slot < 0 || slot >= this.#slotCount) throw new RangeError('Unknown hotbar slot: ' + slot);
    return bar;
  }
  /** The two honesty gates consult real authorities, never cached eligibility. */
  #binding(character, input) {
    const binding = copyData(input);
    if (binding?.kind === 'ability') {
      fields(binding, ['kind', 'key']); assertKey(binding.key);
      if (!this.#learned.get(character).knows(binding.key)) throw new Error('Ability not known: ' + binding.key);
    } else if (binding?.kind === 'item') {
      fields(binding, ['kind', 'serial']); assertKey(binding.serial);
      if (!this.#ledger.getInstance(binding.serial)) throw new Error('Item serial not in watched ledger: ' + binding.serial);
    } else throw new Error('Unknown hotbar binding kind');
    return freezeData(binding);
  }
  /** Freeze receipts before writing; observers see committed state under the guard. */
  #notify(topic, receipt, commit) {
    const frozen = freezeData(copyData(receipt)); this.#busy = true;
    try { commit(); this.#events.publish(topic, frozen); return frozen; }
    finally { this.#busy = false; }
  }
  /** Referential integrity: install ALL clears before the first clear observer runs. */
  #clearMissing() {
    this.#idle(); const cleared = [];
    for (const [character, bar] of this.#bars) {
      for (const [slot, binding] of bar.entries()) {
        if (binding?.kind === 'item' && !this.#ledger.getInstance(binding.serial)) {
          cleared.push(freezeData({ character, slot, binding, reason: 'item.removed' }));
        }
      }
    }
    if (!cleared.length) return;
    this.#busy = true;
    try {
      for (const { character, slot } of cleared) {
        this.#bars.get(character)[slot] = null;
        if (this.#selected.get(character) === slot) this.#selected.delete(character);
      }
      for (const receipt of cleared) this.#events.publish('hotbar.cleared', receipt);
    } finally { this.#busy = false; }
  }
  /**
   * Bind or freely replace either kind, preserving selection when the slot stays full.
   * @param {string} character Belt owner. @param {number} slot Zero-based index.
   * @param {object} binding Exact {kind:'ability',key} or {kind:'item',serial}.
   * @returns {object} Frozen {character,slot,binding,previousBinding} receipt.
   * @throws {Error} Unknown character/slot/kind, failed gate, duplicate or reentry; no writes.
   */
  bind(character, slot, binding) {
    this.#idle(); const bar = this.#slot(character, slot); const next = this.#binding(character, binding);
    if (bar.some((entry, index) => index !== slot && same(entry, next))) throw new Error('Thing already bound to another hotbar slot');
    return this.#notify('hotbar.bound', { character, slot, binding: next, previousBinding: bar[slot] }, () => { bar[slot] = next; });
  }
  /**
   * Empty one occupied slot. No other binding or linked authority changes.
   * @param {string} character Belt owner. @param {number} slot Zero-based index.
   * @returns {object} Frozen {character,slot,binding} removed pointer.
   * @throws {Error} Unknown/empty slot, character or reentry; no writes.
   */
  unbind(character, slot) {
    this.#idle(); const bar = this.#slot(character, slot); const binding = bar[slot];
    if (binding === null) throw new Error('Empty hotbar slot');
    return this.#notify('hotbar.unbound', { character, slot, binding }, () => {
      bar[slot] = null;
      // A ready pointer cannot outlive its occupied slot, even for explicit unbind.
      if (this.#selected.get(character) === slot) this.#selected.delete(character);
    });
  }
  /**
   * Ready any occupied slot; no lock or cast side effect is implied.
   * @param {string} character Belt owner. @param {number} slot Zero-based index.
   * @returns {object} Frozen {character,slot,binding,previousSlot}; null on first selection.
   * @throws {Error} Unknown/empty slot, character or reentry; no writes.
   */
  select(character, slot) {
    this.#idle(); const bar = this.#slot(character, slot);
    if (bar[slot] === null) throw new Error('Empty hotbar slot');
    return this.#notify('hotbar.selected', { character, slot, binding: bar[slot], previousSlot: this.#selected.get(character) ?? null },
      () => { this.#selected.set(character, slot); });
  }
  /**
   * Advance through occupied slots, wrapping. With no selection start at slot zero.
   * @param {string} character Belt owner. @returns {object} select() receipt.
   * @throws {Error} Nothing bound, unknown character or reentry; no writes.
   */
  cycle(character) {
    this.#idle(); const bar = this.#bar(character); const start = this.#selected.get(character) ?? -1;
    for (let step = 1; step <= this.#slotCount; step++) {
      const slot = (start + step) % this.#slotCount;
      if (bar[slot] !== null) return this.select(character, slot);
    }
    throw new Error('Nothing bound on hotbar');
  }
  /**
   * List every slot in authored order without allocating persistent empty state.
   * @param {string} character Belt owner. @returns {object[]} Deeply frozen {slot,binding} rows.
   * @throws {Error} Unknown/invalid character. Safe during publication.
   */
  list(character) { return freezeData(copyData(this.#bar(character).map((binding, slot) => ({ slot, binding })))); }
  /**
   * Read volatile selection and its CURRENT binding (including a freely rebound kind).
   * @param {string} character Belt owner. @returns {object|null} Frozen {slot,binding} or null.
   * @throws {Error} Unknown/invalid character. Never selects or repairs anything.
   */
  ready(character) {
    const bar = this.#bar(character); const slot = this.#selected.get(character);
    return slot === undefined ? null : freezeData(copyData({ slot, binding: bar[slot] }));
  }
  /**
   * Derive occupied rows from the sole belt state, never a maintained second index.
   * @param {string} character Belt owner. @returns {object[]} Frozen occupied {slot,binding} rows.
   * @throws {Error} Unknown/invalid character. No mutation or notifications.
   */
  occupied(character) { return freezeData(this.list(character).filter(row => row.binding !== null)); }
  /**
   * Derive free indices without silently choosing one for the player.
   * @param {string} character Belt owner. @returns {number[]} Frozen free slot indices.
   * @throws {Error} Unknown/invalid character. No mutation or notifications.
   */
  free(character) { return freezeData(this.list(character).filter(row => row.binding === null).map(row => row.slot)); }
  /**
   * Save the authored size and per-character bindings ONLY; never selection.
   * @returns {object} Deeply frozen {sections:{hotbar:{slotCount,characters}}} JSON.
   * @throws {Error} In-flight operation; save between complete verbs.
   */
  snapshot() {
    this.#idle();
    return freezeData(copyData({ sections: { hotbar: { slotCount: this.#slotCount,
      characters: [...this.#bars].map(([character, bindings]) => ({ character, bindings })) } } }));
  }
  /**
   * Preflight a detached save, then subscribe a fresh belt to fresh linked peers.
   * @param {object} input Exact snapshot. @param {object} services ledger, learned Map, events.
   * @returns {UISystem} Fresh authority with NO selection and no replayed events.
   * @throws {Error} Malformed/duplicate rows, missing peers, stale pointers or failed gates.
   * Hand-editors: validate using an isolated bus BEFORE installing any subscription
   * on the live bus, so malformed restores leave no orphan listeners behind.
   */
  static restore(input, services) {
    const envelope = copyData(input); fields(envelope, ['sections']);
    fields(envelope.sections, ['hotbar']);
    const state = envelope.sections.hotbar; fields(state, ['slotCount', 'characters']); size(state.slotCount);
    if (!Array.isArray(state.characters)) throw new TypeError('Hotbar characters array required');
    const staged = new UISystem({ ...services, slotCount: state.slotCount,
      events: { publish: () => [], subscribe: () => () => false } });
    const seen = new Set();
    for (const row of state.characters) {
      fields(row, ['character', 'bindings']); staged.#bar(row.character);
      if (seen.has(row.character)) throw new Error('Duplicate hotbar character');
      seen.add(row.character);
      if (!Array.isArray(row.bindings) || row.bindings.length !== state.slotCount) throw new Error('Hotbar bindings must match slot count');
      row.bindings.forEach((binding, slot) => { if (binding !== null) staged.bind(row.character, slot, binding); });
    }
    if (seen.size !== staged.#bars.size) throw new Error('Missing hotbar character');
    const result = new UISystem({ ...services, slotCount: state.slotCount });
    result.#bars = staged.#bars;
    return result;
  }
}

/**
 * Opt-in SaveGame seam for custom manifests, matching withMovement/withCombat.
 * @param {object} manifest Entries must include items and learned, but not ui.
 * @param {UISystem} ui Sole interface authority. @returns {object} New manifest.
 * services.ui supplies {learned:Map,events}, preferably a factory from restored
 * peers. Ledger ALWAYS comes from restored.items; no stale supplied ledger wins.
 * Keep encounters last; do not mutate the caller's authoring arrays.
 */
export function withUI(manifest, ui) {
  const keys = manifest?.entries?.map(entry => entry.key) ?? [];
  if (!(ui instanceof UISystem) || keys.includes('ui')
    || !['items', 'learned'].every(key => keys.includes(key))) throw new TypeError('UI manifest requires items, learned and unique ui');
  const restoreOrder = [...manifest.restoreOrder];
  const index = restoreOrder.includes('encounters') ? restoreOrder.indexOf('encounters') : restoreOrder.length;
  if (['items', 'learned'].some(key => restoreOrder.indexOf(key) < 0 || restoreOrder.indexOf(key) >= index)) throw new TypeError('UI restore dependency order');
  restoreOrder.splice(index, 0, 'ui');
  return { entries: [...manifest.entries, { key: 'ui', snapshot: () => ui.snapshot(),
    restore: (state, context) => {
      const supplied = context.services.ui;
      const options = typeof supplied === 'function' ? supplied(context.restored) : supplied;
      if (typeof options?.events?.subscribe !== 'function') throw new TypeError('UI restore subscription bus required');
      return UISystem.restore(state, { ...options, ledger: context.restored.items, events: {
        publish: context.events.publish, subscribe: options.events.subscribe.bind(options.events)
      } });
    } }], saveOrder: [...manifest.saveOrder, 'ui'], restoreOrder };
}
