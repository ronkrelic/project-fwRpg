/**
 * Exact d20 contracts against real injected core, stat and pool authorities.
 * Seeds below are Mulberry32 replay fixtures, not range-only assertions or
 * scripted fake dice. If the random algorithm changes, investigate compatibility
 * before editing these expected values. No combat state is persisted here.
 * @module tests/combat
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { ManualClock } from '../src/core/clock.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { SeededRandom, rollDice } from '../src/core/random.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { PoolSystem, registerPool } from '../src/systems/pools.js';
import { CombatSystem, registerAttack } from '../src/systems/combat.js';

/** Real services with generous health keep replay comparisons away from depletion. */
function setup(seed = 42) {
  const registry = new DefinitionRegistry(); const stats = new DefinitionRegistry();
  const poolRegistry = new DefinitionRegistry(); const events = new EventBus();
  const clock = new ManualClock(0); const random = new SeededRandom(seed); const seen = [];
  for (const [key, base] of Object.entries({ bonus: 2, ac: 15, strength: 4, extra: 2, save: 2, maxHealth: 1000 })) {
    registerStat(stats, { key, name: key, base, integer: true });
  }
  const targets = new Map(['hero', 'foe'].map(identity => [identity, new StatBlock({ registry: stats,
    events, keys: ['bonus', 'ac', 'strength', 'extra', 'save', 'maxHealth'], ids: new SerialIdGenerator('stat-' + identity) })]));
  registerPool(poolRegistry, { key: 'health', name: 'Health', stat: 'maxHealth' });
  const pools = new PoolSystem({ registry: poolRegistry, targets, clock, events });
  pools.open('foe', 'health');
  const services = { registry, targets, random, pools, events };
  const combat = new CombatSystem(services);
  for (const topic of ['combat.attack', 'combat.damage', 'pool.changed', 'pool.depleted', 'pool.revived', 'stat.changed']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  return { ...services, services, stats, poolRegistry, combat, seen, hero: targets.get('hero'), foe: targets.get('foe') };
}
/** A hand-editable definition: two distinct attacker stats add once, not per die. */
function attack(c, patch = {}) {
  return registerAttack(c.registry, { key: 'blade', name: 'Blade', attackStat: 'bonus', defenseStat: 'ac',
    pool: 'health', damage: { count: 1, sides: 6, flat: 3 }, damageStats: ['strength', 'extra'], damageType: 'slashing', ...patch });
}
/** Saves replace rather than supplement attack-roll fields; damage stats stay caster-owned. */
function save(c, patch = {}) {
  return registerAttack(c.registry, { key: 'flame', name: 'Flame', saveStat: 'save', dc: 15,
    pool: 'health', damage: { count: 1, sides: 6, flat: 4 }, damageStats: ['strength', 'extra'], damageType: 'fire', ...patch });
}
/** Resolve a default identity pair, leaving options explicit at each assertion. */
function resolve(c, key = 'blade', options = {}) { return c.combat.resolve(key, 'hero', 'foe', options); }

test('registration validates every owned field, isolates JSON and defers references', () => {
  const c = setup(); const original = { key: 'future', name: 'Future', attackStat: 'later', defenseStat: 'later',
    pool: 'later', damage: { count: 0, sides: 6, flat: 0 }, metadata: { label: 'Future' } };
  const stored = registerAttack(c.registry, original);
  original.damage.flat = 99; assert.equal(stored.damage.flat, 0); assert.ok(Object.isFrozen(stored.metadata));
  assert.throws(() => registerAttack(c.registry, original), /Duplicate definition/);
  const valid = { ...original, key: 'bad' };
  const invalid = [null, [], {}, { ...valid, surprise: 1 }, { ...valid, attackStat: '' }, { ...valid, defenseStat: 1 },
    { ...valid, pool: '' }, { ...valid, name: '' }, { ...valid, key: '' }, { ...valid, damage: null },
    ...[{ count: -1 }, { count: 5001 }, { count: 0.5 }, { sides: 1 }, { sides: Infinity },
      { flat: 0.5 }, { flat: NaN }, { unknown: 1 }].map(patch => ({ ...valid, damage: { count: 1, sides: 6, flat: 0, ...patch } })),
    { ...valid, damageStats: 'strength' }, { ...valid, damageStats: ['strength', 'strength'] },
    { ...valid, damageStats: [''] }, { ...valid, damageType: '' }, { ...valid, metadata: [] },
    { ...valid, metadata: { callback: () => 1 } }, { ...valid, saveStat: 'save', dc: 10 },
    { ...valid, dc: 10 }];
  for (const data of invalid) assert.throws(() => registerAttack(c.registry, data));
  assert.equal(c.registry.has('bad'), false);
  for (const patch of [{ dc: 1.5 }, { dc: Infinity }, { dc: undefined }, { saveStat: '' }, { attackStat: 'bonus' }]) {
    assert.throws(() => save(c, { key: 'bad-save', ...patch }));
  }
  // No target stats or pool definitions named later exist, but authoring succeeds.
  assert.throws(() => resolve(c, 'future'), /Unknown definition/);
});

test('shared dice API owns exact conversion, validation and replay consumption', () => {
  const random = new SeededRandom(42); const state = random.snapshot();
  assert.deepEqual(rollDice(random, 8, 20), [13, 9, 18, 14, 4, 11, 6, 13]);
  random.restore(state); assert.deepEqual(rollDice(random, 3, 6), [4, 3, 6]);
  const after = random.snapshot(); assert.deepEqual(rollDice(random, 0, 6), []); assert.equal(random.snapshot(), after);
  for (const [count, sides] of [[-1, 6], [10001, 6], [0.5, 6], [1, 1], [1, 2.5], [1, Infinity]]) {
    assert.throws(() => rollDice(random, count, sides)); assert.equal(random.snapshot(), after);
  }
  assert.throws(() => rollDice({}, 1, 20), /Random/);
  for (const value of [-0.1, 1, NaN, '0.5']) assert.throws(() => rollDice({ next: () => value }, 1, 20), /sample/);
  assert.deepEqual(rollDice({ next: () => 0 }, 1, 20), [1]);
  assert.deepEqual(rollDice({ next: () => 0.999999 }, 1, 20), [20]);
});

test('meet AC hits exactly, one below misses, computed stats are read live', () => {
  const c = setup(); attack(c); const r = resolve(c);
  assert.deepEqual(r.roll, { mode: 'normal', rolls: [13], keptIndex: 0, kept: 13, discarded: [], bonus: 2, total: 15, difficulty: 15 });
  assert.equal(r.hit, true); assert.equal(r.crit, false); assert.equal(r.saved, null);
  assert.deepEqual(r.damage, { rolled: true, rolls: [3], diceTotal: 3, flat: 3,
    stats: [{ key: 'strength', value: 4 }, { key: 'extra', value: 2 }], raw: 12, full: 12,
    multiplier: 1, amount: 12, applied: 12, type: 'slashing' });
  c.random.restore(42); c.foe.setBase('ac', 16); c.seen.length = 0;
  assert.equal(resolve(c).miss, true);
  // A source modifier, not a mirrored combat number, changes the next resolution.
  c.hero.applyModifier({ source: 'training', effects: [{ key: 'bonus', type: 'flat', value: 1 }] });
  c.random.restore(42); assert.equal(resolve(c).hit, true);
});

test('natural 1 misses despite huge bonus and never touches even a lazy-clamping pool', () => {
  const c = setup(7); attack(c); c.hero.setBase('bonus', 100); c.foe.setBase('ac', 1);
  c.foe.setBase('maxHealth', 10); c.seen.length = 0;
  const before = c.pools.snapshot(); const r = resolve(c);
  assert.equal(r.roll.kept, 1); assert.equal(r.roll.total, 101); assert.equal(r.hit, false); assert.equal(r.crit, false);
  assert.deepEqual(r.damage.rolls, []); assert.equal(r.damage.amount, 0); assert.equal(r.damage.raw, null);
  assert.deepEqual(c.pools.snapshot(), before);
  assert.deepEqual(c.seen.map(e => e.topic), ['combat.attack']);
  // A missing pool also cannot turn a miss into an error.
  const d = setup(7); attack(d, { pool: 'not-registered' }); assert.equal(resolve(d).miss, true);
});

test('natural 20 always hits and doubles dice only, even below AC', () => {
  const c = setup(36); attack(c); c.hero.setBase('bonus', -100); c.foe.setBase('ac', 100);
  const r = resolve(c);
  assert.equal(r.roll.kept, 20); assert.equal(r.roll.total, -80); assert.equal(r.hit, true); assert.equal(r.crit, true);
  assert.deepEqual(r.damage.rolls, [6, 2]); assert.equal(r.damage.diceTotal, 8);
  assert.equal(r.damage.flat, 3); assert.deepEqual(r.damage.stats.map(s => s.value), [4, 2]);
  assert.equal(r.damage.amount, 17); assert.equal(c.pools.read('foe', 'health').current, 983);
});

test('advantage/disadvantage keep exact dice, discard the other and both flags cancel', () => {
  for (const [options, mode, kept, discarded] of [[{ advantage: true }, 'advantage', 13, [9]],
    [{ disadvantage: true }, 'disadvantage', 9, [13]]]) {
    const c = setup(); attack(c); c.foe.setBase('ac', 5);
    const r = resolve(c, 'blade', options);
    assert.deepEqual(r.roll.rolls, [13, 9]); assert.equal(r.roll.mode, mode);
    assert.equal(r.roll.kept, kept); assert.deepEqual(r.roll.discarded, discarded);
    assert.deepEqual(r.damage.rolls, [6]);
  }
  const c = setup(); attack(c); assert.deepEqual(resolve(c, 'blade', { advantage: true, disadvantage: true }).roll.rolls, [13]);
  // Seed 7 starts [1,2]: advantage must NOT apply natural-1 to the discarded die.
  const a = setup(7); attack(a); a.foe.setBase('ac', 4);
  const r = resolve(a, 'blade', { advantage: true }); assert.equal(r.roll.kept, 2); assert.equal(r.hit, true);
  // Seed 36 starts [20,19]: disadvantage must NOT crit on a discarded natural 20.
  const b = setup(36); attack(b); b.foe.setBase('ac', 1);
  const lower = resolve(b, 'blade', { disadvantage: true }); assert.equal(lower.roll.kept, 19); assert.equal(lower.crit, false);
});

test('save ties succeed, odd full damage halves down; failure deals full', () => {
  const c = setup(); save(c); const success = resolve(c, 'flame');
  assert.equal(success.kind, 'save'); assert.equal(success.roll.kept, 13); assert.equal(success.roll.total, 15);
  assert.equal(success.saved, true); assert.equal(success.hit, null); assert.equal(success.miss, false); assert.equal(success.crit, false);
  assert.deepEqual(success.damage.rolls, [3]); assert.equal(success.damage.full, 13); assert.equal(success.damage.amount, 6);
  const d = setup(); save(d, { dc: 16 }); const failure = resolve(d, 'flame');
  assert.equal(failure.saved, false); assert.equal(failure.damage.amount, 13);
  assert.deepEqual(d.seen.map(e => e.topic), ['pool.changed', 'combat.attack', 'combat.damage']);
});

test('saves use defender stats and never auto-fail, auto-pass or crit on natural extremes', () => {
  const c = setup(7); save(c); c.foe.setBase('save', 20); c.hero.setBase('save', -100);
  const r = resolve(c, 'flame'); assert.equal(r.roll.kept, 1); assert.equal(r.roll.total, 21);
  assert.equal(r.saved, true); assert.equal(r.crit, false); assert.equal(r.damage.rolls.length, 1);
  const d = setup(36); save(d); d.foe.setBase('save', -30); d.hero.setBase('save', 100);
  const s = resolve(d, 'flame'); assert.equal(s.roll.kept, 20); assert.equal(s.roll.total, -10);
  assert.equal(s.saved, false); assert.equal(s.crit, false); assert.deepEqual(s.damage.rolls, [6]); assert.equal(s.damage.amount, 16);
  const a = setup(); save(a); const advantage = resolve(a, 'flame', { advantage: true });
  assert.deepEqual(advantage.roll.rolls, [13, 9]); assert.equal(advantage.saved, true);
});

test('damage stats are computed and additive, negative totals clamp rather than heal', () => {
  const c = setup(); attack(c);
  c.hero.applyModifier({ source: 'buff', effects: [{ key: 'strength', type: 'flat', value: 5 }, { key: 'extra', type: 'percent', value: 50 }] });
  const r = resolve(c); assert.deepEqual(r.damage.stats.map(s => s.value), [9, 3]); assert.equal(r.damage.amount, 18);
  const d = setup(); attack(d, { damage: { count: 0, sides: 6, flat: -100 } });
  d.pools.damage('foe', 'health', 5, 'prior'); d.seen.length = 0;
  const z = resolve(d); assert.equal(z.damage.raw, -94); assert.equal(z.damage.amount, 0);
  assert.equal(d.pools.read('foe', 'health').current, 995);
  assert.deepEqual(d.seen.map(e => e.topic), ['combat.attack', 'combat.damage']);
});

test('source attribution, exact events, immutable payloads and pool depletion stay authoritative', () => {
  const c = setup(36); attack(c); c.pools.damage('foe', 'health', 995, 'fixture'); c.seen.length = 0;
  const r = resolve(c);
  assert.deepEqual(c.seen.map(e => e.topic), ['pool.changed', 'pool.depleted', 'combat.attack', 'combat.damage']);
  assert.deepEqual(c.seen[0].payload, { identity: 'foe', poolKey: 'health', previous: 5, current: 0, delta: -5, source: r.source });
  assert.deepEqual(JSON.parse(c.seen[0].payload.source.slice('combat:'.length)), { attacker: 'hero', attackKey: 'blade', crit: true });
  assert.equal(r.damage.amount, 17); assert.equal(r.damage.applied, 5);
  assert.equal(c.seen[2].payload, r); assert.equal(c.seen[3].payload, r); assert.ok(Object.isFrozen(r.damage.stats[0]));
  assert.throws(() => r.roll.rolls.push(9));
  c.random.restore(36); c.seen.length = 0; const again = resolve(c);
  assert.equal(again.damage.applied, 0); assert.equal(c.pools.read('foe', 'health').current, 0);
  assert.deepEqual(c.seen.map(e => e.topic), ['combat.attack', 'combat.damage']);
});

test('unknown references and invalid options fail clearly without combat publication', () => {
  for (const patch of [{ attackStat: 'typo' }, { defenseStat: 'typo' }, { damageStats: ['typo'] }, { pool: 'typo' }]) {
    const c = setup(); attack(c, patch); assert.throws(() => resolve(c), /Unknown definition/); assert.deepEqual(c.seen, []);
  }
  const c = setup(); attack(c);
  for (const options of [{ advantage: 1 }, { disadvantage: null }, { extra: true }, null, []]) {
    const state = c.random.snapshot(); assert.throws(() => resolve(c, 'blade', options)); assert.equal(c.random.snapshot(), state);
  }
  assert.throws(() => c.combat.resolve('blade', 'stranger', 'foe'), /identity/);
  assert.throws(() => c.combat.resolve('blade', 'hero', 'stranger'), /identity/);
  assert.throws(() => resolve(c, 'unknown'), /Unknown definition/);
  // Registered pool, but intentionally not opened: combat never materializes it.
  registerPool(c.poolRegistry, { key: 'closed', name: 'Closed', stat: 'maxHealth' });
  attack(c, { key: 'closed-attack', pool: 'closed' });
  assert.throws(() => resolve(c, 'closed-attack'), /Pool not open/);
  assert.deepEqual(c.seen, []);
  const d = setup(); save(d, { saveStat: 'typo' }); assert.throws(() => resolve(d, 'flame'), /Unknown definition/);
});

test('generic registry bypass, unsafe arithmetic and invalid services cannot bypass validation', () => {
  const c = setup(); attack(c);
  c.registry.register('bad', { key: 'bad', name: 'Bad', damage: {}, pool: 'health', saveStat: 'save', dc: 1, attackStat: 'bonus' });
  assert.throws(() => resolve(c, 'bad'), /Unknown combat field/);
  c.registry.register('mismatch', { ...c.registry.get('blade') }); assert.throws(() => resolve(c, 'mismatch'), /mismatch/);
  c.hero.setBase('bonus', Number.MAX_SAFE_INTEGER); const state = c.random.snapshot();
  assert.throws(() => resolve(c), /safe integer/); assert.equal(c.random.snapshot(), state);
  for (const patch of [{ random: {} }, { pools: {} }, { events: {} }, { registry: {} }, { targets: [] },
    { targets: new Map([['bad', {}]]) }, { targets: new Map([['a', c.hero], ['b', c.hero]]) }]) {
    assert.throws(() => new CombatSystem({ ...c.services, ...patch }));
  }
  assert.equal(c.combat.snapshot, undefined); assert.equal(CombatSystem.restore, undefined);
});

test('random snapshot/restore reproduces complete multi-resolution sequences exactly', () => {
  const c = setup(42); attack(c); save(c); const state = c.random.snapshot();
  const play = () => [resolve(c), resolve(c, 'blade', { advantage: true }), resolve(c, 'flame', { disadvantage: true })];
  const first = play(); const continuation = c.random.snapshot();
  assert.deepEqual(first[0].roll.rolls, [13]); assert.deepEqual(first[0].damage.rolls, [3]);
  // Resolution has no state of its own; restore only the random continuation.
  c.random.restore(state); const second = play();
  assert.deepEqual(second, first); assert.equal(c.random.snapshot(), continuation);
  assert.deepEqual(first[1].roll.rolls, [18, 14]); assert.deepEqual(first[1].damage.rolls, [2]);
  assert.deepEqual(first[2].roll.rolls, [11, 6]); assert.deepEqual(first[2].damage.rolls, [4]);
});
