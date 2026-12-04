/**
 * Summons contracts use real peer authorities and only deterministic manual time.
 * Each named case must appear in node:test output: importability alone is not proof.
 * The whole-save fixture below mirrors the existing savegame fixture so all eighteen
 * built-ins (and its extra enemy) are exercised without modifying another system.
 * @module tests/summons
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

import { SummonSystem, registerSummon } from '../src/systems/summons.js';

/** Fresh registries and authorities per test; authored definitions may be shared by births. */
function summonWorld(options = {}) {
  const registry = new DefinitionRegistry(); const packages = new DefinitionRegistry();
  const events = new EventBus(); const clock = new ManualClock(100);
  registerStat(registry, { key: 'power', name: 'Power', base: 1 });
  registerStat(registry, { key: 'maximum', name: 'Maximum', base: 10 });
  registerPool(registry, { key: 'hp', name: 'Health', stat: 'maximum' });
  registerCondition(registry, { key: 'poison', name: 'Poison', duration: { rounds: 2 },
    effects: { statModifiers: [{ stat: 'power', value: -1 }], poolPerTick: [{ pool: 'hp', amount: -2 }] } });
  registerEffect(registry, { key: 'boon', name: 'Boon', stacking: 'refresh', effects: [{ key: 'power', type: 'flat', value: 2 }] });
  registerAbility(registry, { key: 'howl', name: 'Howl', cooldown: 0,
    applications: [{ effect: 'boon', to: 'self' }], costs: [{ pool: 'hp', amount: 3 }] });
  const services = { registry: packages, stats: registry, pools: registry, conditions: registry,
    abilities: registry, effects: registry, events, clock, ...options };
  const system = new SummonSystem(services);
  const add = (key = 'wolf', extra = {}) => registerSummon(packages, { key,
    block: { stats: { power: 5 }, pools: { hp: 12 }, abilities: ['howl'] }, ...extra });
  return { registry, packages, events, clock, services, system, add };
}
/** Observe lifecycle only, so peer notifications cannot conceal duplicate removals. */
function notices(w) {
  const seen = [];
  for (const topic of ['summon.called', 'summon.removed', 'summon.expired']) w.events.subscribe(topic, p => seen.push([topic, p]));
  return seen;
}

test('summons lifecycle, unique copies and two interleaved summoners', () => {
  const w = summonWorld(); w.add(); const seen = notices(w);
  const a = w.system.call('hero', 'wolf', 'spell'); const b = w.system.call('other', 'wolf');
  const c = w.system.call('hero', 'wolf');
  assert.notEqual(a.id, b.id); assert.notEqual(a.id, c.id);
  assert.deepEqual(w.system.roster('hero').map(e => e.id), [a.id, c.id]);
  assert.equal(w.system.count('other'), 1); assert.equal(w.system.count('hero', 'wolf'), 2);
  assert.equal(w.system.detail(a.id).reason, 'spell');
  assert.equal(w.system.remove(a.id, 'dismissed').reason, 'dismissed');
  assert.equal(w.system.detail(a.id), null); assert.equal(w.system.remove(a.id), null);
  assert.equal(w.system.count('other'), 1); assert.equal(w.system.count('hero'), 1);
  assert.equal(seen.filter(([t]) => t === 'summon.removed').length, 1);
});

test('summons copies default has no implicit per-key or global cap', () => {
  const w = summonWorld(); w.add(); const ids = new Set();
  for (let i = 0; i < 40; i++) ids.add(w.system.call('hero', 'wolf').id);
  assert.equal(ids.size, 40); assert.equal(w.system.count('hero'), 40);
});

test('summons copies cap refuses clearly without refreshing or allocating', () => {
  const w = summonWorld(); w.add('wolf', { duration: { rounds: 3 }, recall: { policy: 'copies', maxActive: 2 } });
  const a = w.system.call('hero', 'wolf'); w.system.advanceRounds(1); const b = w.system.call('hero', 'wolf');
  const before = w.system.roster('hero'); const seen = notices(w);
  assert.throws(() => w.system.call('hero', 'wolf'), /copies cap/);
  assert.deepEqual(w.system.roster('hero'), before); assert.deepEqual(seen, []);
  w.system.remove(a.id); const c = w.system.call('hero', 'wolf');
  assert.equal(Number(c.id.split(':').at(-1)), Number(b.id.split(':').at(-1)) + 1);
});

