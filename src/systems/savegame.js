/**
 * Whole-save composition belongs beside gameplay systems, not core storage: it
 * knows ordering but owns no character/world data. Storage remains game-owned.
 * Saves are exactly {key: snapshot}; a game may wrap that object with its own
 * metadata. Coordinator versioning is deferred until the rendering era. Existing
 * nested item/stat/equipment format fields pass through UNCHANGED, not migrated.
 *
 * Save BETWEEN operations, with a stable injected clock. Tick abilities, then
 * pools before saving if regen is wanted. Ability snapshot itself ticks expiry;
 * therefore it must precede stats. This is output atomicity, NOT a rollback of
 * snapshot side effects: expiry may change live stats even if a later save fails.
 *
 * Built-ins ALL construct fresh instances. Equipment also reconciles its linked
 * ledger exemptions and stat recipes, so it receives only staged authorities.
 * No live system is changed by the default restore. Swap ALL returned references
 * together; old instances and old subscriptions do not magically rebind.
 *
 * Custom construct adapters must likewise touch only staged authorities. For an
 * in-place adapter use mode:'inPlace' plus preflight(state, context), delegating
 * validation to that system's existing validator or disposable restore. Never
 * supply a mutating restore as a construct adapter. Such behavior cannot be
 * inferred from a function. All preflights finish before any in-place apply.
 * Constructors cannot depend on in-place entries: put those at the end. A failed
 * in-place apply can leave that entry partly changed and earlier applies changed;
 * no rollback is promised. The error names the failing key and completed applies.
 *
 * Deliberately absent: combat (stateless), bus (transient), clock (injected), and
 * conversations (only dialogue flags persist). Abilities save remaining durations
 * rebased to the load clock; gathering uses the same remaining-cooldown policy.
 * Pools save elapsed regen rebased to that clock. Real
 * time spent off-line is NOT automatically elapsed gameplay. Freeze/sample time
 * outside this module for exact replay; explicitly advance after load for an
 * off-line-time policy. SeededRandom DOES expose snapshot/restore in core, contrary
 * to a blanket claim that RNG cannot be saved. No coordinated system owns its
 * state after rolls; encounters need no matching seed on resume. Games wanting
 * future random replay must persist that service separately or add an adapter.
 *
 * Restore suppresses built-in restore notifications during staging (ledger and
 * equipment do emit). After success the SAME forwarding bus becomes live; future
 * system operations use the injected bus normally. No system event is replayed.
 * @module systems/savegame
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { InventoryLedger } from './items.js';
import { StatBlock } from './stats.js';
import { EquipmentLoadout } from './equipment.js';
import { LevelState } from './leveling.js';
import { LearnedSystem } from './learned.js';
import { TalentSystem } from './talents.js';
import { FactionSystem } from './factions.js';
import { PoolSystem } from './pools.js';
import { AbilitySystem } from './abilities.js';
import { MountSystem } from './mounts.js';
import { SettlementSystem } from './settlements.js';
import { MindSystem } from './minds.js';
import { EntityRegistry } from './entities.js';
import { SlayerSystem } from './slayer.js';
import { QuestLog } from './quests.js';
import { DialogueRunner } from './dialogue.js';
import { Vendor } from './trading.js';
import { EncounterSystem } from './encounters.js';
import { GatheringSystem } from './gathering.js';
import { CharacterSystem } from './character.js';
import { ConditionSystem } from './conditions.js';
import { AchievementSystem } from './achievements.js';
import { GroupSystem } from './groups.js';
import { HotbarSystem } from './hotbar.js';

/**
 * Authored default ordering data, separate from execution. Twenty-four saved entries.
 * Combat and crafting are stateless; this coordinator owns no character state.
 * Hand-editors: changing these arrays changes dependency semantics, not schema.
 */
