/** Settlement contracts: isolated worlds, plain cargo and real EventBus retirement. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { EntityRegistry } from '../src/systems/entities.js';
import { SettlementSystem } from '../src/systems/settlements.js';

/** Fresh services ensure tests cannot accidentally share authority state. */
function world() {
  const events = new EventBus(); const entities = new EntityRegistry({ events });
  const settlements = new SettlementSystem({ events, entities });
  return { events, entities, settlements };
}
const data = () => ({ name: 'Haven', kind: 'village', cargo: { nested: [false, 0, null, { verb: 'ignore' }] } });
const round = value => JSON.parse(JSON.stringify(value));

test('settlements: found mints independent unique identities and copies authored record verbatim', () => {
  const w = world(); const input = data(); const a = w.settlements.found(input);
  const b = w.settlements.found(input); const entity = w.entities.spawn('rat');
  assert.notEqual(a, b); assert.notEqual(a, entity); assert.equal(w.entities.lookup(a), null);
  assert.deepEqual(w.settlements.lookup(a), input); input.cargo.nested.push('later');
  assert.deepEqual(w.settlements.lookup(a), data()); assert.ok(Object.isFrozen(w.settlements.lookup(a).cargo.nested));
});
test('settlements: record reauthoring retains identity roster and catalog', () => {
  const w = world(); const s = w.settlements; const a = s.found(data()); const e = w.entities.spawn('rat');
  s.join(a, e); s.offer(a, { name: 'rest', parameters: { amount: 42 } });
  const next = { ...data(), name: 'New Haven', whatever: ['authored'] }; s.update(a, next);
  assert.deepEqual(s.lookup(a), next); assert.deepEqual(s.members(a), [e]); assert.equal(s.services(a).length, 1);
  assert.equal(s.count(), 1);
});
test('settlements: join leave many-to-many readers and counts have one roster authority', () => {
  const w = world(); const s = w.settlements; const a = s.found(data()); const b = s.found(data());
  const e = w.entities.spawn('rat'); const peer = w.entities.spawn('rat');
  s.join(a, e); s.join(b, e); s.join(a, peer);
  assert.deepEqual(s.settlements(e), [a, b]); assert.deepEqual(s.members(a), [e, peer]);
  assert.equal(s.count(a), 2); assert.deepEqual(s.counts(), { settlements: 2, members: 3, services: 0 });
  s.leave(a, e); assert.deepEqual(s.settlements(e), [b]); assert.deepEqual(s.members(a), [peer]);
  assert.throws(() => s.leave(a, e), /settlements.leave/); assert.throws(() => s.join(b, e), /settlements.join/);
});
test('settlements: join refuses unknown and non-population identities naming operation', () => {
  const w = world(); const s = w.settlements; const a = s.found(data());
  for (const identity of ['missing', 'item:1', a, null, 5]) assert.throws(() => s.join(a, identity), /settlements.join/);
  assert.deepEqual(s.members(a), []); assert.throws(() => s.leave(a, 'absent'), /settlements.leave/);
});
test('settlements: ordinary retirement silently drops all memberships with peers untouched', () => {
  const w = world(); const s = w.settlements; const a = s.found(data()); const b = s.found(data());
  const e = w.entities.spawn('rat'); const peer = w.entities.spawn('bat');
  s.join(a, e); s.join(b, e); s.join(a, peer); s.join(b, peer);
  const seen = []; w.events.subscribe('settlement.left', x => seen.push(x));
  w.entities.retire(e); assert.deepEqual(s.members(a), [peer]); assert.deepEqual(s.members(b), [peer]);
  assert.deepEqual(s.settlements(e), []); assert.deepEqual(seen, []);
});
test('settlements: dissolve clears roster catalog and identity without accumulating tombstones', () => {
  const w = world(); const s = w.settlements; const e = w.entities.spawn('rat'); const seen = [];
  w.events.subscribe('settlement.dissolved', x => seen.push(x)); let last;
  for (let i = 0; i < 20; i++) {
    last = s.found(data()); s.join(last, e); s.offer(last, { name: 'rest' }); s.dissolve(last);
    assert.equal(s.lookup(last), null); assert.deepEqual(s.settlements(e), []);
    assert.deepEqual(s.snapshot().records, []);
  }
  assert.equal(seen.length, 20); assert.ok(Object.isFrozen(seen[0].data.cargo));
  assert.deepEqual(s.counts(), { settlements: 0, members: 0, services: 0 });
  assert.notEqual(s.found(data()), last); assert.equal(w.entities.count(), 1);
});
test('settlements: mint high-water mark persists through empty save restore without collisions', () => {
  const w = world(); const s = w.settlements; const a = s.found(data()); s.dissolve(a);
  const r = SettlementSystem.restore(round(s.snapshot()), w); const next = r.found(data());
  assert.equal(next, 'settlement:2'); assert.notEqual(next, a);
  const again = SettlementSystem.restore(round(r.snapshot()), w);
  assert.equal(again.found(data()), 'settlement:3');
});
test('settlements: offer validates gates immutable entries and remove is explicit', () => {
  const w = world(); const s = w.settlements; const a = s.found(data());
  for (const bad of [{ name: 'x', gate: [{ type: 'unknown' }] }, { name: 'x', gate: {} },
    { name: 'x', gate: [{ type: 'hasItem', item: 'a', count: 0 }] }, { name: 'x', extra: 1 },
    { name: 'x', providers: [42] }, { name: 'x', parameters: () => 1 }]) assert.throws(() => s.offer(a, bad));
  const input = { name: 'rest', providers: ['nonexistent:provider'], parameters: { gate: 'not a gate', amount: -99, nested: [1] } };
  s.offer(a, input); input.parameters.nested.push(2); const entry = s.services(a)[0];
  assert.deepEqual(entry.parameters.nested, [1]); assert.ok(Object.isFrozen(entry.parameters.nested));
  assert.throws(() => { entry.parameters.nested.push(3); }); assert.throws(() => s.offer(a, input), /settlements.offer/);
  s.remove(a, 'rest'); assert.deepEqual(s.services(a), []); assert.throws(() => s.remove(a, 'rest'), /settlements.remove/);
});
// Each dialogue condition executes independently and must reject missing facts.
for (const [guard, yes, no] of [
  [{ type: 'flag', flag: 'open' }, { flags: { open: true } }, { flags: { open: false } }],
  [{ type: 'flag', flag: 'open', value: null }, { flags: { open: null } }, { flags: { open: true } }],
  [{ type: 'statAtLeast', stat: 'level', value: 2 }, { stats: { level: 2 } }, { stats: { level: 1 } }],
  [{ type: 'statAtMost', stat: 'level', value: 2 }, { stats: { level: 2 } }, { stats: { level: 3 } }],
  [{ type: 'hasItem', item: 'key', count: 2 }, { items: { key: 2 } }, { items: { key: 1 } }],
  [{ type: 'currencyAtLeast', currency: 'gold', amount: 2 }, { currencies: { gold: 2 } }, { currencies: { gold: 1 } }],
  [{ type: 'questActive', quest: 'q' }, { activeQuests: ['q'] }, { activeQuests: [] }],
  [{ type: 'questCompleted', quest: 'q' }, { completedQuests: ['q'] }, { completedQuests: [] }],
  [{ type: 'questNotStarted', quest: 'q' }, { activeQuests: [], completedQuests: [] }, { activeQuests: ['q'], completedQuests: [] }]
]) test('settlements: services gate ' + guard.type + JSON.stringify(guard), () => {
  const w = world(); const s = w.settlements; const a = s.found(data());
  const entry = { name: 'gated', gate: [guard], parameters: { value: ['opaque', false, 0, null] } };
  s.offer(a, entry); assert.deepEqual(s.services(a, yes), [entry]);
  assert.deepEqual(s.services(a, no), []); assert.deepEqual(s.services(a, {}), []);
});
test('settlements: full record roster catalog round trip is fresh silent and future retirement linked', () => {
  const a = world(); const s = a.settlements; const town = s.found(data()); const e = a.entities.spawn('rat');
  s.join(town, e); s.offer(town, { name: 'rest', providers: ['unresolved'], parameters: { nested: [1, null] } });
  const saved = round(s.snapshot()); const b = world();
  b.entities = EntityRegistry.restore(round(a.entities.snapshot()), b);
  const seen = []; for (const topic of ['founded', 'updated', 'joined', 'left', 'offered', 'removed', 'dissolved']) b.events.subscribe('settlement.' + topic, x => seen.push(x));
  const r = SettlementSystem.restore(saved, b); assert.notEqual(r, s); assert.deepEqual(r.snapshot(), saved);
  assert.deepEqual(r.lookup(town), data()); assert.deepEqual(r.members(town), [e]); assert.deepEqual(r.services(town), s.services(town));
  assert.deepEqual(seen, []); b.entities.retire(e); assert.deepEqual(r.members(town), []); assert.deepEqual(seen, []);
  assert.deepEqual(s.snapshot(), saved); assert.equal(r.found(data()), 'settlement:2');
});
test('settlements: malformed restore refuses before subscribing or altering live state', () => {
  const w = world(); const s = w.settlements; const a = s.found(data()); const e = w.entities.spawn('rat'); s.join(a, e);
  const save = s.snapshot();
  const bad = [null, {}, { ...save, history: [] }, { ...save, records: [...save.records, ...save.records] },
    { ...save, identity: { prefix: 'settlement', nextSerial: 1 } },
    { ...save, records: [{ ...save.records[0], members: [e, e] }] },
    { ...save, records: [{ ...save.records[0], members: ['item:1'] }] },
    { ...save, records: [{ ...save.records[0], catalog: [{ name: 'x' }, { name: 'x' }] }] }];
  let subscriptions = 0; const services = { ...w, events: { publish() {}, subscribe() { subscriptions++; } } };
  for (const data of bad) assert.throws(() => SettlementSystem.restore(data, services));
  assert.equal(subscriptions, 0); assert.deepEqual(s.snapshot(), save);
});
test('settlements: all ordinary receipts frozen after commit and reentrant writes refused', () => {
  const w = world(); const s = w.settlements; const seen = []; const errors = [];
  for (const topic of ['founded', 'updated', 'joined', 'left', 'offered', 'removed', 'dissolved']) w.events.subscribe('settlement.' + topic, receipt => {
    assert.ok(Object.isFrozen(receipt)); seen.push(topic);
    try { s.found(data()); } catch (error) { errors.push(error.message); }
    throw new Error('isolated observer');
  });
  const a = s.found(data()); const e = w.entities.spawn('rat');
  s.update(a, { ...data(), name: 'Renamed' }); s.join(a, e); s.leave(a, e);
  s.offer(a, { name: 'rest' }); s.remove(a, 'rest'); s.dissolve(a);
  assert.deepEqual(seen, ['founded', 'updated', 'joined', 'left', 'offered', 'removed', 'dissolved']);
  assert.equal(errors.length, 7); for (const error of errors) assert.match(error, /settlements.found.*progress/);
  assert.equal(s.count(), 0);
});
