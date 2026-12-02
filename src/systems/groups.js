/**
 * Flat, explicit party/raid membership for exact game-authored character keys.
 * This is the sole membership and role authority: character, conditions and
 * items own none of this state. No subscriptions, implicit joins or subgroups.
 * The reverse index is only a lookup cache derived from these rosters, never a
 * separately saved authority. Hand-editors: keep both indexes in the same commit.
 *
 * Standing in two parties at once is a headache disguised as a feature. A
 * character may stand in only one group in this authority; another join refuses.
 * A leader is JUST A ROLE the game names, not a privileged built-in concept.
 * Groups do not enforce permissions, elect successors or move stat recipes.
 * Observers may read committed state but must not mutate linked authorities.
 * Notifications are synchronous after commit; listener failure is not rollback.
 * @module systems/groups
 */
import { assertKey, copyData, freezeData } from '../core/data.js';

/** Closed records make hand-edited typos a refusal, not silently ignored policy. */
function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Group object required');
  for (const key of Object.keys(value)) if (!allowed.includes(key)) throw new TypeError('Unknown group field: ' + key);
  for (const key of allowed) if (!Object.hasOwn(value, key)) throw new TypeError('Missing group field: ' + key);
}
/** Validate isolated authored data before any group or membership is committed. */
function configuration(input) {
  const data = copyData(input); fields(data, ['type', 'cap', 'roles']);
  // Type is carried uninterpreted like achievements' hidden flag, not a policy switch.
  assertKey(data.type);
  if (!Number.isSafeInteger(data.cap) || data.cap < 1) throw new RangeError('Positive safe group cap required');
  if (!data.roles || typeof data.roles !== 'object' || Array.isArray(data.roles)) throw new TypeError('Authored role table required');
  // Values are game-authored JSON metadata. Only own keys define assignable roles.
  for (const key of Object.keys(data.roles)) assertKey(key);
  return freezeData(data);
}

