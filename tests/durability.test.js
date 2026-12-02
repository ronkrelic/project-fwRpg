/**
 * Durability is game-authored instance data, not a new state authority.
 * These deterministic proofs exercise public verbs, including the non-atomic
 * boundary between a material debit and an identity-preserving data update.
 * The save fixture is local so importing a fixture never executes other tests.
 * @module tests/durability
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { SeededRandom } from '../src/core/random.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { EquipmentLoadout, registerSlot } from '../src/systems/equipment.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';
import { LearnedSystem, registerLearningGate } from '../src/systems/learned.js';
import { TalentSystem, registerTalent } from '../src/systems/talents.js';
import { FactionSystem, registerFaction } from '../src/systems/factions.js';
import { AbilitySystem, registerEffect, registerAbility } from '../src/systems/abilities.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { MountSystem } from '../src/systems/mounts.js';
import { SettlementSystem } from '../src/systems/settlements.js';
import { MindSystem } from '../src/systems/minds.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { SlayerSystem } from '../src/systems/slayer.js';
import { QuestLog, registerQuest } from '../src/systems/quests.js';
import { DialogueRunner, registerDialogue } from '../src/systems/dialogue.js';
import { Vendor, registerVendor } from '../src/systems/trading.js';
import { EncounterSystem, registerEncounter } from '../src/systems/encounters.js';
import { GatheringSystem, registerNode } from '../src/systems/gathering.js';
import { CharacterSystem, registerRace, registerClass } from '../src/systems/character.js';
import { ConditionSystem, registerCondition } from '../src/systems/conditions.js';
import { GroupSystem } from '../src/systems/groups.js';
import { HotbarSystem } from '../src/systems/hotbar.js';
import { AchievementSystem } from '../src/systems/achievements.js';
import { SaveGame, DEFAULT_MANIFEST, createDefaultManifest } from '../src/systems/savegame.js';

import { CraftingSystem, registerRecipe } from '../src/systems/crafting.js';

/** Build the real eighteen-authority graph plus its independent enemy actor.
 * Kept local to match mail's save proof; no production fixture API is needed.
 */
