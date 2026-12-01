/**
 * Explicit, per-character dialogue over immutable JSON definitions.
 * Nodes are an array or a key-to-node object (map keys must equal node.key).
 * Each node has {key, speaker, lines, choices} OR {key, speaker, lines, terminal:true}.
 * Choices have {key?, text?, next} OR {key?, text?, end:true}, plus optional
 * conditions/effects arrays. Text is opaque: even empty strings are valid.
 * References to other authorities resolve at use, not definition registration.
 *
 * Conditions are ANDed against live authorities on EVERY read and choose. Numeric
 * choice indices are original authored indices, never filtered-list positions.
 * Prefer presentation choice.key: generated keys are nodeKey:index when omitted.
 * Keys/indices belong to the current node, not to an earlier conversation.
 * Flag values are JSON scalars (null, boolean, string, finite number), compared
 * strictly; a flag condition without value means true, NOT merely present/truthy.
 * Missing flags never match, including a comparison with null or false.
 *
 * Effects execute in authored order, without pretending independent authorities
 * support rollback. On failure, prior successful effects remain, the failed real
 * authority keeps its own validation guarantees, and later effects do not run.
 * Cleanup ends the conversation with reason effectFailed and throws an Error
 * carrying cause and appliedEffects. No automatic retry or replay is offered.
 * A game must inspect that receipt before deliberately beginning again: starting
 * a tree again can grant its rewards again. Use flags/quest conditions for one-time
 * authored rewards. Never mutate injected authorities from synchronous observers;
 * observers may read. Inject authorities with the real systems' fail-before-write
 * contract; a custom service which mutates then throws cannot be repaired here.
 *
 * Conversations have no position memory. begin always starts at entry; terminal
 * nodes are returned once on entry and immediately end. current is a pure read.
 * Save all authorities between operations. Only flags persist: a mid-conversation
 * save/load ends it, with no events or payouts on restore. A game may re-begin.
 * Snapshots are plain and unversioned; versioning is deferred until rendering era.
 * Hand-editing: keep these fixed vocabularies small; do not add executable data,
 * formulas, hidden subscriptions or duplicated authority state.
 * @module systems/dialogue
 */
import { assertKey, copyData, freezeData } from '../core/data.js';

