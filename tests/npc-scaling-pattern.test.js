/**
 * NPC scaling dissolves into population identity, leveling notifications and stats.
 * The game owns this table and subscription; no framework formula or second stat
 * writer exists. Only public shipped APIs are exercised, without internal mocks.
 * @module tests/npc-scaling-pattern
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';
import { DEFAULT_MANIFEST } from '../src/systems/savegame.js';

// Authored desired bases, not cached current values or framework-owned growth.
const policy = {
  2: { scout: { hp: 30, attack: 6 }, guard: { hp: 70, attack: 12 } },
  3: { scout: { hp: 45, attack: 9 }, guard: { hp: 100, attack: 18 } }
};

/** Create real authorities; game-owned bindings associate identities with blocks. */
function world() {
  const events = new EventBus();
  const registry = new DefinitionRegistry();
  registerStat(registry, { key: 'hp', name: 'HP', base: 10, integer: true, min: 0 });
  registerStat(registry, { key: 'attack', name: 'Attack', base: 2, integer: true });
  registerCurve(registry, { key: 'hero', name: 'Hero', thresholds: [0, 10, 30], growth: [[], [], []] });
  const block = prefix => new StatBlock({ registry, events,
    ids: new SerialIdGenerator(prefix), keys: ['hp', 'attack'] });
  const player = block('player');
  const leveling = new LevelState({ registry, stats: player, events, curve: 'hero' });
  const entities = new EntityRegistry({ events });
  const npcs = ['scout', 'guard'].map(kind => ({
    identity: entities.spawn(kind).identity, stats: block(kind)
  }));
  // A non-scaling recipe proves re-authoring bases retains stats-owned modifiers.
  npcs[0].stats.applyModifier({ id: 'blessing', source: 'shrine',
    effects: [{ key: 'attack', type: 'flat', value: 3 }] });
  return { events, registry, player, leveling, entities, npcs };
}

/** Bind game policy to the player's event lane, never mutate its linked block. */
function bind(w, seen) {
  // This bus is the player's lane: level.gained carries a curve, not actor ID.
  // Multi-player games must route lanes explicitly, not infer identity from curve.
  return w.events.subscribe('level.gained', gain => {
    seen.push(gain.level);
    for (const npc of w.npcs) {
      const record = w.entities.lookup(npc.identity);
      const bases = record && policy[gain.level]?.[record.kind];
      if (!bases) continue;
      for (const [key, value] of Object.entries(bases)) npc.stats.setBase(key, value);
    }
  });
}

test('npc scaling pattern: population identity and stats remain separate authorities', () => {
  const w = world();
  assert.equal(w.entities.count(), 2);
  for (const npc of w.npcs) {
    assert.equal(w.entities.exists(npc.identity), true);
    assert.deepEqual(Object.keys(w.entities.lookup(npc.identity)).sort(), ['identity', 'kind']);
    assert.equal(npc.stats.getBase('hp'), 10);
    assert.equal(npc.stats.get('hp'), 10);
  }
  assert.equal(w.npcs[0].stats.get('attack'), 5);
  assert.equal(DEFAULT_MANIFEST.entries.length, 25);
  assert.equal(DEFAULT_MANIFEST.entries.some(entry => /scaling/i.test(entry.key)), false);
});

test('npc scaling pattern: real level event re-authors independent NPC bases and preserves recipes', () => {
  const w = world(); const seen = []; bind(w, seen);
  const playerBefore = w.player.snapshot();
  w.leveling.grantXp(9);
  assert.deepEqual(seen, []);
  assert.equal(w.npcs[0].stats.get('hp'), 10);
  w.leveling.grantXp(1);
  assert.deepEqual(seen, [2]);
  assert.equal(w.leveling.level, 2);
  assert.equal(w.npcs[0].stats.getBase('hp'), 30);
  assert.equal(w.npcs[0].stats.get('hp'), 30);
  assert.equal(w.npcs[0].stats.getBase('attack'), 6);
  assert.equal(w.npcs[0].stats.get('attack'), 9);
  assert.equal(w.npcs[1].stats.get('hp'), 70);
  assert.equal(w.npcs[1].stats.get('attack'), 12);
  assert.deepEqual(w.player.snapshot(), playerBefore);
  // Independently authored NPC blocks cannot accidentally share mutable bases.
  w.npcs[0].stats.setBase('hp', 31);
  assert.equal(w.npcs[1].stats.get('hp'), 70);
});

test('npc scaling pattern: crossed levels use event level and absolute policy without compounding', () => {
  const w = world(); const seen = []; bind(w, seen);
  w.leveling.grantXp(30);
  assert.deepEqual(seen, [2, 3]);
  assert.equal(w.npcs[0].stats.get('hp'), 45);
  assert.equal(w.npcs[0].stats.get('attack'), 12);
  assert.equal(w.npcs[1].stats.get('hp'), 100);
  assert.equal(w.npcs[1].stats.get('attack'), 18);
  assert.equal(w.leveling.grantXp(100), 0);
  assert.deepEqual(seen, [2, 3]);
});

test('npc scaling pattern: unsubscribing leaves leveling and NPC stats independent', () => {
  const w = world(); const seen = []; const stop = bind(w, seen);
  w.leveling.grantXp(10); stop();
  w.leveling.grantXp(20);
  assert.equal(w.leveling.level, 3);
  assert.deepEqual(seen, [2]);
  assert.equal(w.npcs[0].stats.get('hp'), 30);
  assert.equal(w.npcs[1].stats.get('hp'), 70);
});

test('npc scaling pattern: JSON restore preserves authored numbers and rebinds future policy', () => {
  const w = world(); bind(w, []); w.leveling.grantXp(10);
  // Save BETWEEN operations. Bindings are game data; each block saves itself.
  const saved = JSON.parse(JSON.stringify({ entities: w.entities.snapshot(),
    player: w.player.snapshot(), leveling: w.leveling.snapshot(),
    npcs: w.npcs.map(npc => ({ identity: npc.identity, stats: npc.stats.snapshot() })) }));
  const events = new EventBus(); const observed = [];
  events.subscribe('level.gained', gain => observed.push(gain.level));
  const services = { registry: w.registry, events };
  const player = StatBlock.restore(saved.player, services);
  const restored = { ...services, player,
    entities: EntityRegistry.restore(saved.entities, { events }),
    leveling: LevelState.restore(saved.leveling, { ...services, stats: player }),
    npcs: saved.npcs.map(npc => ({ identity: npc.identity,
      stats: StatBlock.restore(npc.stats, services) })) };
  assert.deepEqual(observed, []); // Restore never replays growth or policy.
  for (let i = 0; i < w.npcs.length; i++) {
    const npc = restored.npcs[i];
    assert.notEqual(npc.stats, w.npcs[i].stats);
    assert.deepEqual(npc.stats.snapshot(), w.npcs[i].stats.snapshot());
    assert.equal(restored.entities.exists(npc.identity), true);
  }
  assert.equal(restored.npcs[0].stats.get('attack'), 9);
  assert.equal(restored.npcs[1].stats.get('hp'), 70);
  bind(restored, []); restored.leveling.grantXp(20);
  assert.deepEqual(observed, [3]);
  assert.equal(restored.npcs[0].stats.get('attack'), 12);
  assert.equal(restored.npcs[1].stats.get('hp'), 100);
  assert.equal(w.npcs[0].stats.get('attack'), 9); // Old graph stays untouched.
  assert.equal(w.leveling.level, 2);
});
