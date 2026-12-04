/**
 * Explicit, per-character quest progression; definitions are immutable JSON.
 * A game subscribes to its own world events and calls progress() at that seam.
 * This module never subscribes: explicit calls keep world wiring out of the
 * framework and make headless simulations deterministic and easy to test.
 *
 * Definition: {key, name, prerequisites?: [questKey], stages: [{key, name,
 * objectives: [{key, description, count?: 1}], rewards?: [reward]}], rewards?: []}.
 * Objective keys are unique across a quest, so a wrong-stage key is unambiguous.
 * References resolve at USE, not registration: quests may precede prerequisites
 * and items in authoring order. Cycles are legal data but cannot be started.
 *
 * Completion and claiming are separate. Stage rewards accrue, but ALL rewards
 * are claimed only after final completion. Abandon discards progress and accrued
 * stage rewards; an abandoned quest may restart from zero. Completed quests
 * cannot restart or be abandoned, including while their claim is pending.
 *
 * Payout is ordered, not a cross-authority transaction. A disposable ledger,
 * restored with a silent bus, preflights the ENTIRE remaining item/currency list
 * using the ledger's own arithmetic and capacity rules (including exemptions).
 * Then XP entries pay first in authored order, followed by item/currency entries
 * in stage order then completion order. LevelState owns XP capping and growth.
 * A full pack fails BEFORE any XP or real ledger mutation: completion remains
 * intact and claim is retryable. Each successful entry advances a persisted
 * cursor. An unexpected later failure retains earlier payouts; retry resumes
 * at the failing entry, never repaying successful entries. No rollback pretends
 * to retract already published leveling/ledger events. Observers must NOT mutate
 * linked authorities during payout; like other coordinators, preflight is not
 * a reservation. Reentrant QuestLog mutations and saves are rejected.
 * quest.claimed.rewards records authored grants; XP accepted may be lower at cap.
 * No ledger or leveling events are republished here.
 *
 * Snapshots are plain and unversioned; versioning is deferred until rendering.
 * Save all authorities together between operations. Restore needs definitions
 * and an event bus only, not a ledger or leveling state. Before claiming, inject
 * those authorities restored from the SAME save via the constructor/restore
 * services (or setRewardServices). Never restore only the log to replay payouts.
 * Hand-editors: immutable definitions must remain consistent with saved stages
 * and payout cursors. Reordering rewards after saving changes cursor meaning.
 * Dialogue, triggers, locations, factions, timers and generation belong to games
 * or later systems; plain metadata can identify those future integration seams.
 * @module systems/quests
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { InventoryLedger } from './items.js';
import { LevelState } from './leveling.js';

/** Reject typos in contract-owned fields rather than silently dropping data. */
function fields(value, allowed, required = allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Quest object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown quest field: ' + key);
  for (const key of required) if (!Object.hasOwn(value, key)) throw new TypeError('Missing quest field: ' + key);
}
/** Counts stay integral and safe, including restored and accumulated counts. */
function count(value, minimum = 1) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Quest count must be a safe integer >= ' + minimum);
  return value;
}
/** A reusable local key check; separate scopes must never share this set. */
function unique(key, seen, kind) {
  assertKey(key);
  if (seen.has(key)) throw new Error('Duplicate ' + kind + ': ' + key);
  seen.add(key);
}
/** Rewards are recipes, not copies of ledger balances or level state. */
function rewards(list) {
  if (!Array.isArray(list)) throw new TypeError('Quest rewards must be an array');
  for (const reward of list) {
    if (!reward || !['xp', 'item', 'currency'].includes(reward.type)) throw new TypeError('Unknown quest reward type');
    const item = reward.type === 'item';
    fields(reward, reward.type === 'xp' ? ['type', 'amount'] : ['type', 'key', item ? 'count' : 'amount']);
    if (reward.type !== 'xp') assertKey(reward.key);
    count(item ? reward.count : reward.amount);
  }
}
/** Validate normalized definitions again on use, even with a generic registry. */
function definition(data) {
  fields(data, ['key', 'name', 'prerequisites', 'stages', 'rewards', 'metadata'], ['key', 'name', 'stages']);
  assertKey(data.key); assertKey(data.name);
  const prerequisites = data.prerequisites === undefined ? [] : data.prerequisites;
  if (!Array.isArray(prerequisites)) throw new TypeError('Quest prerequisites must be an array');
  const prior = new Set();
  for (const key of prerequisites) unique(key, prior, 'prerequisite');
  if (!Array.isArray(data.stages) || !data.stages.length) throw new TypeError('Quest stages must be nonempty');
  const stages = new Set(); const objectives = new Set();
  for (const stage of data.stages) {
    fields(stage, ['key', 'name', 'objectives', 'rewards'], ['key', 'name', 'objectives']);
    unique(stage.key, stages, 'stage'); assertKey(stage.name);
    if (!Array.isArray(stage.objectives) || !stage.objectives.length) throw new TypeError('Stage objectives must be nonempty');
    for (const objective of stage.objectives) {
      fields(objective, ['key', 'description', 'count'], ['key', 'description']);
      unique(objective.key, objectives, 'objective'); assertKey(objective.description);
      if (objective.count === undefined) objective.count = 1;
      count(objective.count);
    }
    if (stage.rewards !== undefined) rewards(stage.rewards);
  }
  if (data.rewards !== undefined) rewards(data.rewards);
  return data;
}
/**
 * Register a copied, validated quest; forward references deliberately remain unresolved.
 * @param {object} registry Existing DefinitionRegistry dedicated to quests.
 * @param {object} data JSON quest described above; objective count defaults to one.
 * @returns {object} Frozen registered definition.
 * @throws {Error} Invalid JSON/shape/count/reward or duplicate quest/stage/objective key.
 */
