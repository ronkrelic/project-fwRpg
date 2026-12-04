/**
 * Deterministic belt contracts against REAL knowledge, inventory and item verbs.
 * Owner-approved sale seam: Vendor deliberately trades stacks only. A serial
 * sale therefore uses the existing two-ledger transaction, with authored coin.
 * No production trade policy is relaxed to make a hotbar test pass.
 * @module tests/hotbar
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { LearnedSystem } from '../src/systems/learned.js';
import { registerEffect, registerAbility } from '../src/systems/abilities.js';
import { ConsumptionSystem, registerConsumable } from '../src/systems/consumption.js';
import { BankingSystem } from '../src/systems/banking.js';
import { Vendor, registerVendor } from '../src/systems/trading.js';
import { UISystem } from '../src/systems/ui.js';

/** Separate knowledge for two characters, sharing only authored definitions. */
function world() {
  const registry = new DefinitionRegistry(); const events = new EventBus(); const seen = [];
  registerEffect(registry, { key: 'glow', name: 'Glow', stacking: 'refresh', duration: 10,
    effects: [{ key: 'power', type: 'flat', value: 1 }] });
  for (const key of ['spark', 'ward', 'secret']) registerAbility(registry, { key, name: key, cooldown: 0,
    applications: [{ effect: 'glow', to: 'self' }] });
  registerItem(registry, { key: 'bottle', name: 'Bottle', stackable: false });
  registerItem(registry, { key: 'herb', name: 'Herb', stackable: true, maxStack: 10 });
  const ledger = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('belt') });
  const other = new InventoryLedger({ registry, events, ids: new SerialIdGenerator('vault') });
  const hero = new LearnedSystem({ registry, events }); const friend = new LearnedSystem({ registry, events });
  hero.learn('spark'); hero.learn('ward'); friend.learn('ward');
  const learned = new Map([['hero', hero], ['friend', friend]]);
  for (const topic of ['item.removed', 'hotbar.bound', 'hotbar.unbound', 'hotbar.selected', 'hotbar.cleared',
    'consumption.consumed', 'bank.transferred']) events.subscribe(topic, payload => seen.push({ topic, payload }));
  const hotbar = new UISystem({ slotCount: 4, ledger, learned, events });
  const first = ledger.create('bottle'); const second = ledger.create('bottle'); ledger.add('herb', 2);
  return { registry, events, seen, ledger, other, learned, hero, friend, hotbar, first, second, observerErrors: [] };
}
/** EventBus isolates errors: retain assertion failures for the test to check outside publication. */
function observe(w, topic, check) {
  w.events.subscribe(topic, payload => {
    try { check(payload); } catch (error) { w.observerErrors.push(error); }
  });
}
/** Rejected verbs preserve both authorities, volatile selection and event count. */
function unchanged(w, verb, pattern = /./) {
  const before = [w.hotbar.snapshot(), w.ledger.snapshot(), w.hero.snapshot(), w.hotbar.ready('hero')];
  const count = w.seen.length; assert.throws(verb, pattern);
  assert.deepEqual([w.hotbar.snapshot(), w.ledger.snapshot(), w.hero.snapshot(), w.hotbar.ready('hero')], before);
  assert.equal(w.seen.length, count);
}
/** Assert deep immutability, including bindings nested inside receipts and views. */
function frozen(value) {
  if (!value || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value)); for (const child of Object.values(value)) frozen(child);
}

