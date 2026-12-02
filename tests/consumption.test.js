/**
 * Consumption integration contracts use real authorities and deterministic time.
 * Rejections compare ALL snapshots and event counts, not only the eaten count.
 * Cooking has no fixture system: the ordinary crafting registry authors the stew.
 * @module tests/consumption
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { ConditionSystem, registerCondition } from '../src/systems/conditions.js';
import { CraftingSystem, registerRecipe } from '../src/systems/crafting.js';
import { ConsumptionSystem, registerConsumable } from '../src/systems/consumption.js';
import { DEFAULT_MANIFEST } from '../src/systems/savegame.js';

/** Each fixture uses a separate consumption registry: item schemas stay untouched. */
function world(self = 'hero') {
  const registry = new DefinitionRegistry(); const packages = new DefinitionRegistry();
  const events = new EventBus(); const clock = new ManualClock(100); const seen = [];
  for (const key of ['stew', 'water', 'ale', 'elixir', 'herb']) {
    registerItem(registry, { key, name: key, stackable: true, maxStack: 10 });
  }
  registerItem(registry, { key: 'unique', name: 'Unique', stackable: false });
  registerStat(registry, { key: 'maximum', name: 'Maximum', base: 100 });
  registerStat(registry, { key: 'power', name: 'Power', base: 10 });
  registerPool(registry, { key: 'hp', name: 'Health', stat: 'maximum' });
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator(self + '-stats'), keys: ['maximum', 'power'] });
  const items = new InventoryLedger({ registry, events, ids: new SerialIdGenerator(self + '-items') });
  const pools = new PoolSystem({ registry, events, clock, targets: new Map([[self, stats]]) }); pools.open(self, 'hp', 50);
  const conditions = new ConditionSystem({ registry, events, clock, self, stats, pools });
  const consumption = new ConsumptionSystem({ registry: packages, events });
  const opts = { pools, conditions, self, stats, poolRegistry: registry, clock };
  // Subscribe after construction, so only operations under test count as evidence.
  for (const topic of ['item.added', 'item.removed', 'stat.changed', 'pool.changed', 'condition.applied', 'condition.removed', 'condition.expired', 'consumption.consumed']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  const add = (key, effects = {}) => registerConsumable(packages, { key, effects });
  const condition = (key, options = {}) => registerCondition(registry, { key, name: key, effects: {}, ...options });
  const eat = (key, options = opts) => consumption.consume(items, key, options);
  return { registry, packages, events, clock, stats, items, pools, conditions, consumption, opts, seen, add, condition, eat };
}
/** Snapshot reads must not clamp pools, settle elapsed time or leak notifications. */
function state(w) { return [w.items.snapshot(), w.stats.snapshot(), w.pools.snapshot(), w.conditions.snapshot()]; }
/** Assert both byte-equivalent authority state and zero notifications on rejection. */
function unchanged(w, operation, pattern = /./) {
  const before = state(w); const count = w.seen.length;
  assert.throws(operation, pattern); assert.deepEqual(state(w), before); assert.equal(w.seen.length, count);
}
/** Authored well-fed changes a stat for exactly one explicit clock duration. */
function stew(w, count = 2) {
  w.condition('fed', { duration: { ms: 1000 }, effects: { statModifiers: [{ stat: 'power', value: 2 }] } });
  w.add('stew', { conditions: ['fed'], pools: [{ pool: 'hp', amount: 25 }] }); w.items.add('stew', count);
}

test('consumption lifecycle restores pools and expires the condition through its authority', () => {
  const w = world(); stew(w);
  const receipt = w.eat('stew');
  assert.equal(w.items.count('stew'), 1); assert.equal(w.pools.read('hero', 'hp').current, 75);
  assert.equal(w.conditions.has('fed'), true); assert.deepEqual(w.conditions.remaining('fed'), { ms: 1000 });
  assert.equal(w.stats.get('power'), 12); assert.equal(receipt.key, 'stew');
  w.clock.advance(1000); assert.equal(w.conditions.has('fed'), false);
  w.conditions.settle(); assert.equal(w.stats.get('power'), 10);
  assert.ok(w.seen.some(e => e.topic === 'condition.expired'));
});

