/**
 * Import and boundary smoke checks for the core and gameplay systems.
 * Keep the explicit import list in sync when adding a new public module.
 * Source scanning is intentionally simple; behavioral tests live beside this file.
 * @module tests/smoke
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as events from '../src/core/events.js';
 * Import and boundary smoke checks for the core and gameplay systems.
 * Keep the explicit import list in sync when adding a new public module.
 * Source scanning is intentionally simple; behavioral tests live beside this file.
 * @module tests/smoke
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import * as events from '../src/core/events.js';
import * as clock from '../src/core/clock.js';
import * as random from '../src/core/random.js';
import * as identity from '../src/core/identity.js';
import * as registry from '../src/core/registry.js';
import * as storage from '../src/core/storage.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { EquipmentLoadout, registerSlot } from '../src/systems/equipment.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';
import { AbilitySystem, registerEffect, registerAbility } from '../src/systems/abilities.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { CombatSystem, registerAttack } from '../src/systems/combat.js';
import { QuestLog, registerQuest } from '../src/systems/quests.js';
import { DialogueRunner, registerDialogue } from '../src/systems/dialogue.js';
// Trading stays an explicit headless public boundary, like the other coordinators.
import { Vendor, registerVendor } from '../src/systems/trading.js';
// Encounters own order and lifecycle; combat resolution remains independent.
import { EncounterSystem, registerEncounter } from '../src/systems/encounters.js';
// Save composition must remain importable without bootstrapping any game state.
import { SaveGame, createDefaultManifest, DEFAULT_MANIFEST } from '../src/systems/savegame.js';
import { TalentSystem, registerTalent, DEFAULT_POINTS_BY_LEVEL } from '../src/systems/talents.js';
// Crafting is another stateless act; only the inventory result is persisted.
import { CraftingSystem, registerRecipe } from '../src/systems/crafting.js';
// Reputation owns numbers; ranks remain frozen authored data consulted on read.
import { FactionSystem, registerFaction, DEFAULT_RANKS } from '../src/systems/factions.js';
// Knowledge is the thirteenth saved authority, separate from ability execution.
import { LearnedSystem, registerLearningGate } from '../src/systems/learned.js';
// Gathering owns only per-character cooldown timestamps, not inventory.
import { GatheringSystem, registerNode } from '../src/systems/gathering.js';
// Identity is the fifteenth saved authority and eighteenth gameplay system.
import { CharacterSystem, registerRace, registerClass } from '../src/systems/character.js';
// Conditions is the nineteenth gameplay system and sixteenth saved authority.
import { ConditionSystem, registerCondition } from '../src/systems/conditions.js';
// Achievements is the twenty-fiveth gameplay system and seventeenth saved authority.
import { AchievementSystem, registerAchievement } from '../src/systems/achievements.js';
// Calendar interprets time only; it adds no saved authority.
import { Calendar, toCalendarTime, fromCalendarTime } from '../src/systems/calendar.js';
// Consumption composes existing authorities and adds no saved state.
import { ConsumptionSystem, registerConsumable } from '../src/systems/consumption.js';
// Summons owns live unsaved rosters; the saved manifest remains sixteen entries.
import { SummonSystem, registerSummon } from '../src/systems/summons.js';
// Banking is a stateless cross-ledger verb; each vault remains a game-owned ledger.
import { PetSystem } from '../src/systems/pets.js';
import { MountSystem } from '../src/systems/mounts.js';
import { MindSystem, registerBehavior } from '../src/systems/minds.js';
import { BankingSystem } from '../src/systems/banking.js';
import * as data from '../src/core/data.js';
import { readdir, readFile } from 'node:fs/promises';

test('every public core and gameplay export remains importable', () => {
  for (const fn of [MountSystem, MindSystem, registerBehavior,events.EventBus, clock.RealClock, clock.ManualClock, random.SeededRandom, identity.SerialIdGenerator,
    registry.DefinitionRegistry, storage.MemoryStorage, data.copyData, data.freezeData, data.assertKey, InventoryLedger, registerItem, StatBlock, registerStat, EquipmentLoadout, registerSlot, LevelState, registerCurve, AbilitySystem, registerEffect, registerAbility, PoolSystem, registerPool, CombatSystem, registerAttack, QuestLog, registerQuest, DialogueRunner, registerDialogue, random.rollDice, Vendor, registerVendor, EncounterSystem, registerEncounter, SaveGame, createDefaultManifest, TalentSystem, registerTalent, CraftingSystem, registerRecipe, FactionSystem, registerFaction, LearnedSystem, registerLearningGate, GatheringSystem, registerNode, CharacterSystem, registerRace, registerClass, ConditionSystem, registerCondition, Calendar, toCalendarTime, fromCalendarTime, ConsumptionSystem, registerConsumable, SummonSystem, registerSummon, BankingSystem, InventoryLedger.transact, InventoryLedger.prototype.importInstance]) assert.equal(typeof fn, 'function');
});
test('default save manifest is plain authored ordering data', () => {
  // Combat, crafting, calendar and consumption stay stateless; groups is the eighteenth saved authority.
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.equal(DEFAULT_MANIFEST.restoreOrder[0], 'entities');
  assert.equal(DEFAULT_MANIFEST.restoreOrder[1], 'character');
  assert.equal(DEFAULT_MANIFEST.saveOrder[15], 'character');
  assert.deepEqual(JSON.parse(JSON.stringify(DEFAULT_MANIFEST)), DEFAULT_MANIFEST);
  assert.ok(DEFAULT_MANIFEST.entries.some(entry => entry.key === 'learned' && entry.type === 'LearnedSystem'));
  assert.ok(DEFAULT_MANIFEST.entries.some(entry => entry.key === 'gathering' && entry.type === 'GatheringSystem'));
  assert.equal(DEFAULT_MANIFEST.saveOrder[12], 'gathering');
  assert.equal(DEFAULT_MANIFEST.restoreOrder[14], 'gathering');
  assert.equal(DEFAULT_MANIFEST.saveOrder[5], 'learned');
  assert.equal(DEFAULT_MANIFEST.restoreOrder[8], 'learned');
  assert.equal(DEFAULT_MANIFEST.restoreOrder[2], 'conditions');
  assert.equal(DEFAULT_MANIFEST.saveOrder[16], 'conditions');
  assert.ok(DEFAULT_MANIFEST.entries.some(e => e.key === 'conditions' && e.type === 'ConditionSystem'));
  assert.equal(DEFAULT_MANIFEST.saveOrder.at(-1), 'encounters');
  assert.equal(DEFAULT_MANIFEST.saveOrder.at(-8), 'achievements');
  assert.equal(DEFAULT_MANIFEST.restoreOrder.at(-8), 'achievements');
  assert.ok(DEFAULT_MANIFEST.entries.some(e => e.key === 'achievements' && e.type === 'AchievementSystem'));
  assert.equal(typeof AchievementSystem, 'function'); assert.equal(typeof registerAchievement, 'function');
  assert.deepEqual(DEFAULT_POINTS_BY_LEVEL, { default: 1 });
  assert.ok(Object.isFrozen(DEFAULT_POINTS_BY_LEVEL));
  assert.ok(Object.isFrozen(DEFAULT_RANKS.default[0]));
  assert.ok(DEFAULT_MANIFEST.entries.some(entry => entry.key === 'factions' && entry.type === 'FactionSystem'));
});
test('core remains a pure library with time confined to its injectable boundary', async () => {
  // Scan each library directory; only the injectable real-clock boundary may read ambient time.
  for (const folder of ['core', 'systems']) {
  const root = new URL('../src/' + folder + '/', import.meta.url);
  for (const name of await readdir(root)) {
    const source = await readFile(new URL(name, root), 'utf8');
    assert.doesNotMatch(source, /\b(?:window|document|localStorage|canvas|camera)\b/i, name);
    assert.doesNotMatch(source, /Math\.random\s*\(/, name);
    if (folder !== 'core' || name !== 'clock.js') assert.doesNotMatch(source, /\bDate\b/, name);
  }
  }
});
