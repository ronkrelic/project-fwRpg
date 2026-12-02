/**
 * Deterministic calendar contracts: authored units, exact edges, atomic authoring
 * failures and shared clock reads. No real time, sleeps or implicit ticking.
 * Named cases make actual node:test discovery visible in the CI runner output.
 * @module tests/calendar
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { ManualClock } from '../src/core/clock.js';
import { EventBus } from '../src/core/events.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { ConditionSystem, registerCondition } from '../src/systems/conditions.js';
import { DEFAULT_MANIFEST } from '../src/systems/savegame.js';
import { Calendar, toCalendarTime, fromCalendarTime } from '../src/systems/calendar.js';

/** Each fixture is fresh plain data; 100ms/minute, 6000ms/hour, 144000ms/day. */
function config() {
  return { msPerDay: 144000, hoursPerDay: 24, minutesPerHour: 60,
    seasons: [{ key: 'spring', name: 'Spring', days: 2 }, { key: 'winter', name: 'Winter', days: 3 }],
    phases: [{ key: 'dawn', name: 'Dawn', fromHour: 4, toHour: 6 },
      { key: 'day', name: 'Day', fromHour: 6, toHour: 18 },
      { key: 'dusk', name: 'Dusk', fromHour: 18, toHour: 20 },
      { key: 'night', name: 'Night', fromHour: 20, toHour: 4 }] };
}
/** Mutate an isolated fixture so every rejection can check its original input. */
function changed(edit) { const c = config(); edit(c); return c; }

const invalid = [
  ['missing config', undefined], ['null config', null], ['array config', []], ['primitive config', 4],
  ['missing units', changed(c => { delete c.minutesPerHour; })],
  ['unknown field', changed(c => { c.epoch = 1; })],
  ...['msPerDay', 'hoursPerDay', 'minutesPerHour'].flatMap(key =>
    [0, -1, 1.5, NaN, Infinity, '24', Number.MAX_SAFE_INTEGER + 1].map(value =>
      [key + ' rejects ' + String(value), changed(c => { c[key] = value; })])),
  ['indivisible hour', changed(c => { c.msPerDay = 1001; })],
  ['indivisible minute', changed(c => { c.msPerDay = 240; })],
  ['overflow minute count', changed(c => { c.hoursPerDay = Number.MAX_SAFE_INTEGER; })],
  ...['seasons', 'phases'].flatMap(key => [
    [key + ' empty', changed(c => { c[key] = []; })],
    [key + ' not array', changed(c => { c[key] = {}; })],
    [key + ' null entry', changed(c => { c[key][0] = null; })],
    [key + ' duplicate key', changed(c => { c[key][1].key = c[key][0].key; })],
    [key + ' empty key', changed(c => { c[key][0].key = ''; })],
    [key + ' invalid name', changed(c => { c[key][0].name = 1; })],
    [key + ' missing field', changed(c => { delete c[key][0].name; })],
    [key + ' extra field', changed(c => { c[key][0].typo = true; })]
  ]),
  ...[0, -1, 1.5, Infinity, '2'].map(days => ['season days ' + days, changed(c => { c.seasons[0].days = days; })]),
  ['year overflow', changed(c => { c.seasons[0].days = Number.MAX_SAFE_INTEGER; })],
  ['phase gap', changed(c => { c.phases[0].toHour = 5; })],
  ['phase overlap', changed(c => { c.phases[0].toHour = 7; })],
  ['phase wrong order', changed(c => { c.phases.reverse(); })],
  ['phase equal endpoints', changed(c => { c.phases[0].toHour = 4; })],
  ['phase fractional endpoint', changed(c => { c.phases[0].fromHour = 4.5; })],
  ['phase negative endpoint', changed(c => { c.phases[0].fromHour = -1; })],
  ['phase from at day end', changed(c => { c.phases[0].fromHour = 24; })],
  ['phase to beyond day end', changed(c => { c.phases[0].toHour = 25; })],
  ['joined but covers two days', changed(c => { c.phases = [
    { key: 'a', name: 'A', fromHour: 0, toHour: 20 },
    { key: 'b', name: 'B', fromHour: 20, toHour: 10 },
    { key: 'c', name: 'C', fromHour: 10, toHour: 24 }]; })],
  ['sparse season array', changed(c => { delete c.seasons[0]; })],
  ['cycle', changed(c => { c.seasons = c; })],
  ['nonplain data', new Map()],
  ['symbol field', changed(c => { c[Symbol('hidden')] = 1; })]
];
for (const [name, input] of invalid) test('calendar atomic construction rejects ' + name, () => {
  // A thrown constructor must never publish a half-configured instance. Existing
  // independent calendars remain usable after every failed preflight.
  let result; const good = new Calendar(config()); const clock = new ManualClock();
  const before = good.now(clock);
  assert.throws(() => { result = new Calendar(input); });
  assert.equal(result, undefined); assert.deepEqual(good.now(clock), before);
});

