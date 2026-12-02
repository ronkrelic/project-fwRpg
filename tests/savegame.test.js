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
import { LearnedSystem, registerLearningGate } from '../src/systems/learned.js';
import { TalentSystem, registerTalent } from '../src/systems/talents.js';
import { FactionSystem, registerFaction } from '../src/systems/factions.js';
import { AbilitySystem, registerEffect, registerAbility } from '../src/systems/abilities.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { PetSystem } from '../src/systems/pets.js';
import { MountSystem } from '../src/systems/mounts.js';
import { SettlementSystem } from '../src/systems/settlements.js';
import { MindSystem, registerBehavior } from '../src/systems/minds.js';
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
/** Build all twenty-five stateful systems and a second actor with the SAME authored data. */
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
    // Retired gaps prove the whole-world manifest preserves the mint continuation.
    entities.retire(entities.spawn('departed')); const rat = entities.spawn('rat'); entities.spawn('bat');
    pets.bond('hero', rat, { name: 'Ember', opaque: [false, 0, null] }); pets.select('hero', rat);
    mounts.bond('hero', rat, { name: 'Ash', trust: ['authored', 0, null] });
    const town = settlements.found({ name: 'Haven', kind: 'village', cargo: [false, null] });
    settlements.join(town, rat); settlements.offer(town, { name: 'rest', parameters: { opaque: [1, null] } });
    minds.think(rat, { flags: { danger: true } });
    // Claim once, then retain a completed-unclaimed task through whole-graph restore.
    slayer.assign({ kind: 'rat', required: 1, reward: { gold: 2 } });
    slayer.recordKill('rat'); slayer.claim();
    slayer.assign({ kind: 'bat', required: 1, reward: ['token'] });
    slayer.recordKill('bat');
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
  return { ...systems, enemy, events, clock, registry, coordinator, authored, services };
}