test('summons refresh resets rounds but preserves identity and all peer state', () => {
  const w = summonWorld(); w.add('wolf', { recall: 'refresh', duration: { rounds: 3 } });
  const a = w.system.call('hero', 'wolf'); const h = w.system.handle(a.id);
  h.pools.damage(a.id, 'hp', 4, 'hit'); h.conditions.apply('poison');
  w.system.advanceRounds(2); assert.deepEqual(w.system.detail(a.id).remaining, { rounds: 1 });
  const b = w.system.call('hero', 'wolf', 'again');
  assert.equal(a.id, b.id); assert.equal(b.refreshed, true); assert.equal(w.system.handle(a.id), h);
  assert.deepEqual(b.remaining, { rounds: 3 }); assert.equal(h.pools.read(a.id, 'hp').current, 8);
  assert.equal(h.conditions.has('poison'), true); assert.equal(w.system.count('hero'), 1);
});

test('summons refresh resets clock from now rather than extending deadline', () => {
  const w = summonWorld(); w.add('wolf', { recall: { policy: 'refresh' }, duration: { ms: 10 } });
  const a = w.system.call('hero', 'wolf'); w.clock.advance(9);
  assert.deepEqual(w.system.detail(a.id).remaining, { ms: 1 });
  const b = w.system.call('hero', 'wolf'); assert.equal(b.id, a.id);
  w.clock.advance(9); assert.deepEqual(w.system.detail(a.id).remaining, { ms: 1 });
  w.clock.advance(1); assert.equal(w.system.detail(a.id), null);
});

test('summons reject errors without mutation, events or serial consumption', () => {
  const w = summonWorld(); w.add('wolf', { recall: 'reject' });
  const a = w.system.call('hero', 'wolf'); const before = w.system.roster('hero'); const seen = notices(w);
  assert.throws(() => w.system.call('hero', 'wolf'), /recall rejected/);
  assert.deepEqual(w.system.roster('hero'), before); assert.deepEqual(seen, []);
  const b = w.system.call('other', 'wolf'); assert.equal(b.id, 'summon:2');
  assert.equal(a.refreshed, false);
});

test('summons global wall gates births only and keeps summoners independent', () => {
  const w = summonWorld({ maxActiveTotal: 1 });
  w.add('wolf', { recall: 'refresh' }); w.add('bat'); w.add('stone', { recall: 'reject' });
  const a = w.system.call('hero', 'wolf');
  assert.equal(w.system.call('hero', 'wolf').id, a.id);
  assert.throws(() => w.system.call('hero', 'bat'), /global cap/);
  w.system.call('other', 'stone');
  assert.throws(() => w.system.call('other', 'stone'), /recall rejected/);
  assert.equal(w.system.count('hero'), 1); assert.equal(w.system.count('other'), 1);
});

test('summons global cap precedes copies cap and zero global cap forbids every birth', () => {
  const w = summonWorld({ maxActiveTotal: 1 }); w.add('wolf', { recall: { policy: 'copies', maxActive: 1 } });
  w.system.call('hero', 'wolf'); assert.throws(() => w.system.call('hero', 'wolf'), /global cap/);
  const z = summonWorld({ maxActiveTotal: 0 }); z.add('wolf', { recall: 'refresh' });
  assert.throws(() => z.system.call('hero', 'wolf'), /global cap/); assert.equal(z.system.count('hero'), 0);
});

test('summons round and clock domains never advance each other', () => {
  const w = summonWorld(); w.add('wolf', { duration: { rounds: 2 } }); w.add('bat', { duration: { ms: 10 } });
  const a = w.system.call('hero', 'wolf'); const b = w.system.call('hero', 'bat');
  w.clock.advance(9); w.system.settle();
  assert.deepEqual(w.system.detail(a.id).remaining, { rounds: 2 });
  assert.deepEqual(w.system.detail(b.id).remaining, { ms: 1 });
  w.system.advanceRounds(1); assert.deepEqual(w.system.detail(a.id).remaining, { rounds: 1 });
  assert.deepEqual(w.system.detail(b.id).remaining, { ms: 1 });
  w.system.advanceRounds(1); assert.equal(w.system.detail(a.id), null);
  w.clock.advance(1); assert.equal(w.system.detail(b.id), null);
  assert.equal(w.system.settle()[0].id, b.id); assert.deepEqual(w.system.settle(), []);
});

