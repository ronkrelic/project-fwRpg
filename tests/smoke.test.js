import test from 'node:test';
import assert from 'node:assert/strict';
import * as events from '../src/core/events.js';
import * as clock from '../src/core/clock.js';
import * as random from '../src/core/random.js';
import * as identity from '../src/core/identity.js';
import * as registry from '../src/core/registry.js';
import * as storage from '../src/core/storage.js';
import * as data from '../src/core/data.js';
import { readdir, readFile } from 'node:fs/promises';

test('every public core export remains importable', () => {
  for (const fn of [events.EventBus, clock.RealClock, clock.ManualClock, random.SeededRandom, identity.SerialIdGenerator,
    registry.DefinitionRegistry, storage.MemoryStorage, data.copyData, data.freezeData, data.assertKey]) assert.equal(typeof fn, 'function');
});
test('core remains a pure library with time confined to its injectable boundary', async () => {
  const root = new URL('../src/core/', import.meta.url);
  for (const name of await readdir(root)) {
    const source = await readFile(new URL(name, root), 'utf8');
    assert.doesNotMatch(source, /\b(?:window|document|localStorage|canvas|camera)\b/i, name);
    assert.doesNotMatch(source, /Math\.random\s*\(/, name);
    if (name !== 'clock.js') assert.doesNotMatch(source, /\bDate\b/, name);
  }
});
