import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStorage } from '../src/core/storage.js';
import { ManualClock } from '../src/core/clock.js';
import { SeededRandom } from '../src/core/random.js';

test('storage round-trips deterministic state with independent copies', async () => {
  const storage = new MemoryStorage(); const clock = new ManualClock(30); const rng = new SeededRandom(7);
  const value = { time: clock.now(), roll: rng.next(), items: [{ id: 'item:1' }] };
  await storage.save('save', value); value.items[0].id = 'changed';
  const loaded = await storage.load('save'); assert.equal(loaded.items[0].id, 'item:1');
  loaded.items.length = 0; assert.equal((await storage.load('save')).items.length, 1);
  assert.equal(loaded.time, 30); assert.equal(loaded.roll, new SeededRandom(7).next());
});
test('missing, null, overwrite, remove and instance isolation', async () => {
  const storage = new MemoryStorage(); assert.equal(await storage.load('x'), undefined);
  await storage.save('x', null); assert.equal(await storage.load('x'), null);
  await storage.save('x', false); assert.equal(await storage.load('x'), false);
  assert.equal(await new MemoryStorage().load('x'), undefined);
  assert.equal(await storage.remove('x'), true); assert.equal(await storage.remove('x'), false);
});
test('invalid writes reject atomically and invalid keys reject', async () => {
  const storage = new MemoryStorage(); await storage.save('x', 1);
  await assert.rejects(storage.save('x', { unsupported: undefined }), TypeError);
  assert.equal(await storage.load('x'), 1);
  await assert.rejects(storage.save('', 1)); await assert.rejects(storage.load('')); await assert.rejects(storage.remove(null));
});