function saveWorld() {
  const registry = new DefinitionRegistry(); const events = new EventBus();
  const clock = new ManualClock(1000); const random = new SeededRandom(1);
  for (const [key, base] of [['power', 2], ['hpMax', 20], ['initiative', 0]]) {
    registerStat(registry, { key, name: key, base });
  }
  // Identity packages use an orthogonal stat, preserving the existing fight assertions.
  registerStat(registry, { key: 'heritage', name: 'Heritage', base: 0 });
  registerRace(registry, { key: 'elf', name: 'Elf', modifiers: [{ stat: 'heritage', value: 1 }] });
  registerRace(registry, { key: 'human', name: 'Human', modifiers: [] });
  registerClass(registry, { key: 'warrior', name: 'Warrior', modifiers: [{ stat: 'heritage', value: 2 }] });
  registerClass(registry, { key: 'commoner', name: 'Commoner', modifiers: [] });
  registerItem(registry, { key: 'potion', name: 'Potion', stackable: true, maxStack: 10 });
  registerSlot(registry, { key: 'hand', name: 'Hand' });
  registerItem(registry, { key: 'sword', name: 'Sword', stackable: false,
    equipment: { slot: 'hand', effects: [{ key: 'power', type: 'flat', value: 3 }] } });
  registerCurve(registry, { key: 'growth', name: 'Growth', thresholds: [0, 10, 100],
    growth: [[], [{ key: 'power', amount: 2 }, { key: 'hpMax', amount: 5 }], []] });
  registerPool(registry, { key: 'hp', name: 'Health', stat: 'hpMax', regen: 0.1 });
  registerEffect(registry, { key: 'boon', name: 'Boon', stacking: 'refresh', duration: 100,
    effects: [{ key: 'power', type: 'flat', value: 4 }] });
  registerAbility(registry, { key: 'rally', name: 'Rally', cooldown: 50,
    applications: [{ effect: 'boon', to: 'self' }], costs: [{ pool: 'hp', amount: 3 }] });
  // A separately learned ability and a talent grant share one knowledge authority.
  for (const key of ['insight', 'focus']) registerAbility(registry, { key, name: key, cooldown: 0,
    applications: [{ effect: 'boon', to: 'self' }] });
  registerQuest(registry, { key: 'journey', name: 'Journey', stages: [
    { key: 'gather', name: 'Gather', objectives: [{ key: 'herbs', description: 'Herbs', count: 2 }] },
    { key: 'return', name: 'Return', objectives: [{ key: 'home', description: 'Home', count: 3 }] }
  ] });
  registerDialogue(registry, { key: 'hello', name: 'Hello', entry: 'entry', nodes: [
    { key: 'entry', speaker: 'guide', lines: ['Hello'], choices: [{ key: 'agree', end: true,
      effects: [{ type: 'setFlag', flag: 'met', value: true }] }] }
  ] });
  registerVendor(registry, { key: 'shop', name: 'Shop', currencyKey: 'gold',
    stock: [{ itemKey: 'potion', buyPrice: 7, count: 4 }] });
  registerEncounter(registry, { key: 'fight', name: 'Fight', initiativeStat: 'initiative', sides: ['party', 'enemy'] });
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('stat'), keys: ['power', 'hpMax', 'initiative', 'heritage'] });
  const character = new CharacterSystem({ races: registry, classes: registry, stats, events });
  character.create({ name: 'Receiver', race: 'human', class: 'commoner' });
  const enemy = new StatBlock({ registry, events, ids: new SerialIdGenerator('enemy'), keys: ['power', 'hpMax', 'initiative'] });
  const items = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('item') });
  const equipment = new EquipmentLoadout({ registry, items: registry, ledger: items, stats, events, slots: ['hand'] });
  const leveling = new LevelState({ registry, stats, events, curve: 'growth' });
  // A stat irrelevant to the existing combat expectations isolates this additive fixture.
  registerTalent(registry, { key: 'steadfast', name: 'Steadfast', prerequisites: {},
    effects: [{ key: 'initiative', type: 'flat', value: 2 }], grants: ['rally'] });
  registerTalent(registry, { key: 'focus-study', name: 'Focus study', prerequisites: {}, effects: [], grants: ['focus'] });
  const talents = new TalentSystem({ character, registry, stats, leveling, events });
  const learned = new LearnedSystem({ character, registry, stats, leveling, talents, events });
  talents.bindLearned(learned);
  const targets = r => new Map([['hero', r.stats], ['foe', r.enemy]]);
  const pools = new PoolSystem({ registry, targets: targets({ stats, enemy }), clock, events });
  pools.open('hero', 'hp'); pools.open('foe', 'hp');
  const abilities = new AbilitySystem({ effects: registry, abilities: registry, targets: targets({ stats, enemy }),
    self: 'hero', clock, events, ids: new SerialIdGenerator('effect'), pools });
  const quests = new QuestLog({ registry, events, ledger: items, items: registry, leveling });
  const dialogue = new DialogueRunner({ registry, events, stats, ledger: items, leveling, quests });
  const trading = new Vendor({ key: 'shop', registry, events, ledger: items });
  const encounters = new EncounterSystem({ registry, events, random });
  // Reputation is an independent character authority, not a derived story flag.
  registerFaction(registry, { key: 'guild', name: 'Guild' });
  const factions = new FactionSystem({ registry, events });
  // An untimed grant never runs during restore; only this node's cooldown is saved.
  registerNode(registry, { key: 'spring', name: 'Spring', yields: [{ item: 'potion', quantity: 1 }], cooldownMs: 50 });
  const gathering = new GatheringSystem({ registry, items, events, clock, stats, leveling, talents });
  // Orthogonal modifiers keep the established combat assertions unchanged.
  registerCondition(registry, { key: 'ache', name: 'Ache', duration: { rounds: 3 }, stacking: 'stack', maxStacks: 3, effects: { statModifiers: [{ stat: 'heritage', value: 1 }] } });
  registerCondition(registry, { key: 'glow', name: 'Glow', duration: { ms: 60 }, effects: { statModifiers: [{ stat: 'heritage', value: 2 }] } });
  registerCondition(registry, { key: 'oath', name: 'Oath', effects: { statModifiers: [{ stat: 'heritage', value: 3 }] } });
  const conditions = new ConditionSystem({ registry, stats, pools, self: 'hero', clock, events, tickMs: 10 });
  // The seventeenth default authority is empty in this pattern-specific fixture.
  const achievements = new AchievementSystem({ registry, events });
  // Groups is the eighteenth default authority; this existing fixture keeps it empty.
  const groups = new GroupSystem({ events });
  // Nineteenth authority: an empty belt keeps the established gameplay fixture intact.
  const hotbar = new HotbarSystem({ slotCount: 4, ledger: items, learned: new Map([['hero', learned]]), events });
  const slayer = new SlayerSystem({ events });
  const entities = new EntityRegistry({ events });
  const minds = new MindSystem({ registry, entities, events });
  const settlements = new SettlementSystem({ entities, events });
  const mounts = new MountSystem({ entities, events });
  const systems = { mounts, settlements, minds, entities, slayer, hotbar, groups, achievements, conditions, character, gathering, learned, factions, talents, items, stats, equipment, leveling, pools, abilities, quests, trading, dialogue, encounters };
  const authored = createDefaultManifest(systems);
  // Additional actors are ordinary manifest entries, not new coordinator fields.
  authored.entries.push({ key: 'enemy', system: enemy });
  for (const order of [authored.saveOrder, authored.restoreOrder]) order.splice(order.indexOf('stats') + 1, 0, 'enemy');
  const coordinator = new SaveGame({ manifest: authored, events });
  const services = {
    mounts: { events }, settlements: { events }, minds: { registry, events }, entities: {}, slayer: {},
    hotbar: r => ({ learned: new Map([['hero', r.learned]]), events }),
    groups: {},
    achievements: { registry },
    conditions: { registry, clock },
    character: { races: registry, classes: registry },
    gathering: { registry, clock }, learned: { registry }, factions: { registry }, talents: { registry }, items: { registry }, stats: { registry }, enemy: { registry },
    equipment: { registry, items: registry }, leveling: { registry },
    pools: r => ({ registry, targets: targets(r), clock }),
    abilities: r => ({ effects: registry, abilities: registry, targets: targets(r), clock }),
    quests: { registry, items: registry }, trading: { registry }, dialogue: { registry },
    encounters: r => ({ registry, random: new SeededRandom(999),
      combatants: new Map([...targets(r)].map(([identity, block]) => [identity, { stats: block, pools: r.pools }])) })
  };
  return { ...systems, enemy, events, clock, registry, authored, services };
}

