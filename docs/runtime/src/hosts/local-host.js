/**
 * Solo is in-process by construction: the contract, scheduler and shared canon
 * are imported. No server/consensus module or network transport belongs here.
 * Platform-specific canon asset loading is fenced in the storage adapter.
 * The injected bus, clock, SaveGame and game callbacks remain their authorities;
 * LocalHost holds references, not copies of world truth. Nothing is persisted.
 * @module hosts/local-host
 */
import { canon as sharedCanon } from '../storage/default-canon.js';
import { copyWish } from './contract.js';
import { TickRunner, synchronous } from './tick-runner.js';

/** The first body behind the host face. All callbacks are synchronous. */
export class LocalHost {
  /** Shared read-only authored canon; never saved, replicated or host-owned. */
  get canon() { return sharedCanon; }
  #scene;
  #events; #savegame; #runner; #validate; #busy = false;
  /**
   * @param {object} options {events, savegame, clock, applyWish, hooks?, validateWish?, movement?, combat?, ui?, behavior?, scene?}.
   * Validator receives a frozen wish at submission, returns boolean; false names
   * the refused operation in submit's receipt. Recheck time-sensitive permissions
   * in authored applyWish when desired. Without validator all valid data accepts.
   * @returns {LocalHost} Fresh session. @throws {TypeError} Invalid services.
   */
  constructor({ events, savegame, clock, applyWish, hooks = [], validateWish = null, movement = null, combat = null, ui = null, behavior = null, scene = null }) {
    if (typeof events?.subscribe !== 'function' || typeof savegame?.save !== 'function') throw new TypeError('Event bus and SaveGame required');
    if (validateWish !== null && typeof validateWish !== 'function') throw new TypeError('Wish validator must be a function');
    // Scene is pull-only and untimed, like UI: never schedule or cache a frame.
    if (scene !== null && (typeof scene?.pull !== 'function' || typeof scene?.snapshot !== 'function')) throw new TypeError('Scene pull and snapshot required');
    this.#scene = scene;
    this.#events = events; this.#savegame = savegame; this.#validate = validateWish;
    // Optional movement authority scheduling only: authored applyWish still owns dispatch and
    // authentication. Appending preserves the relative order of existing hooks.
    if (movement !== null && typeof movement?.tick !== 'function') throw new TypeError('Movement tick required');
    // Combat schedules cooldown notifications AFTER movement; wish authentication
    // and attack dispatch remain authored callbacks, never host-owned game truth.
    // UI is an opt-in, untimed authority: authored wishes invoke section verbs.
    // Do not schedule ticks or copy interface state into the host.
    if (ui !== null && (typeof ui?.section !== 'function' || typeof ui?.snapshot !== 'function')) throw new TypeError('UI section and snapshot required');
    if (combat !== null && typeof combat?.tick !== 'function') throw new TypeError('Combat tick required');
    // Opt-in decisions observe the completed movement/combat boundary.
    // Newly issued routes advance next tick; no host-owned decision state.
    if (behavior !== null && typeof behavior?.tick !== 'function') throw new TypeError('Behavior tick required');
    const scheduled = movement === null ? hooks : [...hooks, () => movement.tick()];
    const acted = combat === null ? scheduled : [...scheduled, () => combat.tick()];
    this.#runner = new TickRunner({ clock, applyWish,
      hooks: behavior === null ? acted : [...acted, () => behavior.tick()] });
  }
  /**
   * @param {object} input Plain wish. @returns {object} Frozen acceptance receipt.
   * @throws {Error} Invalid data, reentrant validator/save, or validator error.
   * Validator exceptions identify the operation; no rejected wish is enqueued.
   */
  submit(input) {
    if (this.#busy) throw new Error('Host submission during snapshot or validation');
    const wish = copyWish(input);
    let accepted = true;
    this.#busy = true;
    try {
      if (this.#validate) {
        try {
          accepted = synchronous(this.#validate(wish));
          if (typeof accepted !== 'boolean') throw new TypeError('Wish validator must return boolean');
        } catch (cause) { throw new Error('Wish validation failed: ' + wish.operation, { cause }); }
      }
      if (accepted) this.#runner.enqueue(wish);
      return Object.freeze({ accepted, operation: wish.operation });
    } finally { this.#busy = false; }
  }
  /**
   * Forward ordinary system events, without synthesizing a second event ledger.
   * @param {string} topic System topic. @param {Function} listener Callback.
   * @returns {Function} Idempotent unsubscribe. @throws {Error} Bus validation.
   */
  /** Pull a render picture at an idle boundary, never part of the host save. */
  sceneSnapshot() {
    if (this.#busy || this.#runner.busy) throw new Error('Scene requires an idle boundary');
    return this.#scene?.pull() ?? null;
  }
  subscribe(topic, listener) { return this.#events.subscribe(topic, listener); }
  /**
   * @param {number} milliseconds Explicit delta. @returns {number} Applied count.
   * @throws {Error} Reentry or runner/game failure; see TickRunner partial effects.
   */
  tick(milliseconds) {
    if (this.#busy) throw new Error('Host tick during snapshot or validation');
    return this.#runner.tick(milliseconds);
  }
  /**
   * Only the existing SaveGame API decides what goes into a world snapshot.
   * @returns {object} Detached plain save. @throws {Error} Mid-operation or save failure.
   */
  snapshot() {
    if (this.#busy || this.#runner.busy) throw new Error('Host snapshot requires an idle boundary');
    this.#busy = true;
    try { return this.#savegame.save(); } finally { this.#busy = false; }
  }
}
