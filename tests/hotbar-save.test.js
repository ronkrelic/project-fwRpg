/**
 * Whole twenty-authority proof, including belts, rosters and trophy cases.
 * Mirrors savegame's real-world fixture without importing/executing its tests.
 * @module tests/hotbar-save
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
import { AchievementSystem, registerAchievement } from '../src/systems/achievements.js';
import { SaveGame, DEFAULT_MANIFEST, createDefaultManifest } from '../src/systems/savegame.js';

/** Make a key-based pair fixture; state lives in the adapter, never the coordinator. */
function manifest(entries) {
  return { entries, saveOrder: entries.map(e => e.key), restoreOrder: entries.map(e => e.key) };
}
/** A constructor adapter returns detached data to make order/failure tests obvious. */
function pair(key, value = { n: 1 }) {
  return { key, snapshot: () => value, restore: state => structuredClone(state) };
}
/** Build all twenty stateful systems and a second actor with the SAME authored data. */
function world(populate = true) {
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
 * Whole twenty-authority proof, including belts, rosters and trophy cases.
 * Mirrors savegame's real-world fixture without importing/executing its tests.
 * @module tests/hotbar-save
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
import { AchievementSystem, registerAchievement } from '../src/systems/achievements.js';
import { SaveGame, DEFAULT_MANIFEST, createDefaultManifest } from '../src/systems/savegame.js';

/** Make a key-based pair fixture; state lives in the adapter, never the coordinator. */
function manifest(entries) {
  return { entries, saveOrder: entries.map(e => e.key), restoreOrder: entries.map(e => e.key) };
}
/** A constructor adapter returns detached data to make order/failure tests obvious. */
function pair(key, value = { n: 1 }) {
  return { key, snapshot: () => value, restore: state => structuredClone(state) };
}
/** Build all twenty stateful systems and a second actor with the SAME authored data. */
function world(populate = true) {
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
  // Earned sets are independent of condition recipes and all sixteen prior authorities.
  registerAchievement(registry, { key: 'survivor', name: 'Survivor', description: 'Endure.' });
  registerAchievement(registry, { key: 'secret-victory', name: 'Secret', description: 'Discover.', hidden: true });
  const achievementKeys = ['survivor', 'secret-victory'];
  const achievements = new AchievementSystem({ registry, events, keys: achievementKeys });
  // Group configuration and membership belong only to this new authority.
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
  if (populate) {
    groups.create('trail', { type: 'party', cap: 3, roles: { captain: { name: 'Captain' }, healer: {} } });
    groups.create('banner', { type: 'uninterpreted raid', cap: 8, roles: { scout: {} } });
    groups.join('trail', 'hero'); groups.join('trail', 'friend'); groups.join('banner', 'foe');
    groups.assignRole('trail', 'hero', 'captain'); groups.assignRole('banner', 'foe', 'scout');
    achievements.earn('hero', 'survivor'); achievements.earn('foe', 'secret-victory');
    // Consume the same yield later to preserve the established fight/stock assertions.
    gathering.harvest('spring'); items.remove('potion', 1);
    factions.changeRep('guild', 65, 'story service');
    items.add('potion', 2); items.setCurrency('gold', 100);
    equipment.equip('hand', items.create('sword', { engraving: 'Remember' }).serial);
    leveling.grantXp(12);
    learned.learn('insight', 'trainer');
    talents.syncFromLeveling(); talents.awardPoints(2, 'story'); talents.choose('steadfast');
    // Current is not automatically raised by stat growth: explicitly heal at this seam.
    pools.heal('hero', 'hp', 5, 'camp'); abilities.activate('rally');
    pools.damage('hero', 'hp', 5, 'test'); clock.advance(5); abilities.tick(); pools.tick();
    quests.start('journey'); quests.progress('journey', 'herbs', 2); quests.progress('journey', 'home', 1);
    dialogue.begin('hello'); dialogue.choose('agree'); dialogue.begin('hello');
    trading.buy('potion', 2);
    encounters.begin('fight', [...targets({ stats, enemy })].map(([identity, block], index) => ({
      identity, side: index ? 'enemy' : 'party', poolKey: 'hp', stats: block, pools })));
    encounters.advanceTurn();
  }
  if (populate) {
    // An ordinary held serial plus actual learned knowledge, never fake peers.
    hotbar.bind('hero', 0, { kind: 'ability', key: 'insight' });
    hotbar.bind('hero', 2, { kind: 'item', serial: items.create('sword', { belt: true }).serial });
    hotbar.select('hero', 2);
  }
  return { ...systems, enemy, events, clock, registry, coordinator, authored, services };
}


/** Every default authority restores intact; checking only belt JSON is insufficient. */
test('hotbar whole twenty-authority round trip preserves bindings and discards ready selection', () => {
  const a = world(); const b = world(false); const saved = a.coordinator.save();
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.deepEqual(DEFAULT_MANIFEST.saveOrder.slice(-8), ['achievements', 'groups', 'hotbar', 'minds', 'settlements', 'mounts', 'pets', 'encounters']);
  assert.deepEqual(DEFAULT_MANIFEST.restoreOrder.slice(-8), ['achievements', 'groups', 'hotbar', 'minds', 'settlements', 'mounts', 'pets', 'encounters']);
  assert.equal(a.hotbar.ready('hero').slot, 2); assert.equal(Object.hasOwn(saved.hotbar, 'selected'), false);
  const seen = [];
  for (const topic of ['hotbar.bound', 'hotbar.selected', 'hotbar.unbound', 'hotbar.cleared', 'group.created', 'achievement.earned']) b.events.subscribe(topic, p => seen.push(p));
  const r = b.coordinator.restore(JSON.parse(JSON.stringify(saved)), b.services);
  for (const { key } of DEFAULT_MANIFEST.entries) {
    assert.notEqual(r[key], a[key], key); assert.notEqual(r[key], b[key], key);
    assert.deepEqual(r[key].snapshot(), saved[key], key);
  }
  assert.deepEqual(seen, []); assert.equal(r.hotbar.ready('hero'), null);
  assert.equal(r.groups.currentGroup('hero'), 'trail'); assert.equal(r.achievements.has('hero', 'survivor'), true);
  assert.deepEqual(r.encounters.advanceTurn(), a.encounters.advanceTurn());
  // New knowledge must be read from THIS save's fresh character authority.
  r.learned.learn('focus'); r.hotbar.bind('hero', 3, { kind: 'ability', key: 'focus' });
  assert.equal(a.learned.knows('focus'), false); assert.equal(b.learned.knows('focus'), false);
  const serial = r.hotbar.list('hero')[2].binding.serial;
  const original = a.hotbar.snapshot(); const groups = r.groups.snapshot(); const trophies = r.achievements.snapshot();
  r.items.removeInstance(serial);
  assert.equal(r.hotbar.list('hero')[2].binding, null); assert.ok(a.items.getInstance(serial));
  assert.deepEqual(a.hotbar.snapshot(), original); assert.deepEqual(r.groups.snapshot(), groups); assert.deepEqual(r.achievements.snapshot(), trophies);
  assert.equal(seen.filter(p => p.reason === 'item.removed').length, 1);
});

/** Save and restore order are data: interleaved verbs cannot imply a cascade. */
test('hotbar groups and achievements interleave in prescribed late restore order without replay', () => {
  const a = world(); const b = world(false);
  a.groups.assignRole('trail', 'friend', 'healer'); a.hotbar.bind('hero', 1, { kind: 'ability', key: 'rally' });
  a.achievements.earn('hero', 'secret-victory'); a.hotbar.select('hero', 1); a.groups.clearRole('trail', 'hero');
  const saved = a.coordinator.save(); const order = []; const services = { ...b.services };
  for (const key of ['achievements', 'groups', 'hotbar', 'encounters']) {
    const supplied = services[key];
    services[key] = r => {
      order.push(key);
      if (key === 'groups') assert.deepEqual(r.achievements.snapshot(), saved.achievements);
      if (key === 'hotbar') { assert.deepEqual(r.groups.snapshot(), saved.groups); assert.deepEqual(r.learned.snapshot(), saved.learned); }
      if (key === 'encounters') assert.deepEqual(r.hotbar.snapshot(), saved.hotbar);
      return typeof supplied === 'function' ? supplied(r) : supplied;
    };
  }
  const r = b.coordinator.restore(saved, services);
  assert.deepEqual(order, ['achievements', 'groups', 'hotbar', 'encounters']); assert.equal(r.hotbar.ready('hero'), null);
  for (const { key } of DEFAULT_MANIFEST.entries) assert.deepEqual(r[key].snapshot(), saved[key], key);
  assert.equal(r.groups.role('trail', 'friend'), 'healer'); assert.equal(r.groups.role('trail', 'hero'), null);
  assert.equal(r.achievements.has('hero', 'secret-victory'), true);
  const before = b.coordinator.save(); const bad = structuredClone(saved);
  bad.hotbar.characters[0].bindings[2].serial = 'absent';
  assert.throws(() => b.coordinator.restore(bad, b.services), /preflight failed at hotbar/);
  assert.deepEqual(b.coordinator.save(), before);
});
  