test('ui hotbar full per-character lifecycle permits free kind swaps without ceremony', () => {
  const w = world(); const h = w.hotbar;
  assert.deepEqual(h.free('hero'), [0, 1, 2, 3]); assert.equal(h.ready('hero'), null);
  assert.deepEqual(h.occupied('hero'), []);
  const ability = { kind: 'ability', key: 'spark' }; h.bind('hero', 0, ability); ability.key = 'secret';
  assert.equal(h.list('hero')[0].binding.key, 'spark'); h.select('hero', 0);
  const item = { kind: 'item', serial: w.first.serial };
  const swapped = h.bind('hero', 0, item);
  assert.deepEqual(swapped.previousBinding, { kind: 'ability', key: 'spark' });
  assert.deepEqual(h.ready('hero'), { slot: 0, binding: item });
  h.bind('hero', 0, { kind: 'ability', key: 'ward' });
  h.bind('hero', 0, { kind: 'ability', key: 'ward' }); // Rebinding the SAME slot is legal.
  assert.deepEqual(h.free('hero'), [1, 2, 3]); assert.equal(h.occupied('hero').length, 1);
  h.unbind('hero', 0); assert.equal(h.ready('hero'), null); assert.equal(h.list('hero')[0].binding, null);
  unchanged(w, () => h.unbind('hero', 0), /Empty/);
  assert.deepEqual(h.free('friend'), [0, 1, 2, 3]);
});

test('ui hotbar ability gate uses each real permanent learned authority, not definitions or another character', () => {
  const w = world(); const h = w.hotbar;
  unchanged(w, () => h.bind('hero', 0, { kind: 'ability', key: 'secret' }), /not known/);
  unchanged(w, () => h.bind('friend', 0, { kind: 'ability', key: 'spark' }), /not known/);
  w.friend.learn('spark'); h.bind('friend', 0, { kind: 'ability', key: 'spark' });
  h.bind('hero', 0, { kind: 'ability', key: 'spark' });
  assert.equal(w.hero.knows('spark'), true); assert.equal(w.friend.knows('spark'), true);
  assert.equal(typeof w.hero.unlearn, 'undefined');
  assert.deepEqual(h.list('hero'), h.list('friend'));
});

test('ui hotbar item gate accepts only serials present in its watched ledger', () => {
  const w = world(); const outside = w.other.create('bottle');
  unchanged(w, () => w.hotbar.bind('hero', 0, { kind: 'item', serial: outside.serial }), /watched ledger/);
  unchanged(w, () => w.hotbar.bind('hero', 0, { kind: 'item', serial: 'absent' }), /watched ledger/);
  w.hotbar.bind('hero', 0, { kind: 'item', serial: w.first.serial });
  assert.equal(w.hotbar.list('hero')[0].binding.serial, w.first.serial);
});

for (const kind of ['ability', 'item']) test('ui hotbar duplicate ' + kind + ' refuses before replacing the destination slot', () => {
  const w = world(); const binding = kind === 'ability' ? { kind, key: 'spark' } : { kind, serial: w.first.serial };
  w.hotbar.bind('hero', 0, binding); w.hotbar.bind('hero', 2, { kind: 'ability', key: 'ward' });
  unchanged(w, () => w.hotbar.bind('hero', 2, binding), /already bound/);
  // One slot per thing is PER CHARACTER, not a global claim on a definition/serial.
  if (kind === 'item') w.hotbar.bind('friend', 1, binding);
});

for (const slot of [-1, 4, 1.5, '0', undefined, NaN]) test('ui hotbar unknown or out-of-range slot refuses: ' + String(slot), () => {
  const w = world(); unchanged(w, () => w.hotbar.bind('hero', slot, { kind: 'ability', key: 'spark' }), /slot/);
  unchanged(w, () => w.hotbar.select('hero', slot), /slot/); unchanged(w, () => w.hotbar.unbind('hero', slot), /slot/);
});

for (const binding of [null, {}, { kind: 'spell', key: 'spark' }, { kind: 'ability', key: 'spark', typo: true },
  { kind: 'item', serial: '' }, { kind: 'ability' }]) test('ui hotbar malformed binding refuses: ' + JSON.stringify(binding), () => {
  const w = world(); unchanged(w, () => w.hotbar.bind('hero', 0, binding));
});

