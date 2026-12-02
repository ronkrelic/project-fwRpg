/**
 * Deterministic crafting contracts against the real inventory, level, stat and
 * talent authorities. Failure checks compare complete snapshots AND notifications:
 * a final count alone cannot reveal partial consumption or a leaked draft event.
 * Keep characters/registries independent so test order never supplies hidden state.
 * @module tests/crafting
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';
import { TalentSystem, registerTalent } from '../src/systems/talents.js';
import { CraftingSystem, registerRecipe } from '../src/systems/crafting.js';
import { DEFAULT_MANIFEST } from '../src/systems/savegame.js';

/** Fresh plain data on every call; mutation tests must not edit another fixture. */
function recipe(key = 'brew') {
  return { key, name: key, inputs: [{ item: 'herb', quantity: 2 }, { item: 'water', quantity: 1 }],
    output: { item: 'potion', quantity: 2 } };
}
/** Real authority graph; optional wiring is exercised separately below. */
function world(capacity = null) {
  const registry = new DefinitionRegistry(); const itemRegistry = new DefinitionRegistry();
  const events = new EventBus(); const seen = [];
  for (const key of ['herb', 'water', 'potion']) registerItem(itemRegistry, { key, name: key, stackable: true, maxStack: 10 });
  registerItem(itemRegistry, { key: 'sword', name: 'Sword', stackable: false });
  const items = new InventoryLedger({ registry: itemRegistry, events, ids: new SerialIdGenerator('items'), capacity });
  registerStat(registry, { key: 'power', name: 'Power', base: 2 });
  registerCurve(registry, { key: 'curve', name: 'Curve', thresholds: [0, 10], growth: [[], []] });
  registerTalent(registry, { key: 'smith', name: 'Smith', prerequisites: {}, effects: [] });
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('stats'), keys: ['power'] });
  const leveling = new LevelState({ registry, stats, events, curve: 'curve' });
  const talents = new TalentSystem({ registry, stats, leveling, events });
  registerRecipe(registry, recipe());
  const options = { registry, items, stats, leveling, talents, events };
  const crafting = new CraftingSystem(options);
  for (const topic of ['item.added', 'item.removed', 'currency.changed', 'ledger.restored', 'crafting.succeeded', 'stat.changed', 'talent.chosen', 'level.gained']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  return { ...options, crafting, seen, itemRegistry };
}
/** Include every mutable authority, not just inventory totals, in rejection checks. */
function state(w) {
  return { items: w.items.snapshot(), stats: w.stats.snapshot(), leveling: w.leveling.snapshot(), talents: w.talents.snapshot() };
}
/** A failure must preserve byte-equivalent plain state and emit nothing. */
function unchanged(w, operation, pattern = /./) {
  const before = state(w); const events = w.seen.length;
  assert.throws(operation, pattern);
  assert.deepEqual(state(w), before); assert.equal(w.seen.length, events);
}
/** Seed exactly one authored craft; callers can add a preexisting output stack. */
function stock(w) { w.items.add('herb', 2); w.items.add('water', 1); }

test('two characters complete interleaved lifecycles with frozen committed receipts', () => {
  const a = world(); const b = world(); stock(a); stock(b); a.items.add('potion', 3);
  const observed = [];
  a.events.subscribe('item.removed', () => observed.push(a.items.list()));
  const before = state(a); const eventCount = a.seen.length;
  assert.equal(a.crafting.canCraft('brew').available, true);
  assert.deepEqual(state(a), before); assert.equal(a.seen.length, eventCount);
  const receipt = a.crafting.craft('brew');
  assert.deepEqual(receipt, { key: 'brew', inputs: recipe().inputs, output: recipe().output });
  assert.ok(Object.isFrozen(receipt)); assert.ok(Object.isFrozen(receipt.inputs));
  assert.ok(Object.isFrozen(receipt.inputs[0])); assert.ok(Object.isFrozen(receipt.output));
  assert.equal(a.items.count('herb'), 0); assert.equal(a.items.count('water'), 0); assert.equal(a.items.count('potion'), 5);
  assert.ok(observed.every(value => value.stacks.length === 1 && value.stacks[0].count === 5));
  assert.equal(b.items.count('herb'), 2); assert.equal(b.items.count('potion'), 0);
  b.crafting.craft('brew'); stock(a); a.crafting.craft('brew');
  assert.equal(a.items.count('potion'), 7); assert.equal(b.items.count('potion'), 2);
  const topics = a.seen.slice(eventCount).map(value => value.topic);
  assert.equal(topics.filter(value => value === 'crafting.succeeded').length, 2);
  assert.equal(topics.filter(value => value === 'item.removed').length, 4);
  assert.equal(topics.filter(value => value === 'item.added').length, 4); // Two restocks, two outputs.
  assert.ok(!topics.includes('currency.changed')); assert.ok(!topics.includes('ledger.restored'));
  assert.ok(!topics.includes('stat.changed')); assert.deepEqual(a.items.snapshot().counters, {});
});