test('summons elapsed clock reads are pure and lazy until explicit settle', () => {
  const w = summonWorld(); w.add('wolf', { duration: { ms: 1 } }); const a = w.system.call('hero', 'wolf');
  const h = w.system.handle(a.id); const seen = notices(w); w.clock.advance(1);
  // Sample all peers at the same epoch: elapsed snapshot fields are derived
  // from the clock, so changing time is not evidence of a write by a read.
  const before = [h.stats.snapshot(), h.pools.snapshot(), h.conditions.snapshot()];
  for (let i = 0; i < 3; i++) {
    assert.equal(w.system.detail(a.id), null); assert.equal(w.system.handle(a.id), null);
    assert.deepEqual(w.system.roster('hero'), []); assert.equal(w.system.count('hero'), 0);
  }
  assert.deepEqual(seen, []);
  // At this fixed epoch every peer must remain unchanged, even when hidden.
  assert.deepEqual(h.stats.snapshot(), before[0]); assert.deepEqual(h.pools.snapshot(), before[1]);
  assert.deepEqual(h.conditions.snapshot(), before[2]);
  const expired = w.system.settle(); assert.equal(expired.length, 1); assert.equal(seen.length, 1);
  assert.equal(expired[0].reason, 'expired');
});

test('summons indefinite animals persist until explicit dismissal or declared death', () => {
  const w = summonWorld(); w.add(); const a = w.system.call('hero', 'wolf'); const b = w.system.call('hero', 'wolf');
  const seen = notices(w); w.clock.advance(100000); w.system.advanceRounds(10000); w.system.settle();
  assert.equal(w.system.detail(a.id).remaining, null); const h = w.system.handle(a.id);
  h.pools.damage(a.id, 'hp', 100, 'fight'); assert.equal(h.pools.read(a.id, 'hp').current, 0);
  assert.equal(w.system.count('hero'), 2); w.system.remove(a.id, 'death'); w.system.remove(b.id, 'dismissed');
  assert.deepEqual(seen.map(([t, p]) => [t, p.reason]), [['summon.removed', 'death'], ['summon.removed', 'dismissed']]);
});

test('summons one removal door publishes frozen exact reasons for every exit', () => {
  const w = summonWorld(); w.add('round', { duration: { rounds: 1 } }); w.add('clock', { duration: { ms: 1 } });
  const seen = notices(w); const a = w.system.call('hero', 'round'); const b = w.system.call('hero', 'clock');
  w.system.advanceRounds(1); w.clock.advance(1); w.system.settle();
  assert.deepEqual(seen.map(([t]) => t), ['summon.called', 'summon.called', 'summon.expired', 'summon.expired']);
  assert.deepEqual(seen.slice(2).map(([, p]) => p.id), [a.id, b.id]);
  for (const [, p] of seen) { assert.ok(Object.isFrozen(p)); assert.ok(Object.isFrozen(p.remaining)); }
  assert.deepEqual(w.system.advanceRounds(1), []); assert.deepEqual(w.system.settle(), []);
});

test('summons two wolves have separate stats pools conditions and explicit condition ticks', () => {
  const w = summonWorld(); w.add(); const a = w.system.call('hero', 'wolf'); const b = w.system.call('hero', 'wolf');
  const x = w.system.handle(a.id); const y = w.system.handle(b.id);
  for (const key of ['stats', 'pools', 'conditions', 'abilities']) assert.notEqual(x[key], y[key]);
  x.conditions.apply('poison'); assert.equal(x.stats.get('power'), 4); assert.equal(y.stats.get('power'), 5);
  assert.equal(y.conditions.has('poison'), false); w.system.advanceRounds(1);
  assert.equal(x.pools.read(a.id, 'hp').current, 12);
  x.conditions.advanceRounds(1); assert.equal(x.pools.read(a.id, 'hp').current, 10);
  assert.equal(y.pools.read(b.id, 'hp').current, 12);
  x.conditions.advanceRounds(1); assert.equal(x.conditions.has('poison'), false);
  assert.equal(x.stats.get('power'), 5); assert.equal(x.pools.read(a.id, 'hp').current, 8);
});

