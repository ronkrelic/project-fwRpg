/**
 * Directed intent and asserted sight contracts, plus the real eighteen-authority
 * save path. No geometry, ambient time, RNG or imported test execution.
 * @module tests/targeting
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { TargetingSystem } from '../src/systems/targeting.js';

/** Fresh bus and authority keep observers and independent worlds isolated. */
function world() {
  const events = new EventBus(); return { events, targeting: new TargetingSystem({ events }) };
}
/** Check recursively so nested sight rows cannot leak writable records. */
function frozen(value) {
  if (value === null || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value)); for (const child of Object.values(value)) frozen(child);
}

test('targeting lifecycle declares, acquires, switches, clears and isolates two pairs', () => {
  const { targeting: t } = world();
  assert.equal(t.currentTarget('hero'), null);
  t.declareSight('hero', 'foe'); t.declareSight('mage', 'ogre');
  assert.deepEqual(t.acquire('hero', 'foe'), { attacker: 'hero', target: 'foe', previousTarget: null });
  t.acquire('mage', 'ogre'); t.declareSight('hero', 'ogre');
  assert.deepEqual(t.acquire('hero', 'ogre'), { attacker: 'hero', target: 'ogre', previousTarget: 'foe' });
  assert.deepEqual(t.targetedBy('foe'), []); assert.deepEqual(t.targetedBy('ogre'), ['hero', 'mage']);
  assert.deepEqual(t.clear('hero'), { attacker: 'hero', target: 'ogre' });
  assert.equal(t.currentTarget('hero'), null); assert.equal(t.currentTarget('mage'), 'ogre');
  assert.equal(t.canSee('hero', 'ogre'), true); assert.deepEqual(t.targetedBy('ogre'), ['mage']);
});

test('targeting refusals leave existing intent, sight and events untouched', () => {
  const { targeting: t, events } = world(); t.declareSight('hero', 'foe'); t.acquire('hero', 'foe');
  const before = t.sightLines(); const notices = [];
  for (const topic of ['sight.declared', 'sight.revoked', 'target.acquired', 'target.cleared']) {
    events.subscribe(topic, p => notices.push(p));
  }
  assert.throws(() => t.acquire('hero', 'unseen'), /declared sight/);
  // Even an asserted self sight line cannot authorize a self-target.
  assert.throws(() => t.acquire('hero', 'hero'), /yourself/);
  assert.throws(() => t.declareSight('hero', 'foe'), /already declared/);
  assert.throws(() => t.revokeSight('hero', 'missing'), /not declared/);
  assert.throws(() => t.clear('missing'), /No current target/);
  assert.deepEqual(t.sightLines(), before); assert.equal(t.currentTarget('hero'), 'foe');
  assert.deepEqual(t.targetedBy('foe'), ['hero']); assert.deepEqual(notices, []);
  t.declareSight('hero', 'hero'); assert.throws(() => t.acquire('hero', 'hero'), /yourself/);
});

test('targeting sight is directed, never a reciprocal permission', () => {
  const { targeting: t } = world(); t.declareSight('x', 'y'); t.acquire('x', 'y');
  assert.equal(t.canSee('x', 'y'), true); assert.equal(t.canSee('y', 'x'), false);
  assert.throws(() => t.acquire('y', 'x'), /declared sight/);
  assert.equal(t.currentTarget('y'), null); t.declareSight('y', 'x'); t.acquire('y', 'x');
  assert.equal(t.currentTarget('y'), 'x');
});

test('targeting revoked sight legally leaves standing intent until explicit resolution', () => {
  const { targeting: t, events } = world(); t.declareSight('x', 'y'); t.acquire('x', 'y');
  const seen = []; events.subscribe('target.cleared', p => seen.push(p));
  t.revokeSight('x', 'y'); assert.equal(t.canSee('x', 'y'), false);
  assert.deepEqual(t.sightLines(), []); assert.equal(t.currentTarget('x'), 'y');
  assert.deepEqual(t.targetedBy('y'), ['x']); assert.deepEqual(seen, []);
  assert.throws(() => t.acquire('x', 'y'), /declared sight/);
  t.clear('x'); assert.equal(seen.length, 1);
});