/** Small equipment fixture: the ledger alone owns wear, never the loadout.
 * @returns {object} Real authorities and one equipped unique sword.
 */
function world() {
  const registry = new DefinitionRegistry(); const events = new EventBus();
  registerStat(registry, { key: 'power', name: 'Power', base: 2 });
  registerSlot(registry, { key: 'hand', name: 'Hand' });
  registerItem(registry, { key: 'sword', name: 'Sword', stackable: false,
    equipment: { slot: 'hand', effects: [{ key: 'power', type: 'flat', value: 3 }] } });
  registerItem(registry, { key: 'iron', name: 'Iron', stackable: true, maxStack: 10 });
  const items = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('item') });
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('stat'), keys: ['power'] });
  const equipment = new EquipmentLoadout({ registry, items: registry, ledger: items, stats, events, slots: ['hand'] });
  const sword = items.create('sword', { durability: 3, maximum: 3, inscription: { text: 'Keep me' } });
  equipment.equip('hand', sword.serial);
  return { registry, events, items, stats, equipment, sword };
}

/** Game policy, not a combat hook: resolve the equipped serial on every use.
 * A spent item remains equipped; refusing its action does not remove modifiers.
 * @param {object} w Authorities to consult. @returns {object} Usable instance.
 */
function usableSword(w) {
  const serial = w.equipment.get('hand');
  if (!serial) throw new Error('No sword equipped');
  const item = w.items.getInstance(serial);
  if (item.data.durability <= 0) throw new Error('Broken sword');
  return item;
}
 * Durability is game-authored instance data, not a new state authority.
 * These deterministic proofs exercise public verbs, including the non-atomic
 * boundary between a material debit and an identity-preserving data update.
 * The save fixture is local so importing a fixture never executes other tests.
 * @module tests/durability
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { SeededRandom } from '../src/core/random.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { EquipmentLoadout, registerSlot } from '../src/systems/equipment.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';
import { LearnedSystem, registerLearningGate } from '../src/systems/learned.js';
import { TalentSystem, registerTalent } from '../src/systems/talents.js';
import { FactionSystem, registerFaction } from '../src/systems/factions.js';
import { AbilitySystem, registerEffect, registerAbility } from '../src/systems/abilities.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { PetSystem } from '../src/systems/pets.js';
import { MountSystem } from '../src/systems/mounts.js';
import { SettlementSystem } from '../src/systems/settlements.js';
import { MindSystem } from '../src/systems/minds.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { SlayerSystem } from '../src/systems/slayer.js';
import { QuestLog, registerQuest } from '../src/systems/quests.js';
import { DialogueRunner, registerDialogue } from '../src/systems/dialogue.js';
import { Vendor, registerVendor } from '../src/systems/trading.js';
import { EncounterSystem, registerEncounter } from '../src/systems/encounters.js';
import { GatheringSystem, registerNode } from '../src/systems/gathering.js';
import { CharacterSystem, registerRace, registerClass } from '../src/systems/character.js';
import { ConditionSystem, registerCondition } from '../src/systems/conditions.js';
import { GroupSystem } from '../src/systems/groups.js';
import { HotbarSystem } from '../src/systems/hotbar.js';
import { AchievementSystem } from '../src/systems/achievements.js';
import { SaveGame, DEFAULT_MANIFEST, createDefaultManifest } from '../src/systems/savegame.js';

import { CraftingSystem, registerRecipe } from '../src/systems/crafting.js';

/** Build the real eighteen-authority graph plus its independent enemy actor.
 * Kept local to match mail's save proof; no production fixture API is needed.
 */