test('consumption cooking arc is a normal crafting recipe followed by eating', () => {
  const w = world(); stew(w, 1); w.items.remove('stew');
  registerRecipe(w.registry, { key: 'cook-stew', name: 'Cook stew', inputs: [{ item: 'herb', quantity: 2 }, { item: 'water', quantity: 1 }], output: { item: 'stew', quantity: 1 } });
  const crafting = new CraftingSystem({ registry: w.registry, items: w.items, events: w.events });
  w.items.add('herb', 2); w.items.add('water'); crafting.craft('cook-stew');
  assert.equal(w.items.count('herb'), 0); assert.equal(w.items.count('water'), 0); assert.equal(w.items.count('stew'), 1);
  w.eat('stew'); assert.equal(w.items.count('stew'), 0);
  assert.equal(w.conditions.has('fed'), true); assert.equal(w.pools.read('hero', 'hp').current, 75);
});

test('consumption expired reads and explicit condition removal remain condition-owned', () => {
  const w = world(); stew(w); w.eat('stew');
  w.conditions.remove('fed', 'cure'); assert.equal(w.conditions.has('fed'), false); assert.equal(w.stats.get('power'), 10);
  w.eat('stew'); w.clock.advance(1000); const before = state(w); const count = w.seen.length;
  w.consumption.consumables(); w.consumption.effects('stew'); w.consumption.isConsumable('stew');
  assert.deepEqual(state(w), before); assert.equal(w.seen.length, count);
});

test('consumption rejects registered but absent and exhausted quantities without mutation', () => {
  const w = world(); w.add('water'); unchanged(w, () => w.eat('water'), /Insufficient/);
  w.items.add('water'); w.eat('water'); unchanged(w, () => w.eat('water'), /Insufficient/);
});

test('consumption rejects unregistered packages before removing existing stock', () => {
  const w = world(); w.items.add('water'); unchanged(w, () => w.eat('water'), /Unknown/);
});

test('consumption unknown condition rejects without item removal or instant healing', () => {
  const w = world(); w.add('stew', { conditions: ['missing'], pools: [{ pool: 'hp', amount: 25 }] }); w.items.add('stew');
  unchanged(w, () => w.eat('stew'), /Unknown/);
});

test('consumption second invalid condition leaves the first unapplied', () => {
  const w = world(); w.condition('first', { effects: { statModifiers: [{ stat: 'power', value: 4 }] } });
  w.add('stew', { conditions: ['first', 'missing'], pools: [{ pool: 'hp', amount: 25 }] }); w.items.add('stew');
  unchanged(w, () => w.eat('stew')); assert.equal(w.conditions.has('first'), false);
});

test('consumption pool preflight rejects a second unknown pool with no first delta or condition', () => {
  const w = world(); w.condition('fed');
  w.add('stew', { conditions: ['fed'], pools: [{ pool: 'hp', amount: 25 }, { pool: 'missing', amount: -2 }] }); w.items.add('stew');
  unchanged(w, () => w.eat('stew')); assert.equal(w.conditions.has('fed'), false);
});

test('consumption unopened pool and invalid live maximum reject before removal', () => {
  const w = world(); registerPool(w.registry, { key: 'mana', name: 'Mana', stat: 'maximum' });
  w.add('water', { pools: [{ pool: 'mana', amount: 3 }] }); w.items.add('water'); unchanged(w, () => w.eat('water'), /not open/);
  w.add('ale', { pools: [{ pool: 'hp', amount: -3 }] }); w.items.add('ale');
  w.stats.applyModifier({ id: 'bad-max', source: 'test', effects: [{ key: 'maximum', type: 'flat', value: -200 }] });
  unchanged(w, () => w.eat('ale'));
});

test('consumption stat preflight rejects a second invalid stat without applying the first', () => {
  const w = world(); w.condition('first', { effects: { statModifiers: [{ stat: 'power', value: 2 }] } });
  w.condition('bad', { effects: { statModifiers: [{ stat: 'missing', value: 1 }] } });
  w.add('stew', { conditions: ['first', 'bad'] }); w.items.add('stew'); unchanged(w, () => w.eat('stew'));
});

