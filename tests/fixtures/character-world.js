/**
 * Real 25-authority character composition, adapted from savegame.test.js.
 * Authored definitions are fixtures only, never public canon or private storage.
 * @module tests/fixtures/character-world
 */
import { EventBus } from '../../src/core/events.js';
import { ManualClock } from '../../src/core/clock.js';
import { SeededRandom } from '../../src/core/random.js';
import { SerialIdGenerator } from '../../src/core/identity.js';
import { DefinitionRegistry } from '../../src/core/registry.js';
import { InventoryLedger, registerItem } from '../../src/systems/items.js';
import { StatBlock, registerStat } from '../../src/systems/stats.js';
import { EquipmentLoadout, registerSlot } from '../../src/systems/equipment.js';
import { LevelState, registerCurve } from '../../src/systems/leveling.js';
import { LearnedSystem, registerLearningGate } from '../../src/systems/learned.js';
import { TalentSystem, registerTalent } from '../../src/systems/talents.js';
import { FactionSystem, registerFaction } from '../../src/systems/factions.js';
import { AbilitySystem, registerEffect, registerAbility } from '../../src/systems/abilities.js';
import { PoolSystem, registerPool } from '../../src/systems/pools.js';
import { PetSystem } from '../../src/systems/pets.js';
import { MountSystem } from '../../src/systems/mounts.js';
import { SettlementSystem } from '../../src/systems/settlements.js';
import { MindSystem, registerBehavior } from '../../src/systems/minds.js';
import { EntityRegistry } from '../../src/systems/entities.js';
import { SlayerSystem } from '../../src/systems/slayer.js';
import { QuestLog, registerQuest } from '../../src/systems/quests.js';
import { DialogueRunner, registerDialogue } from '../../src/systems/dialogue.js';
import { Vendor, registerVendor } from '../../src/systems/trading.js';
import { EncounterSystem, registerEncounter } from '../../src/systems/encounters.js';
import { GatheringSystem, registerNode } from '../../src/systems/gathering.js';
import { CharacterSystem, registerRace, registerClass } from '../../src/systems/character.js';
import { ConditionSystem, registerCondition } from '../../src/systems/conditions.js';
import { GroupSystem } from '../../src/systems/groups.js';
import { HotbarSystem } from '../../src/systems/hotbar.js';
import { AchievementSystem, registerAchievement } from '../../src/systems/achievements.js';
import { SaveGame, DEFAULT_MANIFEST, createDefaultManifest } from '../../src/systems/savegame.js';

export function characterWorld() {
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
  character.create({ name: populate ? 'Hero' : 'Receiver', race: populate ? 'elf' : 'human', class: populate ? 'warrior' : 'commoner' });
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
  const targets = r => new Map([['hero', r.stats]]);
  const pools = new PoolSystem({ registry, targets: targets({ stats, enemy }), clock, events });
  pools.open('hero', 'hp');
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
  // Earned sets are independent of condition recipes and all sixteen prior authorities.
  registerAchievement(registry, { key: 'survivor', name: 'Survivor', description: 'Endure.' });
  registerAchievement(registry, { key: 'secret-victory', name: 'Secret', description: 'Discover.', hidden: true });
  const achievementKeys = ['survivor', 'secret-victory'];
  const achievements = new AchievementSystem({ registry, events, keys: achievementKeys });
  // Groups is the eighteenth default authority; this existing fixture keeps it empty.
  const groups = new GroupSystem({ events });
  // Nineteenth authority: an empty belt keeps the established gameplay fixture intact.
  const hotbar = new HotbarSystem({ slotCount: 4, ledger: items, learned: new Map([['hero', learned]]), events });
  const slayer = new SlayerSystem({ events });
  const entities = new EntityRegistry({ events });
  // A separate behavior kind and cursor do not change any fight/reward assertions.
  registerBehavior(registry, { key: 'rat', entry: 'idle', states: [
    { key: 'idle', intent: { verb: 'wait' }, transitions: [{ next: 'alert', conditions: [{ type: 'flag', flag: 'danger' }] }] },
    { key: 'alert', intent: { verb: 'attack' }, transitions: [{ next: 'idle', conditions: [{ type: 'flag', flag: 'safe' }] }] }
  ] });
  const minds = new MindSystem({ registry, entities, events });
  const settlements = new SettlementSystem({ entities, events });
  const pets = new PetSystem({ entities, events });
  const mounts = new MountSystem({ entities, events });
  const systems = { pets, mounts, settlements, minds, entities, slayer, hotbar, groups, achievements, conditions, character, gathering, learned, factions, talents, items, stats, equipment, leveling, pools, abilities, quests, trading, dialogue, encounters };
  const authored = createDefaultManifest(systems);
  // Character persistence fixture has exactly the default 25 authority entries.
  const coordinator = new SaveGame({ manifest: authored, events });
  const services = {
    pets: { events }, mounts: { events }, settlements: { events }, minds: { registry, events }, entities: {}, slayer: {},
    hotbar: r => ({ learned: new Map([['hero', r.learned]]), events }),
    groups: {},
    achievements: { registry, keys: achievementKeys },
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
  return { ...systems, events, clock, registry, coordinator, authored, services };
}
