import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';

test('definitions are isolated and deeply immutable', () => {
  const registry = new DefinitionRegistry(); const input = { stack: 10, stats: { power: 2 }, tags: ['tool'] };
  const stored = registry.register('tool', input); input.stats.power = 99; input.tags.push('changed');
  assert.equal(registry.has('tool'), true); assert.equal(registry.has('missing'), false);
  assert.equal(registry.get('tool'), stored); assert.equal(stored.stats.power, 2);
  assert.deepEqual(stored.tags, ['tool']); assert.throws(() => { stored.stats.power = 4; }, TypeError);
  assert.throws(() => stored.tags.push('x'), TypeError);
});
test('duplicate, unknown, invalid definitions and keys have clear errors', () => {
  const registry = new DefinitionRegistry(); registry.register('__proto__', { valid: true });
  assert.equal(registry.get('__proto__').valid, true);
  assert.throws(() => registry.register('__proto__', {}), /Duplicate definition/);
  assert.throws(() => registry.get('absent'), /Unknown definition: absent/);
  for (const value of [null, [], 3, { fn() {} }]) assert.throws(() => registry.register('bad', value));
  assert.equal(registry.has('bad'), false);
  assert.throws(() => registry.has('')); assert.throws(() => registry.get(null));
});