export function registerQuest(registry, data) {
  const stored = definition(copyData(data));
  return registry.register(stored.key, stored);
}

/** Progress and claim receipts only; numeric and inventory authorities stay injected. */
export class QuestLog {
  #registry; #events; #ledger; #items; #leveling;
  #active = new Map(); #completed = new Map(); #busy = false;

  /**
   * Construct an empty log; reward services are optional until claim time.
   * @param {object} services Quest registry, events, optional ledger/items/leveling.
   * @returns {QuestLog} Empty coordinator. @throws {TypeError} Missing core services or invalid reward services.
   */
  constructor({ registry, events, ledger, items, leveling }) {
    if (!registry?.get || !events?.publish) throw new TypeError('Quest registry and event bus required');
    this.#registry = registry; this.#events = events;
    this.setRewardServices({ ledger, items, leveling });
  }
  /**
   * Attach restored authorities without changing quest progress or paying anything.
   * @param {object} services Optional InventoryLedger, item registry and LevelState.
   * @returns {void} No result. @throws {Error} Invalid services or reentrant mutation.
   */
  setRewardServices({ ledger, items, leveling }) {
    this.#idle();
    if (ledger !== undefined && !(ledger instanceof InventoryLedger)) throw new TypeError('InventoryLedger required');
    if (items !== undefined && typeof items.get !== 'function') throw new TypeError('Item registry required');
    if (leveling !== undefined && !(leveling instanceof LevelState)) throw new TypeError('LevelState required');
    this.#ledger = ledger; this.#items = items; this.#leveling = leveling;
  }
  /** Never allow callbacks to interleave state transitions or serialize half a payout. */
  #idle() { if (this.#busy) throw new Error('Quest mutation already in progress'); }
  /** Copy before validation: generic registries may return deeply frozen data. */
  #definition(key) {
    const data = definition(copyData(this.#registry.get(key)));
    if (data.key !== key) throw new Error('Quest definition key mismatch');
    return data;
  }
  /** Frozen event data cannot be edited by one journal observer before another. */
  #emit(topic, payload) { this.#events.publish(topic, freezeData(copyData(payload))); }
  /** Missing active state is an error, not an implicit start or second completion. */
  #entry(key) {
    assertKey(key);
    const entry = this.#active.get(key);
    if (!entry) throw new Error('Quest not active: ' + key);
    return entry;
  }
  /** All initial counts are explicit; arrays avoid magic object-property keys. */
  #counts(stage) { return stage.objectives.map(objective => ({ objectiveKey: objective.key, current: 0 })); }
  /** Separate stable payout ordering from authoring order without sorting in place. */
  #rewards(data) {
    const all = [...data.stages.flatMap(stage => stage.rewards ?? []), ...(data.rewards ?? [])];
    return [...all.filter(reward => reward.type === 'xp'), ...all.filter(reward => reward.type !== 'xp')];
  }
  /**
   * Query prerequisites without mutating state; absent references error at this seam.
   * @param {string} questKey Registered quest. @returns {boolean} True if new and all prerequisites completed.
   * @throws {Error} Invalid/unknown quest or prerequisite definition.
   */
  canStart(questKey) {
    const data = this.#definition(questKey);
    for (const key of data.prerequisites ?? []) this.#definition(key);
    return !this.#active.has(questKey) && !this.#completed.has(questKey)
      && (data.prerequisites ?? []).every(key => this.#completed.has(key));
  }
  /**
   * Start at the first stage with zero counts; claimed prerequisites are not required.
   * @param {string} questKey Registered quest. @returns {object} Frozen active view.
   * @throws {Error} Unknown definition, active/completed quest, missing prerequisite or reentrancy; no mutation.
   */
  start(questKey) {
    this.#idle();
    const data = this.#definition(questKey);
    if (this.#active.has(questKey) || this.#completed.has(questKey)) throw new Error('Quest already active or completed: ' + questKey);
    for (const key of data.prerequisites ?? []) this.#definition(key);
    const missing = (data.prerequisites ?? []).filter(key => !this.#completed.has(key));
    if (missing.length) throw new Error('Missing completed prerequisites: ' + missing.join(', '));
    const stage = data.stages[0];
    this.#busy = true;
    try {
      this.#active.set(questKey, { questKey, stageKey: stage.key, objectives: this.#counts(stage) });
      this.#emit('quest.started', { questKey, stageKey: stage.key });
      return this.currentStage(questKey);
    } finally { this.#busy = false; }
  }
  /**
   * Increment only the current stage. Overshoot clamps, never spills into another stage.
   * Completing every objective automatically advances once or completes the quest.
   * Saturated objectives are no-ops with no objective event. There is intentionally
   * no public completeStage shortcut: a game must satisfy the objective contract.
   * @param {string} questKey Active quest. @param {string} objectiveKey Current objective.
   * @param {number} amount Positive safe integer, default one.
   * @returns {number} Clamped count in the stage just progressed.
   * @throws {Error} Invalid count, inactive quest, wrong/unknown objective or reentrancy; no mutation.
   */
  progress(questKey, objectiveKey, amount = 1) {
    this.#idle(); count(amount); assertKey(objectiveKey);
    const entry = this.#entry(questKey); const data = this.#definition(questKey);
    const index = data.stages.findIndex(stage => stage.key === entry.stageKey);
    const stage = data.stages[index];
    const objective = stage.objectives.find(value => value.key === objectiveKey);
    if (!objective) throw new Error('Objective not in current stage: ' + objectiveKey);
    const item = entry.objectives.find(value => value.objectiveKey === objectiveKey);
    const previous = item.current;
    // Subtract first to avoid overflow even when both inputs are safe integers.
    const current = previous + Math.min(amount, objective.count - previous);
    if (previous === current) return current;
    this.#busy = true;
    try {
      item.current = current;
      const done = stage.objectives.every((value, i) => entry.objectives[i].current === value.count);
      if (done) {
        if (index + 1 < data.stages.length) {
          const next = data.stages[index + 1];
          this.#active.set(questKey, { questKey, stageKey: next.key, objectives: this.#counts(next) });
        } else {
          this.#active.delete(questKey);
          this.#completed.set(questKey, { questKey, paid: 0, claimed: false });
        }
      }
      // Install the complete transition before synchronous observers run.
      this.#emit('quest.objective', { questKey, stageKey: stage.key, objectiveKey, previous, current, required: objective.count });
      if (done && index + 1 < data.stages.length) this.#emit('quest.stage', {
        questKey, previousStageKey: stage.key, stageKey: data.stages[index + 1].key, stageIndex: index + 1
      });
      if (done && index + 1 === data.stages.length) this.#emit('quest.completed', { questKey, stageKey: stage.key });
      return current;
    } finally { this.#busy = false; }
  }
  /**
   * Drop an active quest and its accrued rewards; restart begins at zero.
   * @param {string} questKey Active quest. @returns {void} No result; no lifecycle event is invented.
   * @throws {Error} Inactive/completed quest or reentrancy; no mutation.
   */
  abandon(questKey) { this.#idle(); this.#entry(questKey); this.#active.delete(questKey); }
  /**
   * Read active keys in start order, never expose mutable coordinator state.
   * @returns {string[]} Detached keys. @throws {Error} None.
   */
  listActive() { return [...this.#active.keys()]; }
  /**
   * Read completed keys in completion order, whether claimed or not.
   * @returns {string[]} Detached keys. @throws {Error} None.
   */
  listCompleted() { return [...this.#completed.keys()]; }
  /**
   * Read the current stage with descriptions and progress for a future journal.
   * @param {string} questKey Active quest. @returns {object} Frozen stage/progress view.
   * @throws {Error} Quest not active or missing definition.
   */
  currentStage(questKey) {
    const entry = this.#entry(questKey);
    const stage = this.#definition(questKey).stages.find(value => value.key === entry.stageKey);
    return freezeData({ questKey, stageKey: stage.key, name: stage.name, objectives: stage.objectives.map((value, i) => ({
      objectiveKey: value.key, description: value.description, required: value.count, current: entry.objectives[i].current
    })) });
  }
  /**
   * Read one current-stage objective without changing it.
   * @param {string} questKey Active quest. @param {string} objectiveKey Current objective key.
   * @returns {object} Frozen description/required/current view. @throws {Error} Inactive quest or wrong-stage objective.
   */
  objectiveProgress(questKey, objectiveKey) {
    assertKey(objectiveKey);
    const objective = this.currentStage(questKey).objectives.find(value => value.objectiveKey === objectiveKey);
    if (!objective) throw new Error('Objective not in current stage: ' + objectiveKey);
    return objective;
  }
  /**
   * Claim all earned stage and completion rewards once; see ordered payout contract above.
   * @param {string} questKey Completed quest. @returns {object[]} Frozen authored rewards in payout order.
   * @throws {Error} Incomplete/already claimed quest, missing services, ledger rejection, XP failure or reentrancy.
   */
  claim(questKey) {
    this.#idle(); assertKey(questKey);
    const receipt = this.#completed.get(questKey);
    if (!receipt) throw new Error('Quest not completed: ' + questKey);
    if (receipt.claimed) throw new Error('Quest already claimed: ' + questKey);
    const list = this.#rewards(this.#definition(questKey));
    const remaining = list.slice(receipt.paid);
    if (remaining.some(reward => reward.type === 'xp') && !this.#leveling) throw new Error('Claim requires LevelState');
    if (remaining.some(reward => reward.type !== 'xp') && (!this.#ledger || !this.#items)) throw new Error('Claim requires ledger and item registry');
    this.#busy = true;
    try {
      if (remaining.some(reward => reward.type !== 'xp')) {
        // The ledger, not this coordinator, decides packing, overflow and types.
        const probe = InventoryLedger.restore(this.#ledger.snapshot(), { registry: this.#items, events: { publish() { return []; } } });
        for (const reward of remaining) {
          if (reward.type === 'item') probe.add(reward.key, reward.count);
          if (reward.type === 'currency') probe.changeCurrency(reward.key, reward.amount);
        }
      }
      while (receipt.paid < list.length) {
        const reward = list[receipt.paid];
        if (reward.type === 'xp') this.#leveling.grantXp(reward.amount);
        if (reward.type === 'item') this.#ledger.add(reward.key, reward.count);
        if (reward.type === 'currency') this.#ledger.changeCurrency(reward.key, reward.amount);
        // Advance only after the authority confirms success; keep this on failure.
        receipt.paid++;
      }
      receipt.claimed = true;
      this.#emit('quest.claimed', { questKey, stageKey: this.#definition(questKey).stages.at(-1).key, rewards: list });
      return freezeData(copyData(list));
    } finally { this.#busy = false; }
  }
  /**
   * Save only at a quiescent boundary, together with the other authorities.
   * @returns {object} Detached unversioned active/completed arrays with claim cursors.
   * @throws {Error} A quest mutation or payout is in progress.
   */
  snapshot() {
    this.#idle();
    return copyData({ active: [...this.#active.values()], completed: [...this.#completed.values()] });
  }
  /**
   * Restore without lifecycle events or any payout; reward authorities may attach later.
   * @param {object} input Snapshot. @param {object} services Registry/events and optional restored reward services.
   * @returns {QuestLog} Independent validated log. @throws {Error} Malformed/duplicate/inconsistent state or absent definitions.
   */
  static restore(input, services) {
    const state = copyData(input); fields(state, ['active', 'completed']);
    if (!Array.isArray(state.active) || !Array.isArray(state.completed)) throw new TypeError('Quest snapshot arrays required');
    const log = new QuestLog(services); const seen = new Set();
    for (const entry of state.active) {
      fields(entry, ['questKey', 'stageKey', 'objectives']);
      unique(entry.questKey, seen, 'snapshot quest');
      const data = log.#definition(entry.questKey);
      const stage = data.stages.find(value => value.key === entry.stageKey);
      if (!stage || !Array.isArray(entry.objectives) || entry.objectives.length !== stage.objectives.length) throw new Error('Invalid snapshot stage/objectives');
      for (let i = 0; i < stage.objectives.length; i++) {
        const value = entry.objectives[i]; const objective = stage.objectives[i];
        fields(value, ['objectiveKey', 'current']); count(value.current, 0);
        if (value.objectiveKey !== objective.key || value.current > objective.count) throw new Error('Invalid snapshot objective');
      }
      // An all-satisfied stage would already have advanced during progress().
      if (stage.objectives.every((value, i) => entry.objectives[i].current === value.count)) throw new Error('Snapshot stage already complete');
      log.#active.set(entry.questKey, entry);
    }
    for (const entry of state.completed) {
      fields(entry, ['questKey', 'paid', 'claimed']); unique(entry.questKey, seen, 'snapshot quest');
      const list = log.#rewards(log.#definition(entry.questKey)); count(entry.paid, 0);
      if (typeof entry.claimed !== 'boolean' || entry.paid > list.length || (entry.claimed && entry.paid !== list.length)
        || (!entry.claimed && list.length > 0 && entry.paid === list.length)) throw new Error('Invalid snapshot claim receipt');
      log.#completed.set(entry.questKey, entry);
    }
    return log;
  }
}