test('calendar rejects accessors without invoking or freezing caller data', () => {
  const c = config(); let calls = 0;
  Object.defineProperty(c, 'msPerDay', { enumerable: true, get() { calls++; return 144000; } });
  assert.throws(() => new Calendar(c)); assert.equal(calls, 0); assert.equal(Object.isFrozen(c), false);
});

test('calendar clock zero, minute and midnight boundaries execute with ManualClock', () => {
  const c = config(); const calendar = new Calendar(c); const clock = new ManualClock();
  assert.deepEqual(calendar.now(clock), { day: 1, hour: 0, minute: 0, season: 'spring', year: 1,
    phase: 'night', dayOfSeason: 1, dayOfYear: 1 });
  clock.advance(99); assert.equal(calendar.now(clock).minute, 0);
  clock.advance(1); assert.equal(calendar.now(clock).minute, 1);
  clock.advance(c.msPerDay - 101);
  assert.equal(calendar.now(clock).hour, 23); assert.equal(calendar.now(clock).minute, 59);
  clock.advance(1);
  assert.deepEqual(calendar.now(clock), { day: 2, hour: 0, minute: 0, season: 'spring', year: 1,
    phase: 'night', dayOfSeason: 2, dayOfYear: 2 });
  clock.advance(c.msPerDay * 10 + 6100);
  assert.equal(calendar.now(clock).day, 12); assert.equal(calendar.now(clock).hour, 1);
  assert.equal(calendar.now(clock).minute, 1);
});

test('calendar season and year edges are one-based and exact', () => {
  const c = config(); const calendar = new Calendar(c); const clock = new ManualClock(2 * c.msPerDay - 1);
  assert.equal(calendar.now(clock).season, 'spring'); clock.advance(1);
  assert.deepEqual(calendar.now(clock), { day: 3, hour: 0, minute: 0, season: 'winter', year: 1,
    phase: 'night', dayOfSeason: 1, dayOfYear: 3 });
  clock.advance(3 * c.msPerDay - 1); assert.equal(calendar.now(clock).dayOfSeason, 3);
  clock.advance(1);
  assert.deepEqual(calendar.now(clock), { day: 6, hour: 0, minute: 0, season: 'spring', year: 2,
    phase: 'night', dayOfSeason: 1, dayOfYear: 1 });
  assert.deepEqual([1, 2, 3, 4, 5].map(d => calendar.seasonOfYear(d)), ['spring', 'spring', 'winter', 'winter', 'winter']);
  for (const d of [0, -1, 1.5, 6, NaN]) assert.throws(() => calendar.seasonOfYear(d));
});

test('calendar phases use inclusive starts exclusive ends and wrap midnight', () => {
  const c = config(); const calendar = new Calendar(c); const clock = new ManualClock();
  for (const [ms, phase] of [[0, 'night'], [23999, 'night'], [24000, 'dawn'], [35999, 'dawn'],
    [36000, 'day'], [107999, 'day'], [108000, 'dusk'], [119999, 'dusk'],
    [120000, 'night'], [143999, 'night'], [144000, 'night']]) {
    clock.advance(ms - clock.now()); assert.equal(calendar.now(clock).phase, phase);
    assert.equal(calendar.isPhase(phase, clock), true);
    assert.equal(calendar.isPhase(phase === 'night' ? 'day' : 'night', clock), false);
  }
  assert.throws(() => calendar.isPhase('missing', clock));
  // An arbitrary rotation is valid, but an unordered partition is not.
  const rotated = config(); rotated.phases.push(rotated.phases.shift());
  assert.deepEqual(new Calendar(rotated).now(clock), calendar.now(clock));
});

test('calendar full-day phase and explicit midnight endpoint are supported', () => {
  const c = config(); c.phases = [{ key: 'all', name: 'All', fromHour: 0, toHour: 24 }];
  const calendar = new Calendar(c);
  for (const ms of [0, 143999, 144000]) assert.equal(calendar.now(new ManualClock(ms)).phase, 'all');
  c.phases = [{ key: 'light', name: 'Light', fromHour: 0, toHour: 20 },
    { key: 'dark', name: 'Dark', fromHour: 20, toHour: 0 }];
  assert.equal(new Calendar(c).now(new ManualClock(120000)).phase, 'dark');
});