/** Reject unknown/missing owned fields before any registration or mutation. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Dialogue object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown dialogue field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing dialogue field: ' + key);
}
/** Scalar equality is deliberately unsurprising for hand-authored flags. */
function scalar(value) {
  if (value !== null && !['string', 'boolean', 'number'].includes(typeof value)) throw new TypeError('Flag value must be a JSON scalar');
  if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError('Flag number must be finite');
}
/** Keep quantities safe; the recipient still owns capacity, caps and arithmetic. */
function quantity(value, minimum = 0) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Dialogue quantity must be a safe integer >= ' + minimum);
}
/** No coercion for display strings, including speaker labels. */
function text(value) { if (typeof value !== 'string') throw new TypeError('Dialogue text must be a string'); }
/** Validate a fixed condition/effect recipe, never executable expressions. */
function recipe(value, effect) {
  const shapes = effect ? {
    startQuest: ['quest'], grantXp: ['amount'], giveItem: ['item', 'count'],
    giveCurrency: ['currency', 'amount'], setFlag: ['flag', 'value']
  } : {
    questActive: ['quest'], questCompleted: ['quest'], questNotStarted: ['quest'],
    statAtLeast: ['stat', 'value'], statAtMost: ['stat', 'value'],
    hasItem: ['item', 'count'], currencyAtLeast: ['currency', 'amount'], flag: ['flag', 'value']
  };
  if (!value || !Object.hasOwn(shapes, value.type)) throw new TypeError('Unknown dialogue ' + (effect ? 'effect' : 'condition') + ' type');
  const names = ['type', ...shapes[value.type]];
  fields(value, names, value.type === 'flag' ? ['type', 'flag'] : names);
  for (const key of ['quest', 'stat', 'item', 'currency', 'flag']) if (Object.hasOwn(value, key)) assertKey(value[key]);
  if (value.type === 'flag' || value.type === 'setFlag') {
    if (Object.hasOwn(value, 'value')) scalar(value.value);
  } else if (Object.hasOwn(value, 'value') && !Number.isFinite(value.value)) throw new TypeError('Stat threshold must be finite');
  if (Object.hasOwn(value, 'count')) quantity(value.count, 1);
  if (Object.hasOwn(value, 'amount')) quantity(value.amount);
}
/** Validate once at registration and again when a generic registry is injected. */
function definition(data) {
  fields(data, ['key', 'name', 'entry', 'nodes'], ['key', 'entry', 'nodes']);
  assertKey(data.key); assertKey(data.entry);
  if (Object.hasOwn(data, 'name')) text(data.name);
  if (!data.nodes || typeof data.nodes !== 'object') throw new TypeError('Dialogue nodes must be an array or map');
  const nodes = Array.isArray(data.nodes) ? data.nodes : Object.values(data.nodes);
  const seen = new Set();
  for (const node of nodes) {
    fields(node, ['key', 'speaker', 'lines', 'choices', 'terminal'], ['key', 'speaker', 'lines']);
    assertKey(node.key);
    if (seen.has(node.key)) throw new Error('Duplicate dialogue node: ' + node.key);
    seen.add(node.key); text(node.speaker);
    if (!Array.isArray(node.lines)) throw new TypeError('Dialogue lines must be an array');
    node.lines.forEach(text);
    const terminal = Object.hasOwn(node, 'terminal');
    if (terminal ? node.terminal !== true || Object.hasOwn(node, 'choices') : !Array.isArray(node.choices)) throw new TypeError('Node needs choices OR terminal:true');
    if (!terminal) {
      const choices = new Set();
      for (const [index, choice] of node.choices.entries()) {
        fields(choice, ['key', 'text', 'next', 'end', 'conditions', 'effects'], []);
        const key = choice.key ?? node.key + ':' + index;
        assertKey(key);
        if (choices.has(key)) throw new Error('Duplicate dialogue choice: ' + key);
        choices.add(key);
        if (Object.hasOwn(choice, 'key')) assertKey(choice.key);
        if (Object.hasOwn(choice, 'text')) text(choice.text);
        if (Object.hasOwn(choice, 'end') ? choice.end !== true || Object.hasOwn(choice, 'next') : !Object.hasOwn(choice, 'next')) throw new TypeError('Choice needs next OR end:true');
        if (Object.hasOwn(choice, 'next')) assertKey(choice.next);
        for (const field of ['conditions', 'effects']) if (Object.hasOwn(choice, field)) {
          if (!Array.isArray(choice[field])) throw new TypeError('Dialogue ' + field + ' must be an array');
          for (const value of choice[field]) recipe(value, field === 'effects');
        }
      }
    }
  }
  if (!Array.isArray(data.nodes)) for (const [key, node] of Object.entries(data.nodes)) if (key !== node.key) throw new Error('Dialogue node map key mismatch');
  if (!seen.has(data.entry)) throw new Error('Missing dialogue entry node: ' + data.entry);
  for (const node of nodes) for (const choice of node.choices ?? []) if (choice.next !== undefined && !seen.has(choice.next)) throw new Error('Dangling dialogue node: ' + choice.next);
  // Normalize only our detached copy; the registry remains the definition owner.
  data.nodes = nodes;
  return data;
}

/**
 * Validate and register a detached dialogue definition through the core registry.
 * @param {object} registry DefinitionRegistry. @param {object} data JSON tree.
 * @returns {object} Deeply frozen registered tree with nodes normalized to an array.
 * @throws {Error} Invalid JSON/shape/reference/vocabulary or duplicate keys.
 */
export function registerDialogue(registry, data) {
  const stored = definition(copyData(data));
  return registry.register(stored.key, stored);
}

/** One character's transient conversation and persistent scalar story flags. */
export class DialogueRunner {
  #registry; #events; #stats; #ledger; #leveling; #quests;
  #flags = new Map(); #tree = null; #node = null; #busy = false;