test('ui hotbar rejects unknown characters and invalid construction without manufacturing state', () => {
  const w = world();
  for (const method of ['list', 'ready', 'free', 'occupied', 'cycle']) unchanged(w, () => w.hotbar[method]('stranger'), /Unknown hotbar character/);
  for (const slotCount of [0, -1, 1.5, '4', null]) assert.throws(() => new UISystem({ ...w, slotCount }));
  assert.throws(() => new UISystem({ slotCount: 4, ledger: w.ledger, learned: new Map([['hero', { knows: () => true }]]), events: w.events }), /LearnedSystem/);
  assert.throws(() => new UISystem({ slotCount: 4, ledger: {}, learned: w.learned, events: w.events }), /InventoryLedger/);
  assert.throws(() => new UISystem({ slotCount: 4, ledger: w.ledger, learned: w.learned, events: { publish() {} } }), /subscribe/);
});

test('ui hotbar cycle skips empty slots, wraps, repeats a single slot and refuses an empty belt', () => {
  const w = world(); const h = w.hotbar;
  unchanged(w, () => h.select('hero', 0), /Empty/); unchanged(w, () => h.cycle('hero'), /Nothing bound/);
  h.bind('hero', 1, { kind: 'ability', key: 'spark' }); h.bind('hero', 3, { kind: 'item', serial: w.first.serial });
  assert.equal(h.cycle('hero').slot, 1); assert.equal(h.cycle('hero').slot, 3); assert.equal(h.cycle('hero').slot, 1);
  h.unbind('hero', 1); assert.equal(h.ready('hero'), null);
  assert.equal(h.cycle('hero').slot, 3); assert.equal(h.cycle('hero').slot, 3);
  assert.equal(h.ready('friend'), null); h.unbind('hero', 3); unchanged(w, () => h.cycle('hero'), /Nothing bound/);
});

test('ui hotbar events are ordered, deeply frozen and synchronously observe committed state', () => {
  const w = world(); const h = w.hotbar;
  observe(w, 'hotbar.bound', p => {
    assert.deepEqual(h.list(p.character)[p.slot].binding, p.binding);
    assert.throws(() => h.bind('hero', 2, { kind: 'ability', key: 'ward' }), /in progress/);
    assert.throws(() => h.snapshot(), /in progress/);
  });
  const bound = h.bind('hero', 0, { kind: 'ability', key: 'spark' });
  const selected = h.select('hero', 0); const unbound = h.unbind('hero', 0);
  assert.deepEqual(w.seen.map(e => e.topic), ['hotbar.bound', 'hotbar.selected', 'hotbar.unbound']);
  assert.deepEqual(bound, { character: 'hero', slot: 0, binding: { kind: 'ability', key: 'spark' }, previousBinding: null });
  assert.deepEqual(selected, { character: 'hero', slot: 0, binding: bound.binding, previousSlot: null });
  assert.deepEqual(unbound, { character: 'hero', slot: 0, binding: bound.binding });
  for (const event of w.seen) frozen(event.payload);
  assert.deepEqual(w.observerErrors, []);
});

test('ui hotbar throwing observers do not undo committed verbs or block later observers', () => {
  const w = world(); const h = w.hotbar; const after = [];
  for (const topic of ['hotbar.bound', 'hotbar.selected', 'hotbar.unbound', 'hotbar.cleared']) {
    w.events.subscribe(topic, () => { throw new Error('observer failure'); });
    w.events.subscribe(topic, p => after.push(p));
  }
  h.bind('hero', 0, { kind: 'ability', key: 'spark' }); h.select('hero', 0); h.unbind('hero', 0);
  h.bind('hero', 1, { kind: 'item', serial: w.first.serial }); w.ledger.removeInstance(w.first.serial);
  assert.equal(h.list('hero')[1].binding, null); assert.equal(after.length, 5);
  h.bind('hero', 0, { kind: 'ability', key: 'ward' }); // Every guard released.
});

