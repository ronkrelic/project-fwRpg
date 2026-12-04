/**
 * Directed targeting intent and game-asserted sight, never world measurement.
 * This is the sole current-target and sight authority; keys are not characters.
 * The game owns hostility, raycasts, geometry, range and stealth. It declares
 * visibility only after applying those policies; no formulas or world copies live here.
 * OWNER RULING: line of sight matters. Acquisition MUST refuse any target not
 * declared in sight of the attacker, even though this headless layer cannot raycast.
 * Seeing X never implies that X sees you. Switching is just another acquisition.
 *
 * Stateful but deliberately UNSAVED, following SummonSystem's discipline: no
 * snapshot, restore or manifest entry. On load discard this authority and make
 * a fresh empty one alongside restored persons; re-derive hostility and sight.
 * Stale target references resurrected from a save are a bug wearing a feature's
 * clothes. Hand-editors: do not add this to the save manifest to save convenience.
 *
 * A standing target with revoked sight is LEGAL until the game resolves it.
 * Like groups' dissolve ruling, lifecycle is explicit, not a hidden cascade:
 * revokeSight publishes only sight.revoked, never an implicit target.cleared.
 * Before combat, the game re-validates sight/hostility/range, reads currentTarget
 * and passes that key to CombatSystem.resolve(attackKey, attacker, target).
 * Combat's explicit target map is StatBlocks, not this intent authority.
 *
 * Observers may read committed state but must not mutate linked authorities.
 * Notifications are synchronous after commit; listener failure is not rollback.
 * @module systems/targeting
 */
import { assertKey, copyData, freezeData } from '../core/data.js';

/** One volatile authority, with no independently maintained reverse indexes. */
export class TargetingSystem {
  #events; #targets = new Map(); #sight = new Map(); #busy = false;
  /**
   * Bind only the synchronous notification service; start with two clean slates.
   * @param {object} options events, an EventBus.
   * @returns {TargetingSystem} Empty authority. @throws {TypeError} Missing events.
   */
  constructor({ events } = {}) {
    if (typeof events?.publish !== 'function') throw new TypeError('Targeting events required');
    this.#events = events;
  }
  /** Hold through publication so observers cannot slip a nested verb into a commit. */
  #idle() { if (this.#busy) throw new Error('Targeting operation already in progress'); }
  /** Validate exact keys without interpreting identity, faction or geometry. */
  #keys(observer, target) { assertKey(observer); assertKey(target); }
  /** Freeze before writing, publish after writing, and always release the guard. */
  #notify(topic, receipt, commit) {
    const frozen = freezeData(copyData(receipt));
    this.#busy = true;
    try { commit(); this.#events.publish(topic, frozen); return frozen; }
    finally { this.#busy = false; }
  }
  /**
   * Record the game's directed visibility fact; duplicate declarations are mistakes.
   * @param {string} observer Seeing combatant. @param {string} target Seen key.
   * @returns {object} Frozen {observer,target}. @throws {Error} Duplicate, bad key or reentry; no writes.
   */
  declareSight(observer, target) {
    this.#idle(); this.#keys(observer, target);
    if (this.canSee(observer, target)) throw new Error('Sight already declared');
    return this.#notify('sight.declared', { observer, target }, () => {
      if (!this.#sight.has(observer)) this.#sight.set(observer, new Set());
      this.#sight.get(observer).add(target);
    });
  }
  /**
   * Revoke only the fact. Explicit lifecycle (groups.dissolve precedent) forbids
   * auto-clearing a standing target; the game must clear or re-validate it itself.
   * @param {string} observer Seeing key. @param {string} target Previously seen key.
   * @returns {object} Frozen {observer,target}. @throws {Error} Missing sight, bad key or reentry; no writes.
   */
  revokeSight(observer, target) {
    this.#idle(); this.#keys(observer, target);
    if (!this.canSee(observer, target)) throw new Error('Sight not declared');
    return this.#notify('sight.revoked', { observer, target }, () => {
      const seen = this.#sight.get(observer); seen.delete(target);
      // Remove empty buckets on verbs, never as hidden housekeeping in reads.
      if (!seen.size) this.#sight.delete(observer);
    });
  }
  /**
   * Acquire or replace ONE current target, with no clear-first ceremony.
   * Re-acquiring the same key is allowed but still requires declared sight.
   * @param {string} attacker Aiming key. @param {string} target Game-approved hostile key.
   * @returns {object} Frozen {attacker,target,previousTarget} (null on first acquire).
   * @throws {Error} Self-target, undeclared sight, bad key or reentry; no writes/events.
   */
  acquire(attacker, target) {
    this.#idle(); this.#keys(attacker, target);
    if (attacker === target) throw new Error('Cannot target yourself');
    // Owner ruling: intent alone is insufficient; no targeting what you cannot see.
    if (!this.canSee(attacker, target)) throw new Error('Target not in declared sight');
    const previousTarget = this.currentTarget(attacker);
    return this.#notify('target.acquired', { attacker, target, previousTarget }, () => {
      this.#targets.set(attacker, target);
    });
  }
  /**
   * Drop intent explicitly without changing sight or anybody else's target.
   * @param {string} attacker Aiming key.
   * @returns {object} Frozen {attacker,target} removed intent.
   * @throws {Error} No current target, bad key or reentry; no writes/events.
   */
  clear(attacker) {
    this.#idle(); const target = this.currentTarget(attacker);
    if (target === null) throw new Error('No current target: ' + attacker);
    return this.#notify('target.cleared', { attacker, target }, () => { this.#targets.delete(attacker); });
  }
  /**
   * Read intent, including a legal standing target whose sight was revoked.
   * @param {string} combatant Aiming key. @returns {string|null} Immutable key or null.
   * @throws {TypeError} Invalid key. Never creates or validates world state.
   */
  currentTarget(combatant) { assertKey(combatant); return this.#targets.get(combatant) ?? null; }
  /**
   * Answer AI's first question from the single intent authority, not a second ledger.
   * @param {string} target Aimed-at key. @returns {string[]} Detached frozen attackers in acquisition order.
   * @throws {TypeError} Invalid key. Switching retains an attacker's Map position.
   */
  targetedBy(target) {
    assertKey(target);
    return freezeData([...this.#targets].filter(([, value]) => value === target).map(([key]) => key));
  }
  /**
   * Read ONLY the recorded fact; no raycasts, range checks or stealth calculations.
   * @param {string} observer Seeing key. @param {string} target Seen key.
   * @returns {boolean} Immutable directed fact. @throws {TypeError} Invalid key.
   */
  canSee(observer, target) {
    this.#keys(observer, target); return this.#sight.get(observer)?.has(target) ?? false;
  }
  /**
   * List all directed facts without leaking Maps/Sets or mutating empty buckets.
   * @returns {object[]} Detached deeply frozen {observer,target} rows in insertion order.
   * @throws {Error} No application-level failure conditions; safe during publication.
   */
  sightLines() {
    return freezeData([...this.#sight].flatMap(([observer, targets]) =>
      [...targets].map(target => ({ observer, target }))));
  }
}