function saveWorld() {
  const registry = new DefinitionRegistry(); const events = new EventBus();
  const clock = new ManualClock(1000); const random = new SeededRandom(1);
  for (const [key, base] of [['power', 2], ['hpMax', 20], ['initiative', 0]]) {
    registerStat(registry, { key, name: key, base });
  }
  // Identity packages use an orthogonal stat, preserving the existing fight assertions.
  registerStat(registry, { key: 'heritage', name: 'Heritage', base: 0 });
  registerRace(registry, { key: 'elf', name: 'Elf', modifiers: [{ stat: 'heritage', value: 1 }] });
  registerRace(registry, { key: 'human', name: 'Human', modifiers: [] });
  registerClass(registry, { key: 'warrior', name: 'Warrior', modifiers: [{ stat: 'heritage', value: 2 }] });
  registerClass(registry, { key: 'commoner', name: 'Commoner', modifiers: [] });
  registerItem(registry, { key: 'potion', name: 'Potion', stackable: true, maxStack: 10 });
  registerSlot(registry, { key: 'hand', name: 'Hand' });
  registerItem(registry, { key: 'sword', name: 'Sword', stackable: false,
    equipment: { slot: 'hand', effects: [{ key: 'power', type: 'flat', value: 3 }] } });
  registerCurve(registry, { key: 'growth', name: 'Growth', thresholds: [0, 10, 100],
    growth: [[], [{ key: 'power', amount: 2 }, { key: 'hpMax', amount: 5 }], []] });
  registerPool(registry, { key: 'hp', name: 'Health', stat: 'hpMax', regen: 0.1 });
  registerEffect(registry, { key: 'boon', name: 'Boon', stacking: 'refresh', duration: 100,
    effects: [{ key: 'power', type: 'flat', value: 4 }] });
  registerAbility(registry, { key: 'rally', name: 'Rally', cooldown: 50,
    applications: [{ effect: 'boon', to: 'self' }], costs: [{ pool: 'hp', amount: 3 }] });
  // A separately learned ability and a talent grant share one knowledge authority.
  for (const key of ['insight', 'focus']) registerAbility(registry, { key, name: key, cooldown: 0,
    applications: [{ effect: 'boon', to: 'self' }] });
  registerQuest(registry, { key: 'journey', name: 'Journey', stages: [
    { key: 'gather', name: 'Gather', objectives: [{ key: 'herbs', description: 'Herbs', count: 2 }] },
    { key: 'return', name: 'Return', objectives: [{ key: 'home', description: 'Home', count: 3 }] }
  ] });
  registerDialogue(registry, { key: 'hello', name: 'Hello', entry: 'entry', nodes: [
    { key: 'entry', speaker: 'guide', lines: ['Hello'], choices: [{ key: 'agree', end: true,
      effects: [{ type: 'setFlag', flag: 'met', value: true }] }] }
  ] });
  registerVendor(registry, { key: 'shop', name: 'Shop', currencyKey: 'gold',
    stock: [{ itemKey: 'potion', buyPrice: 7, count: 4 }] });
  registerEncounter(registry, { key: 'fight', name: 'Fight', initiativeStat: 'initiative', sides: ['party', 'enemy'] });
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('stat'), keys: ['power', 'hpMax', 'initiative', 'heritage'] });
  const character = new CharacterSystem({ races: registry, classes: registry, stats, events });
  character.create({ name: 'Receiver', race: 'human', class: 'commoner' });
  const enemy = new StatBlock({ registry, events, ids: new SerialIdGenerator('enemy'), keys: ['power', 'hpMax', 'initiative'] });
  const items = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('item') });
  const equipment = new EquipmentLoadout({ registry, items: registry, ledger: items, stats, events, slots: ['hand'] });
  const leveling = new LevelState({ registry, stats, events, curve: 'growth' });
  // A stat irrelevant to the existing combat expectations isolates this additive fixture.
  registerTalent(registry, { key: 'steadfast', name: 'Steadfast', prerequisites: {},
    effects: [{ key: 'initiative', type: 'flat', value: 2 }], grants: ['rally'] });
  registerTalent(registry, { key: 'focus-study', name: 'Focus study', prerequisites: {}, effects: [], grants: ['focus'] });
  const talents = new TalentSystem({ character, registry, stats, leveling, events });
  const learned = new LearnedSystem({ character, registry, stats, leveling, talents, events });
  talents.bindLearned(learned);
  const targets = r => new Map([['hero', r.stats], ['foe', r.enemy]]);
  const pools = new PoolSystem({ registry, targets: targets({ stats, enemy }), clock, events });
  pools.open('hero', 'hp'); pools.open('foe', 'hp');
  const abilities = new AbilitySystem({ effects: registry, abilities: registry, targets: targets({ stats, enemy }),
    self: 'hero', clock, events, ids: new SerialIdGenerator('effect'), pools });
  const quests = new QuestLog({ registry, events, ledger: items, items: registry, leveling });
  const dialogue = new DialogueRunner({ registry, events, stats, ledger: items, leveling, quests });
  const trading = new Vendor({ key: 'shop', registry, events, ledger: items });
  const encounters = new EncounterSystem({ registry, events, random });
  // Reputation is an independent character authority, not a derived story flag.
  registerFaction(registry, { key: 'guild', name: 'Guild' });
  const factions = new FactionSystem({ registry, events });
  // An untimed grant never runs during restore; only this node's cooldown is saved.
  registerNode(registry, { key: 'spring', name: 'Spring', yields: [{ item: 'potion', quantity: 1 }], cooldownMs: 50 });
  const gathering = new GatheringSystem({ registry, items, events, clock, stats, leveling, talents });
  // Orthogonal modifiers keep the established combat assertions unchanged.
  registerCondition(registry, { key: 'ache', name: 'Ache', duration: { rounds: 3 }, stacking: 'stack', maxStacks: 3, effects: { statModifiers: [{ stat: 'heritage', value: 1 }] } });
  registerCondition(registry, { key: 'glow', name: 'Glow', duration: { ms: 60 }, effects: { statModifiers: [{ stat: 'heritage', value: 2 }] } });
  registerCondition(registry, { key: 'oath', name: 'Oath', effects: { statModifiers: [{ stat: 'heritage', value: 3 }] } });
  const conditions = new ConditionSystem({ registry, stats, pools, self: 'hero', clock, events, tickMs: 10 });
  // The seventeenth default authority is empty in this pattern-specific fixture.
  const achievements = new AchievementSystem({ registry, events });
  // Groups is the eighteenth default authority; this existing fixture keeps it empty.
  const groups = new GroupSystem({ events });
  // Nineteenth authority: an empty belt keeps the established gameplay fixture intact.
  const hotbar = new HotbarSystem({ slotCount: 4, ledger: items, learned: new Map([['hero', learned]]), events });
  const slayer = new SlayerSystem({ events });
  const entities = new EntityRegistry({ events });
  const minds = new MindSystem({ registry, entities, events });
  const settlements = new SettlementSystem({ entities, events });
  const pets = new PetSystem({ entities, events });
  const mounts = new MountSystem({ entities, events });
  const systems = { pets, mounts, settlements, minds, entities, slayer, hotbar, groups, achievements, conditions, character, gathering, learned, factions, talents, items, stats, equipment, leveling, pools, abilities, quests, trading, dialogue, encounters };
  const authored = createDefaultManifest(systems);
  // Additional actors are ordinary manifest entries, not new coordinator fields.
  authored.entries.push({ key: 'enemy', system: enemy });
  for (const order of [authored.saveOrder, authored.restoreOrder]) order.splice(order.indexOf('stats') + 1, 0, 'enemy');
  const coordinator = new SaveGame({ manifest: authored, events });
  const services = {
    pets: { events }, mounts: { events }, settlements: { events }, minds: { registry, events }, entities: {}, slayer: {},
    hotbar: r => ({ learned: new Map([['hero', r.learned]]), events }),
    groups: {},
    achievements: { registry },
    conditions: { registry, clock },
    character: { races: registry, classes: registry },
    gathering: { registry, clock }, learned: { registry }, factions: { registry }, talents: { registry }, items: { registry }, stats: { registry }, enemy: { registry },
    equipment: { registry, items: registry }, leveling: { registry },
    pools: r => ({ registry, targets: targets(r), clock }),
    abilities: r => ({ effects: registry, abilities: registry, targets: targets(r), clock }),
    quests: { registry, items: registry }, trading: { registry }, dialogue: { registry },
    encounters: r => ({ registry, random: new SeededRandom(999),
      combatants: new Map([...targets(r)].map(([identity, block]) => [identity, { stats: block, pools: r.pools }])) })
  };
  return { ...systems, enemy, events, clock, registry, authored, services };
}

