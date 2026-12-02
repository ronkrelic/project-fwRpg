/**
 * Whole-save contracts across real authorities, plus hostile adapter probes.
 * Manual time and seeded initiative make a resumed fight comparable to an
 * uninterrupted run. Fixtures deliberately start empty on the receiving side:
 * accidentally binding old instances must not pass as a successful restore.
 * @module tests/savegame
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
import { LearnedSystem } from '../src/systems/learned.js';
import { TalentSystem, registerTalent } from '../src/systems/talents.js';
import { FactionSystem, registerFaction } from '../src/systems/factions.js';
import { AbilitySystem, registerEffect, registerAbility } from '../src/systems/abilities.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { QuestLog, registerQuest } from '../src/systems/quests.js';
import { DialogueRunner, registerDialogue } from '../src/systems/dialogue.js';
import { Vendor, registerVendor } from '../src/systems/trading.js';
import { EncounterSystem, registerEncounter } from '../src/systems/encounters.js';
import { GatheringSystem, registerNode } from '../src/systems/gathering.js';
import { SaveGame, DEFAULT_MANIFEST, createDefaultManifest } from '../src/systems/savegame.js';

/** Make a key-based pair fixture; state lives in the adapter, never the coordinator. */
function manifest(entries) {
  return { entries, saveOrder: entries.map(e => e.key), restoreOrder: entries.map(e => e.key) };
}
/** A constructor adapter returns detached data to make order/failure tests obvious. */
function pair(key, value = { n: 1 }) {
  return { key, snapshot: () => value, restore: state => structuredClone(state) };
}
/** Build all fourteen stateful systems and a second actor with the SAME authored data. */
function world(populate = true) {
  const registry = new DefinitionRegistry(); const events = new EventBus();
  const clock = new ManualClock(1000); const random = new SeededRandom(1);
  for (const [key, base] of [['power', 2], ['hpMax', 20], ['initiative', 0]]) {
    registerStat(registry, { key, name: key, base });
  }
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
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('stat'), keys: ['power', 'hpMax', 'initiative'] });
  const enemy = new StatBlock({ registry, events, ids: new SerialIdGenerator('enemy'), keys: ['power', 'hpMax', 'initiative'] });
  const items = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('item') });
  const equipment = new EquipmentLoadout({ registry, items: registry, ledger: items, stats, events, slots: ['hand'] });
  const leveling = new LevelState({ registry, stats, events, curve: 'growth' });
  // A stat irrelevant to the existing combat expectations isolates this additive fixture.
  registerTalent(registry, { key: 'steadfast', name: 'Steadfast', prerequisites: {},
    effects: [{ key: 'initiative', type: 'flat', value: 2 }], grants: ['rally'] });
  registerTalent(registry, { key: 'focus-study', name: 'Focus study', prerequisites: {}, effects: [], grants: ['focus'] });
  const talents = new TalentSystem({ registry, stats, leveling, events });
  const learned = new LearnedSystem({ registry, stats, leveling, talents, events });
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
  const systems = { gathering, learned, factions, talents, items, stats, equipment, leveling, pools, abilities, quests, trading, dialogue, encounters };
  const authored = createDefaultManifest(systems);
  // Additional actors are ordinary manifest entries, not new coordinator fields.
  authored.entries.push({ key: 'enemy', system: enemy });
  for (const order of [authored.saveOrder, authored.restoreOrder]) order.splice(order.indexOf('stats') + 1, 0, 'enemy');
  const coordinator = new SaveGame({ manifest: authored, events });
  const services = {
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
 * Whole-save contracts across real authorities, plus hostile adapter probes.
 * Manual time and seeded initiative make a resumed fight comparable to an
 * uninterrupted run. Fixtures deliberately start empty on the receiving side:
 * accidentally binding old instances must not pass as a successful restore.
 * @module tests/savegame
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
import { QuestLog, registerQuest } from '../src/systems/quests.js';
import { DialogueRunner, registerDialogue } from '../src/systems/dialogue.js';
import { Vendor, registerVendor } from '../src/systems/trading.js';
import { EncounterSystem, registerEncounter } from '../src/systems/encounters.js';
import { GatheringSystem, registerNode } from '../src/systems/gathering.js';
import { CharacterSystem, registerRace, registerClass } from '../src/systems/character.js';
import { SaveGame, DEFAULT_MANIFEST, createDefaultManifest } from '../src/systems/savegame.js';

/** Make a key-based pair fixture; state lives in the adapter, never the coordinator. */
function manifest(entries) {
  return { entries, saveOrder: entries.map(e => e.key), restoreOrder: entries.map(e => e.key) };
}
/** A constructor adapter returns detached data to make order/failure tests obvious. */
function pair(key, value = { n: 1 }) {
  return { key, snapshot: () => value, restore: state => structuredClone(state) };
}
/** Build all fifteen stateful systems and a second actor with the SAME authored data. */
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
  const systems = { character, gathering, learned, factions, talents, items, stats, equipment, leveling, pools, abilities, quests, trading, dialogue, encounters };
  const authored = createDefaultManifest(systems);
  // Additional actors are ordinary manifest entries, not new coordinator fields.
  authored.entries.push({ key: 'enemy', system: enemy });
  for (const order of [authored.saveOrder, authored.restoreOrder]) order.splice(order.indexOf('stats') + 1, 0, 'enemy');
  const coordinator = new SaveGame({ manifest: authored, events });
  const services = {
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

test('rich save restores fresh linked authorities and continues the exact fight', () => {
  const a = world(); const b = world(false); const seen = [];
  for (const topic of ['savegame.saved', 'savegame.restored', 'ledger.restored', 'equipment.equipped', 'stat.changed', 'pool.changed', 'faction.changed', 'ability.learned']) {
    b.events.subscribe(topic, payload => seen.push([topic, payload]));
  }
  const savedEvents = [];
  a.events.subscribe('savegame.saved', payload => savedEvents.push(payload));
  const save = a.coordinator.save();
  assert.deepEqual(JSON.parse(JSON.stringify(save)), save);
  assert.deepEqual(savedEvents, [{ keys: a.authored.saveOrder }]);
  const r = b.coordinator.restore(save, b.services);
  for (const key of Object.keys(r)) assert.notEqual(r[key], b[key], key);
  assert.deepEqual(r.items.list(), a.items.list()); assert.equal(r.items.currency('gold'), 86);
  assert.deepEqual(r.equipment.snapshot(), a.equipment.snapshot());
  assert.equal(r.equipment.get('hand'), a.equipment.get('hand'));
  assert.equal(r.stats.get('power'), 11); assert.equal(r.stats.get('hpMax'), 25);
  assert.deepEqual(r.pools.snapshot(), a.pools.snapshot()); assert.equal(r.pools.read('hero', 'hp').current, 17.5);
  assert.deepEqual(r.leveling.snapshot(), { curve: 'growth', level: 2, xp: 12 });
  // Exact saved recipes must be retained, not stacked a second time.
  assert.deepEqual(save.gathering, { cooldowns: [['spring', 45]] });
  assert.deepEqual(r.gathering.snapshot(), a.gathering.snapshot());
  assert.equal(r.gathering.canHarvest('spring').remainingMs, 45);
  assert.deepEqual(save.talents.owned, ['steadfast']);
  assert.deepEqual(save.learned, { known: [{ key: 'insight', reason: 'trainer' }, { key: 'rally', reason: 'talent:steadfast' }] });
  assert.deepEqual(r.learned.snapshot(), a.learned.snapshot());
  assert.deepEqual(r.learned.known(), ['insight', 'rally']);
  // Only numbers persist; the restored rank comes from injected authored tables.
  assert.deepEqual(save.factions, { standings: [{ key: 'guild', value: 65 }] });
  assert.deepEqual(r.factions.snapshot(), a.factions.snapshot());
  assert.equal(r.factions.rep('guild'), 65); assert.equal(r.factions.rank('guild'), 'friendly');
  assert.equal(b.factions.rep('guild'), 0);
  assert.deepEqual(r.talents.snapshot(), a.talents.snapshot());
  assert.equal(r.stats.get('initiative'), a.stats.get('initiative'));
  assert.equal(r.stats.snapshot().modifiers.filter(m => m.source === 'talent:steadfast').length, 1);
  assert.equal(r.talents.syncFromLeveling(), 0);
  assert.equal(r.talents.pointsAvailable, 3);
  assert.deepEqual(r.quests.snapshot(), a.quests.snapshot());
  assert.equal(r.quests.snapshot().active[0].stageKey, 'return');
  assert.equal(r.quests.snapshot().active[0].objectives[0].current, 1);
  assert.equal(r.dialogue.flag('met'), true); assert.equal(r.dialogue.inConversation, false);
  assert.deepEqual(r.trading.listStock(), a.trading.listStock()); assert.equal(r.trading.listStock()[0].remaining, 2);
  assert.deepEqual(r.encounters.snapshot(), a.encounters.snapshot());
  assert.equal(r.encounters.snapshot().encounter.round, 1);
  assert.equal(r.encounters.snapshot().encounter.turnIndex, 1);
  assert.deepEqual(seen, [['savegame.restored', { keys: b.authored.restoreOrder }]]);
  // The next and the second subsequent advance must both agree with uninterrupted play.
  for (let i = 0; i < 2; i++) assert.deepEqual(r.encounters.advanceTurn(), a.encounters.advanceTurn());
  a.clock.advance(10); b.clock.advance(10); a.abilities.tick(); r.abilities.tick(); a.pools.tick(); r.pools.tick();
  assert.deepEqual(r.abilities.snapshot(), a.abilities.snapshot()); assert.deepEqual(r.pools.snapshot(), a.pools.snapshot());
  // Staging silence must not permanently disconnect the returned systems' bus.
  let changed = 0; b.events.subscribe('currency.changed', () => changed++);
  r.items.changeCurrency('gold', 1); assert.equal(changed, 1); assert.equal(b.items.currency('gold'), 0);
});

test('default data excludes transient services and documents all fifteen fresh patterns', () => {
  assert.equal(DEFAULT_MANIFEST.entries.length, 15);
  for (const key of ['combat', 'events', 'random', 'clock', 'conversation']) {
    assert.equal(DEFAULT_MANIFEST.saveOrder.includes(key), false);
    assert.equal(Object.hasOwn(world().coordinator.save(), key), false);
  }
  assert.equal(DEFAULT_MANIFEST.saveOrder[0], 'abilities');
  assert.equal(DEFAULT_MANIFEST.restoreOrder.at(-1), 'encounters');
  // Factions is late and independent; retain the encounter author's final binding.
  assert.equal(DEFAULT_MANIFEST.saveOrder.at(-3), 'factions');
  assert.equal(DEFAULT_MANIFEST.restoreOrder.at(-2), 'factions');
  assert.ok(Object.isFrozen(DEFAULT_MANIFEST.restoreOrder));
  const c = world(); const only = Object.fromEntries(DEFAULT_MANIFEST.entries.map(e => [e.key, c[e.key]]));
  assert.throws(() => createDefaultManifest({ ...only, combat: {} }), /Unknown/);
  delete only.items; assert.throws(() => createDefaultManifest(only), /Snapshot/);
});

test('snapshot failure returns no partial save, emits nothing, and releases the guard', () => {
  const events = new EventBus(); const seen = []; let fail = true; let output;
  events.subscribe('savegame.saved', p => seen.push(p));
  const c = new SaveGame({ events, manifest: manifest([pair('first'), {
    key: 'last', snapshot: () => { if (fail) throw new Error('snapshot broke'); return {}; }, restore: s => s
  }]) });
  assert.throws(() => { output = c.save(); }, /snapshot broke/);
  assert.equal(output, undefined); assert.deepEqual(seen, []);
  fail = false; assert.deepEqual(c.save(), { first: { n: 1 }, last: {} }); assert.equal(seen.length, 1);
});

test('lossy JSON, cycles, symbols, sparse arrays and accessor values are rejected', () => {
  const events = new EventBus(); const cyclic = {}; cyclic.self = cyclic;
  let reads = 0; const getter = { get x() { reads++; return 1; } };
  for (const value of [undefined, () => 1, { x: undefined }, [undefined], Array(1), NaN, Infinity,
    -0, new Map(), cyclic, getter, { [Symbol('x')]: 1 }]) {
    const c = new SaveGame({ events, manifest: manifest([{ ...pair('x'), snapshot: () => value }]) });
    assert.throws(() => c.save());
  }
  assert.equal(reads, 0);
});

test('manifest validation rejects asymmetric orders, duplicates, unknowns and invalid adapters', () => {
  const events = new EventBus(); const good = manifest([pair('x')]);
  const bad = [
    { ...good, saveOrder: ['unknown'] }, { ...good, restoreOrder: ['unknown'] },
    { ...good, entries: [pair('x'), pair('x')] },
    { ...good, saveOrder: ['x', 'x'] }, { ...good, restoreOrder: ['x', 'x'] },
    { ...good, saveOrder: [] }, { ...good, restoreOrder: [] },
    { ...good, saveOrder: null }, { ...good, entries: [{ key: 'x', snapshot: () => ({}) }] },
    { ...good, entries: [{ key: '', snapshot() {}, restore() {} }] },
    { ...good, entries: [{ ...pair('x'), mode: 'unknown' }] },
    { ...good, entries: [{ ...pair('x'), mode: 'inPlace' }] }
  ];
  for (const m of bad) assert.throws(() => new SaveGame({ events, manifest: m }));
  assert.throws(() => new SaveGame({ events: {}, manifest: good }), /Event bus/);
});

test('shape failures run no restores; late built-in preflight failure changes no live authority', () => {
  let calls = 0; const events = new EventBus();
  const c = new SaveGame({ events, manifest: manifest([{ ...pair('x'), restore: () => { calls++; } }]) });
  for (const invalid of [null, [], 1, new Map(), {}, { x: {}, extra: {} }]) assert.throws(() => c.restore(invalid));
  assert.equal(calls, 0);
  const a = world(); const b = world(false); const save = a.coordinator.save();
  const before = b.coordinator.save(); save.encounters.encounter.turnIndex = 999;
  let notices = 0; b.events.subscribe('savegame.restored', () => notices++);
  assert.throws(() => b.coordinator.restore(save, b.services), /preflight failed at encounters/);
  assert.deepEqual(b.coordinator.save(), before); assert.equal(notices, 0);
});

test('wrong declared restore order fails because encounter bindings need restored pools', () => {
  const a = world(); const b = world(false); const save = a.coordinator.save();
  const wrong = { ...b.authored, restoreOrder: ['encounters', ...b.authored.restoreOrder.filter(k => k !== 'encounters')] };
  const c = new SaveGame({ events: b.events, manifest: wrong });
  assert.throws(() => c.restore(save, b.services), /preflight failed at encounters/);
  // A more subtle wrong binding can validate against EMPTY but valid authorities;
  // EncounterSystem catches unopened pools, not the historical provenance of a Map.
  const stale = { ...b.services, encounters: () => ({ registry: b.registry, random: new SeededRandom(1),
    combatants: new Map([['hero', { stats: b.stats, pools: new PoolSystem({ registry: b.registry,
      targets: new Map([['hero', b.stats]]), clock: b.clock, events: b.events }) }]]) }) };
  assert.throws(() => b.coordinator.restore(save, stale), /preflight failed at encounters/);
});

test('custom in-place validation finishes before any apply; partial apply errors are honest', () => {
  const events = new EventBus(); const order = []; const old = { n: 0 }; let reject = true;
  const make = key => ({ key, mode: 'inPlace', snapshot: () => ({ n: 2 }),
    preflight: () => { order.push('check:' + key); if (key === 'b' && reject) throw new Error('bad'); },
    restore: state => { order.push('apply:' + key); old.n = state.n; if (key === 'b') throw new Error('apply broke'); return old; } });
  const c = new SaveGame({ events, manifest: manifest([pair('fresh'), make('a'), make('b')]) });
  const save = c.save(); assert.throws(() => c.restore(save), /preflight failed at b/);
  assert.equal(old.n, 0); assert.deepEqual(order, ['check:a', 'check:b']);
  reject = false; order.length = 0;
  assert.throws(() => c.restore(save), /apply failed at b.*partially changed.*a.*No rollback/);
  assert.equal(old.n, 2); assert.deepEqual(order, ['check:a', 'check:b', 'apply:a', 'apply:b']);
  const m = manifest([make('a'), pair('late')]);
  assert.throws(() => new SaveGame({ events, manifest: m }), /Construct entries must precede/);
});

test('in-place success returns the original instance; manifests and empty saves stay independent', () => {
  const events = new EventBus(); const notices = []; const original = { n: 0 };
  for (const topic of ['savegame.saved', 'savegame.restored']) events.subscribe(topic, p => notices.push([topic, p]));
  const adapter = { key: 'old', mode: 'inPlace', snapshot: () => ({ n: 3 }),
    preflight: s => assert.equal(typeof s.n, 'number'), restore: s => { original.n = s.n; return original; } };
  const a = new SaveGame({ events, manifest: manifest([adapter]) });
  const b = new SaveGame({ events, manifest: manifest([pair('other')]) });
  assert.equal(a.restore(a.save()).old, original); assert.equal(original.n, 3);
  assert.deepEqual(b.save(), { other: { n: 1 } }); assert.throws(() => b.restore(a.save()), /Unexpected/);
  const empty = new SaveGame({ events, manifest: manifest([]) });
  assert.deepEqual(empty.save(), {}); assert.deepEqual(empty.restore({}), {});
  assert.deepEqual(notices.slice(-2), [['savegame.saved', { keys: [] }], ['savegame.restored', { keys: [] }]]);
  // Special JSON keys must remain own data properties without changing prototypes.
  const special = new SaveGame({ events, manifest: manifest([pair('__proto__')]) });
  const s = special.save(); assert.equal(Object.hasOwn(s, '__proto__'), true);
  assert.deepEqual(special.restore(s).__proto__, { n: 1 }); assert.equal(Object.getPrototypeOf(s), Object.prototype);
});

/** Restored live graph must grant through its new learned peer, never the old world. */
test('full save binds future talent grants to restored knowledge without replaying old grants', () => {
  const a = world(); const b = world(false);
  const restored = b.coordinator.restore(a.coordinator.save(), b.services);
  restored.talents.choose('focus-study');
  assert.equal(restored.learned.knows('focus'), true);
  assert.equal(restored.learned.list().at(-1).reason, 'talent:focus-study');
  assert.equal(a.learned.knows('focus'), false); assert.deepEqual(b.learned.known(), []);
  assert.deepEqual(restored.learned.known(), ['insight', 'rally', 'focus']);
});

// A different epoch proves that no absolute clock or off-line interval is saved.
test('full fifteen-entry save rebases gathering alongside abilities and binds only restored peers', () => {
  const a = world(); const b = world(false); const save = a.coordinator.save();
  b.clock.advance(90000);
  // Pass stale services deliberately: default bindings must override them.
  b.services.gathering = { registry: b.registry, clock: b.clock, items: a.items, stats: a.stats, leveling: a.leveling, talents: a.talents };
  const r = b.coordinator.restore(save, b.services);
  assert.equal(DEFAULT_MANIFEST.entries.length, 15);
  assert.equal(r.gathering.canHarvest('spring').remainingMs, 45);
  assert.equal(r.abilities.cooldownRemaining('rally'), 45);
  b.clock.advance(44);
  assert.equal(r.gathering.canHarvest('spring').remainingMs, 1);
  assert.equal(r.abilities.cooldownRemaining('rally'), 1);
  assert.throws(() => r.gathering.harvest('spring'), /1ms remaining/);
  b.clock.advance(1);
  assert.equal(r.abilities.cooldownRemaining('rally'), 0);
  const before = r.items.count('potion'); const old = a.items.snapshot(); const empty = b.items.snapshot();
  const receipt = r.gathering.harvest('spring');
  assert.equal(receipt.cooldownExpiresAt, b.clock.now() + 50);
  assert.equal(r.items.count('potion'), before + 1);
  assert.deepEqual(a.items.snapshot(), old); assert.deepEqual(b.items.snapshot(), empty);
  assert.equal(b.gathering.canHarvest('spring').remainingMs, 0);
});

/** Identity must lead staging and must never reinstall recipes already restored by stats. */
test('full fifteen-entry save restores character first and binds live identity gates to fresh peers', () => {
  const a = world(); const b = world(false);
  // Add gates to the receiving definitions only: historical restore must not teach.
  registerLearningGate(b.registry, { key: 'focus', prerequisites: { race: 'elf', class: 'warrior' } });
  registerTalent(b.registry, { key: 'identity-choice', name: 'Identity choice',
    prerequisites: { race: 'elf', class: 'warrior' }, effects: [] });
  const save = a.coordinator.save(); const order = [];
  const services = { ...b.services };
  for (const key of b.authored.restoreOrder) {
    const old = services[key];
    services[key] = restored => {
      order.push(key);
      if (key !== 'character') assert.deepEqual(restored.character.who(), save.character);
      return typeof old === 'function' ? old(restored) : old;
    };
  }
  const r = b.coordinator.restore(save, services);
  assert.equal(order[0], 'character'); assert.equal(order.at(-1), 'encounters');
  assert.deepEqual(save.character, { name: 'Hero', race: 'elf', class: 'warrior' });
  assert.deepEqual(r.character.who(), save.character); assert.ok(Object.isFrozen(r.character.who()));
  assert.equal(r.stats.get('heritage'), 3);
  for (const source of ['race:elf', 'class:warrior']) {
    assert.equal(r.stats.snapshot().modifiers.filter(m => m.source === source).length, 1);
  }
  assert.equal(r.learned.knows('focus'), false); // Unlocks do not teach, including on restore.
  assert.equal(r.learned.available().find(row => row.key === 'focus').available, true);
  r.talents.awardPoints(1, 'trainer');
  assert.equal(r.talents.available().find(row => row.key === 'identity-choice').available, true);
  assert.deepEqual(b.character.who(), { name: 'Receiver', race: 'human', class: 'commoner' });
  // Old receiving identity is not accidentally wired into either fresh service.
  assert.equal(b.learned.available().find(row => row.key === 'focus').available, false);
  assert.throws(() => r.character.reclass('commoner'), /permanent/);
});
    