test('targeting re-acquisition requires sight and emits one honest acquisition receipt', () => {
  const { targeting: t } = world(); t.declareSight('a', 'b'); t.acquire('a', 'b');
  assert.deepEqual(t.acquire('a', 'b'), { attacker: 'a', target: 'b', previousTarget: 'b' });
  assert.deepEqual(t.targetedBy('b'), ['a']);
});

test('targeting reads are pure, detached, frozen and do not publish', () => {
  const { targeting: t, events } = world(); t.declareSight('a', 'b'); t.acquire('a', 'b');
  const rows = t.sightLines(); const attackers = t.targetedBy('b'); const seen = [];
  for (const topic of ['sight.declared', 'sight.revoked', 'target.acquired', 'target.cleared']) events.subscribe(topic, p => seen.push(p));
  for (let i = 0; i < 3; i++) {
    assert.equal(t.currentTarget('a'), 'b'); assert.equal(t.currentTarget('absent'), null);
    assert.equal(t.canSee('a', 'b'), true); assert.equal(t.canSee('absent', 'b'), false);
    assert.deepEqual(t.targetedBy('absent'), []); frozen(t.targetedBy('absent'));
    assert.deepEqual(t.sightLines(), rows); assert.deepEqual(t.targetedBy('b'), attackers);
    frozen(t.sightLines()); frozen(t.targetedBy('b'));
  }
  frozen(rows); frozen(attackers);
  assert.throws(() => rows.push({ observer: 'bad', target: 'b' }), TypeError);
  assert.throws(() => { rows[0].target = 'bad'; }, TypeError);
  assert.throws(() => attackers.push('bad'), TypeError);
  t.revokeSight('a', 'b'); t.clear('a');
  assert.deepEqual(rows, [{ observer: 'a', target: 'b' }]); assert.deepEqual(attackers, ['a']);
  assert.equal(seen.length, 2); // Only the two explicit verbs after all pure reads.
});

test('targeting events are ordered frozen receipts published synchronously after commit', () => {
  const { targeting: t, events } = world(); const seen = []; const states = [];
  for (const topic of ['sight.declared', 'sight.revoked', 'target.acquired', 'target.cleared']) {
    events.subscribe(topic, payload => {
      // Store probes, then assert OUTSIDE EventBus, which intentionally isolates errors.
      seen.push([topic, payload]); states.push([t.currentTarget('a'), t.canSee('a', 'b')]);
    });
  }
  const receipts = [t.declareSight('a', 'b'), t.acquire('a', 'b'), t.declareSight('a', 'c'),
    t.acquire('a', 'c'), t.revokeSight('a', 'b'), t.clear('a')];
  assert.deepEqual(seen, [
    ['sight.declared', { observer: 'a', target: 'b' }],
    ['target.acquired', { attacker: 'a', target: 'b', previousTarget: null }],
    ['sight.declared', { observer: 'a', target: 'c' }],
    ['target.acquired', { attacker: 'a', target: 'c', previousTarget: 'b' }],
    ['sight.revoked', { observer: 'a', target: 'b' }],
    ['target.cleared', { attacker: 'a', target: 'c' }]
  ]);
  assert.deepEqual(states, [[null, true], ['b', true], ['b', true], ['c', true], ['c', false], [null, false]]);
  for (let i = 0; i < receipts.length; i++) { assert.equal(seen[i][1], receipts[i]); frozen(receipts[i]); }
});

test('targeting throwing observers cannot undo commits and all reentrant verbs refuse', () => {
  const { targeting: t, events } = world(); const refusals = []; const seen = [];
  for (const topic of ['sight.declared', 'target.acquired', 'sight.revoked', 'target.cleared']) {
    events.subscribe(topic, () => { throw new Error('observer failed'); });
    events.subscribe(topic, () => {
      for (const verb of [() => t.declareSight('nested', 'other'), () => t.revokeSight('a', 'b'),
        () => t.acquire('a', 'b'), () => t.clear('a')]) {
        try { verb(); } catch (error) { refusals.push(error.message); }
      }
      seen.push([t.currentTarget('a'), t.canSee('a', 'b')]);
    });
  }
  t.declareSight('a', 'b'); t.acquire('a', 'b'); t.revokeSight('a', 'b'); t.clear('a');
  assert.deepEqual(seen, [[null, true], ['b', true], ['b', false], [null, false]]);
  assert.equal(refusals.length, 16); assert.ok(refusals.every(message => /already in progress/.test(message)));
  assert.deepEqual(t.sightLines(), []); assert.equal(t.currentTarget('nested'), null);
  // The guard is released after publication, even after observer errors.
  t.declareSight('c', 'd'); t.acquire('c', 'd'); assert.equal(t.currentTarget('c'), 'd');
});