for (const operation of ['consume', 'sell', 'bank']) test('ui hotbar real ' + operation + ' clears departed serial and nothing else on the belt', () => {
  const w = world(); const h = w.hotbar; const binding = { kind: 'item', serial: w.first.serial };
  h.bind('hero', 0, binding); h.bind('hero', 1, { kind: 'item', serial: w.second.serial });
  h.bind('hero', 3, { kind: 'ability', key: 'spark' }); h.select('hero', 0);
  const retained = h.list('hero').slice(1); const knowledge = w.hero.snapshot(); const count = w.seen.length;
  observe(w, 'hotbar.cleared', p => {
    assert.equal(w.ledger.getInstance(p.binding.serial), undefined); assert.equal(h.list('hero')[p.slot].binding, null);
    assert.equal(h.ready('hero'), null); frozen(p);
    assert.throws(() => h.select('hero', 1), /in progress/);
  });
  if (operation === 'consume') {
    const packages = new DefinitionRegistry(); registerConsumable(packages, { key: 'bottle', effects: {} });
    new ConsumptionSystem({ registry: packages, events: w.events }).consume(w.ledger, 'bottle', { serial: w.first.serial });
  } else if (operation === 'sell') {
    // Owner-approved real serial sale: explicit item identity and authored price.
    // Vendor remains stack-only; its separate refusal test below preserves policy.
    w.other.setCurrency('gold', 3);
    InventoryLedger.transact(w.ledger, w.other, {
      source: [{ type: 'removeInstance', serial: w.first.serial }, { type: 'changeCurrency', name: 'gold', delta: 3 }],
      destination: [{ type: 'importInstance', instance: w.first }, { type: 'changeCurrency', name: 'gold', delta: -3 }]
    });
    assert.equal(w.ledger.currency('gold'), 3); assert.equal(w.other.currency('gold'), 0);
    assert.deepEqual(w.other.getInstance(w.first.serial), w.first);
  } else {
    new BankingSystem({ events: w.events }).transfer(w.ledger, w.other, { instances: [w.first.serial] });
    assert.deepEqual(w.other.getInstance(w.first.serial), w.first);
  }
  assert.deepEqual(h.list('hero').slice(1), retained); assert.deepEqual(w.ledger.getInstance(w.second.serial), w.second);
  assert.equal(w.ledger.count('bottle'), 1); assert.equal(w.ledger.count('herb'), 2); assert.deepEqual(w.hero.snapshot(), knowledge);
  const notices = w.seen.slice(count);
  assert.deepEqual(notices.filter(e => e.topic === 'hotbar.cleared').map(e => e.payload),
    [{ character: 'hero', slot: 0, binding, reason: 'item.removed' }]);
  assert.equal(notices[0].topic, 'item.removed'); assert.equal(notices[1].topic, 'hotbar.cleared');
  if (operation === 'bank') assert.equal(notices.at(-1).topic, 'bank.transferred');
  if (operation === 'consume') assert.equal(notices.at(-1).topic, 'consumption.consumed');
  assert.deepEqual(w.observerErrors, []);
});

test('ui hotbar serial Vendor sale refuses unchanged; production stack-only policy stays intact', () => {
  const w = world(); registerVendor(w.registry, { key: 'shop', name: 'Shop', currencyKey: 'gold',
    stock: [{ itemKey: 'bottle', buyPrice: 4, sellPrice: 3 }] });
  const vendor = new Vendor({ registry: w.registry, events: w.events, ledger: w.ledger, key: 'shop' });
  w.hotbar.bind('hero', 0, { kind: 'item', serial: w.first.serial });
  const before = vendor.snapshot(); unchanged(w, () => vendor.sell('bottle'), /stackable/);
  assert.deepEqual(vendor.snapshot(), before);
});