test('every prerequisite and missing ingredient has its own reason from live authorities', () => {
  const w = world(); const data = recipe('gated');
  data.prerequisites = { minLevel: 2, statAtLeast: { stat: 'power', value: 3 }, talents: ['smith'] };
  registerRecipe(w.registry, data);
  const status = w.crafting.canCraft('gated');
  assert.deepEqual(status.unmet.map(value => value.type), ['minLevel', 'statAtLeast', 'talents', 'ingredient', 'ingredient']);
  assert.ok(status.unmet.every(value => value.reason.length)); assert.ok(Object.isFrozen(status.unmet[0]));
  unchanged(w, () => w.crafting.craft('gated'), /Requires level 2.*Requires power at least 3.*Requires talent smith/);
  w.leveling.grantXp(10); w.stats.setBase('power', 3); w.talents.syncFromLeveling(); w.talents.choose('smith'); stock(w);
  assert.equal(w.crafting.canCraft('gated').available, true); w.crafting.craft('gated');
});

test('missing the last ingredient never partially consumes the earlier ones; exact and one-short edges', () => {
  const w = world(); w.items.add('herb', 2);
  unchanged(w, () => w.crafting.craft('brew'), /water/);
  assert.equal(w.items.count('potion'), 0);
  w.items.add('water', 1); w.items.remove('herb', 1);
  assert.deepEqual(w.crafting.canCraft('brew').unmet.map(value => value.key), ['herb']);
  unchanged(w, () => w.crafting.craft('brew'), /herb/);
  w.items.add('herb', 1); w.crafting.craft('brew');
  assert.equal(w.items.count('herb'), 0); assert.equal(w.items.count('water'), 0); assert.equal(w.items.count('potion'), 2);
});

test('capacity uses final inventory after all inputs are consumed; failures and overflow are atomic', () => {
  const w = world(2); stock(w); w.crafting.craft('brew'); assert.equal(w.items.usedCapacity, 1);
  const huge = recipe('huge'); huge.output.quantity = 21; registerRecipe(w.registry, huge);
  w.items.remove('potion', 2); stock(w);
  assert.equal(w.crafting.canCraft('huge').unmet[0].type, 'exchange');
  unchanged(w, () => w.crafting.craft('huge'), /capacity/i);
  const u = world(); stock(u); u.items.add('potion', Number.MAX_SAFE_INTEGER);
  assert.equal(u.crafting.canCraft('brew').available, false);
  unchanged(u, () => u.crafting.craft('brew'), /safe|quantity/i);
});

test('output may be an input but can never fund its own required quantity', () => {
  const w = world(); const data = { key: 'grow', name: 'Grow', inputs: [{ item: 'herb', quantity: 2 }], output: { item: 'herb', quantity: 3 } };
  registerRecipe(w.registry, data); w.items.add('herb', 1);
  unchanged(w, () => w.crafting.craft('grow'), /herb/);
  w.items.add('herb', 1); w.crafting.craft('grow'); assert.equal(w.items.count('herb'), 3);
});

test('registration rejects malformed plain data without mutation or phantom catalog keys', () => {
  const w = world(); const before = w.crafting.recipes();
  const bad = [
    { inputs: [] }, { output: { item: 'potion', quantity: 0 } }, { inputs: [{ item: 'herb', quantity: 1.5 }] },
    { inputs: [{ item: 'herb', quantity: 1 }, { item: 'herb', quantity: 1 }] },
    { prerequisites: { minLevel: 0 } }, { prerequisites: { statAtLeast: { stat: 'power', value: Infinity } } },
    { prerequisites: { talents: ['smith', 'smith'] } }, { prerequisites: { unknown: true } },
    { prerequisites: null }, { station: 'forge' }, { description: 42 }, { output: { item: '', quantity: 1 } }
  ];
  for (const patch of bad) {
    unchanged(w, () => registerRecipe(w.registry, { ...recipe('bad'), ...patch }));
    assert.equal(w.registry.has('bad'), false); assert.deepEqual(w.crafting.recipes(), before);
  }
  unchanged(w, () => registerRecipe(w.registry, recipe()), /Duplicate/);
  const authored = recipe('new'); const stored = registerRecipe(w.registry, authored); authored.inputs[0].quantity = 99;
  assert.equal(stored.inputs[0].quantity, 2); assert.ok(Object.isFrozen(stored));
});

test('unknown recipes, wrong item kinds and late item references reject without mutation', () => {
  const w = world(); stock(w);
  unchanged(w, () => w.crafting.craft('typo'), /Unknown/);
  for (const item of ['sword', 'missing']) {
    const data = recipe(item); data.output.item = item; registerRecipe(w.registry, data);
    unchanged(w, () => w.crafting.craft(item), /stackable|Unknown/);
  }
  w.registry.register('malformed', { ...recipe('other') });
  unchanged(w, () => w.crafting.craft('malformed'), /mismatch/);
  const late = recipe('late'); late.output.item = 'later'; registerRecipe(w.registry, late);
  unchanged(w, () => w.crafting.craft('late'), /Unknown/);
  registerItem(w.itemRegistry, { key: 'later', name: 'Later', stackable: true, maxStack: 10 });
  w.crafting.craft('late'); assert.equal(w.items.count('later'), 2);
});