test('targeting validates services and every key boundary without coercion', () => {
  assert.throws(() => new TargetingSystem(), /events/);
  assert.throws(() => new TargetingSystem({ events: {} }), /events/);
  const { targeting: t } = world();
  for (const bad of ['', null, undefined, 0, {}, []]) {
    for (const verb of [() => t.declareSight(bad, 'b'), () => t.declareSight('a', bad),
      () => t.revokeSight(bad, 'b'), () => t.revokeSight('a', bad),
      () => t.acquire(bad, 'b'), () => t.acquire('a', bad), () => t.clear(bad),
      () => t.currentTarget(bad), () => t.targetedBy(bad), () => t.canSee(bad, 'b'), () => t.canSee('a', bad)]) assert.throws(verb, /Key/);
  }
  assert.deepEqual(t.sightLines(), []); assert.deepEqual(t.targetedBy('b'), []);
  // Exact strings, including prototype-looking keys, have no special treatment.
  t.declareSight('__proto__', 'constructor'); t.acquire('__proto__', 'constructor');
  assert.equal(t.currentTarget('__proto__'), 'constructor');
});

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
import { AchievementSystem, registerAchievement } from '../src/systems/achievements.js';
import { SaveGame, DEFAULT_MANIFEST, createDefaultManifest } from '../src/systems/savegame.js';


/** Build all twenty stateful systems and a second actor with the SAME authored data. */
function savedWorld(populate = true) {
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
  return { ...systems, enemy, events, clock, registry, coordinator, authored, services };
}


/** Real graph replacement, not serializing targeting or using eighteen inert stubs. */
test('targeting volatility survives real save restore while all eighteen authorities restore intact', () => {
  const a = savedWorld(); const b = savedWorld(false);
  const oldTargeting = new TargetingSystem({ events: a.events });
  oldTargeting.declareSight('hero', 'foe'); oldTargeting.acquire('hero', 'foe');
  oldTargeting.declareSight('foe', 'hero'); oldTargeting.acquire('foe', 'hero');
  const saved = a.coordinator.save();
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.equal(DEFAULT_MANIFEST.entries.some(entry => /target|sight/.test(entry.key)), false);
  assert.equal(Object.hasOwn(saved, 'targeting'), false); assert.equal(Object.hasOwn(saved, 'sight'), false);
  const restored = b.coordinator.restore(JSON.parse(JSON.stringify(saved)), b.services);
  // Summons precedent: load wiring discards volatile authorities and creates fresh
  // ones. Restore cannot secretly clear an unrelated old object it does not own.
  const targeting = new TargetingSystem({ events: b.events });
  const loaded = { ...restored, targeting };
  for (const { key } of DEFAULT_MANIFEST.entries) {
    assert.notEqual(loaded[key], a[key], key); assert.notEqual(loaded[key], b[key], key);
    assert.deepEqual(loaded[key].snapshot(), saved[key], key);
  }
  assert.equal(loaded.targeting.currentTarget('hero'), null);
  assert.equal(loaded.targeting.currentTarget('foe'), null);
  assert.equal(loaded.targeting.canSee('hero', 'foe'), false);
  assert.equal(loaded.targeting.canSee('foe', 'hero'), false);
  assert.deepEqual(loaded.targeting.targetedBy('hero'), []);
  assert.deepEqual(loaded.targeting.targetedBy('foe'), []);
  assert.deepEqual(loaded.targeting.sightLines(), []);
  assert.throws(() => loaded.targeting.acquire('hero', 'foe'), /declared sight/);
  assert.equal(typeof loaded.targeting.snapshot, 'undefined');
  assert.equal(typeof TargetingSystem.restore, 'undefined');
  // The discarded graph remains independent; it was not silently mutated on load.
  assert.equal(oldTargeting.currentTarget('hero'), 'foe');
  assert.equal(oldTargeting.canSee('hero', 'foe'), true);
  loaded.targeting.declareSight('hero', 'foe'); loaded.targeting.acquire('hero', 'foe');
  assert.deepEqual(loaded.targeting.targetedBy('foe'), ['hero']);
});
