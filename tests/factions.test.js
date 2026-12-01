/**
 * Deterministic reputation contracts. Each fixture owns its registry and characters;
 * no ambient time, random rolls or implicit cross-faction effects are involved.
 * Boundary probes deliberately use both directions so inclusivity cannot drift.
 * @module tests/factions
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { FactionSystem, registerFaction, DEFAULT_RANKS } from '../src/systems/factions.js';

/** Build boring authored groups; callers may create two characters on these data. */
function fixture() {
  const registry = new DefinitionRegistry(); const events = new EventBus();
  registerFaction(registry, { key: 'guild', name: 'Guild' });
  registerFaction(registry, { key: 'watch', name: 'Watch', description: 'Town watch' });
  return { registry, events };
}

test('factions: two characters complete independent explicit-change lifecycles', () => {
  const services = fixture(); const a = new FactionSystem(services); const b = new FactionSystem(services);
  assert.equal(a.rep('guild'), 0); assert.equal(a.rank('guild'), 'neutral');
  assert.deepEqual(a.standings(), [
    { key: 'guild', reputation: 0, rank: 'neutral' }, { key: 'watch', reputation: 0, rank: 'neutral' }
  ]);
  a.changeRep('guild', 100, 'help'); b.changeRep('guild', -51, 'offense');
  a.changeRep('watch', 50, 'service'); b.changeRep('watch', 5, 'service');
  assert.equal(a.rank('guild'), 'honored'); assert.equal(b.rank('guild'), 'hostile');
  // No allied/hostile spillover or automatic response changes the other group.
  assert.equal(a.rep('watch'), 50); assert.equal(b.rep('watch'), 5);
  a.changeRep('guild', -101, 'betrayal'); b.changeRep('guild', 51, 'repair');
  assert.equal(a.rank('guild'), 'wary'); assert.equal(b.rank('guild'), 'neutral');
});

test('factions: every threshold is inclusive at its lower edge going up and down', () => {
  const a = new FactionSystem(fixture());
  for (const [edge, below, at] of [[-50, 'hostile', 'wary'], [0, 'wary', 'neutral'], [50, 'neutral', 'friendly'], [100, 'friendly', 'honored']]) {
    for (const [value, label] of [[edge - 1, below], [edge, at], [edge + 1, at], [edge, at], [edge - 1, below]]) {
      const previousRank = a.rank('guild');
      const receipt = a.changeRep('guild', value - a.rep('guild'), 'edge');
      assert.equal(a.rank('guild'), label); assert.equal(receipt.previousRank, previousRank);
      assert.equal(receipt.rank, label); assert.equal(receipt.rankChanged, previousRank !== label);
    }
  }
});

test('factions: authored ranks and initial overrides are isolated frozen data', () => {
  const services = fixture();
  const ranks = { default: DEFAULT_RANKS.default.map(row => ({ ...row })), watch: [
    { min: null, label: 'outsider' }, { min: 5, label: 'trusted' }
  ] };
  const initial = { default: -1, watch: 5 };
  const a = new FactionSystem({ ...services, ranks, initial });
  ranks.watch[1].min = 999; initial.watch = -100;
  assert.equal(a.rep('guild'), -1); assert.equal(a.rank('guild'), 'wary');
  assert.equal(a.rep('watch'), 5); assert.equal(a.rank('watch'), 'trusted');
  a.changeRep('watch', -1, 'loss'); assert.equal(a.rank('watch'), 'outsider');
  assert.ok(Object.isFrozen(DEFAULT_RANKS)); assert.ok(Object.isFrozen(DEFAULT_RANKS.default));
  assert.ok(Object.isFrozen(DEFAULT_RANKS.default[0]));
});

