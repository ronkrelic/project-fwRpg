/**
 * Mail is authored item data carried by banking, not another gameplay system.
 * A mailbox and a post office are ordinary independently owned ledgers. There
 * is no mail authority, timer, snapshot, manifest entry, or implicit delivery.
 * The small examples below use actual public verbs and explicit serials only.
 * @module tests/mail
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


/** Build the same real default save graph as banking-save, without its scenario.
 * This fixture is intentionally local: importing another test would execute it.
 * The mailbox proof below adds only one adapter, not a second guild-bank suite.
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
  return { ...systems, enemy, events, clock, registry, authored, services };
}

/** Wire named owners; names here are game data, not a banking owner catalog.
 * @param {number|null} capacity Mailbox slot limit for rejection proofs.
 * @returns {object} Independent ledgers sharing definitions and notifications.
 */
function mailWorld(capacity = null) {
  const registry = new DefinitionRegistry(); const events = new EventBus();
  const clock = new ManualClock(1000); const bank = new BankingSystem({ events });
  registerItem(registry, { key: 'letter', name: 'Letter', stackable: false });
  registerItem(registry, { key: 'tea', name: 'Tea', stackable: true, maxStack: 10 });
  // Each owner mints its own serials. Transfers must never rename the issuer.
  const make = (prefix, limit = null) => new InventoryLedger({ registry, events,
    ids: new SerialIdGenerator(prefix), capacity: limit });
  return { registry, events, clock, bank, sender: make('sender'),
    mailbox: make('mailbox', capacity), postOffice: make('post-office') };
}

/** Mint only on the sender: the payload is ordinary isolated JSON data.
 * @param {object} w Example world. @returns {object} Frozen unique instance.
 */
function letter(w) {
  return w.sender.create('letter', { from: 'sender', body: 'Enjoy the tea.', arrivesAt: 1100 });
}

/** One authored package proposal, never a loop of independently committed gifts.
 * @param {string} serial Exact letter identity. @returns {object} Transfer request.
 */
function packageFor(serial) {
  return { instances: [serial], stacks: [{ item: 'tea', count: 2 }],
    currencies: [{ name: 'gold', amount: 3 }] };
}

test('mail: mint reads isolated JSON data through the public instance view', () => {
  const w = mailWorld();
  const data = { from: 'sender', body: 'Hello', arrivesAt: 1100, seal: { color: 'blue' } };
  // The actual mint verb is create, not createInstance. Extra game fields work.
  const sent = w.sender.create('letter', data); data.seal.color = 'red';
  assert.deepEqual(w.sender.getInstance(sent.serial).data,
    { from: 'sender', body: 'Hello', arrivesAt: 1100, seal: { color: 'blue' } });
  assert.equal(sent.serial, 'sender:1');
  assert.deepEqual(w.sender.list().instances, [sent]);
});

test('mail: instant delivery preserves the original foreign issuer serial', () => {
  const w = mailWorld(); const sent = letter(w); const seen = [];
  w.events.subscribe('bank.transferred', payload => seen.push(payload));
  const before = [w.sender.snapshot(), w.mailbox.snapshot()];
  const request = { instances: [sent.serial] };
  const preview = w.bank.preview(w.sender, w.mailbox, request);
  assert.deepEqual([w.sender.snapshot(), w.mailbox.snapshot()], before);
  assert.deepEqual(seen, []);
  const receipt = w.bank.transfer(w.sender, w.mailbox, request);
  assert.deepEqual(receipt, preview); assert.deepEqual(seen, [receipt]);
  assert.equal(w.sender.getInstance(sent.serial), undefined);
  assert.deepEqual(w.mailbox.getInstance('sender:1'), sent);
  assert.equal(w.clock.now(), 1000); // Delivery does not wait for arrivesAt.
  assert.deepEqual(w.mailbox.snapshot().identity, { prefix: 'mailbox', nextSerial: 1 });
});

test('mail: letter gift and coins commit in one atomic package transfer', () => {
  const w = mailWorld(); const sent = letter(w);
  w.sender.add('tea', 2); w.sender.setCurrency('gold', 3);
  const observed = [];
  // A completion listener sees every part already installed on both owners.
  w.events.subscribe('bank.transferred', () => observed.push({
    from: [w.sender.count('letter'), w.sender.count('tea'), w.sender.currency('gold')],
    to: [w.mailbox.getInstance(sent.serial), w.mailbox.count('tea'), w.mailbox.currency('gold')]
  }));
  w.bank.transfer(w.sender, w.mailbox, packageFor(sent.serial));
  assert.deepEqual(observed, [{ from: [0, 0, 0], to: [sent, 2, 3] }]);
});