test('consumption cumulative condition arithmetic is checked rather than isolated applies', () => {
  const w = world();
  for (const key of ['huge-a', 'huge-b']) w.condition(key, { effects: { statModifiers: [{ stat: 'power', value: 1e308 }] } });
  w.add('elixir', { conditions: ['huge-a', 'huge-b'] }); w.items.add('elixir'); unchanged(w, () => w.eat('elixir'));
});

test('consumption preflight checks each prefix even when a later modifier would offset overflow', () => {
  const w = world();
  for (const [key, value] of [['a', 1e308], ['b', 1e308], ['c', -1e308]]) w.condition(key, { effects: { statModifiers: [{ stat: 'power', value }] } });
  w.add('elixir', { conditions: ['a', 'b', 'c'] }); w.items.add('elixir'); unchanged(w, () => w.eat('elixir'));
});

test('consumption flavor-only water decrements exactly one of multiple units', () => {
  const w = world(); w.add('water'); w.items.add('water', 3); const before = [w.stats.snapshot(), w.pools.snapshot(), w.conditions.snapshot()];
  const receipt = w.eat('water', {}); assert.equal(w.items.count('water'), 2);
  assert.deepEqual(receipt, { key: 'water', effects: { pools: [], conditions: [] } });
  assert.deepEqual([w.stats.snapshot(), w.pools.snapshot(), w.conditions.snapshot()], before);
});

test('consumption poisoned ale uses negative instant deltas and clamps at zero', () => {
  const w = world(); w.add('ale', { pools: [{ pool: 'hp', amount: -30 }] }); w.items.add('ale', 2);
  w.eat('ale'); assert.equal(w.pools.read('hero', 'hp').current, 20);
  w.eat('ale'); assert.equal(w.pools.read('hero', 'hp').current, 0);
});

test('consumption repeated pool deltas preserve authored order and ordinary clamping', () => {
  const w = world(); w.add('water', { pools: [{ pool: 'hp', amount: 100 }, { pool: 'hp', amount: -25 }, { pool: 'hp', amount: 0 }] });
  w.items.add('water'); const receipt = w.eat('water');
  assert.deepEqual(receipt.effects.pools.map(e => e.current), [100, 75, 75]);
});

test('consumption two stews refresh rather than extend their condition duration', () => {
  const w = world(); stew(w); w.eat('stew'); w.clock.advance(400); w.eat('stew');
  assert.deepEqual(w.conditions.remaining('fed'), { ms: 1000 }); assert.equal(w.conditions.detail('fed').stacks, 1);
  assert.equal(w.stats.get('power'), 12);
});

test('consumption two stews follow authored stack policy and cap without inventing duration', () => {
  const w = world(); w.condition('fed', { duration: { rounds: 3 }, stacking: 'stack', maxStacks: 2, effects: { statModifiers: [{ stat: 'power', value: 2 }] } });
  w.add('stew', { conditions: ['fed'] }); w.items.add('stew', 3);
  w.eat('stew'); w.conditions.advanceRounds(1); w.eat('stew'); w.eat('stew');
  assert.equal(w.conditions.detail('fed').stacks, 2); assert.deepEqual(w.conditions.remaining('fed'), { rounds: 3 }); assert.equal(w.stats.get('power'), 14);
});

test('consumption reject stacking preserves the second unit and all authorities', () => {
  const w = world(); w.condition('once', { stacking: 'reject' }); w.add('stew', { conditions: ['once'], pools: [{ pool: 'hp', amount: 5 }] });
  w.items.add('stew', 2); w.eat('stew'); unchanged(w, () => w.eat('stew'), /rejected/);
});

test('consumption duplicate condition keys are ordered applies including reject and stack', () => {
  const w = world(); w.condition('once', { stacking: 'reject' }); w.add('water', { conditions: ['once', 'once'] }); w.items.add('water');
  unchanged(w, () => w.eat('water'), /rejected/);
  w.condition('many', { stacking: 'stack', maxStacks: 3 }); w.add('ale', { conditions: ['many', 'many'] }); w.items.add('ale');
  w.eat('ale'); assert.equal(w.conditions.detail('many').stacks, 2);
});