  /**
   * Inject services; optional authorities are needed only by recipes using them.
   * @param {object} services Registry/events and optional stats/ledger/leveling/quests.
   * @returns {DialogueRunner} Idle runner with no flags.
   * @throws {TypeError} Missing registry or event bus. Other services error at use.
   */
  constructor({ registry, events, stats, ledger, leveling, quests } = {}) {
    if (typeof registry?.get !== 'function' || typeof events?.publish !== 'function') throw new TypeError('Dialogue registry and event bus required');
    this.#registry = registry; this.#events = events; this.#stats = stats;
    this.#ledger = ledger; this.#leveling = leveling; this.#quests = quests;
  }
  /** Prevent observers from starting a second mutation inside an ordered payout. */
  #idle() { if (this.#busy) throw new Error('Dialogue mutation already in progress'); }
  /** Resolve a required method at the use boundary, not at construction. */
  #service(service, method, name) {
    if (typeof service?.[method] !== 'function') throw new TypeError('Dialogue requires ' + name + '.' + method);
    return service;
  }
  /** Evaluate every authored condition; missing services must not hide behind AND. */
  #available(choice) {
    return (choice.conditions ?? []).map(value => {
      switch (value.type) {
        case 'questActive': return this.#service(this.#quests, 'listActive', 'QuestLog').listActive().includes(value.quest);
        case 'questCompleted': return this.#service(this.#quests, 'listCompleted', 'QuestLog').listCompleted().includes(value.quest);
        case 'questNotStarted': {
          const active = this.#service(this.#quests, 'listActive', 'QuestLog').listActive();
          const completed = this.#service(this.#quests, 'listCompleted', 'QuestLog').listCompleted();
          return !active.includes(value.quest) && !completed.includes(value.quest);
        }
        case 'statAtLeast': return this.#service(this.#stats, 'get', 'StatBlock').get(value.stat) >= value.value;
        case 'statAtMost': return this.#service(this.#stats, 'get', 'StatBlock').get(value.stat) <= value.value;
        case 'hasItem': return this.#service(this.#ledger, 'count', 'InventoryLedger').count(value.item) >= value.count;
        case 'currencyAtLeast': return this.#service(this.#ledger, 'currency', 'InventoryLedger').currency(value.currency) >= value.amount;
        case 'flag': return this.#flags.has(value.flag) && this.#flags.get(value.flag) === (Object.hasOwn(value, 'value') ? value.value : true);
        default: throw new TypeError('Unknown dialogue condition type');
      }
    }).every(Boolean);
  }
  /** Return a detached, frozen view; indices never change when neighbors hide. */
  #presentation(tree, node) {
    return freezeData(copyData({ dialogueKey: tree.key, nodeKey: node.key, speaker: node.speaker,
      lines: node.lines, terminal: node.terminal === true,
      choices: (node.choices ?? []).map((choice, index) => ({ choice, index })).filter(({ choice }) => this.#available(choice))
        .map(({ choice, index }) => ({ key: choice.key ?? node.key + ':' + index, index,
          ...(choice.text === undefined ? {} : { text: choice.text }) })) }));
  }
  /** Lifecycle notifications own no state in the injected authorities. */
  #emit(topic, data) {
    this.#events.publish(topic, freezeData(copyData({ ...data, flags: Object.fromEntries(this.#flags) })));
  }
  /** Commit cleanup BEFORE notifying listeners, including failure cleanup. */
  #finish(reason) {
    if (!this.#tree) return false;
    const data = { dialogueKey: this.#tree.key, nodeKey: this.#node.key, reason };
    this.#tree = null; this.#node = null;
    this.#emit('dialogue.ended', data);
    return true;
  }
  /** Commit a node entry; a terminal presentation is returned even though idle. */
  #enter(tree, node, view) {
    this.#tree = tree; this.#node = node;
    this.#emit('dialogue.node', { dialogueKey: tree.key, nodeKey: node.key });
    if (node.terminal) this.#finish('terminal');
    return view;
  }
  /**
   * Open at entry every time. A live conversation must be explicitly ended first.
   * @param {string} dialogueKey Registered tree. @returns {object} Entry presentation.
   * @throws {Error} Already active, reentrant call, bad definition or missing condition service; no change.
   */
  begin(dialogueKey) {
    this.#idle();
    if (this.#tree) throw new Error('Dialogue already active; end it first');
    assertKey(dialogueKey);
    const tree = definition(copyData(this.#registry.get(dialogueKey)));
    if (tree.key !== dialogueKey) throw new Error('Dialogue definition key mismatch');
    const node = tree.nodes.find(value => value.key === tree.entry);
    const view = this.#presentation(tree, node);
    this.#busy = true;
    try {
      this.#tree = tree; this.#node = node;
      this.#emit('dialogue.started', { dialogueKey, nodeKey: node.key });
      return this.#enter(tree, node, view);
    } finally { this.#busy = false; }
  }
  /**
   * Read without advancing, emitting or applying effects; recheck live conditions.
   * @returns {object|null} Current frozen presentation, or null while idle.
   * @throws {Error} Missing service or authority read failure.
   */
  current() { return this.#tree ? this.#presentation(this.#tree, this.#node) : null; }
  /**
   * Select an AVAILABLE authored index or presentation key, not a filtered offset.
   * @param {number|string} selection Original integer index or stable choice key.
   * @returns {object|null} Next presentation (terminal included) or null on end.
   * @throws {Error} Idle/hidden/stale/invalid choice, missing service, reentrancy or effect failure.
   * Effect failure ends the conversation; see module contract and error.appliedEffects.
   */
  choose(selection) {
    this.#idle();
    if (!this.#tree) throw new Error('No active dialogue');
    const view = this.current();
    const selected = view.choices.find(value => typeof selection === 'number' ? value.index === selection : value.key === selection);
    if (!selected) throw new Error('Dialogue choice is unavailable: ' + selection);
    const tree = this.#tree; const node = this.#node; const choice = node.choices[selected.index];
    this.#busy = true;
    let appliedEffects = 0;
    try {
      for (const value of choice.effects ?? []) {
        switch (value.type) {
          case 'startQuest': this.#service(this.#quests, 'start', 'QuestLog').start(value.quest); break;
          case 'grantXp': this.#service(this.#leveling, 'grantXp', 'LevelState').grantXp(value.amount); break;
          case 'giveItem': this.#service(this.#ledger, 'add', 'InventoryLedger').add(value.item, value.count); break;
          case 'giveCurrency': this.#service(this.#ledger, 'changeCurrency', 'InventoryLedger').changeCurrency(value.currency, value.amount); break;
          case 'setFlag': this.#flags.set(value.flag, value.value); break;
          default: throw new TypeError('Unknown dialogue effect type');
        }
        // Count only confirmed successful calls; no replay after failure cleanup.
        appliedEffects++;
      }
      // Read the target AFTER effects: they may change which options are visible.
      const next = choice.end ? null : tree.nodes.find(value => value.key === choice.next);
      const nextView = next ? this.#presentation(tree, next) : null;
      this.#emit('dialogue.choice', { dialogueKey: tree.key, nodeKey: node.key, choiceKey: selected.key, choiceIndex: selected.index });
      if (!next) { this.#finish('choice'); return null; }
      return this.#enter(tree, next, nextView);
    } catch (cause) {
      // Cross-authority rollback would falsify already-published events and replace
      // live objects. Preserve successful authority writes and fail loudly instead.
      this.#finish('effectFailed');
      const error = new Error('Dialogue choice failed after ' + appliedEffects + ' applied effects; conversation ended: ' + cause.message, { cause });
      error.appliedEffects = appliedEffects;
      throw error;
    } finally { this.#busy = false; }
  }
  /**
   * End explicitly; idempotent while idle. No other system is changed.
   * @returns {boolean} Whether a conversation ended. @throws {Error} Reentrant mutation.
   */
  end() {
    this.#idle(); this.#busy = true;
    try { return this.#finish('explicit'); } finally { this.#busy = false; }
  }
  /** @returns {boolean} Whether a conversation is open. @throws {Error} None. */
  get inConversation() { return this.#tree !== null; }
  /** @returns {string|null} Current tree key, or null. @throws {Error} None. */
  get dialogueKey() { return this.#tree?.key ?? null; }
  /** @returns {string|null} Current node key, or null. @throws {Error} None. */
  get nodeKey() { return this.#node?.key ?? null; }
  /**
   * Read persistent story memory, without creating a default value.
   * @param {string} flag Nonempty key. @returns {*} Scalar or undefined if absent.
   * @throws {TypeError} Invalid key.
   */
  flag(flag) { assertKey(flag); return this.#flags.get(flag); }
  /**
   * Save only flags, never transient tree position or pending effects.
   * @returns {object} Detached {flags:{...}}. @throws {Error} Mutation in progress.
   */
  snapshot() { this.#idle(); return copyData({ flags: Object.fromEntries(this.#flags) }); }
  /**
   * Restore flags into a new idle runner, without lifecycle events or payouts.
   * @param {object} input Unversioned flags snapshot. @param {object} services Injected authorities.
   * @returns {DialogueRunner} Independent idle runner.
   * @throws {Error} Malformed snapshot, nonscalar flag, invalid key or missing core services.
   */
  static restore(input, services) {
    const state = copyData(input); fields(state, ['flags']);
    if (!state.flags || typeof state.flags !== 'object' || Array.isArray(state.flags)) throw new TypeError('Dialogue flags object required');
    const result = new DialogueRunner(services);
    for (const [key, value] of Object.entries(state.flags)) { assertKey(key); scalar(value); result.#flags.set(key, value); }
    return result;
  }
}
