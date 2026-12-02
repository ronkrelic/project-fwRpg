/**
 * One character's explicit slayer assignment and consecutive claimed-task streak.
 * The game authors {kind, required, reward}; NPCs and reward interpretation stay
 * outside this authority. recordKill receives ONLY a target kind: no kill history,
 * creature registry, points, multipliers or hidden subscription belongs here.
 * Completion retains the SAME task until claim or cancel opens the slot.
 * All reads/receipts are detached frozen JSON; only this authority writes state.
 * @module systems/slayer
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { assertTransactionWritable } from '../core/transactions.js';

/** Exact shapes catch authoring mistakes before state or events can change. */
function fields(value, keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length
    || keys.some(key => !Object.hasOwn(value, key))) throw new TypeError('Invalid slayer fields: ' + keys.join(', '));
}
/** Counters never round, overflow, or accept negative progress. */
function integer(value, minimum) {
  if (!Number.isSafeInteger(value) || value < minimum) throw new RangeError('Invalid slayer count');
}
/** Validate a persisted task, including the completion/count invariant. */
function taskData(task) {
  fields(task, ['kind', 'required', 'count', 'reward', 'status']);
  assertKey(task.kind); integer(task.required, 1); integer(task.count, 0);
  if (task.count > task.required || task.status !== (task.count === task.required ? 'completed-unclaimed' : 'live')) {
    throw new Error('Invalid slayer task status/count');
  }
}

export class SlayerSystem {
  #events; #state = { task: null, streak: 0 }; #busy = false; #plans = new WeakMap();
  /** @param {object} options Required events core bus; no reward services. */
  constructor({ events } = {}) {
    if (!events || typeof events.publish !== 'function') throw new TypeError('Event bus required');
    this.#events = events;
  }
  /** @returns {object|null} Detached current task, including unclaimed status. */
  get task() { return freezeData(copyData(this.#state.task)); }
  /** @returns {number} Consecutive claimed tasks; never derived from kills. */
  get streak() { return this.#state.streak; }

  /**
   * Pure transition shared by direct calls and transaction drafts. Each refusal
   * names its operation. Returned notices describe ONLY this operation, while
   * state is cumulative. Nothing in here can publish or change a live authority.
   */
  #transition(request, state) {
    const input = copyData(request); const next = copyData(state); const notices = [];
    const op = input?.type;
    let result;
    try {
      switch (op) {
        case 'assign': {
          fields(input, ['type', 'task']); fields(input.task, ['kind', 'required', 'reward']);
          if (next.task) throw new Error('Assignment slot occupied; finish or cancel first');
          assertKey(input.task.kind); integer(input.task.required, 1);
          next.task = { ...input.task, count: 0, status: 'live' };
          result = next.task; notices.push(['slayer.assigned', next.task]); break;
        }
        case 'recordKill': {
          fields(input, ['type', 'kind']); assertKey(input.kind);
          // Thin unmatched receipts leave no accumulated history or notification.
          if (!next.task || next.task.status !== 'live' || next.task.kind !== input.kind) {
            result = false; break;
          }
          next.task.count++;
          if (next.task.count === next.task.required) next.task.status = 'completed-unclaimed';
          result = next.task; notices.push(['slayer.progressed', next.task]);
          if (next.task.status === 'completed-unclaimed') notices.push(['slayer.completed', next.task]);
          break;
        }
        case 'claim': {
          fields(input, ['type']);
          if (next.task?.status !== 'completed-unclaimed') throw new Error('No completed unclaimed assignment');
          integer(next.streak + 1, 0);
          result = next.task.reward;
          next.streak++;
          notices.push(['slayer.claimed', { task: next.task, streak: next.streak }]);
          next.task = null; break;
        }
        case 'cancel': {
          fields(input, ['type']);
          if (!next.task) throw new Error('No assignment to cancel');
          result = next.task; notices.push(['slayer.cancelled', { task: next.task, streak: 0 }]);
          next.task = null; next.streak = 0; break;
        }
        default: throw new Error('Unknown operation');
      }
    } catch (cause) { throw new Error('slayer.' + String(op) + ': ' + cause.message, { cause }); }
    return freezeData({ state: next, notices, result });
  }
  /** Guard ordinary operations until every synchronous observer has returned. */
  #run(request) {
    assertTransactionWritable(this);
    if (this.#busy) throw new Error('slayer.' + request.type + ': operation already in progress');
    const plan = this.#transition(request, this.#state);
    this.#busy = true;
    try { this.#state = plan.state; this.#publish(plan); return plan.result; }
    finally { this.#busy = false; }
  }
  /** Publish ordinary frozen receipts; EventBus isolates observer failures. */
  #publish(plan) { for (const [topic, payload] of plan.notices) this.#events.publish(topic, payload); }
  /** @param {object} task Authored {kind,required,reward} JSON. @returns {object} New task. */
  assign(task) { return this.#run({ type: 'assign', task }); }
  /** @param {string} kind Thin kill kind. @returns {object|boolean} Task, or false if ignored. */
  recordKill(kind) { return this.#run({ type: 'recordKill', kind }); }
  /** @returns {*} Reward payload only; the caller owns payout, never slayer. */
  claim() { return this.#run({ type: 'claim' }); }
  /** @returns {object} Abandoned task; cancellation also resets the streak. */
  cancel() { return this.#run({ type: 'cancel' }); }

  /**
   * Owner ruling follows gathering's additive plan/install/publish precedent.
   * Enroll {type:'claim'} beside the items authority's reward-add commands in
   * ONE runTransaction. Slayer owns only slot/streak; items validates its own
   * final inventory. A refused plan installs and publishes nothing. Cancellation
   * uses {type:'cancel'} in the same contract. All ordinary verbs are supported.
   * Repeated enrollment copies cumulative state without editing earlier tokens.
   * @param {object} request Ordinary verb as {type,...}.
   * @param {object} previousPlan Coordinator's earlier opaque token, if any.
   * @returns {object} Frozen opaque token, valid only for this immediate call.
   */
  planTransaction(request, previousPlan) {
    if (this.#busy) throw new Error('Slayer operation already in progress');
    const prior = previousPlan === undefined ? null : this.#plans.get(previousPlan);
    if (previousPlan !== undefined && !prior) throw new TypeError('Unknown slayer plan');
    const plan = this.#transition(request, prior?.state ?? this.#state);
    const token = Object.freeze({}); this.#plans.set(token, plan); return token;
  }
  /** @param {object} token Validated immediate token; installation cannot refuse or publish. */
  installTransaction(token) { this.#state = this.#plans.get(token).state; }
  /** @param {object} token Publish ordinary receipts AFTER all participants install. */
  publishTransaction(token) { this.#publish(this.#plans.get(token)); }
  /** @returns {object} Detached unversioned {task,streak}; pure between operations. */
  snapshot() {
    if (this.#busy) throw new Error('Slayer operation already in progress');
    return copyData(this.#state);
  }
  /**
   * @param {object} input Snapshot; never replays kills, claims or rewards.
   * @param {object} services Constructor options with the staged forwarding bus.
   * @returns {SlayerSystem} Fresh inert authority; malformed saves refuse first.
   */
  static restore(input, services) {
    const state = copyData(input); fields(state, ['task', 'streak']); integer(state.streak, 0);
    if (state.task !== null) taskData(state.task);
    const system = new SlayerSystem(services); system.#state = freezeData(state); return system;
  }
}