test('consumption indefinite elixir persists through JSON save and fresh authority restore', () => {
  const w = world(); w.condition('permanent', { effects: { statModifiers: [{ stat: 'power', value: 5 }] } });
  w.add('elixir', { conditions: ['permanent'] }); w.items.add('elixir'); w.eat('elixir');
  const saved = JSON.parse(JSON.stringify({ items: w.items.snapshot(), stats: w.stats.snapshot(), pools: w.pools.snapshot(), conditions: w.conditions.snapshot() }));
  const events = new EventBus(); const clock = new ManualClock(9000);
  const stats = StatBlock.restore(saved.stats, { registry: w.registry, events });
  const items = InventoryLedger.restore(saved.items, { registry: w.registry, events });
  const pools = PoolSystem.restore(saved.pools, { registry: w.registry, events, clock, targets: new Map([['hero', stats]]) });
  const conditions = ConditionSystem.restore(saved.conditions, { registry: w.registry, events, clock }); conditions.bind({ stats, pools });
  clock.advance(100000); conditions.settle(); assert.equal(conditions.has('permanent'), true);
  assert.equal(conditions.remaining('permanent'), null); assert.equal(stats.get('power'), 15); assert.equal(items.count('elixir'), 0);
  assert.equal(typeof w.consumption.snapshot, 'undefined'); assert.equal(typeof ConsumptionSystem.restore, 'undefined');
  assert.equal(DEFAULT_MANIFEST.entries.length, 19); assert.ok(!DEFAULT_MANIFEST.entries.some(e => e.key === 'consumption'));
});

test('consumption event and returned receipt are deeply frozen and describe committed effects', () => {
  const w = world(); stew(w); const observed = [];
  w.events.subscribe('condition.applied', () => observed.push([w.items.count('stew'), w.pools.read('hero', 'hp').current]));
  const receipt = w.eat('stew'); const last = w.seen.at(-1);
  assert.equal(last.topic, 'consumption.consumed'); assert.equal(last.payload, receipt);
  assert.deepEqual(observed, [[1, 75]]);
  assert.deepEqual(receipt.effects.pools, [{ pool: 'hp', amount: 25, current: 75 }]);
  assert.deepEqual(receipt.effects.conditions, [{ key: 'fed', stacks: 1, remaining: { ms: 1000 }, reason: 'consumption:stew' }]);
  for (const value of [receipt, receipt.effects, receipt.effects.pools, receipt.effects.pools[0], receipt.effects.conditions, receipt.effects.conditions[0], receipt.effects.conditions[0].remaining]) assert.ok(Object.isFrozen(value));
  assert.throws(() => { receipt.effects.pools[0].amount = 9; });
});

test('consumption one stateless verb interleaves two characters without sharing ledgers', () => {
  const a = world('a'); const b = world('b'); stew(a); stew(b);
  a.consumption.consume(a.items, 'stew', a.opts); a.consumption.consume(b.items, 'stew', b.opts);
  a.clock.advance(400); a.consumption.consume(a.items, 'stew', a.opts);
  assert.equal(a.items.count('stew'), 0); assert.equal(b.items.count('stew'), 1);
  assert.equal(a.pools.read('a', 'hp').current, 100); assert.equal(b.pools.read('b', 'hp').current, 75);
  a.conditions.remove('fed'); assert.equal(b.conditions.has('fed'), true);
});

test('consumption reads are pure detached frozen and registrations cannot leak caller edits', () => {
  const w = world(); const input = { key: 'water', name: 'Water', description: 'Plain water', effects: { pools: [{ pool: 'hp', amount: 1 }] } };
  const registered = registerConsumable(w.packages, input); input.effects.pools[0].amount = 99;
  const before = state(w); const count = w.seen.length; const list = w.consumption.consumables(); const effects = w.consumption.effects('water');
  assert.equal(w.consumption.isConsumable('water'), true); assert.equal(w.consumption.isConsumable('herb'), false);
  assert.equal(effects.pools[0].amount, 1);
  for (const value of [registered, list, list[0], list[0].effects, effects, effects.pools, effects.pools[0]]) assert.ok(Object.isFrozen(value));
  assert.throws(() => list.push({})); assert.throws(() => { effects.pools[0].amount = 3; });
  assert.deepEqual(state(w), before); assert.equal(w.seen.length, count);
});