test('factions: authored bounds clamp explicitly and override the whole default pair', () => {
  const services = fixture();
  const a = new FactionSystem({ ...services, bounds: { default: { min: -10, max: 10 }, watch: { max: 2 } } });
  assert.equal(a.changeRep('guild', 100, 'gift').current, 10);
  assert.equal(a.changeRep('guild', -100, 'loss').current, -10);
  assert.equal(a.changeRep('watch', -100, 'loss').current, -100);
  assert.equal(a.changeRep('watch', 200, 'gift').current, 2);
  assert.throws(() => new FactionSystem({ ...services, initial: { default: 11 }, bounds: { default: { max: 10 } } }), /outside bounds/);
  const unbounded = new FactionSystem(services);
  unbounded.changeRep('guild', Number.MAX_VALUE, 'large'); const before = unbounded.snapshot();
  assert.throws(() => unbounded.changeRep('guild', Number.MAX_VALUE, 'overflow'), /finite/);
  assert.deepEqual(unbounded.snapshot(), before);
});

test('factions: invalid calls never mutate state or publish', () => {
  const services = fixture(); const a = new FactionSystem(services); const seen = [];
  services.events.subscribe('faction.changed', value => seen.push(value));
  a.changeRep('guild', 3, 'start'); const before = a.snapshot();
  assert.throws(() => a.changeRep('missing', 1, 'bad'), /Unknown/);
  assert.throws(() => a.rep('missing'), /Unknown/); assert.throws(() => a.rank('missing'), /Unknown/);
  for (const delta of [NaN, Infinity, -Infinity, '1', null, undefined]) {
    assert.throws(() => a.changeRep('guild', delta, 'bad'), /finite/);
  }
  assert.throws(() => a.changeRep('guild', 1, ''), /Key/);
  assert.deepEqual(a.snapshot(), before); assert.equal(seen.length, 1);
});

test('factions: frozen event receipts expose committed state and rank transitions', () => {
  const services = fixture(); const a = new FactionSystem(services); const seen = []; const failures = [];
  services.events.subscribe('faction.changed', payload => {
    // The bus isolates listener errors; capture assertions so the test cannot pass silently.
    try {
    seen.push(payload); assert.ok(Object.isFrozen(payload));
    assert.equal(a.rep(payload.factionKey), payload.current);
    assert.throws(() => { payload.current = 900; }, TypeError);
    assert.throws(() => a.changeRep('watch', 1, 'recursive'), /in progress/);
    assert.throws(() => a.snapshot(), /in progress/);
    } catch (error) { failures.push(error); }
  });
  const result = a.changeRep('guild', 50, 'service');
  assert.equal(seen[0], result);
  assert.deepEqual(result, { factionKey: 'guild', delta: 50, reason: 'service', previous: 0,
    current: 50, previousRank: 'neutral', rank: 'friendly', rankChanged: true });
  // A valid explicit no-op is still observable, but cannot invent a rank crossing.
  assert.equal(a.changeRep('guild', 0, 'check').rankChanged, false);
  assert.equal(seen.length, 2); assert.equal(a.rep('watch'), 0); assert.deepEqual(failures, []);
  assert.ok(Object.isFrozen(a.standings())); assert.ok(Object.isFrozen(a.standings()[0]));
});

test('factions: snapshots preserve untouched initial numbers, not labels or definitions', () => {
  const services = fixture(); const a = new FactionSystem({ ...services, initial: { default: 4 } });
  a.changeRep('guild', 50, 'gift'); const save = a.snapshot();
  assert.deepEqual(save, { standings: [{ key: 'guild', value: 54 }, { key: 'watch', value: 4 }] });
  const seen = []; services.events.subscribe('faction.changed', payload => seen.push(payload));
  const b = FactionSystem.restore(JSON.parse(JSON.stringify(save)), { ...services,
    ranks: { default: [{ min: null, label: 'new authored rank' }] } });
  assert.deepEqual(b.snapshot(), save); assert.equal(b.rank('guild'), 'new authored rank');
  assert.equal(b.rep('watch'), 4); assert.deepEqual(seen, []);
  save.standings[0].value = 999; assert.equal(b.rep('guild'), 54);
  b.changeRep('guild', -1, 'later'); assert.equal(a.rep('guild'), 54);
});