export const DEFAULT_MANIFEST = freezeData({
  // Type names are documentation/data, not executable factories or saved fields.
  entries: [
    { key: 'entities', type: 'EntityRegistry' },
    { key: 'items', type: 'InventoryLedger' },
    { key: 'stats', type: 'StatBlock' },
    { key: 'talents', type: 'TalentSystem' },
    { key: 'learned', type: 'LearnedSystem' },
    { key: 'equipment', type: 'EquipmentLoadout' },
    { key: 'leveling', type: 'LevelState' },
    { key: 'pools', type: 'PoolSystem' },
    { key: 'abilities', type: 'AbilitySystem' },
    { key: 'quests', type: 'QuestLog' },
    { key: 'slayer', type: 'SlayerSystem' },
    { key: 'trading', type: 'Vendor' },
    { key: 'dialogue', type: 'DialogueRunner' },
    { key: 'encounters', type: 'EncounterSystem' },
    { key: 'factions', type: 'FactionSystem' },
    { key: 'gathering', type: 'GatheringSystem' },
    { key: 'character', type: 'CharacterSystem' },
    { key: 'conditions', type: 'ConditionSystem' },
    { key: 'achievements', type: 'AchievementSystem' },
    { key: 'groups', type: 'GroupSystem' },
    { key: 'hotbar', type: 'HotbarSystem' },
    { key: 'minds', type: 'MindSystem' },
    { key: 'settlements', type: 'SettlementSystem' },
    { key: 'mounts', type: 'MountSystem' }
  ],
  saveOrder: [
    'abilities', // First: snapshot ticks expiry and removes expired stat recipes.
    'entities', // Independent population and durable serial continuation; no peer reads.
    'pools', // Capture pending regen elapsed after expiry; snapshot does NOT tick regen.
    'stats', // Capture resulting bases and modifiers, never pre-expiry recipes.
    'talents', // Ownership/points accompany captured recipes; snapshot never syncs leveling.
    'learned', // Capture talent provenance with its ledger, between complete choices.
    'items', // Independent ledger, including equipment capacity exemptions.
    'equipment', // References serials/recipes now captured by their authorities.
    'leveling', // XP metadata accompanies the already-grown saved stat bases.
    'slayer', // Independent task/streak snapshot; no reward authority is read.
    'quests', // Claim cursors accompany ledger/XP, only between whole operations.
    'trading', // Depletion accompanies the same saved player ledger.
    'gathering', // Capture remaining cooldowns beside ledger consumers, between complete harvests.
    'dialogue', // Only flags; nothing here advances a conversation or pays effects.
    'factions', // Independent explicit-change standings; late, before final lifecycle capture.
    'character', // Inert identity capture; preserve expiry-first and encounters-last.
    // Conditions snapshot is PURE: keep expired-but-unsettled recipes alongside stats.
    // Late capture after identity does not change expiry-first authority ordering.
    'conditions', // Sixteenth: remaining time plus pending settlement; no hidden ticks.
    // Trophy cases have no linked recipe effects; retain the established encounters-last rule.
    'achievements', // After conditions in both orders; pure earned sets only.
    // Explicit membership is independent; follow achievements, preserving encounters-last.
    'groups', // Eighteenth entry: pure rosters/configs; no linked authority side effects.
    // Pointers follow groups; keep the reserved encounters-last rule.
    'hotbar', // Pure belt capture after achievements/groups, never volatile selection.
    'minds', // Pure cursors; population is already captured. Keep all prior ordering.
    'settlements', // Live rosters/catalogs; after population, before encounters.
    'mounts', // Durable bonds reference population; keep all earlier relative ordering.
    'encounters' // Last: capture lifecycle without reading pools or rerolling.
  ],
  restoreOrder: [
    // Population must exist before any future reference-holder is constructed.
    'entities',
    // Identity has no stat dependency on restore: recipes already belong to saved stats.
    // Restore it FIRST so every fresh eligibility service belongs to this character.
    // Keep all prior relative dependencies, especially encounters-last, unchanged.
    'character',
    // What is on the person follows who the person is. Inert restore needs NO stats.
    // Bind/check recipes only after fresh stats and pools exist; never reinstall.
    'conditions',
    'items', // First inventory authority; equipment and trading need its serials.
    'stats', // Independent stat authority; growth/recipes/maxima already included.
    'equipment', // Reconcile only against restored ledger and stats, not live ones.
    'leveling', // Restore metadata after grown stats; never grant growth again.
    'talents', // Needs restored stats AND leveling; reconcile recipes before pools read maxima.
    'learned', // After talents: registry alone validates history; after talents only to bind the fresh graph.
    'pools', // Resolve maxima against restored stats including equipment recipes.
    'abilities', // Match saved effects to restored stats; costs bind restored pools.
    'slayer', // Inert task/streak restore; rewards stay game-owned plain data.
    'quests', // Bind optional reward authorities only after items and leveling.
    'trading', // Bind depletion to restored ledger; independent of quest progress.
    'gathering', // After trading: inert timestamps need no inventory at restore; bind fresh items for future harvests.
    // Gates are NOT replayed; earlier leveling/stats/talents are only future live services.
    // Keep existing relative order and encounters last; no new expiry/stat side effects.
    'dialogue', // Bind condition/effect services after quests and other authorities.
    'factions', // No restored-state dependencies; late, preserving encounters as the final binding.
    'achievements', // Independent earned sets; preserve all earlier dependencies and encounters-last.
    // Stage groups after achievements without changing any prior relative dependency.
 * Whole-save composition belongs beside gameplay systems, not core storage: it
 * knows ordering but owns no character/world data. Storage remains game-owned.
 * Saves are exactly {key: snapshot}; a game may wrap that object with its own
 * metadata. Coordinator versioning is deferred until the rendering era. Existing
 * nested item/stat/equipment format fields pass through UNCHANGED, not migrated.
 *
 * Save BETWEEN operations, with a stable injected clock. Tick abilities, then
 * pools before saving if regen is wanted. Ability snapshot itself ticks expiry;
 * therefore it must precede stats. This is output atomicity, NOT a rollback of
 * snapshot side effects: expiry may change live stats even if a later save fails.
 *
 * Built-ins ALL construct fresh instances. Equipment also reconciles its linked
 * ledger exemptions and stat recipes, so it receives only staged authorities.
 * No live system is changed by the default restore. Swap ALL returned references
 * together; old instances and old subscriptions do not magically rebind.
 *
 * Custom construct adapters must likewise touch only staged authorities. For an
 * in-place adapter use mode:'inPlace' plus preflight(state, context), delegating
 * validation to that system's existing validator or disposable restore. Never
 * supply a mutating restore as a construct adapter. Such behavior cannot be
 * inferred from a function. All preflights finish before any in-place apply.
 * Constructors cannot depend on in-place entries: put those at the end. A failed
 * in-place apply can leave that entry partly changed and earlier applies changed;
 * no rollback is promised. The error names the failing key and completed applies.
 *
 * Deliberately absent: combat (stateless), bus (transient), clock (injected), and
 * conversations (only dialogue flags persist). Abilities save remaining durations
 * rebased to the load clock; gathering uses the same remaining-cooldown policy.
 * Pools save elapsed regen rebased to that clock. Real
 * time spent off-line is NOT automatically elapsed gameplay. Freeze/sample time
 * outside this module for exact replay; explicitly advance after load for an
 * off-line-time policy. SeededRandom DOES expose snapshot/restore in core, contrary
 * to a blanket claim that RNG cannot be saved. No coordinated system owns its
 * state after rolls; encounters need no matching seed on resume. Games wanting
 * future random replay must persist that service separately or add an adapter.
 *
 * Restore suppresses built-in restore notifications during staging (ledger and
 * equipment do emit). After success the SAME forwarding bus becomes live; future
 * system operations use the injected bus normally. No system event is replayed.
 * @module systems/savegame
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { InventoryLedger } from './items.js';
import { StatBlock } from './stats.js';
import { EquipmentLoadout } from './equipment.js';
import { LevelState } from './leveling.js';
import { LearnedSystem } from './learned.js';
import { TalentSystem } from './talents.js';
import { FactionSystem } from './factions.js';
import { PoolSystem } from './pools.js';
import { AbilitySystem } from './abilities.js';
import { PetSystem } from './pets.js';
import { MountSystem } from './mounts.js';
import { SettlementSystem } from './settlements.js';
import { MindSystem } from './minds.js';
import { EntityRegistry } from './entities.js';
import { SlayerSystem } from './slayer.js';
import { QuestLog } from './quests.js';
import { DialogueRunner } from './dialogue.js';
import { Vendor } from './trading.js';
import { EncounterSystem } from './encounters.js';
import { GatheringSystem } from './gathering.js';
import { CharacterSystem } from './character.js';
import { ConditionSystem } from './conditions.js';
import { AchievementSystem } from './achievements.js';
import { GroupSystem } from './groups.js';
import { HotbarSystem } from './hotbar.js';

/**
 * Authored default ordering data, separate from execution. Twenty-four saved entries.
 * Combat and crafting are stateless; this coordinator owns no character state.
 * Hand-editors: changing these arrays changes dependency semantics, not schema.
 */
export const DEFAULT_MANIFEST = freezeData({
  // Type names are documentation/data, not executable factories or saved fields.
  entries: [
    { key: 'entities', type: 'EntityRegistry' },
    { key: 'items', type: 'InventoryLedger' },
    { key: 'stats', type: 'StatBlock' },
    { key: 'talents', type: 'TalentSystem' },
    { key: 'learned', type: 'LearnedSystem' },
    { key: 'equipment', type: 'EquipmentLoadout' },
    { key: 'leveling', type: 'LevelState' },
    { key: 'pools', type: 'PoolSystem' },
    { key: 'abilities', type: 'AbilitySystem' },
    { key: 'quests', type: 'QuestLog' },
    { key: 'slayer', type: 'SlayerSystem' },
    { key: 'trading', type: 'Vendor' },
    { key: 'dialogue', type: 'DialogueRunner' },
    { key: 'encounters', type: 'EncounterSystem' },
    { key: 'factions', type: 'FactionSystem' },
    { key: 'gathering', type: 'GatheringSystem' },
    { key: 'character', type: 'CharacterSystem' },
    { key: 'conditions', type: 'ConditionSystem' },
    { key: 'achievements', type: 'AchievementSystem' },
    { key: 'groups', type: 'GroupSystem' },
    { key: 'hotbar', type: 'HotbarSystem' },
    { key: 'minds', type: 'MindSystem' },
    { key: 'settlements', type: 'SettlementSystem' },
    { key: 'mounts', type: 'MountSystem' },
    { key: 'pets', type: 'PetSystem' }
  ],
  saveOrder: [
    'abilities', // First: snapshot ticks expiry and removes expired stat recipes.
    'entities', // Independent population and durable serial continuation; no peer reads.
    'pools', // Capture pending regen elapsed after expiry; snapshot does NOT tick regen.
    'stats', // Capture resulting bases and modifiers, never pre-expiry recipes.
    'talents', // Ownership/points accompany captured recipes; snapshot never syncs leveling.
    'learned', // Capture talent provenance with its ledger, between complete choices.
    'items', // Independent ledger, including equipment capacity exemptions.
    'equipment', // References serials/recipes now captured by their authorities.
    'leveling', // XP metadata accompanies the already-grown saved stat bases.
    'slayer', // Independent task/streak snapshot; no reward authority is read.
    'quests', // Claim cursors accompany ledger/XP, only between whole operations.
    'trading', // Depletion accompanies the same saved player ledger.
    'gathering', // Capture remaining cooldowns beside ledger consumers, between complete harvests.
    'dialogue', // Only flags; nothing here advances a conversation or pays effects.
    'factions', // Independent explicit-change standings; late, before final lifecycle capture.
    'character', // Inert identity capture; preserve expiry-first and encounters-last.
    // Conditions snapshot is PURE: keep expired-but-unsettled recipes alongside stats.
    // Late capture after identity does not change expiry-first authority ordering.
    'conditions', // Sixteenth: remaining time plus pending settlement; no hidden ticks.
    // Trophy cases have no linked recipe effects; retain the established encounters-last rule.
    'achievements', // After conditions in both orders; pure earned sets only.
    // Explicit membership is independent; follow achievements, preserving encounters-last.
    'groups', // Eighteenth entry: pure rosters/configs; no linked authority side effects.
    // Pointers follow groups; keep the reserved encounters-last rule.
    'hotbar', // Pure belt capture after achievements/groups, never volatile selection.
    'minds', // Pure cursors; population is already captured. Keep all prior ordering.
    'settlements', // Live rosters/catalogs; after population, before encounters.
    'mounts', // Durable bonds reference population; keep all earlier relative ordering.
    'pets', // Saved active pet and bonds reference fresh population; encounters stays last.
    'encounters' // Last: capture lifecycle without reading pools or rerolling.
  ],
  restoreOrder: [
    // Population must exist before any future reference-holder is constructed.
    'entities',
    // Identity has no stat dependency on restore: recipes already belong to saved stats.
    // Restore it FIRST so every fresh eligibility service belongs to this character.
    // Keep all prior relative dependencies, especially encounters-last, unchanged.
    'character',
    // What is on the person follows who the person is. Inert restore needs NO stats.
    // Bind/check recipes only after fresh stats and pools exist; never reinstall.
    'conditions',
    'items', // First inventory authority; equipment and trading need its serials.
    'stats', // Independent stat authority; growth/recipes/maxima already included.
    'equipment', // Reconcile only against restored ledger and stats, not live ones.
    'leveling', // Restore metadata after grown stats; never grant growth again.
    'talents', // Needs restored stats AND leveling; reconcile recipes before pools read maxima.
    'learned', // After talents: registry alone validates history; after talents only to bind the fresh graph.
    'pools', // Resolve maxima against restored stats including equipment recipes.
    'abilities', // Match saved effects to restored stats; costs bind restored pools.
    'slayer', // Inert task/streak restore; rewards stay game-owned plain data.
    'quests', // Bind optional reward authorities only after items and leveling.
    'trading', // Bind depletion to restored ledger; independent of quest progress.
    'gathering', // After trading: inert timestamps need no inventory at restore; bind fresh items for future harvests.
    // Gates are NOT replayed; earlier leveling/stats/talents are only future live services.
    // Keep existing relative order and encounters last; no new expiry/stat side effects.
    'dialogue', // Bind condition/effect services after quests and other authorities.
    'factions', // No restored-state dependencies; late, preserving encounters as the final binding.
    'achievements', // Independent earned sets; preserve all earlier dependencies and encounters-last.
    // Stage groups after achievements without changing any prior relative dependency.
    'groups', // Encounters-last is reserved; membership has no stat/recipe bindings.
    // Bind pointers only after items/learned and after achievements/groups.
    'hotbar', // Encounters remains the final lifecycle binding.
    'minds', // Entity identities resolve against fresh entities, never old peers.
    'settlements', // Live rosters/catalogs; after population, before encounters.
    'mounts', // Durable bonds reference population; keep all earlier relative ordering.
    'pets', // Saved active pet and bonds reference fresh population; encounters stays last.
    'encounters' // LAST: identities must bind stats/pools from this SAME save.
  ]
});

// This dispatch table holds constructors, not mutable game state or validation.
const types = { MountSystem, SettlementSystem, MindSystem, EntityRegistry, InventoryLedger, StatBlock, EquipmentLoadout, LevelState,
  SlayerSystem, PoolSystem, AbilitySystem, QuestLog, Vendor, DialogueRunner, EncounterSystem, TalentSystem, FactionSystem, LearnedSystem, GatheringSystem, CharacterSystem, ConditionSystem, AchievementSystem, GroupSystem, HotbarSystem };

/** Define even special keys as ordinary enumerable data, never prototype setters. */
function put(object, key, value) {
  Object.defineProperty(object, key, { value, writable: true, enumerable: true, configurable: true });
}

/** Semantic JSON comparison; Object.is catches lossy negative-zero conversion. */
function equal(left, right) {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object'
    || Array.isArray(left) !== Array.isArray(right)) return false;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every(key => Object.hasOwn(right, key) && equal(left[key], right[key]));
}

/** Require a detached JSON value AND prove stringify/parse changes no value. */
function json(value) {
  const detached = copyData(value); // Reject accessors, functions, holes and cycles.
  const roundTrip = JSON.parse(JSON.stringify(detached));
  if (!equal(detached, roundTrip)) throw new TypeError('Save changes during JSON round-trip');
  return detached;
}

/**
 * Bind the default DATA template to running instances, without saving services.
 * @param {object} systems Exactly the twenty-five keys in DEFAULT_MANIFEST.entries.
 * @returns {object} Editable manifest with independent saveOrder/restoreOrder.
 * @throws {Error} Missing/unknown instances or snapshot methods.
 * Restore services are keyed constructor options OR functions (restored => options).
 * Use functions for targets/combatants Maps to bind staged extra actors in custom
 * manifests. The built-in character bindings below always override stale links.
 */
export function createDefaultManifest(systems) {
  plain(systems);
  const keys = DEFAULT_MANIFEST.entries.map(entry => entry.key);
  for (const key of Object.keys(systems)) if (!keys.includes(key)) throw new Error('Unknown default system: ' + key);
  const entries = DEFAULT_MANIFEST.entries.map(({ key, type }) => {
    const system = systems[key];
    if (typeof system?.snapshot !== 'function') throw new TypeError('Snapshot required: ' + key);
    return {
      key,
      snapshot: () => system.snapshot(),
      // Every built-in static restore constructs fresh; never call instance restore.
      restore: (state, context) => {
        const { restored: r, services, events } = context;
        const supplied = services[key];
        const options = typeof supplied === 'function' ? supplied(r) : supplied;
        if (!options || typeof options !== 'object') throw new TypeError('Restore services required: ' + key);
        const linked = {};
        // Conditions restores before authorities: never retain supplied stale peers.
        if (key === 'conditions') { linked.stats = undefined; linked.pools = undefined; }
        // Override stale identity links just like the existing stat/level bindings.
        if (['talents', 'learned'].includes(key)) linked.character = r.character;
        if (['equipment', 'leveling', 'dialogue', 'talents', 'learned'].includes(key)) linked.stats = r.stats;
        if (['equipment', 'quests', 'trading', 'dialogue'].includes(key)) linked.ledger = r.items;
        if (['quests', 'dialogue', 'talents', 'learned'].includes(key)) linked.leveling = r.leveling;
        if (key === 'dialogue') linked.quests = r.quests;
        if (key === 'abilities') linked.pools = r.pools;
        // Gathering never restores/grants inventory: these are future-use bindings only.
        if (key === 'gathering') {
          linked.items = r.items; linked.stats = r.stats;
          linked.leveling = r.leveling; linked.talents = r.talents;
        }
        // Maps are game-authored because identities and actor counts are game data.
        // Callers MUST build them from r, not from old running instances.
        if (key === 'learned') linked.talents = r.talents;
        // Hotbar's item pointers MUST watch the freshly restored ledger. Its learned
        // Map is character-authored like targets/combatants: supply a services.hotbar
        // factory using r.learned, never old knowledge. Supply the same live EventBus
        // as the coordinator so subscriptions hear fresh ledger removals. Forward
        // publication through the staging facade; no restore events escape early.
        // Minds need future ordinary retire subscriptions, just like hotbar needs
        // ledger subscriptions. Link the staged population, not the supplied one.
        if (key === 'minds' || key === 'settlements' || key === 'mounts' || key === 'pets') {
          if (typeof options.events?.subscribe !== 'function') throw new TypeError('Population reference restore subscription bus required');
          return (key === 'minds' ? MindSystem : key === 'mounts' ? MountSystem : key === 'pets' ? PetSystem : SettlementSystem).restore(state, { ...options, entities: r.entities, events: {
            publish: events.publish, subscribe: options.events.subscribe.bind(options.events)
          } });
        }
        if (key === 'hotbar') {
          linked.ledger = r.items;
          if (typeof options.events?.subscribe !== 'function') throw new TypeError('Hotbar restore subscription bus required');
          return HotbarSystem.restore(state, { ...options, ...linked, events: {
            publish: events.publish, subscribe: options.events.subscribe.bind(options.events)
          } });
        }
        const result = types[type].restore(state, { ...options, ...linked, events });
        // Talent restore reconciles recipes, NOT grants. Learned restore does not
        // recheck prerequisites, so there is no historical dependency on talents.
        // This position is for future live choices: bind only fresh staged peers,
        // never replay a grant that is already present in this same save.
        if (key === 'learned') r.talents.bindLearned(result);
        // Stats owns saved condition recipes. Check/bind the new graph, not replay.
        if (key === 'pools') r.conditions.bind({ stats: r.stats, pools: result });
        return result;
      }
    };
  });
  return { entries, saveOrder: [...DEFAULT_MANIFEST.saveOrder], restoreOrder: [...DEFAULT_MANIFEST.restoreOrder] };
}

/** Require an ordinary record; arrays, class instances and accessors are not saves. */
function plain(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) throw new TypeError('Plain object required');
}

/**
 * Manifest-only coordinator. No snapshots or restored game data are retained.
 * @param {object} options Constructor takes manifest and injected events below.
 * @returns {SaveGame} Coordinator; methods are synchronous like the systems.
 * @throws {Error} Invalid manifest or event service.
 */
export class SaveGame {
  #entries; #saveOrder; #restoreOrder; #events; #busy = false;
  /**
   * Validate and copy authoring structures so later edits cannot corrupt an operation.
   * @param {object} options {manifest:{entries,saveOrder,restoreOrder}, events}.
   * Entries are {key,system} or {key,snapshot,restore,mode?,preflight?}. A system
   * instance may use its static constructor.restore, or an in-place restore with
   * validateSnapshot/preflight. Pair callbacks receive (snapshot, context).
   * @returns {SaveGame} New coordinator. @throws {Error} Bad keys/orders/adapters.
   */
  constructor({ manifest, events }) {
    if (typeof events?.publish !== 'function') throw new TypeError('Event bus required');
    if (!manifest || !Array.isArray(manifest.entries)) throw new TypeError('Manifest entries required');
    this.#events = events; this.#entries = new Map();
    for (const entry of manifest.entries) {
      assertKey(entry?.key);
      const key = entry.key;
      if (this.#entries.has(key)) throw new Error('Duplicate manifest key: ' + key);
      const system = entry.system;
      const snapshot = entry.snapshot ?? (system?.snapshot && (() => system.snapshot()));
      const fresh = typeof system?.constructor?.restore === 'function';
      const restore = entry.restore ?? (fresh
        ? ((state, c) => system.constructor.restore(state, { ...c.services[key], events: c.events }))
        : (system?.restore && ((state, c) => { system.restore(state, c); return system; })));
      const mode = entry.mode ?? (system && !fresh ? 'inPlace' : 'construct');
      const preflight = entry.preflight ?? (system?.validateSnapshot && ((state, c) => system.validateSnapshot(state, c)));
      if (typeof snapshot !== 'function' || typeof restore !== 'function') throw new TypeError('Snapshot and restore required: ' + key);
      if (!['construct', 'inPlace'].includes(mode)) throw new TypeError('Invalid restore mode: ' + key);
      if (mode === 'inPlace' && typeof preflight !== 'function') throw new TypeError('In-place preflight required: ' + key);
      this.#entries.set(key, { snapshot, restore, mode, preflight });
    }
    const order = (list, label) => {
      if (!Array.isArray(list)) throw new TypeError(label + ' order required');
      const seen = new Set();
      for (const key of list) {
        if (!this.#entries.has(key)) throw new Error('Unknown ' + label + ' key: ' + key);
        if (seen.has(key)) throw new Error('Duplicate ' + label + ' key: ' + key);
        seen.add(key);
      }
      for (const key of this.#entries.keys()) if (!seen.has(key)) throw new Error('Missing ' + label + ' key: ' + key);
      return [...list];
    };
    this.#saveOrder = order(manifest.saveOrder, 'save');
    this.#restoreOrder = order(manifest.restoreOrder, 'restore');
    let mutating = false;
    for (const key of this.#restoreOrder) {
      if (this.#entries.get(key).mode === 'inPlace') mutating = true;
      else if (mutating) throw new Error('Construct entries must precede in-place entries: ' + key);
    }
  }
  /** Reject reentrant saves/restores before observers can see a half-operation. */
  #idle() { if (this.#busy) throw new Error('Savegame operation already in progress'); }
  /**
   * Gather snapshots in authored order, returning nothing on any failure.
   * @returns {object} Detached JSON-round-trip-identical save, with no extra fields.
   * @throws {Error} Snapshot/JSON failure; snapshot side effects are NOT undone.
   */
  save() {
    this.#idle(); this.#busy = true;
    try {
      const result = {};
      for (const key of this.#saveOrder) put(result, key, this.#entries.get(key).snapshot());
      const detached = json(result);
      this.#events.publish('savegame.saved', freezeData({ keys: [...this.#saveOrder] }));
      return detached;
    } finally { this.#busy = false; }
  }
  /**
   * Validate shape, stage constructors/validators, THEN apply in-place adapters.
   * @param {object} save Exact manifest keys; unexpected keys ERROR, never ignored.
   * @param {object} services Game-owned constructor dependencies (not serialized).
   * @returns {object} key -> restored instance. Built-ins are fresh; inPlace entries
   * return their original instance via their adapter. Swap only after return.
   * @throws {Error} Invalid shape/JSON/validator or restore failure. Staging failures
   * leave original built-ins untouched; custom adapters must obey the contract.
   * Apply errors identify completed keys; failing in-place entry may be partial.
   */
  restore(save, services = {}) {
    this.#idle(); this.#busy = true;
    try {
      plain(save);
      const state = json(save);
      for (const key of Object.keys(state)) if (!this.#entries.has(key)) throw new Error('Unexpected save key: ' + key);
      for (const key of this.#entries.keys()) if (!Object.hasOwn(state, key)) throw new Error('Missing save key: ' + key);
      const restored = {}; const applied = [];
      let live = false;
      // Keep this facade alive in the returned systems, but discard staging events.
      const events = { publish: (topic, payload) => live ? this.#events.publish(topic, payload) : [] };
      const context = { services, restored, events };
      for (const key of this.#restoreOrder) {
        const entry = this.#entries.get(key);
        try {
          if (entry.mode === 'construct') put(restored, key, entry.restore(state[key], context));
          else entry.preflight(state[key], context);
        } catch (cause) {
          throw new Error('Savegame preflight failed at ' + key + '; no in-place applies ran. Construct adapters must isolate linked state.', { cause });
        }
      }
      for (const key of this.#restoreOrder) {
        const entry = this.#entries.get(key);
        if (entry.mode !== 'inPlace') continue;
        try {
          put(restored, key, entry.restore(state[key], context)); applied.push(key);
        } catch (cause) {
          throw new Error('Savegame apply failed at ' + key + '; it may be partially changed. Earlier in-place applies: ' + applied.join(',') + '. No rollback is available.', { cause });
        }
      }
      live = true;
      this.#events.publish('savegame.restored', freezeData({ keys: [...this.#restoreOrder] }));
      return restored;
    } finally { this.#busy = false; }
  }
}