test('summons ability casts resolve global registry and pay only own pools', () => {
  const w = summonWorld(); w.add(); const a = w.system.call('hero', 'wolf'); const b = w.system.call('hero', 'wolf');
  const x = w.system.handle(a.id); const y = w.system.handle(b.id);
  x.abilities.activate('howl'); assert.equal(x.pools.read(a.id, 'hp').current, 9);
  assert.equal(y.pools.read(b.id, 'hp').current, 12); assert.equal(x.stats.get('power'), 7);
  registerAbility(w.registry, { key: 'forbidden', name: 'Forbidden', cooldown: 0, applications: [{ effect: 'boon', to: 'self' }] });
  assert.throws(() => x.abilities.activate('forbidden'), /not in summon package/);
  assert.equal(x.pools.read(a.id, 'hp').current, 9);
});

test('summons reads and handles are frozen without freezing runtime authorities', () => {
  const w = summonWorld(); w.add('wolf', { duration: { rounds: 3 } }); const a = w.system.call('hero', 'wolf');
  const seen = notices(w); const h = w.system.handle(a.id); const before = h.stats.snapshot();
  assert.ok(Object.isFrozen(a)); assert.ok(Object.isFrozen(w.system.roster('hero')));
  assert.ok(Object.isFrozen(w.system.detail(a.id).remaining)); assert.ok(Object.isFrozen(h));
  assert.throws(() => { w.system.roster('hero')[0].remaining.rounds = 99; }, TypeError);
  assert.equal(w.system.count('hero'), 1); assert.deepEqual(seen, []); assert.deepEqual(h.stats.snapshot(), before);
  h.stats.setBase('power', 8); assert.equal(h.stats.get('power'), 8);
});

test('summons expired entries free capacity and successful recall creates a fresh animal', () => {
  const w = summonWorld({ maxActiveTotal: 1 }); w.add('wolf', { recall: 'refresh', duration: { ms: 2 } });
  const a = w.system.call('hero', 'wolf'); w.clock.advance(2); const seen = notices(w);
  const b = w.system.call('hero', 'wolf'); assert.notEqual(a.id, b.id); assert.equal(b.refreshed, false);
  assert.deepEqual(seen.map(([t]) => t), ['summon.expired', 'summon.called']);
  assert.equal(w.system.remove(a.id), null); assert.equal(w.system.count('hero'), 1);
});

test('summons invalid registration is atomic and nested author data stays isolated', () => {
  const w = summonWorld();
  for (const extra of [{ duration: {} }, { duration: { rounds: 1, ms: 1 } }, { duration: { rounds: 0 } },
    { duration: { ms: 0 } }, { recall: 'stack' }, { recall: { policy: 'refresh', maxActive: 1 } },
    { recall: { policy: 'copies', maxActive: 0 } }, { block: { learning: [] } },
    { block: { abilities: ['x', 'x'] } }, { block: { pools: { hp: -1 } } }]) {
    assert.throws(() => w.add('bad', extra)); assert.equal(w.packages.has('bad'), false);
  }
  const block = { stats: { power: 6 } }; const stored = w.add('wolf', { block }); block.stats.power = 100;
  assert.equal(stored.block.stats.power, 6); assert.ok(Object.isFrozen(stored.block.stats));
  assert.throws(() => w.add('wolf')); assert.equal(w.packages.get('wolf'), stored);
});

test('summons bad blocks and unknown abilities birth nothing and consume no ids or events', () => {
  const ids = new SerialIdGenerator('beast'); const w = summonWorld({ ids }); w.add();
  w.add('unknown', { block: { abilities: ['missing'] } });
  w.add('badstat', { block: { stats: { missing: 1 } } });
  w.add('conflict', { block: { stats: { maximum: 9 }, pools: { hp: 12 } } });
  const seen = notices(w); const token = ids.snapshot();
  for (const key of ['missing', 'unknown', 'badstat', 'conflict']) assert.throws(() => w.system.call('hero', key));
  assert.deepEqual(ids.snapshot(), token); assert.deepEqual(seen, []); assert.equal(w.system.count('hero'), 0);
  assert.equal(w.system.call('hero', 'wolf').id, 'beast:1');
});

