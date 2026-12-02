/**
 * World interaction dissolves into population, authored minds and game-side effects.
 * Input, space and the looked-at object belong to the game, like targeting's
 * unsaved moment. Dialogue-dialect guards consume facts, never measure the world.
 * No interaction authority, dispatch table, bond, roster or history is created.
 * These proofs compose real public APIs without mocking framework internals.
 * @module tests/world-interaction-pattern
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { MindSystem, registerBehavior } from '../src/systems/minds.js';
import { DEFAULT_MANIFEST } from '../src/systems/savegame.js';

// The same plain condition vocabulary used by dialogue and settlement services.
// Permission is a fresh game-supplied fact, not an interaction-owned flag store.
const gate = [{ type: 'flag', flag: 'permitted' }];

/** Create live individuals and registered kind behaviors, not object components. */
function world() {
  const events = new EventBus(); const registry = new DefinitionRegistry();
  const entities = new EntityRegistry({ events });
  for (const [key, verb] of [['lever', 'pull'], ['bell', 'ring']]) {
    registerBehavior(registry, { key, entry: 'idle', states: [
      { key: 'idle', intent: null, transitions: [{ next: 'ready', conditions: gate }] },
      { key: 'ready', intent: { verb }, transitions: [
        { next: 'idle', conditions: [{ type: 'flag', flag: 'permitted', value: false }] }
      ] }
    ] });
  }
  const lever = entities.spawn('lever'); const bell = entities.spawn('bell');
  const minds = new MindSystem({ registry, entities, events });
  return { events, registry, entities, minds, lever, bell };
}

/** Capture only the two legitimate authorities, never a dispatcher save adapter. */
function snapshot(w) {
  return { entities: w.entities.snapshot(), minds: w.minds.snapshot() };
}

/** Resolve a transient object from the game's own spatial data and apply its verb.
 * @param {object} w Real framework graph. @param {object} game Test-owned world.
 * @param {number} position Game input. @param {boolean} permitted Current facts.
 * @returns {*} Authored intent, or null when no object or permission is present.
 */
function interact(w, game, position, permitted) {
  // No framework spatial query: neither the object nor position enters an intent.
  const identity = game.positions.get(position);
  if (!identity) return null;
  const intent = w.minds.think(identity, { flags: { permitted } });
  // Effects and eventual prompts are game-side. This table is NOT framework data.
  // Recheck the current permission at this boundary: a saved mind cursor is not
  // permission, and a missing fact must never authorize a stale ready intent.
  if (permitted === true && intent) game.handlers[intent.verb](identity);
  return intent;
}

/** Local handlers own all effects; rebuilding this view never replays an effect. */
function gameFor(w) {
  const game = { positions: new Map([[2, w.lever], [7, w.bell]]), opened: [], rang: [] };
  game.handlers = {
    pull: identity => game.opened.push(identity),
    ring: identity => game.rang.push(identity)
  };
  return game;
}

test('world interaction pattern: game resolves live object and minds emit only authored verb', () => {
  const w = world(); const game = gameFor(w);
  assert.equal(w.entities.count(), 2);
  assert.deepEqual(w.entities.lookup(w.lever), { identity: w.lever, kind: 'lever' });
  const before = snapshot(w);
  assert.equal(interact(w, game, 99, true), null);
  assert.deepEqual(snapshot(w), before);
  const intent = interact(w, game, 2, true);
  assert.deepEqual(intent, { verb: 'pull' }); assert.ok(Object.isFrozen(intent));
  assert.deepEqual(game.opened, [w.lever]); assert.deepEqual(game.rang, []);
  assert.deepEqual(w.entities.snapshot(), before.entities);
});

test('world interaction pattern: dialogue-dialect permission refuses without a game effect', () => {
  const w = world(); const game = gameFor(w);
  assert.equal(interact(w, game, 2, false), null);
  assert.deepEqual(game.opened, []);
  assert.deepEqual(interact(w, game, 2, true), { verb: 'pull' });
  assert.equal(interact(w, game, 2, false), null);
  assert.deepEqual(game.opened, [w.lever]); // Revocation cannot execute a stale verb.
  assert.deepEqual(w.minds.snapshot(), { states: [[w.lever, 'idle']] });
  const fresh = world();
  assert.equal(fresh.minds.think(fresh.lever, {}), null); // Missing is not true.
});