test('ui hotbar shared-bus removals elsewhere and partial stack removals do not clear valid serial pointers', () => {
  const w = world(); w.hotbar.bind('hero', 0, { kind: 'item', serial: w.first.serial });
  const before = w.hotbar.snapshot(); const count = w.seen.length;
  const outside = w.other.create('bottle'); w.other.removeInstance(outside.serial); w.ledger.remove('herb', 1);
  assert.deepEqual(w.hotbar.snapshot(), before);
  assert.equal(w.seen.slice(count).filter(e => e.topic === 'hotbar.cleared').length, 0);
});

test('ui hotbar batch departures clear all characters and all missing pointers before notification', () => {
  const w = world(); const h = w.hotbar;
  h.bind('hero', 0, { kind: 'item', serial: w.first.serial }); h.bind('friend', 1, { kind: 'item', serial: w.first.serial });
  h.bind('hero', 2, { kind: 'item', serial: w.second.serial });
  observe(w, 'hotbar.cleared', () => { assert.deepEqual(h.occupied('hero'), []); assert.deepEqual(h.occupied('friend'), []); });
  new BankingSystem({ events: w.events }).transfer(w.ledger, w.other, { instances: [w.first.serial, w.second.serial] });
  assert.deepEqual(w.seen.filter(e => e.topic === 'hotbar.cleared').map(e => [e.payload.character, e.payload.slot]),
    [['hero', 0], ['hero', 2], ['friend', 1]]);
  assert.deepEqual(w.observerErrors, []);
});

test('ui hotbar reads are deeply frozen, detached and pure even before first mutation', () => {
  const w = world(); const h = w.hotbar; const before = h.snapshot(); const count = w.seen.length;
  for (let i = 0; i < 3; i++) for (const method of ['list', 'ready', 'occupied', 'free']) frozen(h[method]('hero'));
  assert.deepEqual(h.snapshot(), before); assert.equal(w.seen.length, count);
  h.bind('hero', 0, { kind: 'ability', key: 'spark' }); h.select('hero', 0);
  const held = h.list('hero'); const ready = h.ready('hero'); frozen(held); frozen(ready);
  assert.throws(() => { held[0].binding.key = 'ward'; }, TypeError);
  h.bind('hero', 0, { kind: 'ability', key: 'ward' }); assert.equal(held[0].binding.key, 'spark'); assert.equal(ready.binding.key, 'spark');
});

test('ui hotbar restore preserves bindings but never selection, and revalidates every saved honesty law', () => {
  const w = world(); const h = w.hotbar; h.bind('hero', 0, { kind: 'ability', key: 'spark' });
  h.bind('hero', 2, { kind: 'item', serial: w.first.serial }); h.select('hero', 2);
  const saved = JSON.parse(JSON.stringify(h.snapshot())); const services = { ledger: w.ledger, learned: w.learned, events: w.events };
  const count = w.seen.length; const r = UISystem.restore(saved, services);
  assert.deepEqual(r.snapshot(), saved); assert.equal(r.ready('hero'), null); assert.equal(r.ready('friend'), null);
  assert.equal(Object.hasOwn(saved, 'selected'), false); assert.equal(w.seen.length, count);
  const invalid = [s => { s.slotCount = 0; }, s => { s.extra = true; }, s => { s.characters.push(s.characters[0]); },
    s => { s.characters.pop(); }, s => { s.characters[0].bindings.pop(); },
    s => { s.characters[0].bindings[1] = s.characters[0].bindings[0]; },
    s => { s.characters[0].bindings[3] = s.characters[0].bindings[2]; },
    s => { s.characters[0].bindings[0].key = 'secret'; }, s => { s.characters[0].bindings[2].serial = 'absent'; },
    s => { s.characters[0].bindings[0].kind = 'spell'; }];
  for (const change of invalid) { const bad = structuredClone(saved); change(bad.sections.hotbar); unchanged(w, () => UISystem.restore(bad, services)); }
  w.ledger.removeInstance(w.first.serial); assert.equal(r.list('hero')[2].binding, null);
});
