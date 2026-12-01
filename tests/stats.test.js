/**
 * Deterministic stat-authority contracts. Fixtures use only injected core services;
 * no game loop or external dependencies are needed. Keep failure atomicity assertions
 * when extending these cases: invalid recipes must never corrupt an existing block.
 * @module tests/stats
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { registerStat, StatBlock } from '../src/systems/stats.js';

/** Fresh services per test prevent ID or listener state leaking between cases. */
function setup() {
  const registry = new DefinitionRegistry();
  registerStat(registry, { key: 'power', name: 'Power', base: 10, description: 'Editable', tags: ['combat'] });
  registerStat(registry, { key: 'health', name: 'Health', base: 50, min: 0, max: 100, integer: true });
  registerStat(registry, { key: 'signed', name: 'Signed', base: -1.5, integer: true });
  const events = new EventBus();
  const seen = [];
  events.subscribe('stat.changed', payload => seen.push(payload));
  const block = new StatBlock({ registry, events, ids: new SerialIdGenerator('stats'), keys: ['power', 'health', 'signed'] });
  return { registry, events, block, seen };
}

/** Build a boring one-stat recipe; explicit IDs make stacking tests readable. */
function modifier(id, value, type = 'flat', source = 'gear', key = 'power') {
  return { id, source, effects: [{ key, type, value }] };
}

/** Check both state and notifications after every rejected mutation. */
function unchanged(context, operation) {
  const before = context.block.snapshot();
  const count = context.seen.length;
  assert.throws(operation);
  assert.deepEqual(context.block.snapshot(), before);
  assert.equal(context.seen.length, count);
}

test('definitions use registry validation and preserve isolated metadata', () => {
  const { registry } = setup();
  assert.equal(registry.get('power').description, 'Editable');
  assert.deepEqual(registry.get('power').tags, ['combat']);
  assert.throws(() => registerStat(registry, { key: 'power', name: 'Again', base: 0 }), /Duplicate definition/);
  for (const patch of [{ key: '' }, { name: '' }, { base: NaN }, { base: '1' }, { min: 5, max: 4 }, { integer: 1 }, { integer: true, max: 1.5 }, { tags: 'combat' }, { tags: [''] }, { icon: undefined }]) {
    assert.throws(() => registerStat(registry, { key: 'bad', name: 'Bad', base: 0, ...patch }));
    assert.equal(registry.has('bad'), false);
  }
});

test('base reads, immutable views and permanent growth have one authority', () => {
  const c = setup();
  assert.equal(c.block.get('power'), 10);
  const view = c.block.values;
  assert.throws(() => { view.power = 900; }, TypeError);
  assert.equal(c.block.setBase('power', 20), 20);
  assert.equal(c.block.values.power, 20);
  assert.equal(view.power, 10); // Detached read-only views are not a second live authority.
  assert.throws(() => c.block.get('typo'), /Unknown definition: typo/);
  unchanged(c, () => c.block.setBase('power', Infinity));
  assert.throws(() => new StatBlock({ registry: c.registry, events: c.events, ids: new SerialIdGenerator(), keys: ['power', 'power'] }));
});

test('all flats precede ordered multiplicative percentages and duplicate IDs fail', () => {
  const c = setup();
  c.block.applyModifier(modifier('buff', 50, 'percent'));
  c.block.applyModifier(modifier('sword', 10));
  c.block.applyModifier(modifier('talent', 100, 'percent', 'growth'));
  assert.equal(c.block.get('power'), 60); // (10 + 10) * 1.5 * 2, not 10 * 1.5 + 10.
  unchanged(c, () => c.block.applyModifier(modifier('sword', 99)));
  assert.equal(c.block.removeModifier('sword'), true);
  assert.equal(c.block.get('power'), 30);
  assert.equal(c.block.removeModifier('missing'), false);
  assert.equal(c.block.removeSource('gear'), 1);
  assert.equal(c.block.get('power'), 20);
  assert.equal(c.block.removeSource('gear'), 0);
});

test('clamps are computed, rounding uses Math.round including negative ties', () => {
  const { block } = setup();
  const id = block.applyModifier(modifier('high', 1000, 'flat', 'buff', 'health'));
  assert.equal(block.get('health'), 100);
  block.removeModifier(id);
  assert.equal(block.get('health'), 50);
  block.applyModifier(modifier('low', -1000, 'flat', 'poison', 'health'));
  assert.equal(block.get('health'), 0);
  block.removeSource('poison');
  assert.equal(block.setBase('health', 99.5), 100);
  assert.equal(block.setBase('health', -0.5), 0);
  assert.equal(block.get('signed'), -1);
  assert.equal(block.setBase('signed', 1.5), 2);
  assert.equal(block.setBase('signed', -0.5), 0);
  block.applyModifier(modifier('zero', -100, 'percent'));
  assert.equal(block.get('power'), 0);
});

test('reset strips only selected effects and keeps permanent growth', () => {
  const { block } = setup();
  block.setBase('power', 12);
  block.applyModifier({ id: 'multi', source: 'gear', effects: [{ key: 'power', type: 'flat', value: 5 }, { key: 'health', type: 'flat', value: 5 }] });
  assert.equal(block.reset('power'), 12);
  assert.equal(block.get('health'), 55);
  assert.equal(block.removeSource('gear'), 1);
  assert.equal(block.get('health'), 50);
});