test('calendar 1000ms ten-hour days derive units without terrestrial assumptions', () => {
  const c = config(); c.msPerDay = 1000; c.hoursPerDay = 10; c.minutesPerHour = 10;
  c.phases = [{ key: 'all', name: 'All', fromHour: 0, toHour: 10 }];
  const calendar = new Calendar(c); const clock = new ManualClock(99);
  assert.equal(calendar.now(clock).hour, 0); assert.equal(calendar.now(clock).minute, 9);
  clock.advance(1); assert.equal(calendar.now(clock).hour, 1); assert.equal(calendar.now(clock).minute, 0);
  clock.advance(899); assert.equal(calendar.now(clock).hour, 9); assert.equal(calendar.now(clock).minute, 9);
  clock.advance(1); assert.equal(calendar.now(clock).day, 2); assert.equal(calendar.now(clock).hour, 0);
});

test('calendar pure reads are frozen detached and independent between two worlds', () => {
  const a = config(); const b = config(); b.msPerDay *= 2;
  const beforeA = structuredClone(a); const beforeB = structuredClone(b);
  const fast = new Calendar(a); const slow = new Calendar(b); const clock = new ManualClock(144000);
  const first = fast.now(clock);
  assert.deepEqual(fast.now(clock), first); assert.notEqual(fast.now(clock), first);
  assert.equal(first.day, 2); assert.equal(slow.now(clock).day, 1); assert.equal(slow.now(clock).hour, 12);
  assert.equal(clock.now(), 144000); assert.deepEqual(a, beforeA); assert.deepEqual(b, beforeB);
  assert.ok(Object.isFrozen(first)); assert.throws(() => { first.day = 99; });
  a.seasons[0].days = 100; a.phases[0].key = 'changed'; a.msPerDay = 1;
  assert.deepEqual(fast.now(clock), first); assert.equal(Object.isFrozen(a), false);
  assert.equal(fast.snapshot, undefined); assert.equal(Calendar.restore, undefined);
  assert.equal(DEFAULT_MANIFEST.entries.length, 20);
});

test('calendar converters round-trip milliseconds including minute remainders', () => {
  const c = config(); const before = structuredClone(c);
  for (const ms of [0, 1, 99, 100, 6000, 143999, 144000, 720000, 99999999]) {
    const view = toCalendarTime(ms, c);
    assert.deepEqual(view, new Calendar(c).now(new ManualClock(ms)));
    const parts = { day: view.day, hour: view.hour, minute: view.minute, millisecond: ms % 100 };
    const saved = structuredClone(parts);
    assert.equal(fromCalendarTime(parts, c), ms); assert.deepEqual(parts, saved);
  }
  assert.deepEqual(c, before);
  for (const parts of [{ day: 0, hour: 0, minute: 0, millisecond: 0 },
    { day: 1, hour: 24, minute: 0, millisecond: 0 }, { day: 1, hour: 0, minute: 60, millisecond: 0 },
    { day: 1, hour: 0, minute: 0, millisecond: 100 }, { day: 1, hour: 0, minute: 0 },
    { day: Number.MAX_SAFE_INTEGER, hour: 0, minute: 0, millisecond: 0 }]) assert.throws(() => fromCalendarTime(parts, c));
});

test('calendar bad clocks reject without poisoning later pure reads', () => {
  const calendar = new Calendar(config());
  for (const clock of [undefined, {}, { now: 1 }, ...[-1, 0.5, NaN, Infinity, '0', Number.MAX_SAFE_INTEGER + 1].map(ms => ({ now: () => ms }))]) {
    assert.throws(() => calendar.now(clock));
  }
  assert.equal(calendar.now(new ManualClock()).day, 1);
});

test('calendar and conditions interleave lazy reads of the same manual clock', () => {
  const registry = new DefinitionRegistry(); const events = new EventBus(); const clock = new ManualClock();
  registerCondition(registry, { key: 'timed', name: 'Timed', duration: { ms: 144000 }, effects: {} });
  const conditions = new ConditionSystem({ registry, events, clock, self: 'hero' });
  const calendar = new Calendar(config()); conditions.apply('timed');
  assert.equal(conditions.has('timed'), true); assert.equal(calendar.now(clock).day, 1);
  clock.advance(143999); assert.equal(conditions.has('timed'), true); assert.equal(calendar.now(clock).day, 1);
  clock.advance(1); assert.equal(calendar.now(clock).day, 2); assert.equal(conditions.has('timed'), false);
  assert.equal(calendar.now(clock).day, 2); assert.equal(clock.now(), 144000);
  conditions.settle(); assert.equal(calendar.now(clock).day, 2);
});
