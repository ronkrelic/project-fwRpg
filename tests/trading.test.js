/**
 * Deterministic vendor contracts using the real inventory and event authorities.
 * Each fixture owns its definitions and ledger; only explicit multi-vendor tests
 * share a ledger. Failure probes compare snapshots AND events, not just errors.
 * Hand-editors: preserve observer assertions: successful trades must never expose
 * half an exchange even during the first ordinary ledger notification.
 * @module tests/trading
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { Vendor, registerVendor } from '../src/systems/trading.js';

/** Fresh authored vendor; omit count to intentionally exercise unlimited stock. */
function authored(key = 'shop') {
  return { key, name: 'Shop', currencyKey: 'gold', stock: [
    { itemKey: 'potion', buyPrice: 7, sellPrice: 3, count: 4 },
    { itemKey: 'arrow', buyPrice: 2 }
  ] };
}
/** Assemble injected real services with explicit initial funding and capacity. */
function setup(capacity = null) {
  const items = new DefinitionRegistry(); const registry = new DefinitionRegistry();
  registerItem(items, { key: 'potion', name: 'Potion', stackable: true, maxStack: 3 });
  registerItem(items, { key: 'arrow', name: 'Arrow', stackable: true, maxStack: 10 });
  registerItem(items, { key: 'sword', name: 'Sword', stackable: false });
  const events = new EventBus(); const seen = [];
  const ledger = new InventoryLedger({ registry: items, events, ids: new SerialIdGenerator('bag'), capacity });
  ledger.setCurrency('gold', 100);
  for (const topic of ['item.added', 'item.removed', 'currency.changed', 'ledger.restored', 'trade.bought', 'trade.sold']) {
    events.subscribe(topic, payload => seen.push({ topic, payload }));
  }
  registerVendor(registry, authored());
  const services = { registry, events, ledger };
  return { ...services, items, seen, vendor: new Vendor({ ...services, key: 'shop' }) };
}
/** Rejections must preserve both authorities and emit absolutely no notifications. */
function unchanged(c, operation, pattern) {
  const before = [c.ledger.snapshot(), c.vendor.snapshot(), [...c.seen]];
  assert.throws(operation, pattern);
  assert.deepEqual([c.ledger.snapshot(), c.vendor.snapshot(), c.seen], before);
}