test('consumption registration rejects all unsupported effect vocabulary and malformed data before insertion', () => {
  const w = world();
  for (const data of [ {}, { key: '', effects: {} }, { key: 'bad' }, { key: 'bad', name: 3, effects: {} },
    { key: 'bad', description: 4, effects: {} }, { key: 'bad', effects: [], }, { key: 'bad', effects: { teach: [] } },
    { key: 'bad', effects: { conditions: 'fed' } }, { key: 'bad', effects: { conditions: [3] } },
    { key: 'bad', effects: { pools: {} } }, { key: 'bad', effects: { pools: [{ pool: 'hp', amount: Infinity }] } },
    { key: 'bad', effects: { pools: [{ pool: 'hp', amount: 1, duration: 3 }] } },
    { key: 'bad', effects: { pools: [{ pool: '', amount: 1 }] } }, { key: 'bad', effects: {}, version: 1 } ]) {
    unchanged(w, () => registerConsumable(w.packages, data)); assert.equal(w.packages.has('bad'), false);
  }
  w.add('water'); unchanged(w, () => w.add('water'), /Duplicate/);
});

test('consumption generic definitions use explicit keys and are revalidated at reads and use', () => {
  const w = world(); w.packages.register('water', { key: 'water', effects: {} });
  const c = new ConsumptionSystem({ registry: w.packages, events: w.events, keys: ['water'] });
  assert.equal(c.isConsumable('water'), true); w.items.add('water'); c.consume(w.items, 'water');
  w.packages.register('ale', { key: 'ale', effects: { teleport: [] } }); w.items.add('ale'); unchanged(w, () => c.consume(w.items, 'ale'));
  w.packages.register('stew', { key: 'different', effects: {} }); unchanged(w, () => c.effects('stew'), /mismatch/);
});

test('consumption missing required services and malformed options reject without mutation', () => {
  const w = world(); stew(w);
  for (const opts of [{}, { conditions: {} }, { ...w.opts, pools: {} }, { ...w.opts, stats: {} }, { ...w.opts, self: 'wrong' },
    { ...w.opts, poolRegistry: undefined }, { ...w.opts, clock: undefined }, { ...w.opts, quantity: 2 }, { ...w.opts, serial: 'wrong' }]) unchanged(w, () => w.eat('stew', opts));
  assert.throws(() => new ConsumptionSystem());
  assert.throws(() => new ConsumptionSystem({ registry: w.packages, events: w.events, keys: ['stew', 'stew'] }));
  unchanged(w, () => w.consumption.consume({}, 'stew', w.opts));
});

test('consumption unique items require an exact matching serial and remove only that instance', () => {
  const w = world(); w.add('unique'); const first = w.items.create('unique'); const second = w.items.create('unique');
  unchanged(w, () => w.eat('unique', {})); unchanged(w, () => w.eat('unique', { serial: 'absent' }));
  w.eat('unique', { serial: first.serial }); assert.equal(w.items.count('unique'), 1);
  assert.equal(w.items.getInstance(first.serial), undefined); assert.deepEqual(w.items.getInstance(second.serial), second);
});

test('consumption condition batch preflight is pure for repeated stacks, expiry and reject', () => {
  const w = world(); stew(w); w.eat('stew'); w.clock.advance(1000);
  const before = state(w); const count = w.seen.length;
  w.conditions.validateApplications(['fed', 'fed'], 'proof'); assert.deepEqual(state(w), before); assert.equal(w.seen.length, count);
  unchanged(w, () => w.conditions.validateApplications(['fed', 'missing']));
  unchanged(w, () => w.conditions.validateApplications('fed'));
});

test('consumption reserved stat collision is detected before item or pool changes', () => {
  const w = world(); stew(w); w.stats.applyModifier({ id: 'condition:fed', source: 'foreign', effects: [{ key: 'power', type: 'flat', value: 2 }] });
  unchanged(w, () => w.eat('stew'), /Duplicate/);
});

test('consumption publication rejects reentry while listener errors do not undo committed eating', () => {
  const w = world(); w.add('water'); w.items.add('water', 2); let reentered = false;
  w.events.subscribe('item.removed', () => { assert.throws(() => w.eat('water'), /progress/); reentered = true; });
  w.events.subscribe('consumption.consumed', () => { throw new Error('observer failed'); });
  w.eat('water'); assert.equal(reentered, true); assert.equal(w.items.count('water'), 1);
});