test('summons failed call leaves expired entries unswept and generic registry data revalidated', () => {
  const w = summonWorld(); w.add('wolf', { duration: { ms: 1 } }); const a = w.system.call('hero', 'wolf');
  w.packages.register('bad', { key: 'bad', block: { abilities: ['missing'] } });
  w.packages.register('wrong', { key: 'different', block: {} });
  w.clock.advance(1); const seen = notices(w);
  assert.throws(() => w.system.call('hero', 'bad')); assert.throws(() => w.system.call('hero', 'wrong'));
  assert.deepEqual(seen, []); assert.equal(w.system.settle()[0].id, a.id);
});

test('summons invalid round counts clocks reasons and services cannot partially mutate', () => {
  const w = summonWorld(); w.add('wolf', { duration: { rounds: 2 } }); w.system.call('hero', 'wolf');
  const before = w.system.roster('hero');
  for (const n of [-1, 0.5, Infinity, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => w.system.advanceRounds(n));
  assert.throws(() => w.system.call('hero', 'wolf', {})); assert.throws(() => w.system.remove('summon:1', {}));
  assert.deepEqual(w.system.roster('hero'), before); assert.deepEqual(w.system.advanceRounds(0), []);
  assert.throws(() => new SummonSystem({ ...w.services, maxActiveTotal: -1 }));
  const broken = new SummonSystem({ ...w.services, clock: { now: () => Infinity } });
  assert.throws(() => broken.call('hero', 'wolf')); assert.throws(() => broken.roster('hero'));
});

test('summons publication sees committed roster and guards synchronous reentry', () => {
  const w = summonWorld(); w.add(); const checks = [];
  w.events.subscribe('summon.called', p => {
    checks.push(w.system.count(p.summonerKey));
    checks.push(assert.throws(() => w.system.call('hero', 'wolf')) === undefined);
  });
  w.system.call('hero', 'wolf'); assert.deepEqual(checks, [1, true]); assert.equal(w.system.count('hero'), 1);
});

test('summons recursion is ordinary ownership with no cascading dismissal', () => {
  const w = summonWorld(); w.add(); const parent = w.system.call('hero', 'wolf');
  const child = w.system.call(parent.id, 'wolf'); w.system.remove(parent.id, 'death');
  assert.equal(w.system.count(parent.id), 1); assert.equal(w.system.detail(child.id).summonerKey, parent.id);
});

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

test('summons no-persistence whole-save round trip preserves summoner conditions and clears the sky', () => {
  const a = world(); a.conditions.apply('ache', 'wound'); a.conditions.apply('oath', 'vow');
  const packages = new DefinitionRegistry(); registerSummon(packages, { key: 'wolf', block: {} });
  const make = w => new SummonSystem({ registry: packages, stats: w.registry, pools: w.registry,
    conditions: w.registry, abilities: w.registry, effects: w.registry, events: w.events, clock: w.clock });
  const old = make(a); old.call('hero', 'wolf'); assert.equal(old.count('hero'), 1);
  const saved = JSON.parse(JSON.stringify(a.coordinator.save()));
  assert.equal(DEFAULT_MANIFEST.entries.length, 25); assert.equal(Object.hasOwn(saved, 'summons'), false);
  assert.equal(typeof old.snapshot, 'undefined'); assert.equal(typeof SummonSystem.restore, 'undefined');
  const b = world(false); const restored = b.coordinator.restore(saved, b.services);
  // SaveGame constructs peers, never reaches into unsaved external services.
  // Game load swaps the old sky for a fresh empty one; it MUST NOT retain old.
  const sky = make(b); assert.equal(sky.count('hero'), 0); assert.equal(sky.detail('summon:1'), null);
  assert.equal(restored.conditions.has('ache'), true); assert.equal(restored.conditions.has('oath'), true);
  assert.deepEqual(restored.conditions.snapshot(), a.conditions.snapshot());
  assert.deepEqual(restored.stats.snapshot(), a.stats.snapshot());
  assert.deepEqual(restored.pools.snapshot(), a.pools.snapshot());
  restored.conditions.advanceRounds(1); assert.deepEqual(restored.conditions.remaining('ache'), { rounds: 2 });
  assert.equal(sky.call('hero', 'wolf').summonKey, 'wolf');
});