test('definition validation rejects malformed JSON, shapes, fields and quantities', () => {
  const invalid = [null, [], {}, 'shop', 7,
    { ...authored(), key: '' }, { ...authored(), name: '' }, { ...authored(), currencyKey: '' },
    { ...authored(), stock: {} }, { ...authored(), stock: [null] },
    { ...authored(), stock: [[]] }, { ...authored(), stock: [{}] },
    { ...authored(), typo: true }, { ...authored(), stock: [{ itemKey: 'potion', buyPrice: 1, typo: 1 }] },
    { ...authored(), stock: [{ itemKey: '', buyPrice: 1 }] },
    { ...authored(), stock: [authored().stock[0], authored().stock[0]] }
  ];
  for (const field of ['buyPrice', 'sellPrice', 'count']) {
    for (const value of [0, -1, 0.5, '2', null, undefined, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
      invalid.push({ ...authored(), stock: [{ itemKey: 'potion', buyPrice: 1, [field]: value }] });
    }
  }
  for (const value of invalid) {
    const registry = new DefinitionRegistry();
    assert.throws(() => registerVendor(registry, value));
    assert.equal(registry.has('shop'), false);
  }
  const registry = new DefinitionRegistry(); const data = authored();
  const stored = registerVendor(registry, data);
  data.stock[0].buyPrice = 999;
  assert.equal(stored.stock[0].buyPrice, 7);
  assert.ok(Object.isFrozen(stored.stock[0]));
  assert.throws(() => registerVendor(registry, authored()), /Duplicate/);
  registerVendor(registry, { ...authored('empty'), stock: [] });
});

test('exact buy/sell receipts, ordinary event counts and fully committed observer views', () => {
  const c = setup(); const views = [];
  c.events.subscribe('item.added', () => views.push([c.ledger.count('potion'), c.ledger.currency('gold'), c.vendor.listStock()[0].remaining]));
  c.events.subscribe('currency.changed', () => { throw new Error('isolated observer'); });
  const bought = c.vendor.buy('potion');
  assert.deepEqual(bought, { vendorKey: 'shop', itemKey: 'potion', count: 1, unitPrice: 7, total: 7, currencyKey: 'gold', remainingStock: 3 });
  assert.deepEqual(views, [[1, 93, 3]]);
  const sold = c.vendor.sell('potion');
  assert.deepEqual(sold, { ...bought, unitPrice: 3, total: 3 });
  assert.equal(c.ledger.currency('gold'), 96); assert.equal(c.ledger.count('potion'), 0);
  assert.equal(c.ledger.usedCapacity, 0);
  assert.deepEqual(c.seen.map(e => e.topic), ['item.added', 'currency.changed', 'trade.bought', 'item.removed', 'currency.changed', 'trade.sold']);
  assert.deepEqual(c.seen[2].payload, bought); assert.deepEqual(c.seen[5].payload, sold);
  assert.ok(Object.isFrozen(bought));
});

test('currency, full pack, stock, invalid counts and unaccepted sales leave no changes', () => {
  const c = setup(0);
  unchanged(c, () => c.vendor.buy('potion'), /capacity/);
  c.ledger.setCurrency('gold', 0);
  unchanged(c, () => c.vendor.buy('potion'), /currency/);
  unchanged(c, () => c.vendor.sell('arrow'), /does not buy/);
  unchanged(c, () => c.vendor.sell('potion'), /Insufficient item/);
  unchanged(c, () => c.vendor.buy('missing'), /does not stock/);
  for (const value of [0, -1, 1.5, NaN, Infinity, '1', null, Number.MAX_SAFE_INTEGER + 1]) {
    unchanged(c, () => c.vendor.buy('potion', value));
    unchanged(c, () => c.vendor.sell('potion', value));
  }
});

test('finite stock depletes, unlimited stock stays unlimited, sales do not restock', () => {
  const c = setup();
  c.vendor.buy('potion', 4);
  assert.equal(c.ledger.count('potion'), 4); assert.equal(c.ledger.currency('gold'), 72);
  assert.equal(c.ledger.usedCapacity, 2);
  assert.equal(c.vendor.listStock()[0].remaining, 0);
  assert.equal(c.vendor.listStock()[0].available, false);
  unchanged(c, () => c.vendor.buy('potion'), /unavailable/);
  c.vendor.sell('potion', 3);
  assert.equal(c.ledger.count('potion'), 1); assert.equal(c.ledger.currency('gold'), 81);
  unchanged(c, () => c.vendor.sell('potion', 2), /Insufficient item/);
  assert.equal(c.vendor.listStock()[0].remaining, 0);
  assert.equal(c.vendor.buy('arrow', 20).remainingStock, null);
  assert.equal(c.vendor.buy('arrow', 2).remainingStock, null);
  assert.equal(c.ledger.count('arrow'), 22); assert.equal(c.ledger.currency('gold'), 37);
  assert.deepEqual(c.vendor.snapshot().sold, [{ itemKey: 'potion', count: 4 }]);
  c.ledger.setCurrency('gold', 1);
  assert.equal(c.vendor.listStock()[1].affordable, false);
});

test('forward references resolve at use and unique items never trade', () => {
  const c = setup();
  registerVendor(c.registry, { ...authored('later'), stock: [{ itemKey: 'late', buyPrice: 1 }] });
  const later = new Vendor({ ...c, key: 'later' });
  assert.throws(() => later.buy('late'), /Unknown definition/);
  registerItem(c.items, { key: 'late', name: 'Later', stackable: true, maxStack: 1 });
  later.buy('late'); assert.equal(c.ledger.count('late'), 1);
  registerVendor(c.registry, { ...authored('unique'), stock: [{ itemKey: 'sword', buyPrice: 1, sellPrice: 1 }] });
  const unique = new Vendor({ ...c, key: 'unique' });
  unchanged(c, () => unique.buy('sword'), /stackable/);
  unchanged(c, () => unique.sell('sword'), /stackable/);
  assert.throws(() => unique.listStock(), /stackable/);
});

test('ledger atomic seam rejects induced late validation failures before any commit', () => {
  const c = setup();
  // The staged add succeeds, then the debit fails: no real items leak out.
  unchanged(c, () => c.ledger.exchangeStack('potion', 2, 'gold', -101));
  c.ledger.add('potion', 2); c.ledger.setCurrency('gold', Number.MAX_SAFE_INTEGER);
  // The staged removal succeeds, then the credit overflows: holdings stay exact.
  unchanged(c, () => c.ledger.exchangeStack('potion', -2, 'gold', 1));
  unchanged(c, () => c.vendor.sell('potion'), /safe integer/);
  unchanged(c, () => c.ledger.exchangeStack('potion', 0, 'gold', 1));
  unchanged(c, () => c.ledger.exchangeStack('sword', 1, 'gold', -1), /unique/);
  const registry = new DefinitionRegistry();
  registerVendor(registry, { ...authored('huge'), stock: [{ itemKey: 'potion', buyPrice: Number.MAX_SAFE_INTEGER }] });
  const huge = new Vendor({ ...c, registry, key: 'huge' });
  unchanged(c, () => huge.buy('potion', 2), /safe integer/);
});

test('stock restores with the same-save ledger and rejects malformed snapshots', () => {
  const c = setup(); c.vendor.buy('potion', 3);
  const state = c.vendor.snapshot(); const ledgerState = c.ledger.snapshot();
  const events = new EventBus();
  const ledger = InventoryLedger.restore(ledgerState, { registry: c.items, events });
  const restored = Vendor.restore(state, { registry: c.registry, events, ledger });
  assert.deepEqual(restored.snapshot(), state);
  assert.deepEqual(restored.listStock(), c.vendor.listStock());
  restored.buy('potion'); assert.equal(ledger.currency('gold'), 72);
  assert.equal(restored.listStock()[0].remaining, 0);
  state.sold[0].count = 1; assert.equal(restored.snapshot().sold[0].count, 4);
  for (const bad of [null, [], {}, { ...restored.snapshot(), extra: 1 },
    { vendorKey: 'shop', sold: {} }, { vendorKey: 'missing', sold: [] },
    ...[null, {}, { itemKey: 'missing', count: 1 }, { itemKey: 'arrow', count: 1 },
      { itemKey: 'potion', count: 0 }, { itemKey: 'potion', count: 5 },
      { itemKey: 'potion', count: 1.5 }, { itemKey: 'potion', count: 1, extra: true }]
      .map(row => ({ vendorKey: 'shop', sold: [row] })),
    { vendorKey: 'shop', sold: [{ itemKey: 'potion', count: 1 }, { itemKey: 'potion', count: 1 }] }
  ]) assert.throws(() => Vendor.restore(bad, c));
});

test('services are mandatory; vendors interleave on one ledger without shared depletion', () => {
  const c = setup();
  assert.throws(() => new Vendor(), /required/);
  for (const key of ['registry', 'events', 'ledger']) assert.throws(() => new Vendor({ ...c, key: 'shop', [key]: undefined }));
  assert.throws(() => registerVendor(null, authored()), /required/);
  registerVendor(c.registry, authored('other'));
  const other = new Vendor({ ...c, key: 'other' });
  c.vendor.buy('potion', 2); other.buy('potion'); c.vendor.sell('potion'); other.buy('arrow', 2);
  assert.equal(c.ledger.count('potion'), 2); assert.equal(c.ledger.currency('gold'), 78);
  assert.equal(c.vendor.listStock()[0].remaining, 2); assert.equal(other.listStock()[0].remaining, 3);
});

test('same-vendor and cross-vendor reentry cannot split an exchange', () => {
  const c = setup(); registerVendor(c.registry, authored('other'));
  const other = new Vendor({ ...c, key: 'other' }); const errors = [];
  c.events.subscribe('item.added', () => {
    for (const operation of [() => c.vendor.buy('potion'), () => c.vendor.snapshot(), () => other.buy('potion')]) {
      try { operation(); } catch (error) { errors.push(error.message); }
    }
  });
  c.vendor.buy('potion');
  assert.equal(errors.length, 3);
  assert.equal(c.ledger.count('potion'), 1); assert.equal(c.ledger.currency('gold'), 93);
  assert.deepEqual(other.snapshot().sold, []);
});
