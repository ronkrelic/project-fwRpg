/**
 * Full guild-bank save proof against all eighteen real default authorities.
 * The standalone world fixture mirrors the established savegame test wiring;
 * no existing test is imported/executed as a fixture and no old tests are edited.
 * The extra enemy demonstrates that adding owners is composition, not a format.
 * @module tests/banking-save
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
import { UISystem } from '../src/systems/ui.js';
import { AchievementSystem } from '../src/systems/achievements.js';
import { SaveGame, DEFAULT_MANIFEST, createDefaultManifest } from '../src/systems/savegame.js';

import { BankingSystem } from '../src/systems/banking.js';

/** Build all eighteen stateful systems and a second actor with the SAME authored data. */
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
  // The seventeenth default authority is empty in this pattern-specific fixture.
  const achievements = new AchievementSystem({ registry, events });
  // Groups is the eighteenth default authority; this existing fixture keeps it empty.
  const groups = new GroupSystem({ events });
  // Nineteenth authority: an empty belt keeps the established gameplay fixture intact.
  const ui = new UISystem({ slotCount: 4, ledger: items, learned: new Map([['hero', learned]]), events });
  const slayer = new SlayerSystem({ events });
  const entities = new EntityRegistry({ events });
  const minds = new MindSystem({ registry, entities, events });
  const settlements = new SettlementSystem({ entities, events });
  const pets = new PetSystem({ entities, events });
  const mounts = new MountSystem({ entities, events });
  const systems = { pets, mounts, settlements, minds, entities, slayer, ui, groups, achievements, conditions, character, gathering, learned, factions, talents, items, stats, equipment, leveling, pools, abilities, quests, trading, dialogue, encounters };
  const authored = createDefaultManifest(systems);
  // Additional actors are ordinary manifest entries, not new coordinator fields.
  authored.entries.push({ key: 'enemy', system: enemy });
  for (const order of [authored.saveOrder, authored.restoreOrder]) order.splice(order.indexOf('stats') + 1, 0, 'enemy');
  const coordinator = new SaveGame({ manifest: authored, events });
  const services = {
    pets: { events }, mounts: { events }, settlements: { events }, minds: { registry, events }, entities: {}, slayer: {},
    ui: r => ({ learned: new Map([['hero', r.learned]]), events }),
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
  if (populate) {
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
  return { ...systems, enemy, events, clock, registry, coordinator, authored, services };
}


test('banking guild and private vault persist independently beside the player and twenty-five defaults', () => {
  const w = world(false); const bank = new BankingSystem({ events: w.events });
  const vault = (prefix, capacity) => new InventoryLedger({ registry: w.registry, events: w.events,
    ids: new SerialIdGenerator(prefix), capacity });
  const privateVault = vault('private', 2); const guildVault = vault('guild', 3);
  w.items.add('potion', 8); w.items.setCurrency('gold', 100);
  const personal = w.items.create('sword', { inscription: 'personal' });
  const communal = w.items.create('sword', { inscription: 'guild' });
  const move = (from, to, count, amount, instances = []) => bank.transfer(from, to, {
    stacks: [{ item: 'potion', count }], currencies: [{ name: 'gold', amount }], instances });
  const emptyGuild = guildVault.snapshot();
  move(w.items, privateVault, 2, 20, [personal.serial]);
  assert.deepEqual(guildVault.snapshot(), emptyGuild);
  const privateBefore = privateVault.snapshot();
  move(w.items, guildVault, 3, 30, [communal.serial]);
  assert.deepEqual(privateVault.snapshot(), privateBefore);
  move(privateVault, w.items, 1, 5); move(guildVault, w.items, 1, 7);

  // Start from createDefaultManifest's editable output, NEVER mutate the frozen
  // DEFAULT_MANIFEST or pass extra keys into its fixed default systems argument.
  const manifest = w.authored;
  for (const [key, ledger] of [['privateVault', privateVault], ['guildVault', guildVault]]) {
    manifest.entries.push({ key, snapshot: () => ledger.snapshot(),
      restore: (state, context) => InventoryLedger.restore(state, { ...context.services[key], events: context.events }) });
  }
  // Put both independent ledgers immediately after the player's ledger, before
  // any later game-authored consumers. Existing relative ordering stays intact.
  for (const order of [manifest.saveOrder, manifest.restoreOrder]) {
    order.splice(order.indexOf('items') + 1, 0, 'privateVault', 'guildVault');
  }
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.equal(DEFAULT_MANIFEST.entries.some(entry => /bank|vault/i.test(entry.key)), false);
  assert.ok(manifest.restoreOrder.indexOf('guildVault') < manifest.restoreOrder.indexOf('equipment'));
  const coordinator = new SaveGame({ events: w.events, manifest });
  const before = { items: w.items.snapshot(), privateVault: privateVault.snapshot(), guildVault: guildVault.snapshot() };
  const saved = JSON.parse(JSON.stringify(coordinator.save()));
  assert.equal(Object.keys(saved).length, 28); // Twenty-five defaults + enemy + two independent vaults.
  for (const key of Object.keys(before)) assert.deepEqual(saved[key], before[key]);
  assert.equal(saved.guildVault.instances[0].serial, communal.serial);
  assert.equal(saved.guildVault.instances[0].foreign, true);
  const r = coordinator.restore(saved, { ...w.services, privateVault: { registry: w.registry }, guildVault: { registry: w.registry } });
  for (const key of Object.keys(before)) assert.deepEqual(r[key].snapshot(), before[key]);
  assert.notEqual(r.items, w.items); assert.notEqual(r.privateVault, privateVault); assert.notEqual(r.guildVault, guildVault);
  assert.notEqual(r.guildVault, r.privateVault); assert.notEqual(r.guildVault, r.items);
  assert.equal(r.privateVault.capacity, 2); assert.equal(r.guildVault.capacity, 3);
  assert.deepEqual(r.privateVault.getInstance(personal.serial), personal);
  assert.deepEqual(r.guildVault.getInstance(communal.serial), communal);
  assert.equal(r.items.count('potion'), 5); assert.equal(r.items.currency('gold'), 62);
  assert.equal(r.privateVault.count('potion'), 1); assert.equal(r.privateVault.currency('gold'), 15);
  assert.equal(r.guildVault.count('potion'), 2); assert.equal(r.guildVault.currency('gold'), 23);
  assert.deepEqual(r.guildVault.snapshot().identity, { prefix: 'guild', nextSerial: 1 });
  assert.deepEqual(r.privateVault.snapshot().identity, { prefix: 'private', nextSerial: 1 });

  // Identity survives another crossing AFTER load. Issuer high-water marks stay
  // with the issuer; imported serials never get replaced with guild:1/private:1.
  const restoredPrivate = r.privateVault.snapshot();
  bank.transfer(r.guildVault, r.items, { instances: [communal.serial], currencies: [{ name: 'gold', amount: 3 }] });
  assert.deepEqual(r.items.getInstance(communal.serial), communal);
  assert.deepEqual(r.privateVault.snapshot(), restoredPrivate);
  assert.deepEqual(r.guildVault.snapshot().identity, { prefix: 'guild', nextSerial: 1 });
  assert.equal(r.guildVault.create('sword').serial, 'guild:1');
  bank.transfer(r.privateVault, r.items, { instances: [personal.serial] });
  assert.deepEqual(r.items.getInstance(personal.serial), personal);
  assert.equal(r.items.create('sword').serial, 'item:3');
  // Restored owners have independent lifetimes: none of these live edits can
  // mutate any of the original graph, retained for comparison by the game.
  assert.deepEqual(w.items.snapshot(), before.items);
  assert.deepEqual(privateVault.snapshot(), before.privateVault);
  assert.deepEqual(guildVault.snapshot(), before.guildVault);
});