test('optional dependencies are absent until a recipe actually needs each one', () => {
  const w = world(); const minimal = new CraftingSystem({ registry: w.registry, items: w.items, events: w.events }); stock(w);
  assert.equal(minimal.canCraft('brew').available, true); minimal.craft('brew');
  for (const [key, prerequisites, pattern] of [
    ['level', { minLevel: 1 }, /Leveling/], ['stat', { statAtLeast: { stat: 'power', value: 0 } }, /Stats/],
    ['talent', { talents: ['smith'] }, /Talents/]
  ]) {
    registerRecipe(w.registry, { ...recipe(key), prerequisites }); unchanged(w, () => minimal.craft(key), pattern);
  }
  registerRecipe(w.registry, { ...recipe('empty'), prerequisites: { talents: [] } });
  stock(w); minimal.craft('empty');
  for (const patch of [{ items: {} }, { leveling: {} }, { stats: {} }, { talents: {} }, { events: {} }, { registry: {} }, { keys: ['brew', 'brew'] }]) {
    unchanged(w, () => new CraftingSystem({ ...w, ...patch }));
  }
});

test('catalogs and live registration stay scoped to independent registries; generic keys are explicit', () => {
  const a = world(); const b = world(); registerRecipe(a.registry, recipe('only-a'));
  assert.deepEqual(a.crafting.recipes().map(value => value.key), ['brew', 'only-a']);
  assert.deepEqual(b.crafting.recipes().map(value => value.key), ['brew']);
  a.registry.register('generic', recipe('generic'));
  const explicit = new CraftingSystem({ ...a, keys: ['generic'] });
  assert.deepEqual(explicit.recipes().map(value => value.key), ['brew', 'only-a', 'generic']);
  stock(a); explicit.craft('generic'); stock(b); b.crafting.craft('brew');
  assert.equal(a.items.count('potion'), 2); assert.equal(b.items.count('potion'), 2);
  assert.equal(typeof a.crafting.snapshot, 'undefined'); assert.equal(typeof CraftingSystem.restore, 'undefined');
  // Achievements adds the seventeenth authority; crafting itself must still persist nothing.
  assert.equal(DEFAULT_MANIFEST.entries.length, 17);
  assert.ok(!DEFAULT_MANIFEST.saveOrder.includes('crafting'));
});

test('missing authored stat and talent references are errors, not ownership denials', () => {
  const w = world();
  registerRecipe(w.registry, { ...recipe('stat'), prerequisites: { statAtLeast: { stat: 'typo', value: 1 } } });
  registerRecipe(w.registry, { ...recipe('talent'), prerequisites: { talents: ['typo'] } });
  unchanged(w, () => w.crafting.craft('stat'), /Unknown/);
  unchanged(w, () => w.crafting.craft('talent'), /Unknown talent/);
});

test('ledger batch itself rejects a late shortage and validates without installing drafts', () => {
  const w = world(); w.items.add('herb', 2);
  unchanged(w, () => w.items.exchangeStack({ inputs: recipe().inputs, output: recipe().output }), /Insufficient/);
  w.items.add('water', 1); const before = state(w); const n = w.seen.length;
  w.items.exchangeStack({ inputs: recipe().inputs, output: recipe().output }, { validateOnly: true });
  assert.deepEqual(state(w), before); assert.equal(w.seen.length, n);
  for (const request of [
    { inputs: [], output: recipe().output },
    { inputs: [recipe().inputs[0], recipe().inputs[0]], output: recipe().output },
    { inputs: recipe().inputs, output: { item: 'potion', quantity: -1 } }
  ]) unchanged(w, () => w.items.exchangeStack(request));
  unchanged(w, () => w.items.exchangeStack({ inputs: recipe().inputs, output: recipe().output }, { validateOnly: 'yes' }));
  w.items.exchangeStack({ inputs: recipe().inputs, output: recipe().output });
  assert.equal(w.items.count('potion'), 2);
});

test('recursive craft is rejected during ledger and success events; observer exceptions cannot undo success', () => {
  const w = world(); stock(w); const attempts = [];
  for (const topic of ['item.removed', 'crafting.succeeded']) w.events.subscribe(topic, () => {
    assert.throws(() => w.crafting.craft('brew'), /progress/); attempts.push(topic);
  });
  w.events.subscribe('crafting.succeeded', () => { throw new Error('observer only'); });
  w.crafting.craft('brew'); assert.equal(attempts.length, 3); assert.equal(w.items.count('potion'), 2);
  stock(w); w.crafting.craft('brew'); assert.equal(w.items.count('potion'), 4);
});