/** Small equipment fixture: the ledger alone owns wear, never the loadout.
 * @returns {object} Real authorities and one equipped unique sword.
 */
function world() {
  const registry = new DefinitionRegistry(); const events = new EventBus();
  registerStat(registry, { key: 'power', name: 'Power', base: 2 });
  registerSlot(registry, { key: 'hand', name: 'Hand' });
  registerItem(registry, { key: 'sword', name: 'Sword', stackable: false,
    equipment: { slot: 'hand', effects: [{ key: 'power', type: 'flat', value: 3 }] } });
  registerItem(registry, { key: 'iron', name: 'Iron', stackable: true, maxStack: 10 });
  const items = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('item') });
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('stat'), keys: ['power'] });
  const equipment = new EquipmentLoadout({ registry, items: registry, ledger: items, stats, events, slots: ['hand'] });
  const sword = items.create('sword', { durability: 3, maximum: 3, inscription: { text: 'Keep me' } });
  equipment.equip('hand', sword.serial);
  return { registry, events, items, stats, equipment, sword };
}

/** Game policy, not a combat hook: resolve the equipped serial on every use.
 * A spent item remains equipped; refusing its action does not remove modifiers.
 * @param {object} w Authorities to consult. @returns {object} Usable instance.
 */
function usableSword(w) {
  const serial = w.equipment.get('hand');
  if (!serial) throw new Error('No sword equipped');
  const item = w.items.getInstance(serial);
  if (item.data.durability <= 0) throw new Error('Broken sword');
  return item;
}