test('mail: a full mailbox rejects the whole package without events or loss', () => {
  const w = mailWorld(1); const sent = letter(w);
  w.sender.add('tea', 2); w.sender.setCurrency('gold', 3);
  const before = [w.sender.snapshot(), w.mailbox.snapshot()]; const seen = [];
  for (const topic of ['item.added', 'item.removed', 'currency.changed', 'bank.transferred']) {
    w.events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  assert.throws(() => w.bank.transfer(w.sender, w.mailbox, packageFor(sent.serial)), /capacity/);
  assert.deepEqual([w.sender.snapshot(), w.mailbox.snapshot()], before);
  assert.deepEqual(seen, []);
});

test('mail: delay is readable data plus a queryable injected manual clock', () => {
  const w = mailWorld(); const sent = letter(w);
  w.bank.transfer(w.sender, w.mailbox, { instances: [sent.serial] });
  const before = w.mailbox.snapshot();
  // This comparison is GAME presentation policy, not framework scheduling.
  assert.equal(w.clock.now() >= w.mailbox.getInstance(sent.serial).data.arrivesAt, false);
  w.clock.advance(99);
  assert.equal(w.clock.now() >= w.mailbox.getInstance(sent.serial).data.arrivesAt, false);
  w.clock.advance(1);
  assert.equal(w.clock.now() >= w.mailbox.getInstance(sent.serial).data.arrivesAt, true);
  assert.deepEqual(w.mailbox.snapshot(), before); // Nothing self-ticks or moves.
});

test('mail: traveling letter uses two explicit transfers with no machinery', () => {
  const w = mailWorld(); const sent = letter(w);
  w.bank.transfer(w.sender, w.postOffice, { instances: [sent.serial] });
  assert.deepEqual(w.postOffice.getInstance(sent.serial), sent);
  assert.equal(w.mailbox.getInstance(sent.serial), undefined);
  w.clock.advance(200); // Time alone never forwards a letter.
  assert.deepEqual(w.postOffice.getInstance(sent.serial), sent);
  w.bank.transfer(w.postOffice, w.mailbox, { instances: [sent.serial] });
  assert.equal(w.postOffice.getInstance(sent.serial), undefined);
  assert.deepEqual(w.mailbox.getInstance(sent.serial), sent);
});

test('mail: return to sender is an ordinary reverse transfer', () => {
  const w = mailWorld(); const sent = letter(w);
  w.bank.transfer(w.sender, w.mailbox, { instances: [sent.serial] });
  w.bank.transfer(w.mailbox, w.sender, { instances: [sent.serial] });
  assert.equal(w.mailbox.getInstance(sent.serial), undefined);
  assert.deepEqual(w.sender.getInstance(sent.serial), sent);
  assert.equal(letter(w).serial, 'sender:2'); // Issuer high-water mark survives.
});

test('mail: mark delivered letter read through the ledger data authority', () => {
  const w = mailWorld(); const sent = letter(w);
  w.bank.transfer(w.sender, w.mailbox, { instances: [sent.serial] });
  const unread = w.mailbox.getInstance(sent.serial);
  assert.ok(Object.isFrozen(unread.data));
  assert.throws(() => { unread.data.read = true; }, TypeError);
  // The game explicitly spreads old fields: updateInstanceData REPLACES, never
  // silently merges. This is authored read-state, not a mail-owned read flag.
  const read = w.mailbox.updateInstanceData(sent.serial, { ...unread.data, read: true });
  assert.equal(read.key, sent.key); assert.equal(read.serial, sent.serial);
  assert.deepEqual(read.data, { ...sent.data, read: true });
  assert.deepEqual(w.mailbox.getInstance(sent.serial), read);
  assert.deepEqual(w.mailbox.list().instances, [read]);
  assert.equal(unread.data.read, undefined); // Old read views stay immutable.
});

test('mail: custom mailbox adapter persists independently after the default manifest', () => {
  const w = saveWorld();
  registerItem(w.registry, { key: 'letter', name: 'Letter', stackable: false });
  const mailbox = new InventoryLedger({ registry: w.registry, events: w.events,
    ids: new SerialIdGenerator('mailbox') });
  const sent = w.items.create('letter', { from: 'hero', body: 'Keep this', arrivesAt: 1100 });
  new BankingSystem({ events: w.events }).transfer(w.items, mailbox, { instances: [sent.serial] });
  // saveWorld called createDefaultManifest. Append a game-owned ledger adapter;
  // there is no default mail entry and no mail-owned snapshot or service.
  // Owner-authorized data edit preserves identity before independent persistence.
  const read = mailbox.updateInstanceData(sent.serial, { ...sent.data, read: true });
  const manifest = w.authored;
  manifest.entries.push({ key: 'mailbox', snapshot: () => mailbox.snapshot(),
    restore: (state, context) => InventoryLedger.restore(state, {
      registry: w.registry, events: context.events }) });
  manifest.saveOrder.push('mailbox'); manifest.restoreOrder.push('mailbox');
  assert.equal(DEFAULT_MANIFEST.entries.some(entry => /mail/i.test(entry.key)), false);
  const coordinator = new SaveGame({ manifest, events: w.events });
  const saved = JSON.parse(JSON.stringify(coordinator.save()));
  assert.equal(saved.mailbox.instances[0].foreign, true);
  assert.equal(saved.mailbox.instances[0].serial, sent.serial);
  const restored = coordinator.restore(saved, w.services);
  assert.notEqual(restored.mailbox, mailbox); assert.notEqual(restored.items, w.items);
  assert.deepEqual(restored.mailbox.snapshot(), mailbox.snapshot());
  assert.deepEqual(restored.mailbox.getInstance(sent.serial), read);
  assert.equal(restored.mailbox.getInstance(sent.serial).data.read, true);
  assert.equal(restored.items.getInstance(sent.serial), undefined);
  assert.deepEqual(restored.mailbox.snapshot().identity, { prefix: 'mailbox', nextSerial: 1 });
  assert.equal(restored.mailbox.create('letter', { from: 'receiver', body: 'Reply' }).serial, 'mailbox:1');
  assert.deepEqual(mailbox.getInstance(sent.serial), read); // Old graph untouched.
});