test('rich save restores fresh linked authorities and continues the exact fight', () => {
  const a = world(); const b = world(false); const seen = [];
  for (const topic of ['savegame.saved', 'savegame.restored', 'ledger.restored', 'equipment.equipped', 'stat.changed', 'pool.changed', 'faction.changed', 'ability.learned', 'achievement.earned', 'mind.transitioned']) {
    b.events.subscribe(topic, payload => seen.push([topic, payload]));
  }
  const savedEvents = [];
  a.events.subscribe('savegame.saved', payload => savedEvents.push(payload));
  const save = a.coordinator.save();
  assert.deepEqual(JSON.parse(JSON.stringify(save)), save);
  assert.deepEqual(savedEvents, [{ keys: a.authored.saveOrder }]);
  const r = b.coordinator.restore(save, b.services);
  for (const key of Object.keys(r)) assert.notEqual(r[key], b[key], key);
  // Prove the entire twenty-five-entry graph, not only the new trophy case.
  for (const { key } of DEFAULT_MANIFEST.entries) assert.deepEqual(r[key].snapshot(), save[key], key);
  assert.deepEqual(r.achievements.list('hero'), ['survivor']);
  assert.deepEqual(r.achievements.list('foe'), ['secret-victory']);
  assert.deepEqual(b.achievements.list('hero'), []);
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

test('default data excludes transient services and documents all eighteen fresh patterns', () => {
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  for (const key of ['combat', 'events', 'random', 'clock', 'conversation']) {
    assert.equal(DEFAULT_MANIFEST.saveOrder.includes(key), false);
    assert.equal(Object.hasOwn(world().coordinator.save(), key), false);
  }
  assert.equal(DEFAULT_MANIFEST.saveOrder[0], 'abilities');
  assert.equal(DEFAULT_MANIFEST.restoreOrder.at(-1), 'encounters');
  // Factions is late and independent; retain the encounter author's final binding.
  assert.equal(DEFAULT_MANIFEST.saveOrder.at(-11), 'factions');
  assert.equal(DEFAULT_MANIFEST.restoreOrder.at(-9), 'factions');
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
test('full eighteen-entry save rebases gathering alongside abilities and binds only restored peers', () => {
  const a = world(); const b = world(false); const save = a.coordinator.save();
  b.clock.advance(90000);
  // Pass stale services deliberately: default bindings must override them.
  b.services.gathering = { registry: b.registry, clock: b.clock, items: a.items, stats: a.stats, leveling: a.leveling, talents: a.talents };
  const r = b.coordinator.restore(save, b.services);
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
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
test('full eighteen-entry save restores character first and binds live identity gates to fresh peers', () => {
  const a = world(); const b = world(false);
  // Add gates to the receiving definitions only: historical restore must not teach.
  registerLearningGate(b.registry, { key: 'focus', prerequisites: { race: 'elf', class: 'warrior' } });
  registerTalent(b.registry, { key: 'identity-choice', name: 'Identity choice',
    prerequisites: { race: 'elf', class: 'warrior' }, effects: [] });
  const save = a.coordinator.save(); const order = [];
  const services = { ...b.services };
  for (const key of b.authored.restoreOrder) {
    // The extra actor uses the coordinator's plain-service adapter, not the
    // built-in factories' function-valued service resolver. Preserve that contract.
    if (key === 'enemy') continue;
    const old = services[key];
    services[key] = restored => {
      order.push(key);
      if (!['entities', 'character'].includes(key)) assert.deepEqual(restored.character.who(), save.character);
      return typeof old === 'function' ? old(restored) : old;
    };
  }
  const r = b.coordinator.restore(save, services);
  assert.equal(order[0], 'entities'); assert.equal(order[1], 'character'); assert.equal(order.at(-1), 'encounters');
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
/** Remaining milliseconds rebase while inert condition restore never duplicates stats. */
test('full save carries stacked rounds, rebased clock and indefinite conditions without replay', () => {
  const a = world(); const b = world(false); b.clock.advance(8000);
  // Isolate the new conditions from the pre-existing identity/fight expectations.
  a.conditions.apply('ache'); a.conditions.apply('ache'); a.conditions.advanceRounds(1);
  a.conditions.apply('glow'); a.conditions.apply('oath'); a.clock.advance(5);
  const save = a.coordinator.save(); const seen = [];
  b.events.subscribe('condition.applied', p => seen.push(p));
  b.events.subscribe('stat.changed', p => seen.push(p));
  assert.equal(save.conditions.entries.length, 3);
  assert.deepEqual(save.conditions.entries.map(e => e.remaining), [{ rounds: 2 }, { ms: 55 }, null]);
  const r = b.coordinator.restore(save, b.services);
  assert.deepEqual(r.conditions.snapshot(), save.conditions);
  assert.equal(r.conditions.detail('ache').stacks, 2);
  assert.equal(r.stats.get('heritage'), 10);
  assert.equal(r.stats.snapshot().modifiers.filter(m => m.source.startsWith('condition:')).length, 3);
  assert.deepEqual(seen, []);
  b.clock.advance(54); assert.deepEqual(r.conditions.remaining('glow'), { ms: 1 });
  b.clock.advance(1); assert.equal(r.conditions.has('glow'), false);
  // Pure reads did not uninstall; explicit settlement must use the restored block.
  assert.equal(r.stats.get('heritage'), 10); r.conditions.settle();
  assert.equal(r.stats.get('heritage'), 8); assert.equal(b.stats.get('heritage'), 0);
  r.conditions.advanceRounds(2); assert.equal(r.stats.get('heritage'), 6);
  assert.equal(r.conditions.has('oath'), true); r.conditions.remove('oath', 'cure');
  assert.equal(r.stats.get('heritage'), 3);
});

/** Conditions stage early and bind recipes before the independent trophy cases. */
test('achievements interleave conditions restore across the complete eighteen-entry graph', () => {
  const a = world(); const b = world(false); b.clock.advance(8000);
  a.conditions.apply('ache'); a.achievements.earn('hero', 'secret-victory');
  a.conditions.apply('glow'); a.conditions.advanceRounds(1);
  const save = a.coordinator.save(); const order = []; const seen = [];
  const services = { ...b.services };
  for (const key of ['conditions', 'achievements']) {
    services[key] = restored => {
      order.push(key);
      if (key === 'conditions') assert.equal(restored.achievements, undefined);
      else {
        assert.deepEqual(restored.conditions.snapshot(), save.conditions);
        assert.equal(restored.stats.get('heritage'), a.stats.get('heritage'));
      }
      return b.services[key];
    };
  }
  b.events.subscribe('achievement.earned', p => seen.push(p));
  const r = b.coordinator.restore(JSON.parse(JSON.stringify(save)), services);
  assert.deepEqual(order, ['conditions', 'achievements']); assert.deepEqual(seen, []);
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  for (const { key } of DEFAULT_MANIFEST.entries) assert.deepEqual(r[key].snapshot(), save[key], key);
  const trophies = r.achievements.snapshot(); r.conditions.advanceRounds(2);
  assert.deepEqual(r.achievements.snapshot(), trophies);
  const conditions = r.conditions.snapshot(); r.achievements.earn('foe', 'survivor');
  assert.deepEqual(r.conditions.snapshot(), conditions);
  assert.deepEqual(seen, [{ character: 'foe', key: 'survivor' }]);
  assert.equal(a.achievements.has('foe', 'survivor'), false);
  assert.equal(b.achievements.has('foe', 'survivor'), false);
  // A late trophy-case refusal cannot mutate already-staged or live conditions.
  const old = b.coordinator.save(); const bad = structuredClone(save);
  bad.achievements.characters[0].earned.push('unknown');
  assert.throws(() => b.coordinator.restore(bad, b.services), /achievements/);
  assert.deepEqual(b.coordinator.save(), old);
});

/** Population is restored before reference holders without rebinding existing peers. */
test('entity population joins default world save early, fresh and silent', () => {
  const a = world(); const b = world(false); const seen = [];
  b.events.subscribe('entity.spawned', value => seen.push(value));
  b.events.subscribe('entity.retired', value => seen.push(value));
  const saved = a.coordinator.save(); const r = b.coordinator.restore(saved, b.services);
  assert.equal(DEFAULT_MANIFEST.restoreOrder[0], 'entities');
  assert.equal(DEFAULT_MANIFEST.restoreOrder.at(-1), 'encounters');
  assert.notEqual(r.entities, b.entities); assert.equal(b.entities.count(), 0);
  assert.deepEqual(r.entities.snapshot(), saved.entities); assert.equal(r.entities.count(), 2);
  assert.equal(r.entities.exists('entity:1'), false); assert.deepEqual(seen, []);
  assert.equal(r.entities.spawn('rat'), 'entity:4'); assert.equal(seen.length, 1);
});

test('minds whole-world restore preserves cursor, binds fresh entities and cleans retirement silently', () => {
  const a = world(); const b = world(false); const seen = [];
  b.events.subscribe('mind.transitioned', value => seen.push(value));
  // A stale supplied population must be overridden by the staged entity authority.
  b.services.minds.entities = b.entities;
  const saved = a.coordinator.save();
  assert.deepEqual(saved.minds, { states: [['entity:2', 'alert']] });
  const r = b.coordinator.restore(JSON.parse(JSON.stringify(saved)), b.services);
  assert.notEqual(r.minds, b.minds); assert.deepEqual(r.minds.snapshot(), saved.minds);
  assert.deepEqual(b.minds.snapshot(), { states: [] }); assert.deepEqual(seen, []);
  assert.deepEqual(r.minds.think('entity:2'), { verb: 'attack' }); assert.deepEqual(seen, []);
  assert.deepEqual(r.minds.think('entity:2', { flags: { safe: true } }), { verb: 'wait' });
  assert.equal(seen.length, 1); assert.equal(seen[0].state, 'idle');
  r.entities.retire('entity:2'); assert.deepEqual(r.minds.snapshot(), { states: [] });
  assert.equal(seen.length, 1);
  assert.throws(() => r.minds.think('entity:2'), /minds.think.*live population/);
  assert.deepEqual(a.minds.snapshot(), saved.minds); assert.equal(a.entities.exists('entity:2'), true);
});

test('minds manifest keeps every earlier relative save and restore dependency', () => {
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.ok(DEFAULT_MANIFEST.restoreOrder.indexOf('entities') < DEFAULT_MANIFEST.restoreOrder.indexOf('minds'));
  assert.deepEqual(DEFAULT_MANIFEST.saveOrder.filter(key => !['minds', 'settlements', 'mounts', 'pets'].includes(key)), ["abilities","entities","pools","stats","talents","learned","items","equipment","leveling","slayer","quests","trading","gathering","dialogue","factions","character","conditions","achievements","groups","hotbar","encounters"]);
  assert.deepEqual(DEFAULT_MANIFEST.restoreOrder.filter(key => !['minds', 'settlements', 'mounts', 'pets'].includes(key)), ["entities","character","conditions","items","stats","equipment","leveling","talents","learned","pools","abilities","slayer","quests","trading","gathering","dialogue","factions","achievements","groups","hotbar","encounters"]);
});

/** The default adapter must bridge future retirement, not the obsolete population. */
test('settlements whole-world restore binds fresh population silently and preserves all cargo', () => {
  const a = world(); const b = world(false); const saved = a.coordinator.save(); const seen = [];
  for (const topic of ['founded', 'updated', 'joined', 'left', 'offered', 'removed', 'dissolved']) b.events.subscribe('settlement.' + topic, x => seen.push(x));
  b.services.settlements.entities = b.entities; // Deliberately stale: adapter MUST override.
  const r = b.coordinator.restore(saved, b.services);
  assert.notEqual(r.settlements, b.settlements); assert.deepEqual(r.settlements.snapshot(), saved.settlements);
  assert.equal(b.settlements.count(), 0); assert.deepEqual(seen, []);
  assert.deepEqual(r.settlements.members('settlement:1'), ['entity:2']);
  assert.deepEqual(r.settlements.services('settlement:1'), [{ name: 'rest', parameters: { opaque: [1, null] } }]);
  r.entities.retire('entity:2'); assert.deepEqual(r.settlements.members('settlement:1'), []); assert.deepEqual(seen, []);
  assert.deepEqual(a.settlements.snapshot(), saved.settlements);
  assert.equal(r.settlements.found({ name: 'Next', kind: 'town' }), 'settlement:2');
});
test('settlements manifest preserves all earlier relative dependencies and encounters last', () => {
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.equal(DEFAULT_MANIFEST.saveOrder.at(-1), 'encounters');
  assert.deepEqual(DEFAULT_MANIFEST.saveOrder.filter(x => !['settlements', 'mounts', 'pets'].includes(x)), ["abilities","entities","pools","stats","talents","learned","items","equipment","leveling","slayer","quests","trading","gathering","dialogue","factions","character","conditions","achievements","groups","hotbar","minds","encounters"]);
  assert.deepEqual(DEFAULT_MANIFEST.restoreOrder.filter(x => !['settlements', 'mounts', 'pets'].includes(x)), ["entities","character","conditions","items","stats","equipment","leveling","talents","learned","pools","abilities","slayer","quests","trading","gathering","dialogue","factions","achievements","groups","hotbar","minds","encounters"]);
  assert.equal(DEFAULT_MANIFEST.restoreOrder.at(-1), 'encounters');
  assert.ok(DEFAULT_MANIFEST.restoreOrder.indexOf('entities') < DEFAULT_MANIFEST.restoreOrder.indexOf('settlements'));
});

/** Bonds must resolve restored population, not stale receiver entities. */
test('mounts whole-world restore preserves cargo silently and binds fresh population retirement', () => {
  const a = world(); const saved = a.coordinator.save(); const b = world(false); const seen = [];
  for (const topic of ['bonded', 'updated', 'released']) b.events.subscribe('mount.' + topic, row => seen.push(row));
  b.services.mounts.entities = b.entities;
  const r = b.coordinator.restore(saved, b.services);
  assert.notEqual(r.mounts, b.mounts); assert.deepEqual(r.mounts.snapshot(), saved.mounts);
  assert.deepEqual(r.mounts.lookup('entity:2'), { owner: 'hero', mount: 'entity:2', cargo: { name: 'Ash', trust: ['authored', 0, null] } });
  assert.equal(b.mounts.count(), 0); assert.deepEqual(seen, []);
  r.entities.retire('entity:2'); assert.deepEqual(r.mounts.snapshot(), { bonds: [] }); assert.deepEqual(seen, []);
  assert.deepEqual(a.mounts.snapshot(), saved.mounts); assert.equal(a.entities.exists('entity:2'), true);
});
test('mounts manifest adds twenty-fiveth authority preserving every prior dependency and encounters last', () => {
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.ok(DEFAULT_MANIFEST.restoreOrder.indexOf('entities') < DEFAULT_MANIFEST.restoreOrder.indexOf('mounts'));
  assert.deepEqual(DEFAULT_MANIFEST.saveOrder.filter(x => !['mounts', 'pets'].includes(x)), ["abilities","entities","pools","stats","talents","learned","items","equipment","leveling","slayer","quests","trading","gathering","dialogue","factions","character","conditions","achievements","groups","hotbar","minds","settlements","encounters"]);
  assert.deepEqual(DEFAULT_MANIFEST.restoreOrder.filter(x => !['mounts', 'pets'].includes(x)), ["entities","character","conditions","items","stats","equipment","leveling","talents","learned","pools","abilities","slayer","quests","trading","gathering","dialogue","factions","achievements","groups","hotbar","minds","settlements","encounters"]);
});

/** Whole-world pets bind fresh entities and preserve the saved active fact. */
test('pets whole-world restore preserves bonds cargo and active selection silently', () => {
  const a = world(); const saved = a.coordinator.save(); const b = world(false); const seen = [];
  for (const topic of ['bonded', 'updated', 'released', 'selected']) b.events.subscribe('pet.' + topic, row => seen.push(row));
  b.services.pets.entities = b.entities;
  const r = b.coordinator.restore(JSON.parse(JSON.stringify(saved)), b.services);
  assert.notEqual(r.pets, b.pets); assert.deepEqual(r.pets.snapshot(), saved.pets);
  assert.deepEqual(r.pets.lookup('entity:2'), { owner: 'hero', pet: 'entity:2', cargo: { name: 'Ember', opaque: [false, 0, null] } });
  assert.equal(r.pets.active('hero'), 'entity:2'); assert.equal(b.pets.active('hero'), null); assert.deepEqual(seen, []);
  r.entities.retire('entity:2'); assert.deepEqual(r.pets.snapshot(), { bonds: [], selections: [] }); assert.deepEqual(seen, []);
  assert.deepEqual(a.pets.snapshot(), saved.pets);
});
test('pets whole-world corrupt active selection fails named preflight without changing receiver', () => {
  const a = world(); const saved = a.coordinator.save(); const b = world(false);
  saved.pets.selections = ['item:1'];
  assert.throws(() => b.coordinator.restore(saved, b.services), error => /pets/.test(error.message) && /pets.restore/.test(error.cause.message));
  assert.deepEqual(b.pets.snapshot(), { bonds: [], selections: [] });
});
test('pets manifest adds twenty-fifth authority after entities preserving all earlier dependencies', () => {
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.ok(DEFAULT_MANIFEST.restoreOrder.indexOf('entities') < DEFAULT_MANIFEST.restoreOrder.indexOf('pets'));
  assert.deepEqual(DEFAULT_MANIFEST.saveOrder.filter(x => x !== 'pets'), ["abilities","entities","pools","stats","talents","learned","items","equipment","leveling","slayer","quests","trading","gathering","dialogue","factions","character","conditions","achievements","groups","hotbar","minds","settlements","mounts","encounters"]);
  assert.deepEqual(DEFAULT_MANIFEST.restoreOrder.filter(x => x !== 'pets'), ["entities","character","conditions","items","stats","equipment","leveling","talents","learned","pools","abilities","slayer","quests","trading","gathering","dialogue","factions","achievements","groups","hotbar","minds","settlements","mounts","encounters"]);
}/**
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
import { PetSystem } from '../src/systems/pets.js';
import { MountSystem } from '../src/systems/mounts.js';
import { SettlementSystem } from '../src/systems/settlements.js';
import { MindSystem, registerBehavior } from '../src/systems/minds.js';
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
/** Build all twenty-five stateful systems and a second actor with the SAME authored data. */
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
    // Retired gaps prove the whole-world manifest preserves the mint continuation.
    entities.retire(entities.spawn('departed')); const rat = entities.spawn('rat'); entities.spawn('bat');
    pets.bond('hero', rat, { name: 'Ember', opaque: [false, 0, null] }); pets.select('hero', rat);
    mounts.bond('hero', rat, { name: 'Ash', trust: ['authored', 0, null] });
    const town = settlements.found({ name: 'Haven', kind: 'village', cargo: [false, null] });
    settlements.join(town, rat); settlements.offer(town, { name: 'rest', parameters: { opaque: [1, null] } });
    minds.think(rat, { flags: { danger: true } });
    // Claim once, then retain a completed-unclaimed task through whole-graph restore.
    slayer.assign({ kind: 'rat', required: 1, reward: { gold: 2 } });
    slayer.recordKill('rat'); slayer.claim();
    slayer.assign({ kind: 'bat', required: 1, reward: ['token'] });
    slayer.recordKill('bat');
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
  return { ...systems, enemy, events, clock, registry, coordinator, authored, services };
}

test('rich save restores fresh linked authorities and continues the exact fight', () => {
  const a = world(); const b = world(false); const seen = [];
  for (const topic of ['savegame.saved', 'savegame.restored', 'ledger.restored', 'equipment.equipped', 'stat.changed', 'pool.changed', 'faction.changed', 'ability.learned', 'achievement.earned', 'mind.transitioned']) {
    b.events.subscribe(topic, payload => seen.push([topic, payload]));
  }
  const savedEvents = [];
  a.events.subscribe('savegame.saved', payload => savedEvents.push(payload));
  const save = a.coordinator.save();
  assert.deepEqual(JSON.parse(JSON.stringify(save)), save);
  assert.deepEqual(savedEvents, [{ keys: a.authored.saveOrder }]);
  const r = b.coordinator.restore(save, b.services);
  for (const key of Object.keys(r)) assert.notEqual(r[key], b[key], key);
  // Prove the entire twenty-five-entry graph, not only the new trophy case.
  for (const { key } of DEFAULT_MANIFEST.entries) assert.deepEqual(r[key].snapshot(), save[key], key);
  assert.deepEqual(r.achievements.list('hero'), ['survivor']);
  assert.deepEqual(r.achievements.list('foe'), ['secret-victory']);
  assert.deepEqual(b.achievements.list('hero'), []);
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

test('default data excludes transient services and documents all eighteen fresh patterns', () => {
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  for (const key of ['combat', 'events', 'random', 'clock', 'conversation']) {
    assert.equal(DEFAULT_MANIFEST.saveOrder.includes(key), false);
    assert.equal(Object.hasOwn(world().coordinator.save(), key), false);
  }
  assert.equal(DEFAULT_MANIFEST.saveOrder[0], 'abilities');
  assert.equal(DEFAULT_MANIFEST.restoreOrder.at(-1), 'encounters');
  // Factions is late and independent; retain the encounter author's final binding.
  assert.equal(DEFAULT_MANIFEST.saveOrder.at(-11), 'factions');
  assert.equal(DEFAULT_MANIFEST.restoreOrder.at(-9), 'factions');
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
test('full eighteen-entry save rebases gathering alongside abilities and binds only restored peers', () => {
  const a = world(); const b = world(false); const save = a.coordinator.save();
  b.clock.advance(90000);
  // Pass stale services deliberately: default bindings must override them.
  b.services.gathering = { registry: b.registry, clock: b.clock, items: a.items, stats: a.stats, leveling: a.leveling, talents: a.talents };
  const r = b.coordinator.restore(save, b.services);
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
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
test('full eighteen-entry save restores character first and binds live identity gates to fresh peers', () => {
  const a = world(); const b = world(false);
  // Add gates to the receiving definitions only: historical restore must not teach.
  registerLearningGate(b.registry, { key: 'focus', prerequisites: { race: 'elf', class: 'warrior' } });
  registerTalent(b.registry, { key: 'identity-choice', name: 'Identity choice',
    prerequisites: { race: 'elf', class: 'warrior' }, effects: [] });
  const save = a.coordinator.save(); const order = [];
  const services = { ...b.services };
  for (const key of b.authored.restoreOrder) {
    // The extra actor uses the coordinator's plain-service adapter, not the
    // built-in factories' function-valued service resolver. Preserve that contract.
    if (key === 'enemy') continue;
    const old = services[key];
    services[key] = restored => {
      order.push(key);
      if (!['entities', 'character'].includes(key)) assert.deepEqual(restored.character.who(), save.character);
      return typeof old === 'function' ? old(restored) : old;
    };
  }
  const r = b.coordinator.restore(save, services);
  assert.equal(order[0], 'entities'); assert.equal(order[1], 'character'); assert.equal(order.at(-1), 'encounters');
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
/** Remaining milliseconds rebase while inert condition restore never duplicates stats. */
test('full save carries stacked rounds, rebased clock and indefinite conditions without replay', () => {
  const a = world(); const b = world(false); b.clock.advance(8000);
  // Isolate the new conditions from the pre-existing identity/fight expectations.
  a.conditions.apply('ache'); a.conditions.apply('ache'); a.conditions.advanceRounds(1);
  a.conditions.apply('glow'); a.conditions.apply('oath'); a.clock.advance(5);
  const save = a.coordinator.save(); const seen = [];
  b.events.subscribe('condition.applied', p => seen.push(p));
  b.events.subscribe('stat.changed', p => seen.push(p));
  assert.equal(save.conditions.entries.length, 3);
  assert.deepEqual(save.conditions.entries.map(e => e.remaining), [{ rounds: 2 }, { ms: 55 }, null]);
  const r = b.coordinator.restore(save, b.services);
  assert.deepEqual(r.conditions.snapshot(), save.conditions);
  assert.equal(r.conditions.detail('ache').stacks, 2);
  assert.equal(r.stats.get('heritage'), 10);
  assert.equal(r.stats.snapshot().modifiers.filter(m => m.source.startsWith('condition:')).length, 3);
  assert.deepEqual(seen, []);
  b.clock.advance(54); assert.deepEqual(r.conditions.remaining('glow'), { ms: 1 });
  b.clock.advance(1); assert.equal(r.conditions.has('glow'), false);
  // Pure reads did not uninstall; explicit settlement must use the restored block.
  assert.equal(r.stats.get('heritage'), 10); r.conditions.settle();
  assert.equal(r.stats.get('heritage'), 8); assert.equal(b.stats.get('heritage'), 0);
  r.conditions.advanceRounds(2); assert.equal(r.stats.get('heritage'), 6);
  assert.equal(r.conditions.has('oath'), true); r.conditions.remove('oath', 'cure');
  assert.equal(r.stats.get('heritage'), 3);
});

/** Conditions stage early and bind recipes before the independent trophy cases. */
test('achievements interleave conditions restore across the complete eighteen-entry graph', () => {
  const a = world(); const b = world(false); b.clock.advance(8000);
  a.conditions.apply('ache'); a.achievements.earn('hero', 'secret-victory');
  a.conditions.apply('glow'); a.conditions.advanceRounds(1);
  const save = a.coordinator.save(); const order = []; const seen = [];
  const services = { ...b.services };
  for (const key of ['conditions', 'achievements']) {
    services[key] = restored => {
      order.push(key);
      if (key === 'conditions') assert.equal(restored.achievements, undefined);
      else {
        assert.deepEqual(restored.conditions.snapshot(), save.conditions);
        assert.equal(restored.stats.get('heritage'), a.stats.get('heritage'));
      }
      return b.services[key];
    };
  }
  b.events.subscribe('achievement.earned', p => seen.push(p));
  const r = b.coordinator.restore(JSON.parse(JSON.stringify(save)), services);
  assert.deepEqual(order, ['conditions', 'achievements']); assert.deepEqual(seen, []);
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  for (const { key } of DEFAULT_MANIFEST.entries) assert.deepEqual(r[key].snapshot(), save[key], key);
  const trophies = r.achievements.snapshot(); r.conditions.advanceRounds(2);
  assert.deepEqual(r.achievements.snapshot(), trophies);
  const conditions = r.conditions.snapshot(); r.achievements.earn('foe', 'survivor');
  assert.deepEqual(r.conditions.snapshot(), conditions);
  assert.deepEqual(seen, [{ character: 'foe', key: 'survivor' }]);
  assert.equal(a.achievements.has('foe', 'survivor'), false);
  assert.equal(b.achievements.has('foe', 'survivor'), false);
  // A late trophy-case refusal cannot mutate already-staged or live conditions.
  const old = b.coordinator.save(); const bad = structuredClone(save);
  bad.achievements.characters[0].earned.push('unknown');
  assert.throws(() => b.coordinator.restore(bad, b.services), /achievements/);
  assert.deepEqual(b.coordinator.save(), old);
});

/** Population is restored before reference holders without rebinding existing peers. */
test('entity population joins default world save early, fresh and silent', () => {
  const a = world(); const b = world(false); const seen = [];
  b.events.subscribe('entity.spawned', value => seen.push(value));
  b.events.subscribe('entity.retired', value => seen.push(value));
  const saved = a.coordinator.save(); const r = b.coordinator.restore(saved, b.services);
  assert.equal(DEFAULT_MANIFEST.restoreOrder[0], 'entities');
  assert.equal(DEFAULT_MANIFEST.restoreOrder.at(-1), 'encounters');
  assert.notEqual(r.entities, b.entities); assert.equal(b.entities.count(), 0);
  assert.deepEqual(r.entities.snapshot(), saved.entities); assert.equal(r.entities.count(), 2);
  assert.equal(r.entities.exists('entity:1'), false); assert.deepEqual(seen, []);
  assert.equal(r.entities.spawn('rat'), 'entity:4'); assert.equal(seen.length, 1);
});

test('minds whole-world restore preserves cursor, binds fresh entities and cleans retirement silently', () => {
  const a = world(); const b = world(false); const seen = [];
  b.events.subscribe('mind.transitioned', value => seen.push(value));
  // A stale supplied population must be overridden by the staged entity authority.
  b.services.minds.entities = b.entities;
  const saved = a.coordinator.save();
  assert.deepEqual(saved.minds, { states: [['entity:2', 'alert']] });
  const r = b.coordinator.restore(JSON.parse(JSON.stringify(saved)), b.services);
  assert.notEqual(r.minds, b.minds); assert.deepEqual(r.minds.snapshot(), saved.minds);
  assert.deepEqual(b.minds.snapshot(), { states: [] }); assert.deepEqual(seen, []);
  assert.deepEqual(r.minds.think('entity:2'), { verb: 'attack' }); assert.deepEqual(seen, []);
  assert.deepEqual(r.minds.think('entity:2', { flags: { safe: true } }), { verb: 'wait' });
  assert.equal(seen.length, 1); assert.equal(seen[0].state, 'idle');
  r.entities.retire('entity:2'); assert.deepEqual(r.minds.snapshot(), { states: [] });
  assert.equal(seen.length, 1);
  assert.throws(() => r.minds.think('entity:2'), /minds.think.*live population/);
  assert.deepEqual(a.minds.snapshot(), saved.minds); assert.equal(a.entities.exists('entity:2'), true);
});

test('minds manifest keeps every earlier relative save and restore dependency', () => {
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.ok(DEFAULT_MANIFEST.restoreOrder.indexOf('entities') < DEFAULT_MANIFEST.restoreOrder.indexOf('minds'));
  assert.deepEqual(DEFAULT_MANIFEST.saveOrder.filter(key => !['minds', 'settlements', 'mounts', 'pets'].includes(key)), ["abilities","entities","pools","stats","talents","learned","items","equipment","leveling","slayer","quests","trading","gathering","dialogue","factions","character","conditions","achievements","groups","hotbar","encounters"]);
  assert.deepEqual(DEFAULT_MANIFEST.restoreOrder.filter(key => !['minds', 'settlements', 'mounts', 'pets'].includes(key)), ["entities","character","conditions","items","stats","equipment","leveling","talents","learned","pools","abilities","slayer","quests","trading","gathering","dialogue","factions","achievements","groups","hotbar","encounters"]);
});

/** The default adapter must bridge future retirement, not the obsolete population. */
test('settlements whole-world restore binds fresh population silently and preserves all cargo', () => {
  const a = world(); const b = world(false); const saved = a.coordinator.save(); const seen = [];
  for (const topic of ['founded', 'updated', 'joined', 'left', 'offered', 'removed', 'dissolved']) b.events.subscribe('settlement.' + topic, x => seen.push(x));
  b.services.settlements.entities = b.entities; // Deliberately stale: adapter MUST override.
  const r = b.coordinator.restore(saved, b.services);
  assert.notEqual(r.settlements, b.settlements); assert.deepEqual(r.settlements.snapshot(), saved.settlements);
  assert.equal(b.settlements.count(), 0); assert.deepEqual(seen, []);
  assert.deepEqual(r.settlements.members('settlement:1'), ['entity:2']);
  assert.deepEqual(r.settlements.services('settlement:1'), [{ name: 'rest', parameters: { opaque: [1, null] } }]);
  r.entities.retire('entity:2'); assert.deepEqual(r.settlements.members('settlement:1'), []); assert.deepEqual(seen, []);
  assert.deepEqual(a.settlements.snapshot(), saved.settlements);
  assert.equal(r.settlements.found({ name: 'Next', kind: 'town' }), 'settlement:2');
});
test('settlements manifest preserves all earlier relative dependencies and encounters last', () => {
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.equal(DEFAULT_MANIFEST.saveOrder.at(-1), 'encounters');
  assert.deepEqual(DEFAULT_MANIFEST.saveOrder.filter(x => !['settlements', 'mounts', 'pets'].includes(x)), ["abilities","entities","pools","stats","talents","learned","items","equipment","leveling","slayer","quests","trading","gathering","dialogue","factions","character","conditions","achievements","groups","hotbar","minds","encounters"]);
  assert.deepEqual(DEFAULT_MANIFEST.restoreOrder.filter(x => !['settlements', 'mounts', 'pets'].includes(x)), ["entities","character","conditions","items","stats","equipment","leveling","talents","learned","pools","abilities","slayer","quests","trading","gathering","dialogue","factions","achievements","groups","hotbar","minds","encounters"]);
  assert.equal(DEFAULT_MANIFEST.restoreOrder.at(-1), 'encounters');
  assert.ok(DEFAULT_MANIFEST.restoreOrder.indexOf('entities') < DEFAULT_MANIFEST.restoreOrder.indexOf('settlements'));
});

/** Bonds must resolve restored population, not stale receiver entities. */
test('mounts whole-world restore preserves cargo silently and binds fresh population retirement', () => {
  const a = world(); const saved = a.coordinator.save(); const b = world(false); const seen = [];
  for (const topic of ['bonded', 'updated', 'released']) b.events.subscribe('mount.' + topic, row => seen.push(row));
  b.services.mounts.entities = b.entities;
  const r = b.coordinator.restore(saved, b.services);
  assert.notEqual(r.mounts, b.mounts); assert.deepEqual(r.mounts.snapshot(), saved.mounts);
  assert.deepEqual(r.mounts.lookup('entity:2'), { owner: 'hero', mount: 'entity:2', cargo: { name: 'Ash', trust: ['authored', 0, null] } });
  assert.equal(b.mounts.count(), 0); assert.deepEqual(seen, []);
  r.entities.retire('entity:2'); assert.deepEqual(r.mounts.snapshot(), { bonds: [] }); assert.deepEqual(seen, []);
  assert.deepEqual(a.mounts.snapshot(), saved.mounts); assert.equal(a.entities.exists('entity:2'), true);
});
test('mounts manifest adds twenty-fiveth authority preserving every prior dependency and encounters last', () => {
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.ok(DEFAULT_MANIFEST.restoreOrder.indexOf('entities') < DEFAULT_MANIFEST.restoreOrder.indexOf('mounts'));
  assert.deepEqual(DEFAULT_MANIFEST.saveOrder.filter(x => !['mounts', 'pets'].includes(x)), ["abilities","entities","pools","stats","talents","learned","items","equipment","leveling","slayer","quests","trading","gathering","dialogue","factions","character","conditions","achievements","groups","hotbar","minds","settlements","encounters"]);
  assert.deepEqual(DEFAULT_MANIFEST.restoreOrder.filter(x => !['mounts', 'pets'].includes(x)), ["entities","character","conditions","items","stats","equipment","leveling","talents","learned","pools","abilities","slayer","quests","trading","gathering","dialogue","factions","achievements","groups","hotbar","minds","settlements","encounters"]);
});

/** Whole-world pets bind fresh entities and preserve the saved active fact. */
test('pets whole-world restore preserves bonds cargo and active selection silently', () => {
  const a = world(); const saved = a.coordinator.save(); const b = world(false); const seen = [];
  for (const topic of ['bonded', 'updated', 'released', 'selected']) b.events.subscribe('pet.' + topic, row => seen.push(row));
  b.services.pets.entities = b.entities;
  const r = b.coordinator.restore(JSON.parse(JSON.stringify(saved)), b.services);
  assert.notEqual(r.pets, b.pets); assert.deepEqual(r.pets.snapshot(), saved.pets);
  assert.deepEqual(r.pets.lookup('entity:2'), { owner: 'hero', pet: 'entity:2', cargo: { name: 'Ember', opaque: [false, 0, null] } });
  assert.equal(r.pets.active('hero'), 'entity:2'); assert.equal(b.pets.active('hero'), null); assert.deepEqual(seen, []);
  r.entities.retire('entity:2'); assert.deepEqual(r.pets.snapshot(), { bonds: [], selections: [] }); assert.deepEqual(seen, []);
  assert.deepEqual(a.pets.snapshot(), saved.pets);
});
test('pets whole-world corrupt active selection fails named preflight without changing receiver', () => {
  const a = world(); const saved = a.coordinator.save(); const b = world(false);
  saved.pets.selections = ['item:1'];
  assert.throws(() => b.coordinator.restore(saved, b.services), error => /pets/.test(error.message) && /pets.restore/.test(error.cause.message));
  assert.deepEqual(b.pets.snapshot(), { bonds: [], selections: [] });
});
test('pets manifest adds twenty-fifth authority after entities preserving all earlier dependencies', () => {
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.ok(DEFAULT_MANIFEST.restoreOrder.indexOf('entities') < DEFAULT_MANIFEST.restoreOrder.indexOf('pets'));
  assert.deepEqual(DEFAULT_MANIFEST.saveOrder.filter(x => x !== 'pets'), ["abilities","entities","pools","stats","talents","learned","items","equipment","leveling","slayer","quests","trading","gathering","dialogue","factions","character","conditions","achievements","groups","hotbar","minds","settlements","mounts","encounters"]);
  assert.deepEqual(DEFAULT_MANIFEST.restoreOrder.filter(x => x !== 'pets'), ["entities","character","conditions","items","stats","equipment","leveling","talents","learned","pools","abilities","slayer","quests","trading","gathering","dialogue","factions","achievements","groups","hotbar","minds","settlements","mounts","encounters"]);
});