/** One game-owned wear tick. Spread is deliberate: the ledger replaces data.
 * @param {object} w Authorities. @returns {object} Committed frozen instance.
 */
function swing(w) {
  const item = usableSword(w);
  return w.items.updateInstanceData(item.serial, { ...item.data, durability: item.data.durability - 1 });
}

/** Free repair preserves identity; the game chooses the authored maximum.
 * @param {object} w Authorities. @param {string} serial Original identity.
 * @returns {object} Renewed instance, not a replacement mint.
 */
function repair(w, serial) {
  const item = w.items.getInstance(serial);
  return w.items.updateInstanceData(serial, { ...item.data, durability: item.data.maximum });
}

test('durability: full wear arc reaches broken without changing identity or equipment', () => {
  const w = world(); const loadout = w.equipment.snapshot();
  for (const remaining of [2, 1, 0]) {
    const worn = swing(w);
    assert.equal(worn.serial, w.sword.serial); assert.equal(worn.key, 'sword');
    assert.equal(worn.data.durability, remaining);
    assert.deepEqual(worn.data.inscription, { text: 'Keep me' });
  }
  assert.deepEqual(w.equipment.snapshot(), loadout);
  assert.equal(w.items.count('sword'), 1);
  assert.equal(w.stats.get('power'), 5); // Broken does not silently remove stat effects.
});

test('durability: game gate refuses zero and negative wear without writes or events', () => {
  const w = world();
  for (const durability of [0, -1]) {
    w.items.updateInstanceData(w.sword.serial, { ...w.sword.data, durability });
    const before = w.items.snapshot(); const seen = [];
    const unsubscribe = w.events.subscribe('item.updated', event => seen.push(event));
    assert.throws(() => swing(w), /Broken sword/);
    assert.deepEqual(w.items.snapshot(), before); assert.deepEqual(seen, []);
    unsubscribe();
  }
  w.equipment.unequip('hand');
  assert.throws(() => usableSword(w), /No sword equipped/);
});

test('durability: repair renews the original serial and reopens the gate', () => {
  const w = world(); const serial = w.sword.serial;
  swing(w); swing(w); swing(w); assert.throws(() => usableSword(w), /Broken/);
  const renewed = repair(w, serial);
  assert.equal(renewed.serial, serial); assert.equal(renewed.data.durability, 3);
  assert.equal(w.equipment.get('hand'), serial); assert.equal(usableSword(w).serial, serial);
  assert.equal(swing(w).data.durability, 2);
  assert.equal(w.items.create('sword').serial, 'item:2'); // Repair never minted.
});

test('durability: wear and repair publish frozen committed item.updated views', () => {
  const w = world(); const seen = [];
  w.events.subscribe('item.updated', event => {
    assert.deepEqual(w.items.getInstance(event.serial), event);
    seen.push(event);
  });
  const worn = swing(w); const renewed = repair(w, w.sword.serial);
  assert.deepEqual(seen, [worn, renewed]);
  assert.deepEqual(seen.map(event => event.data.durability), [2, 3]);
  for (const event of seen) {
    assert.ok(Object.isFrozen(event)); assert.ok(Object.isFrozen(event.data.inscription));
  }
});

test('durability: reads are frozen, inputs isolated and replacement is wholesale', () => {
  const w = world(); const original = w.items.getInstance(w.sword.serial);
  assert.throws(() => { original.data.durability = 0; }, TypeError);
  assert.throws(() => { original.data.inscription.text = 'Changed'; }, TypeError);
  const next = { ...original.data, inscription: { text: 'New' }, durability: 2 };
  w.items.updateInstanceData(original.serial, next); next.inscription.text = 'External';
  assert.equal(original.data.durability, 3);
  assert.equal(w.items.getInstance(original.serial).data.inscription.text, 'New');
  const replaced = w.items.updateInstanceData(original.serial, { durability: 1 });
  assert.deepEqual(replaced.data, { durability: 1 });
  assert.equal(replaced.key, original.key); assert.equal(replaced.serial, original.serial);
});

test('durability: invalid updates reject before changing wear or publishing', () => {
  const w = world(); const before = w.items.snapshot(); const seen = [];
  w.events.subscribe('item.updated', event => seen.push(event));
  for (const data of [null, [], { durability: NaN }, { durability: undefined }]) {
    assert.throws(() => w.items.updateInstanceData(w.sword.serial, data));
  }
  assert.throws(() => w.items.updateInstanceData('item:999', { durability: 3 }));
  assert.deepEqual(w.items.snapshot(), before); assert.deepEqual(seen, []);
});