/** One authority for explicit lifecycle, exclusive membership and one role each. */
export class GroupSystem {
  #events; #groups = new Map(); #membership = new Map(); #busy = false;
  /**
   * Bind notification plumbing only; identities are keys, not copied characters.
   * @param {object} options events, a synchronous EventBus.
   * @returns {GroupSystem} Empty authority. @throws {TypeError} Missing event service.
   */
  constructor({ events } = {}) {
    if (typeof events?.publish !== 'function') throw new TypeError('Group events required');
    this.#events = events;
  }
  /** Keep the guard held through publication: nested verbs/saves must speak up. */
  #idle() { if (this.#busy) throw new Error('Group operation already in progress'); }
  /** Resolve an existing group without accidentally creating one on a read. */
  #group(group) {
    assertKey(group);
    const entry = this.#groups.get(group);
    if (!entry) throw new Error('Unknown group: ' + group);
    return entry;
  }
  /** Role verbs require membership in THIS group, not just some other group. */
  #member(group, character) {
    const entry = this.#group(group); assertKey(character);
    if (!entry.members.has(character)) throw new Error('Not a group member: ' + character);
    return entry;
  }
  /** Publish only fully committed detached records; EventBus isolates observers. */
  #notify(topic, receipt, commit) {
    const frozen = freezeData(copyData(receipt));
    this.#busy = true;
    try { commit(); this.#events.publish(topic, frozen); return frozen; }
    finally { this.#busy = false; }
  }
  /**
   * Create explicitly, including empty groups; no join ever creates a group.
   * @param {string} group Unique authored id. @param {object} input type, cap, roles table.
   * @returns {object} Frozen {group,config}. @throws {Error} Duplicate, invalid config or reentry; no writes.
   */
  create(group, input) {
    this.#idle(); assertKey(group);
    if (this.#groups.has(group)) throw new Error('Group already exists: ' + group);
    const config = configuration(input);
    return this.#notify('group.created', { group, config }, () => {
      this.#groups.set(group, { config, members: new Map() });
    });
  }
  /**
   * Join with no initial role; authored cap is enforced, not merely descriptive.
   * @param {string} group Existing id. @param {string} character Exact character key.
   * @returns {object} Frozen {group,character}. @throws {Error} Unknown/full group, existing membership, invalid key or reentry.
   */
  join(group, character) {
    this.#idle(); const entry = this.#group(group); assertKey(character);
    if (this.#membership.has(character)) throw new Error('Character already in group: ' + this.#membership.get(character));
    if (entry.members.size >= entry.config.cap) throw new Error('Group cap reached: ' + group);
    return this.#notify('group.joined', { group, character }, () => {
      entry.members.set(character, null); this.#membership.set(character, group);
    });
  }
  /**
   * Leave explicitly, clearing the role; an empty group remains until dissolved.
   * @param {string} group Existing id. @param {string} character Current member key.
   * @returns {object} Frozen {group,character,role} final membership. @throws {Error} Unknown/nonmember/reentry; no writes.
   */
  leave(group, character) {
    this.#idle(); const entry = this.#member(group, character);
    return this.#notify('group.left', { group, character, role: entry.members.get(character) }, () => {
      entry.members.delete(character); this.#membership.delete(character);
    });
  }
  /**
   * Assign an authored role, replacing the previous one, never accumulating roles.
   * Replacement is plain; clear-first-then-assign is a two-step ceremony for no benefit.
   * @param {string} group Existing id. @param {string} character Member key. @param {string} role Authored role key.
   * @returns {object} Frozen {group,character,role,previousRole}. @throws {Error} Unknown role/group, nonmember or reentry.
   */
  assignRole(group, character, role) {
    this.#idle(); const entry = this.#member(group, character); assertKey(role);
    if (!Object.hasOwn(entry.config.roles, role)) throw new Error('Unknown group role: ' + role);
    if (entry.members.get(character) === role) throw new Error('Group role already assigned: ' + role);
    return this.#notify('group.roleAssigned', { group, character, role, previousRole: entry.members.get(character) }, () => {
      entry.members.set(character, role);
    });
  }
  /**
   * Clear a held role without leaving; an already unassigned member refuses clearly.
   * @param {string} group Existing id. @param {string} character Member key.
   * @returns {object} Frozen {group,character,role} removed role. @throws {Error} Unknown/nonmember/no role/reentry.
   */
  clearRole(group, character) {
    this.#idle(); const entry = this.#member(group, character); const role = entry.members.get(character);
    if (role === null) throw new Error('No group role assigned: ' + character);
    return this.#notify('group.roleCleared', { group, character, role }, () => { entry.members.set(character, null); });
  }
  /**
   * End any group, empty or occupied, in ONE honest commit, not a hidden cascade.
   * A leader dismantling a party should not have to evict members one by one.
   * Only group.dissolved publishes: its frozen final roster retains removed roles.
   * @param {string} group Existing id.
   * @returns {object} Frozen {group,config,roster}. @throws {Error} Unknown group or reentry; no writes.
   */
  dissolve(group) {
    this.#idle(); const entry = this.#group(group);
    const receipt = { group, config: entry.config, roster: this.members(group) };
    return this.#notify('group.dissolved', receipt, () => {
      for (const character of entry.members.keys()) this.#membership.delete(character);
      this.#groups.delete(group);
    });
  }
  /**
   * List groups in creation order, including empty groups; never creates state.
   * @returns {string[]} Detached frozen group ids. @throws {Error} No domain failures.
   */
  list() { return freezeData([...this.#groups.keys()]); }
  /**
   * Read one authored config, including uninterpreted type and role metadata.
   * @param {string} group Existing id. @returns {object} Detached deeply frozen config.
   * @throws {Error} Unknown/invalid group.
   */
  config(group) { return freezeData(copyData(this.#group(group).config)); }
  /**
   * Read roster in join order with the current single role or null for each member.
   * @param {string} group Existing id. @returns {object[]} Detached frozen {character,role} rows.
   * @throws {Error} Unknown/invalid group.
   */
  members(group) {
    return freezeData([...this.#group(group).members].map(([character, role]) => ({ character, role })));
  }
  /**
   * Resolve exclusive membership without constructing a character or empty group.
   * @param {string} character Exact identity key. @returns {string|null} Current group or null.
   * @throws {TypeError} Invalid character key.
   */
  currentGroup(character) { assertKey(character); return this.#membership.get(character) ?? null; }
  /**
   * Read one member's role; leader has no special treatment here or elsewhere.
   * @param {string} group Existing id. @param {string} character Member key.
   * @returns {string|null} Authored role key or null. @throws {Error} Unknown group/nonmember/invalid key.
   */
  role(group, character) { return this.#member(group, character).members.get(character); }
  /**
   * Capture all explicit groups, configs and rosters, not the derived reverse index.
   * @returns {object} Detached deeply frozen {groups:[{id,config,members}]} JSON.
   * @throws {Error} Operation in progress; save between complete verbs.
   */
  snapshot() {
    this.#idle();
    return freezeData({ groups: this.list().map(id => ({ id, config: this.config(id), members: this.members(id) })) });
  }
  /**
   * Stage fresh state without replaying lifecycle/role verbs or notifications.
   * Hand-editors: configs persist with explicit groups, not in another authority;
   * validate the complete save before swapping references. No format migration.
   * @param {object} input Exact snapshot. @param {object} services Constructor options.
   * @returns {GroupSystem} Fresh authority. @throws {Error} Invalid/duplicate/over-cap memberships or unknown roles; no live writes.
   */
  static restore(input, services) {
    const state = copyData(input); fields(state, ['groups']);
    if (!Array.isArray(state.groups)) throw new TypeError('Groups array required');
    const result = new GroupSystem(services);
    for (const row of state.groups) {
      fields(row, ['id', 'config', 'members']); assertKey(row.id);
      if (result.#groups.has(row.id)) throw new Error('Duplicate group: ' + row.id);
      const config = configuration(row.config);
      if (!Array.isArray(row.members)) throw new TypeError('Group members array required');
      if (row.members.length > config.cap) throw new Error('Group cap exceeded: ' + row.id);
      const members = new Map();
      for (const member of row.members) {
        fields(member, ['character', 'role']); assertKey(member.character);
        if (result.#membership.has(member.character)) throw new Error('Duplicate group membership: ' + member.character);
        if (member.role !== null) {
          assertKey(member.role);
          if (!Object.hasOwn(config.roles, member.role)) throw new Error('Unknown group role: ' + member.role);
        }
        members.set(member.character, member.role); result.#membership.set(member.character, row.id);
      }
      result.#groups.set(row.id, { config, members });
    }
    return result;
  }
}