test('events carry immutable before/after and causes, even for concealed changes', () => {
  const { block, seen } = setup();
  block.setBase('health', 200);
  assert.deepEqual(seen.pop(), { key: 'health', previous: 50, current: 100, cause: 'base.set' });
  block.setBase('health', 300);
  assert.deepEqual(seen.pop(), { key: 'health', previous: 100, current: 100, cause: 'base.set' });
  block.applyModifier(modifier('a', 2));
  assert.deepEqual(seen.at(-1), { key: 'power', previous: 10, current: 12, cause: 'modifier.applied' });
  assert.ok(Object.isFrozen(seen.at(-1)));
  block.removeModifier('a');
  assert.equal(seen.at(-1).cause, 'modifier.removed');
  block.applyModifier(modifier('b', 3));
  block.removeSource('gear');
  assert.equal(seen.at(-1).cause, 'source.removed');
  block.reset('power');
  assert.equal(seen.at(-1).cause, 'stat.reset');
});

test('snapshot round trip preserves recipes, order, metadata and next identities', () => {
  const c = setup();
  c.block.setBase('power', 7);
  assert.equal(c.block.applyModifier({ source: 'buff', note: 'keep', effects: [{ key: 'power', type: 'percent', value: 50 }] }), 'stats:1');
  c.block.applyModifier(modifier('gear', 3));
  const snapshot = c.block.snapshot();
  const restored = StatBlock.restore(JSON.parse(JSON.stringify(snapshot)), c);
  assert.deepEqual(restored.snapshot(), snapshot);
  assert.deepEqual(restored.values, c.block.values);
  assert.equal(restored.applyModifier({ source: 'buff', effects: [{ key: 'power', type: 'flat', value: 1 }] }), 'stats:2');
  assert.notDeepEqual(restored.snapshot(), c.block.snapshot());
  assert.equal(c.seen.at(-2).cause, 'block.restored');
});

test('invalid modifiers reject atomically, including arithmetic overflow', () => {
  const c = setup();
  for (const bad of [null, {}, modifier('', 1), modifier('bad', NaN), modifier('bad', 1, 'multiply'), modifier('bad', 1, 'flat', '', 'power'), modifier('bad', 1, 'flat', 'gear', 'typo'), modifier('stats:1', 1), { id: 'bad', source: 'x', effects: [] }]) {
    unchanged(c, () => c.block.applyModifier(bad));
  }
  c.block.setBase('power', Number.MAX_VALUE);
  unchanged(c, () => c.block.applyModifier(modifier('overflow', 100, 'percent')));
  assert.equal(c.block.snapshot().identity.nextSerial, 1);
});

test('malformed restores reject before any notification', () => {
  const c = setup();
  c.block.applyModifier({ source: 'buff', effects: [{ key: 'power', type: 'flat', value: 2 }] });
  const original = c.block.snapshot();
  const mutations = [s => { s.version = 2; }, s => { s.extra = true; }, s => { s.bases.push(s.bases[0]); }, s => { s.bases[0][1] = '3'; }, s => { s.bases[0][0] = 'typo'; }, s => { s.identity.nextSerial = 0; }, s => { s.identity.nextSerial = 1; }, s => { s.modifiers.push(s.modifiers[0]); }, s => { s.modifiers[0].effects[0].type = 'bad'; }, s => { s.modifiers[0].effects[0].key = 'typo'; }, s => { s.modifiers[0].id = 'stats:01'; }, s => { s.bases[0] = ['power']; }];
  for (const mutate of mutations) {
    const state = JSON.parse(JSON.stringify(original));
    mutate(state);
    const count = c.seen.length;
    assert.throws(() => StatBlock.restore(state, c));
    assert.equal(c.seen.length, count);
    assert.deepEqual(c.block.snapshot(), original);
  }
});


test('base reads and ordered preflight leave bases, recipes and events untouched', () => {
  // Use a small standalone fixture so this seam remains independent of leveling.
  const registry = new DefinitionRegistry(); registerStat(registry, { key: 'power', name: 'Power', base: 10 });
  const events = new EventBus(); const seen = [];
  events.subscribe('stat.changed', payload => seen.push(payload));
  const stats = new StatBlock({ registry, events, ids: new SerialIdGenerator('preview'), keys: ['power'] });
  stats.applyModifier({ id: 'double', source: 'test', effects: [{ key: 'power', type: 'percent', value: 100 }] });
  const before = stats.snapshot(); const count = seen.length;
  assert.equal(stats.getBase('power'), 10); assert.equal(stats.get('power'), 20);
  stats.validateBaseChanges([{ key: 'power', value: 12 }, { key: 'power', value: 15 }]);
  for (const changes of [null, [null], [{ key: 'missing', value: 1 }], [{ key: 'power', value: Infinity }],
    [{ key: 'power', value: 12 }, { key: 'power', value: Number.MAX_VALUE }]]) {
    assert.throws(() => stats.validateBaseChanges(changes));
  }
  assert.throws(() => stats.getBase('missing'), /Unknown/);
  assert.deepEqual(stats.snapshot(), before); assert.equal(seen.length, count);
});