test('durability: material debit then repair works but exposes an intermediate state', () => {
  const w = world(); const serial = w.sword.serial;
  w.items.updateInstanceData(serial, { ...w.sword.data, durability: 0 });
  w.items.add('iron', 2);
  // Capture ALL ledger notifications: the debit commits while the sword is broken.
  // This explicit split must never be advertised as an atomic paid repair.
  const middle = [];
  w.events.subscribe('item.removed', () => middle.push(w.items.getInstance(serial).data.durability));
  w.items.remove('iron', 2);
  assert.equal(w.items.count('iron'), 0);
  assert.equal(w.items.getInstance(serial).data.durability, 0);
  assert.deepEqual(middle, [0]);
  repair(w, serial);
  assert.equal(w.items.getInstance(serial).data.durability, 3);
  assert.equal(w.items.getInstance(serial).serial, serial);
});

test('durability: insufficient materials stop before repair; a later bad edit cannot refund', () => {
  const w = world(); const serial = w.sword.serial;
  w.items.updateInstanceData(serial, { ...w.sword.data, durability: 0 });
  const before = w.items.snapshot();
  // A game must not continue to repair after a rejected debit.
  assert.throws(() => { w.items.remove('iron', 2); repair(w, serial); }, /Insufficient/);
  assert.deepEqual(w.items.snapshot(), before);
  w.items.add('iron', 2); w.items.remove('iron', 2);
  assert.throws(() => w.items.updateInstanceData(serial, { durability: NaN }));
  assert.equal(w.items.count('iron'), 0); // No cross-operation rollback exists.
  assert.equal(w.items.getInstance(serial).data.durability, 0);
});

test('durability: crafting exchange rejects a unique repair output without debiting', () => {
  const w = world(); w.items.add('iron', 2);
  registerRecipe(w.registry, { key: 'repair', name: 'Not a repair verb',
    inputs: [{ item: 'iron', quantity: 2 }], output: { item: 'sword', quantity: 1 } });
  const crafting = new CraftingSystem({ registry: w.registry, items: w.items, events: w.events });
  const before = w.items.snapshot();
  assert.throws(() => crafting.craft('repair'), /stackable/);
  assert.deepEqual(w.items.snapshot(), before);
});

test('durability: worn and broken instances round-trip beside the complete save graph', () => {
  const w = saveWorld();
  const worn = w.items.create('sword', { durability: 2, maximum: 3, inscription: { text: 'Worn' } });
  const broken = w.items.create('sword', { durability: 0, maximum: 3 });
  w.equipment.equip('hand', worn.serial);
  w.items.add('potion', 2);
  const coordinator = new SaveGame({ manifest: w.authored, events: w.events });
  const saved = JSON.parse(JSON.stringify(coordinator.save()));
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.equal(DEFAULT_MANIFEST.entries.some(entry => /durability|repair/.test(entry.key)), false);
  const restored = coordinator.restore(saved, w.services);
  assert.notEqual(restored.items, w.items); assert.notEqual(restored.stats, w.stats);
  assert.deepEqual(restored.items.getInstance(worn.serial), worn);
  assert.deepEqual(restored.items.getInstance(broken.serial), broken);
  assert.equal(restored.equipment.get('hand'), worn.serial);
  assert.equal(restored.items.count('potion'), 2);
  assert.ok(Object.isFrozen(restored.items.getInstance(worn.serial).data.inscription));
  // Saving the fresh graph checks every manifest authority, not only inventory.
  // Custom actors are not default authorities; bind them explicitly below.
  const { enemy, ...defaults } = restored;
  const again = createDefaultManifest(defaults);
  again.entries.push({ key: 'enemy', system: enemy });
  for (const order of [again.saveOrder, again.restoreOrder]) order.splice(order.indexOf('stats') + 1, 0, 'enemy');
  assert.deepEqual(new SaveGame({ manifest: again, events: w.events }).save(), saved);
  repair(restored, broken.serial);
  assert.equal(restored.items.getInstance(broken.serial).data.durability, 3);
  assert.equal(w.items.getInstance(broken.serial).data.durability, 0);
});


// Paid repair closes the two-commit counterexample above without changing the
// free repair policy or teaching crafting a serial-targeted mutation vocabulary.
import { runTransaction } from '../src/core/transactions.js';

/** Authored data, not a formula or another durability authority. */
function repairTable() {
  return { sword: { materials: [{ item: 'iron', quantity: 2 }], durability: 3 } };
}

/**
 * Debit authored materials and replace the complete instance payload once.
 * Hand-editors: retain unrelated fields explicitly via the spread; omit wear,
 * clear broken, and never remove/recreate the serial or edit equipment state.
 * @param {object} w Live ledger owner. @param {string} serial Existing item.
 * @param {object} table Game-authored repair definitions.
 * @returns {object} Committed same-serial item. @throws {Error} Named refusal.
 */