test('world interaction pattern: two kinds route by verb data to game-owned handlers', () => {
  const w = world(); const game = gameFor(w);
  assert.deepEqual(interact(w, game, 7, true), { verb: 'ring' });
  assert.deepEqual(interact(w, game, 2, true), { verb: 'pull' });
  assert.deepEqual(game.rang, [w.bell]); assert.deepEqual(game.opened, [w.lever]);
  // Swapping only game placement changes the object, not behavior or dispatch code.
  game.positions.set(2, w.bell);
  interact(w, game, 2, true);
  assert.deepEqual(game.rang, [w.bell, w.bell]);
  assert.deepEqual(game.opened, [w.lever]);
});

test('world interaction pattern: one think takes one edge and emits no autonomous effects', () => {
  const w = world(); const seen = [];
  registerBehavior(w.registry, { key: 'sign', entry: 'idle', states: [
    { key: 'idle', intent: null, transitions: [{ next: 'offer', conditions: gate }] },
    { key: 'offer', intent: { verb: 'read' }, transitions: [{ next: 'finished' }] },
    { key: 'finished', intent: null }
  ] });
  const sign = w.entities.spawn('sign');
  w.events.subscribe('mind.transitioned', receipt => seen.push(receipt));
  assert.deepEqual(w.minds.think(sign, { flags: { permitted: true } }), { verb: 'read' });
  assert.deepEqual(w.minds.snapshot(), { states: [[sign, 'offer']] });
  assert.equal(seen.length, 1); assert.ok(Object.isFrozen(seen[0]));
  assert.equal(seen[0].identity, sign); assert.equal(seen[0].state, 'offer');
  // Reading a cursor never schedules a second edge; only the next explicit call can.
  assert.equal(w.minds.think(sign, {}), null);
  assert.equal(seen.length, 2); assert.equal(seen[1].state, 'finished');
});

test('world interaction pattern: repeated effects leave only population and one mind cursor', () => {
  const w = world(); const game = gameFor(w); const seen = [];
  interact(w, game, 2, true);
  const before = snapshot(w);
  w.events.subscribe('mind.transitioned', receipt => seen.push(receipt));
  for (let i = 0; i < 20; i++) interact(w, game, 2, true);
  assert.equal(game.opened.length, 21);
  assert.deepEqual(snapshot(w), before); assert.deepEqual(seen, []);
  assert.deepEqual(w.minds.snapshot(), { states: [[w.lever, 'ready']] });
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.equal(DEFAULT_MANIFEST.entries.some(entry => /interaction|dispatcher/i.test(entry.key)), false);
});

test('world interaction pattern: JSON restore has no interaction residue or effect replay', () => {
  const w = world(); const game = gameFor(w);
  interact(w, game, 2, true); interact(w, game, 7, true);
  const saved = JSON.parse(JSON.stringify(snapshot(w)));
  assert.deepEqual(Object.keys(saved), ['entities', 'minds']);
  assert.deepEqual(saved.minds, { states: [[w.lever, 'ready'], [w.bell, 'ready']] });
  const events = new EventBus(); const seen = [];
  for (const topic of ['entity.spawned', 'entity.retired', 'mind.transitioned']) {
    events.subscribe(topic, receipt => seen.push(receipt));
  }
  const entities = EntityRegistry.restore(saved.entities, { events });
  const minds = MindSystem.restore(saved.minds, { registry: w.registry, entities, events });
  const restored = { ...w, entities, minds, events }; const nextGame = gameFor(restored);
  assert.notEqual(entities, w.entities); assert.notEqual(minds, w.minds);
  assert.deepEqual(snapshot(restored), saved); assert.deepEqual(seen, []);
  assert.deepEqual(nextGame.opened, []); assert.deepEqual(nextGame.rang, []);
  // Placement must be re-derived by the game; no target, prompt or effect was saved.
  nextGame.positions.clear(); assert.equal(interact(restored, nextGame, 2, true), null);
  nextGame.positions.set(2, w.lever);
  assert.equal(interact(restored, nextGame, 2, false), null);
  assert.deepEqual(nextGame.opened, []);
  interact(restored, nextGame, 2, true);
  assert.deepEqual(nextGame.opened, [w.lever]);
  assert.deepEqual(snapshot(restored), saved);
  assert.deepEqual(snapshot(w), saved); // The old graph and its game remain untouched.
  assert.deepEqual(game.opened, [w.lever]); assert.deepEqual(game.rang, [w.bell]);
});
