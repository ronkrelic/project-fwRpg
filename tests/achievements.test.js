/**
 * Deterministic earned-only contracts. Fresh fixtures are deliberate: permanence
 * has no test-only revocation escape hatch. Integration lives in savegame.test.
 * @module tests/achievements
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { AchievementSystem, registerAchievement } from '../src/systems/achievements.js';

/** Build independent runtime state over two authored victories. */
function world() {
  const registry = new DefinitionRegistry(); const events = new EventBus();
  registerAchievement(registry, { key: 'first', name: 'First victory', description: 'Win once.' });
  registerAchievement(registry, { key: 'secret', name: 'Secret', description: 'Find it.', hidden: true });
  const services = { registry, events, keys: ['first', 'secret'] };
  return { registry, events, services, a: new AchievementSystem(services) };
}

test('achievements lifecycle isolates two characters and retains only earned keys', () => {
  const { a, services } = world();
  assert.deepEqual(a.list('hero'), []); assert.equal(a.has('hero', 'first'), false);
  assert.deepEqual(a.earn('hero', 'first'), { character: 'hero', key: 'first' });
  assert.equal(a.has('friend', 'first'), false); a.earn('friend', 'secret'); a.earn('hero', 'secret');
  assert.deepEqual(a.list('hero'), ['first', 'secret']); assert.deepEqual(a.list('friend'), ['secret']);
  const snapshot = a.snapshot(); const r = AchievementSystem.restore(JSON.parse(JSON.stringify(snapshot)), services);
  assert.deepEqual(r.snapshot(), snapshot); r.earn('friend', 'first');
  assert.deepEqual(a.list('friend'), ['secret']);
  assert.deepEqual(snapshot, { characters: [
    { character: 'hero', earned: ['first', 'secret'] }, { character: 'friend', earned: ['secret'] }
  ] });
  // No removal verb; use a fresh fixture or a prior snapshot for rollback.
  for (const name of ['unearn', 'unEarn', 'revoke', 'remove']) assert.equal(typeof a[name], 'undefined');
});

test('achievements unknown and repeat earns speak up without changing either character', () => {
  const { a, events } = world(); const seen = [];
  events.subscribe('achievement.earned', p => seen.push(p)); a.earn('hero', 'first');
  const before = a.snapshot();
  assert.throws(() => a.earn('hero', 'missing'), /Unknown achievement: missing/);
  assert.throws(() => a.earn('hero', 'first'), /already earned: first/);
  assert.throws(() => a.earn('', 'secret'), /Key/);
  assert.deepEqual(a.snapshot(), before); assert.equal(seen.length, 1);
});

test('achievements reads are pure detached frozen and carry hidden without policy', () => {
  const { a } = world(); const empty = a.snapshot();
  assert.equal(a.has('unseen', 'missing'), false); a.list('unseen'); a.catalog();
  assert.deepEqual(a.snapshot(), empty); a.earn('hero', 'first');
  const before = a.snapshot(); const list = a.list('hero'); const catalog = a.catalog();
  assert.ok(Object.isFrozen(list)); assert.ok(Object.isFrozen(catalog));
  assert.ok(catalog.every(Object.isFrozen)); assert.equal(catalog[1].hidden, true);
  assert.equal(Object.hasOwn(catalog[0], 'hidden'), false);
  assert.throws(() => list.push('secret')); assert.throws(() => { catalog[1].hidden = false; });
  const detached = a.snapshot(); detached.characters[0].earned.push('secret');
  a.has('hero', 'first'); a.list('friend'); a.catalog();
  assert.deepEqual(a.snapshot(), before); assert.equal(a.has('hero', 'secret'), false);
});

test('achievements publish frozen correct receipts synchronously after commit', () => {
  const { a, events } = world(); const seen = [];
  events.subscribe('achievement.earned', payload => seen.push({ payload, has: a.has(payload.character, payload.key), list: a.list(payload.character) }));
  const receipt = a.earn('hero', 'secret');
  assert.deepEqual(seen, [{ payload: { character: 'hero', key: 'secret' }, has: true, list: ['secret'] }]);
  assert.equal(seen[0].payload, receipt); assert.ok(Object.isFrozen(receipt));
  assert.throws(() => { receipt.key = 'first'; });
});

test('achievements throwing observer cannot undo commit or skip later observers', () => {
  const { a, events } = world(); const seen = [];
  events.subscribe('achievement.earned', () => { throw new Error('observer'); });
  events.subscribe('achievement.earned', p => seen.push(p));
  assert.doesNotThrow(() => a.earn('hero', 'first'));
  assert.equal(a.has('hero', 'first'), true); assert.equal(seen.length, 1);
  assert.throws(() => a.earn('hero', 'first'), /already earned/);
});

test('achievements observers may read but cannot reenter mutation or snapshot', () => {
  const { a, events } = world(); const errors = [];
  events.subscribe('achievement.earned', () => {
    // EventBus contains exceptions: collect actual outcomes and assert outside it.
    for (const action of [() => a.earn('friend', 'secret'), () => a.snapshot()]) {
      try { action(); } catch (error) { errors.push(error.message); }
    }
  });
  a.earn('hero', 'first'); assert.equal(errors.length, 2);
  assert.ok(errors.every(message => message.includes('progress')));
  assert.deepEqual(a.list('friend'), []); a.earn('friend', 'secret');
});

test('achievements registration and catalog reject malformed data before insertion', () => {
  const { registry, services } = world();
  for (const bad of [ {}, { key: 'bad', name: 'Bad' },
    { key: 'bad', name: 'Bad', description: 'x', hidden: 1 },
    { key: 'bad', name: 'Bad', description: 'x', progress: 2 } ]) {
    assert.throws(() => registerAchievement(registry, bad)); assert.equal(registry.has('bad'), false);
  }
  assert.throws(() => registerAchievement(registry, { key: 'first', name: 'x', description: 'x' }), /Duplicate/);
  const input = { key: 'visible', name: 'Visible', description: '', hidden: false };
  registerAchievement(registry, input); input.hidden = true;
  assert.equal(registry.get('visible').hidden, false);
  assert.throws(() => new AchievementSystem({ ...services, keys: ['missing'] }));
  assert.throws(() => new AchievementSystem({ ...services, keys: ['first', 'first'] }));
  assert.throws(() => new AchievementSystem());
  registry.register('wrong', { key: 'different', name: 'Wrong', description: '' });
  assert.throws(() => new AchievementSystem({ ...services, keys: ['wrong'] }), /mismatch/);
});

test('achievements restore rejects malformed history atomically and never replays events', () => {
  const { a, services, events } = world(); a.earn('hero', 'first');
  const before = a.snapshot(); const row = before.characters[0]; const seen = [];
  events.subscribe('achievement.earned', p => seen.push(p));
  for (const state of [ {}, { ...before, extra: true }, { characters: {} },
    { characters: [row, row] }, { characters: [{ character: '', earned: ['first'] }] },
    { characters: [{ character: 'hero', earned: [] }] },
    { characters: [{ character: 'hero', earned: ['first', 'first'] }] },
    { characters: [{ character: 'hero', earned: ['first', 'missing'] }] },
    { characters: [{ ...row, earnedAt: 0 }] } ]) {
    assert.throws(() => AchievementSystem.restore(state, services)); assert.deepEqual(a.snapshot(), before);
  }
  const r = AchievementSystem.restore(before, services); assert.deepEqual(r.snapshot(), before);
  assert.deepEqual(seen, []); r.earn('__proto__', 'secret');
  assert.equal(r.has('__proto__', 'secret'), true); assert.equal(a.has('__proto__', 'secret'), false);
});