function paidRepair(w, serial, table = repairTable()) {
  const item = w.items.getInstance(serial); const rule = table[item.key];
  const { wear, ...retained } = item.data;
  runTransaction([{ name: 'Repair ' + serial, authority: w.items, request: [
    ...rule.materials.map(value => ({ type: 'remove', item: value.item, count: value.quantity })),
    { type: 'updateInstanceData', serial, data: { ...retained, durability: rule.durability, broken: false } }
  ] }]);
  return w.items.getInstance(serial);
}

/** Break through the real ledger before observing a repair, not a shadow flag. */
function brokenWorld(iron = 2) {
  const w = world();
  w.items.updateInstanceData(w.sword.serial, { ...w.sword.data, durability: 0, broken: true, wear: 3 });
  if (iron) w.items.add('iron', iron);
  return w;
}

/** Record all repair notifications; assertions must run outside isolated listeners. */
function repairViews(w) {
  const views = [];
  for (const topic of ['item.removed', 'item.updated', 'item.added']) {
    w.events.subscribe(topic, payload => views.push({ topic, payload, iron: w.items.count('iron'),
      item: w.items.getInstance(w.sword.serial), equipped: w.equipment.get('hand') }));
  }
  return views;
}

test('durability atomic repair: one commit never exposes materials gone with sword still broken', t => {
  const w = brokenWorld(); const views = repairViews(w); const serial = w.sword.serial;
  const loadout = w.equipment.snapshot(); const stats = w.stats.snapshot();
  // Scoped prototype spy delegates to the real installer; frozen authorities
  // need not be made mutable merely to count their single committed install.
  let installs = 0; const install = InventoryLedger.prototype.installTransaction;
  t.mock.method(InventoryLedger.prototype, 'installTransaction', function(plan) {
    if (this === w.items) installs++;
    return install.call(this, plan);
  });
  const item = paidRepair(w, serial);
  assert.equal(installs, 1); assert.equal(item.serial, serial); assert.equal(item.key, 'sword');
  assert.equal(item.data.durability, 3); assert.equal(item.data.broken, false);
  assert.equal(Object.hasOwn(item.data, 'wear'), false);
  assert.deepEqual(item.data.inscription, { text: 'Keep me' });
  assert.deepEqual(views.map(value => value.topic), ['item.removed', 'item.updated']);
  assert.deepEqual(views.map(({ iron, item, equipped }) => ({ iron, item, equipped })),
    Array.from({ length: 2 }, () => ({ iron: 0, item, equipped: serial })));
  assert.equal(views[0].payload.key, 'iron'); assert.equal(views[1].payload.serial, serial);
  assert.ok(views.every(value => Object.isFrozen(value.payload)));
  assert.deepEqual(w.equipment.snapshot(), loadout); assert.deepEqual(w.stats.snapshot(), stats);
  assert.equal(usableSword(w).serial, serial); assert.equal(swing(w).data.durability, 2);
});

test('durability atomic repair: insufficient materials name repair and leave every authority untouched', () => {
  const w = brokenWorld(1); const views = repairViews(w);
  const before = { items: w.items.snapshot(), equipment: w.equipment.snapshot(), stats: w.stats.snapshot() };
  assert.throws(() => paidRepair(w, w.sword.serial), /Repair item:1:.*iron/);
  assert.deepEqual({ items: w.items.snapshot(), equipment: w.equipment.snapshot(), stats: w.stats.snapshot() }, before);
  assert.deepEqual(views, []); assert.equal(w.items.getInstance(w.sword.serial).data.broken, true);
});

test('durability atomic repair: authored material table controls debit and invalid data cannot spend it', () => {
  const w = brokenWorld(4); const views = repairViews(w); const table = repairTable();
  // Invalid plain data is refused before any live edit, including material debit.
  table.sword.durability = NaN; const before = w.items.snapshot();
  assert.throws(() => paidRepair(w, w.sword.serial, table), /Repair item:1:/);
  assert.deepEqual(w.items.snapshot(), before); assert.deepEqual(views, []);
  table.sword.durability = 3; table.sword.materials[0].quantity = 3;
  paidRepair(w, w.sword.serial, table);
  assert.equal(w.items.count('iron'), 1); assert.equal(w.items.getInstance(w.sword.serial).data.durability, 3);
  assert.deepEqual(table, { sword: { materials: [{ item: 'iron', quantity: 3 }], durability: 3 } });
});

test('durability atomic repair: repaired payload and original serial round-trip through ledger save', () => {
  const w = brokenWorld(); const repaired = paidRepair(w, w.sword.serial);
  const saved = JSON.parse(JSON.stringify(w.items.snapshot()));
  const restored = InventoryLedger.restore(saved, { registry: w.registry, events: new EventBus() });
  assert.deepEqual(restored.snapshot(), saved); assert.deepEqual(restored.getInstance(repaired.serial), repaired);
  assert.equal(restored.count('sword'), 1); assert.equal(restored.count('iron'), 0);
  assert.equal(restored.getInstance(repaired.serial).data.broken, false);
  assert.deepEqual(restored.getInstance(repaired.serial).data.inscription, { text: 'Keep me' });
});