test('factions: malformed snapshots reject without changing live characters', () => {
  const services = fixture(); const a = new FactionSystem(services); a.changeRep('guild', 1, 'start');
  const before = a.snapshot();
  for (const state of [null, [], {}, { standings: {} }, { standings: [], rank: 'bad' },
    { standings: [{ key: 'guild', value: Infinity }] }, { standings: [{ key: 'missing', value: 0 }] },
    { standings: [{ key: 'guild', value: 1 }, { key: 'guild', value: 2 }] },
    { standings: [{ key: 'guild', value: 0, rank: 'neutral' }] }, { standings: [{ key: 'guild' }] }]) {
    assert.throws(() => FactionSystem.restore(state, services)); assert.deepEqual(a.snapshot(), before);
  }
  assert.throws(() => FactionSystem.restore({ standings: [{ key: 'guild', value: 11 }] },
    { ...services, bounds: { default: { max: 10 } } }), /outside bounds/);
  const hostile = { standings: [] }; Object.defineProperty(hostile, 'surprise', { enumerable: true, get() { throw new Error('must not run'); } });
  assert.throws(() => FactionSystem.restore(hostile, services), /data properties/);
});

test('factions: interleaved registries, late helper keys and generic keys stay independent', () => {
  const one = fixture(); const two = fixture(); const a = new FactionSystem(one); const b = new FactionSystem(two);
  a.changeRep('guild', 10, 'one'); b.changeRep('guild', -10, 'two'); a.changeRep('guild', 5, 'one again');
  registerFaction(one.registry, { key: 'late', name: 'Late' });
  assert.equal(a.standings().length, 3); assert.equal(b.standings().length, 2);
  assert.equal(a.rep('guild'), 15); assert.equal(b.rep('guild'), -10);
  one.registry.register('generic', { key: 'generic', name: 'Generic' });
  const c = new FactionSystem({ ...one, keys: ['generic'] });
  assert.ok(c.standings().some(row => row.key === 'generic'));
  a.changeRep('generic', 1, 'direct'); assert.ok(a.standings().some(row => row.key === 'generic'));
});

test('factions: malformed authored tables and definitions fail before registration/state', () => {
  const services = fixture();
  const bad = [[], [{ min: 0, label: 'bad' }], [{ min: null, label: 'x' }, { min: 2, label: 'x' }],
    [{ min: null, label: 'x' }, { min: 2, label: 'y' }, { min: 1, label: 'z' }],
    [{ min: null, label: 'x' }, { min: Infinity, label: 'y' }]];
  for (const rows of bad) assert.throws(() => new FactionSystem({ ...services, ranks: { default: rows } }));
  assert.throws(() => new FactionSystem({ ...services, bounds: { default: { min: 2, max: 1 } } }), /bounds/);
  assert.throws(() => new FactionSystem({ ...services, initial: { default: NaN } }), /finite/);
  assert.throws(() => new FactionSystem({ ...services, initial: { default: 0, typo: 2 } }), /Unknown/);
  assert.throws(() => new FactionSystem({ ...services, keys: ['guild', 'guild'] }), /Unique/);
  assert.throws(() => registerFaction(services.registry, { key: 'bad', name: '' }), /Key/);
  assert.equal(services.registry.has('bad'), false);
  assert.throws(() => registerFaction(services.registry, { key: 'guild', name: 'Duplicate' }), /Duplicate/);
  const open = registerFaction(services.registry, { key: 'open', name: 'Open', custom: { note: 'opaque' } });
  assert.ok(Object.isFrozen(open.custom));
});

test('factions: special object keys and signed zero survive plain JSON snapshots', () => {
  const registry = new DefinitionRegistry(); const events = new EventBus();
  for (const key of ['__proto__', 'constructor', 'default']) registerFaction(registry, { key, name: key });
  const a = new FactionSystem({ registry, events });
  a.changeRep('__proto__', 50, 'help'); a.changeRep('constructor', -0, 'zero');
  assert.equal(Object.is(a.rep('constructor'), -0), false);
  const saved = JSON.parse(JSON.stringify(a.snapshot()));
  const b = FactionSystem.restore(saved, { registry, events });
  assert.deepEqual(b.snapshot(), saved); assert.equal(b.rank('__proto__'), 'friendly');
  assert.equal(b.rep('default'), 0);
});
