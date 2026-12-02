/**
 * Transaction coordinator proofs: real state, real EventBus observations, explicit
 * order, and unchanged banking behavior. The single labeled counter fixture is
 * intentionally not a second inventory implementation. No timing or randomness.
 * @module tests/transactions
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { runTransaction } from '../src/core/transactions.js';
import { EventBus } from '../src/core/events.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { BankingSystem } from '../src/systems/banking.js';
import { TestCounterAuthority } from './fixtures/transaction-authority.js';

/** Real ledger fixture: one authority for stock, currency and unique item data. */
function world() {
  const events = new EventBus(); const registry = new DefinitionRegistry();
  registerItem(registry, { key: 'ore', name: 'Ore', stackable: true, maxStack: 10 });
  registerItem(registry, { key: 'fish', name: 'Fish', stackable: true, maxStack: 10 });
  registerItem(registry, { key: 'tool', name: 'Tool', stackable: false });
  const items = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('pack') });
  items.add('ore', 4); items.setCurrency('gold', 8);
  const tool = items.create('tool', { durability: 0, maximum: 3, inscription: { text: 'Keep' } });
  return { events, registry, items, tool };
}
/** Name every enrollment so a refusal identifies the requested operation. */
function operation(name, authority, request) { return { name, authority, request }; }
/** Observe ordinary item events only; fixture setup has already finished. */
function notices(events) {
  const seen = [];
  for (const topic of ['item.added', 'item.removed', 'item.updated', 'currency.changed', 'ledger.restored', 'counter.changed', 'bank.transferred', 'tx.committed']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  return seen;
}

test('transactions: mid-enrollment refusal leaves earlier real plans uninstalled and event-free', () => {
  const { items, events } = world(); const seen = notices(events); const before = items.snapshot();
  const counter = new TestCounterAuthority(events);
  assert.throws(() => runTransaction([
    operation('ore debit', items, [{ type: 'remove', item: 'ore', count: 2 }]),
    operation('counter debit', counter, -1)
  ]), /counter debit: Counter debit refused/);
  assert.deepEqual(items.snapshot(), before); assert.equal(counter.value, 0); assert.deepEqual(seen, []);
  // Refusal releases lifetime guards; a later ordinary mutation is still legal.
  items.remove('ore', 1); assert.equal(items.count('ore'), 3);
});

test('transactions: install ALL then publish ALL in enrollment order', () => {
  const events = new EventBus(); const trace = [];
  const a = new TestCounterAuthority(events, trace, 'a');
  const b = new TestCounterAuthority(events, trace, 'b');
  const views = [];
  events.subscribe('counter.changed', payload => views.push([a.value, b.value, payload.value]));
  runTransaction([operation('b first', b, 2), operation('a second', a, 1)]);
  assert.deepEqual(trace, ['install b', 'install a', 'publish b', 'publish a']);
  assert.deepEqual(views, [[1, 2, 2], [1, 2, 1]]);
});

test('transactions: opaque plans are frozen and planning alone changes no state or events', () => {
  const { items, events, tool } = world(); const seen = notices(events); const before = items.snapshot();
  const input = [{ type: 'updateInstanceData', serial: tool.serial, data: { durability: 3 } }];
  const plan = items.planTransaction(input);
  assert.ok(Object.isFrozen(plan)); assert.deepEqual(Object.keys(plan), []);
  assert.throws(() => { plan.draft = {}; }, TypeError);
  input[0].data.durability = 999;
  assert.deepEqual(items.snapshot(), before); assert.deepEqual(seen, []);
  const counter = new TestCounterAuthority(events);
  assert.ok(Object.isFrozen(counter.planTransaction(1))); assert.equal(counter.value, 0);
});

test('transactions: zero enrollments is a successful no-op and validation-only is event-free', () => {
  const { items, events } = world(); const before = items.snapshot(); const seen = notices(events);
  assert.equal(runTransaction([]), undefined);
  assert.equal(runTransaction([], { validateOnly: true }), undefined);
  runTransaction([operation('preview', items, [{ type: 'remove', item: 'ore', count: 1 }])], { validateOnly: true });
  assert.deepEqual(items.snapshot(), before); assert.deepEqual(seen, []);
});

test('transactions: nesting during planning refuses before any install', () => {
  const { items, events } = world(); const before = items.snapshot(); const seen = notices(events);
  class NestedPlanner extends TestCounterAuthority {
    planTransaction() { runTransaction([]); }
  }
  assert.throws(() => runTransaction([
    operation('first', items, [{ type: 'remove', item: 'ore', count: 1 }]),
    operation('nested planner', new NestedPlanner(events), 1)
  ]), /nested planner:.*nesting refused/);
  assert.deepEqual(items.snapshot(), before); assert.deepEqual(seen, []);
});

test('transactions: nesting during installation refuses; valid installation still finishes', () => {
  const events = new EventBus(); let refused = false;
  class NestedInstaller extends TestCounterAuthority {
    installTransaction(plan) {
      assert.throws(() => runTransaction([]), /nesting refused/); refused = true;
      super.installTransaction(plan);
    }
  }
  const counter = new NestedInstaller(events);
  runTransaction([operation('install probe', counter, 1)]);
  assert.equal(refused, true); assert.equal(counter.value, 1);
});

test('transactions: linked mutation and nested commits refuse throughout publication', () => {
  const { items, events, tool } = world(); const counter = new TestCounterAuthority(events);
  const checks = [];
  // Assertions are recorded OUTSIDE listeners: EventBus deliberately catches them.
  events.subscribe('item.removed', () => {
    for (const mutate of [() => items.add('ore', 1), () => items.remove('ore', 1),
      () => items.create('tool'), () => items.removeInstance(tool.serial),
      () => items.importInstance(tool), () => items.updateInstanceData(tool.serial, {}),
      () => items.setCurrency('gold', 0), () => items.changeCurrency('gold', 1),
      () => items.setCapacityExemptions('probe', []),
      () => items.exchangeStack('ore', 1, 'gold', -1), () => counter.set(9),
      () => runTransaction([])]) {
      try { mutate(); checks.push('unexpected mutation'); }
      catch (error) { checks.push(/progress/.test(error.message)); }
    }
  });
  runTransaction([operation('debit', items, [{ type: 'remove', item: 'ore', count: 1 }]), operation('credit', counter, 1)]);
  assert.deepEqual(checks, Array(12).fill(true));
  assert.equal(items.count('ore'), 3); assert.equal(counter.value, 1);
  assert.equal(items.currency('gold'), 8); assert.deepEqual(items.getInstance(tool.serial), tool);
});

test('transactions: all enrolled peers are guarded even during an earlier planner', () => {
  const { items, events } = world(); const before = items.snapshot();
  class MutatingPlanner extends TestCounterAuthority {
    planTransaction() { items.remove('ore', 1); }
  }
  assert.throws(() => runTransaction([
    operation('bad planner', new MutatingPlanner(events), 1),
    operation('later peer', items, [])
  ]), /bad planner:.*progress/);
  assert.deepEqual(items.snapshot(), before);
});

test('transactions: throwing observer does not undo installs or skip later normal publication', () => {
  const { items, events } = world(); const counter = new TestCounterAuthority(events);
  const seen = notices(events);
  events.subscribe('item.removed', () => { throw new Error('observer failure'); });
  runTransaction([operation('debit', items, [{ type: 'remove', item: 'ore', count: 2 }]), operation('credit', counter, 7)]);
  assert.equal(items.count('ore'), 2); assert.equal(counter.value, 7);
  assert.deepEqual(seen.map(row => row.topic), ['item.removed', 'counter.changed']);
  assert.ok(seen.every(row => Object.isFrozen(row.payload)));
});

test('transactions: CROSS-AUTHORITY GENERALITY real items plus minimal test-double counter', () => {
  const { items, events } = world(); const counter = new TestCounterAuthority(events); const views = [];
  for (const topic of ['item.removed', 'counter.changed']) {
    events.subscribe(topic, () => views.push([topic, items.count('ore'), counter.value]));
  }
  runTransaction([operation('real inventory debit', items, [{ type: 'remove', item: 'ore', count: 2 }]), operation('independent counter credit', counter, 5)]);
  assert.deepEqual(views, [['item.removed', 2, 5], ['counter.changed', 2, 5]]);
  const before = items.snapshot();
  assert.throws(() => runTransaction([operation('counter first', counter, 1),
    operation('real refusal', items, [{ type: 'remove', item: 'ore', count: 99 }])]), /real refusal: remove ore/);
  assert.equal(counter.value, 5); assert.deepEqual(items.snapshot(), before); assert.equal(views.length, 2);
});

test('transactions: COMPOUND DRY RUN removal addition and same-serial data update have no observable window', () => {
  const { items, events, tool } = world(); const views = []; const seen = notices(events);
  for (const topic of ['item.removed', 'item.added', 'item.updated']) {
    events.subscribe(topic, () => views.push({ topic, ore: items.count('ore'), fish: items.count('fish'), tool: items.getInstance(tool.serial) }));
  }
  const data = { ...tool.data, inscription: { ...tool.data.inscription }, durability: 3 };
  // Generic commands only: this is NOT the later fishing or repair pattern build.
  runTransaction([
    operation('materials out', items, [{ type: 'remove', item: 'ore', count: 2 }]),
    operation('yield in', items, [{ type: 'add', item: 'fish', count: 1 }]),
    operation('wear fixed', items, [{ type: 'updateInstanceData', serial: tool.serial, data }])
  ]);
  data.inscription.text = 'caller edit';
  assert.equal(views.length, 3);
  for (const view of views) {
    assert.equal(view.ore, 2); assert.equal(view.fish, 1); assert.equal(view.tool.serial, tool.serial);
    assert.equal(view.tool.key, tool.key); assert.equal(view.tool.data.durability, 3);
    assert.equal(view.tool.data.inscription.text, 'Keep');
  }
  assert.deepEqual(seen.map(row => row.topic), ['item.removed', 'item.added', 'item.updated']);
  assert.ok(Object.isFrozen(seen[2].payload.data.inscription));
  assert.equal(tool.data.durability, 0); // Immutable old views stay old.
});

test('transactions: late invalid instance data discards earlier same-ledger removals and additions', () => {
  const { items, events, tool } = world(); const before = items.snapshot(); const seen = notices(events);
  assert.throws(() => runTransaction([
    operation('debit', items, [{ type: 'remove', item: 'ore', count: 2 }]),
    operation('grant', items, [{ type: 'add', item: 'fish', count: 1 }]),
    operation('bad edit', items, [{ type: 'updateInstanceData', serial: tool.serial, data: [] }])
  ]), /bad edit: updateInstanceData pack:1/);
  assert.deepEqual(items.snapshot(), before); assert.deepEqual(seen, []);
});

test('transactions: multiple commands may share one plan and retain normal event order', () => {
  const { items, events, tool } = world(); const seen = notices(events);
  runTransaction([operation('one compound plan', items, [
    { type: 'remove', item: 'ore', count: 1 }, { type: 'add', item: 'fish', count: 2 },
    { type: 'updateInstanceData', serial: tool.serial, data: { durability: 3 } }
  ])]);
  assert.equal(items.count('ore'), 3); assert.equal(items.count('fish'), 2);
  assert.equal(items.getInstance(tool.serial).data.durability, 3);
  assert.deepEqual(seen.map(row => row.topic), ['item.removed', 'item.added', 'item.updated']);
});

test('transactions: install defect propagates loudly with no fake compensation or publication', () => {
  const { items, events } = world(); const seen = notices(events);
  class BrokenInstaller extends TestCounterAuthority {
    installTransaction() { throw new Error('INSTALL BUG'); }
  }
  assert.throws(() => runTransaction([
    operation('valid first install', items, [{ type: 'remove', item: 'ore', count: 1 }]),
    operation('broken participant', new BrokenInstaller(events), 1)
  ]), /INSTALL BUG/);
  assert.equal(items.count('ore'), 3); assert.deepEqual(seen, []);
  // The state is intentionally NOT rolled back, but guards cannot leak forever.
  runTransaction([]); items.add('ore', 1); assert.equal(items.count('ore'), 4);
});

test('transactions: malformed and asynchronous contracts refuse before installation', () => {
  const events = new EventBus(); const a = new TestCounterAuthority(events);
  for (const token of [{}, Object.freeze(Promise.resolve())]) {
    const bad = { planTransaction: () => token, installTransaction() { throw new Error('must not install'); }, publishTransaction() {} };
    assert.throws(() => runTransaction([operation('first', a, 1), operation('bad contract', bad, 0)]), /bad contract: Expected frozen synchronous plan/);
    assert.equal(a.value, 0);
  }
  assert.throws(() => runTransaction([operation('missing methods', {}, 0)]), /missing methods/);
  assert.throws(() => runTransaction(null), /operations/);
  assert.throws(() => runTransaction([], { validateOnly: 1 }), /validateOnly/);
});

test('transactions: banking uses coordinator guards through its identical final receipt event', () => {
  const { items, events, registry, tool } = world();
  const vault = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('vault') });
  const bank = new BankingSystem({ events }); const seen = notices(events); const views = []; const refusals = [];
  const request = { stacks: [{ item: 'ore', count: 2 }], instances: [tool.serial], currencies: [{ name: 'gold', amount: 3 }] };
  for (const topic of ['item.removed', 'item.added', 'currency.changed', 'bank.transferred']) {
    events.subscribe(topic, () => views.push([items.count('ore'), vault.count('ore'), items.currency('gold'), vault.currency('gold'), !!vault.getInstance(tool.serial)]));
  }
  events.subscribe('bank.transferred', () => {
    for (const mutate of [() => runTransaction([]), () => items.add('ore', 1), () => vault.add('ore', 1),
      () => bank.transfer(vault, items, { currencies: [{ name: 'gold', amount: 1 }] })]) {
      try { mutate(); refusals.push(false); } catch (error) { refusals.push(/progress/.test(error.message)); }
    }
    throw new Error('receipt observer');
  });
  const receipt = bank.transfer(items, vault, request);
  assert.deepEqual(refusals, [true, true, true, true]);
  assert.equal(views.length, 7); assert.ok(views.every(view => JSON.stringify(view) === JSON.stringify([2, 2, 5, 3, true])));
  assert.deepEqual(seen.map(row => row.topic), ['item.removed', 'item.removed', 'currency.changed', 'item.added', 'item.added', 'currency.changed', 'bank.transferred']);
  assert.equal(seen.at(-1).payload, receipt); assert.ok(Object.isFrozen(receipt.instances[0].data.inscription));
  const before = [items.snapshot(), vault.snapshot()]; const count = seen.length;
  assert.throws(() => bank.transfer(items, vault, { stacks: [{ item: 'ore', count: 3 }] }), /source.*remove ore/);
  assert.deepEqual([items.snapshot(), vault.snapshot()], before); assert.equal(seen.length, count);
});
