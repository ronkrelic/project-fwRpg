/**
 * Deterministic flat-group contracts. Each fixture owns its bus and authority;
 * no identity, stat or item authority is duplicated just to join a roster.
 * @module tests/groups
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventBus } from '../src/core/events.js';
import { GroupSystem } from '../src/systems/groups.js';

/** Supply authored data, not hard-coded party/raid policy in the authority. */
function config(type = 'party', cap = 2) {
  return { type, cap, roles: { leader: { name: 'Leader' }, healer: { name: 'Healer' } } };
}
/** Fresh worlds make refusal and notification probes independent. */
function world() {
  const events = new EventBus(); const groups = new GroupSystem({ events });
  return { events, groups };
}
/** Assert recursive freezing, not only a frozen outer receipt. */
function frozen(value) {
  if (value === null || typeof value !== 'object') return;
  assert.ok(Object.isFrozen(value)); for (const child of Object.values(value)) frozen(child);
}

test('groups lifecycle keeps two independent groups and leaves empty groups explicit', () => {
  const { groups: g } = world();
  g.create('alpha', config()); g.create('beta', config('raid', 4));
  g.join('alpha', 'hero'); g.join('alpha', 'friend'); g.join('beta', 'mage');
  g.assignRole('alpha', 'hero', 'leader'); g.assignRole('beta', 'mage', 'healer');
  assert.deepEqual(g.list(), ['alpha', 'beta']);
  assert.equal(g.currentGroup('hero'), 'alpha'); assert.equal(g.currentGroup('mage'), 'beta');
  g.leave('alpha', 'hero'); assert.equal(g.currentGroup('hero'), null);
  assert.equal(g.role('beta', 'mage'), 'healer');
  g.join('beta', 'hero'); assert.equal(g.role('beta', 'hero'), null);
  g.leave('alpha', 'friend'); assert.deepEqual(g.members('alpha'), []);
  assert.deepEqual(g.list(), ['alpha', 'beta']);
  g.dissolve('alpha'); g.dissolve('beta');
  assert.deepEqual(g.list(), []); assert.equal(g.currentGroup('mage'), null);
  g.create('alpha', config()); assert.deepEqual(g.members('alpha'), []);
});

test('groups refuse exclusive-membership and cap violations without state or events', () => {
  const { groups: g, events } = world(); g.create('a', config('party', 1)); g.create('b', config());
  g.join('a', 'hero'); const before = g.snapshot(); let notices = 0;
  events.subscribe('group.joined', () => notices++);
  assert.throws(() => g.join('b', 'hero'), /already in group/);
  assert.throws(() => g.join('a', 'hero'), /already in group/);
  assert.throws(() => g.join('a', 'friend'), /cap/);
  assert.deepEqual(g.snapshot(), before); assert.equal(notices, 0);
  assert.equal(g.currentGroup('friend'), null);
});

test('groups reject unknown groups, duplicate creates, unknown roles and nonmember role verbs', () => {
  const { groups: g } = world(); g.create('a', config()); g.create('b', config()); g.join('a', 'hero');
  const before = g.snapshot();
  for (const verb of [() => g.join('missing', 'x'), () => g.leave('missing', 'x'),
    () => g.dissolve('missing'), () => g.assignRole('missing', 'x', 'leader'),
    () => g.clearRole('missing', 'x'), () => g.members('missing'), () => g.config('missing')]) {
    assert.throws(verb, /Unknown group/);
  }
  assert.throws(() => g.create('a', config()), /already exists/);
  for (const verb of [() => g.leave('b', 'hero'), () => g.assignRole('b', 'hero', 'leader'),
    () => g.clearRole('b', 'hero'), () => g.role('b', 'hero')]) assert.throws(verb, /Not a group member/);
  assert.throws(() => g.assignRole('a', 'hero', 'wizard'), /Unknown group role/);
  assert.throws(() => g.assignRole('a', 'hero', 'toString'), /Unknown group role/);
  assert.throws(() => g.clearRole('a', 'hero'), /No group role/);
  assert.deepEqual(g.snapshot(), before);
});

test('groups authored roles replace and clear with no privileged leader machinery', () => {
  const { groups: g } = world(); g.create('a', config()); g.join('a', 'hero'); g.join('a', 'friend');
  assert.equal(g.role('a', 'hero'), null);
  g.assignRole('a', 'hero', 'leader'); g.assignRole('a', 'friend', 'leader');
  const old = g.members('a');
  assert.deepEqual(g.assignRole('a', 'hero', 'healer'), { group: 'a', character: 'hero', role: 'healer', previousRole: 'leader' });
  assert.equal(old[0].role, 'leader'); assert.equal(g.role('a', 'hero'), 'healer');
  assert.throws(() => g.assignRole('a', 'hero', 'healer'), /already assigned/);
  assert.deepEqual(g.clearRole('a', 'hero'), { group: 'a', character: 'hero', role: 'healer' });
  assert.equal(g.role('a', 'hero'), null); assert.equal(g.role('a', 'friend'), 'leader');
  g.leave('a', 'friend'); assert.deepEqual(g.members('a'), [{ character: 'hero', role: null }]);
});

test('groups dissolve is one event with frozen final roster after every membership clears', () => {
  const { groups: g, events } = world(); g.create('a', config()); g.create('b', config());
  g.join('a', 'hero'); g.join('a', 'friend'); g.join('b', 'mage'); g.assignRole('a', 'hero', 'leader');
  const final = g.members('a'); const seen = [];
  events.subscribe('group.left', () => assert.fail('No hidden leave cascade'));
  events.subscribe('group.dissolved', payload => {
    frozen(payload); assert.deepEqual(g.list(), ['b']);
    assert.equal(g.currentGroup('hero'), null); assert.equal(g.currentGroup('friend'), null);
    assert.equal(g.currentGroup('mage'), 'b'); seen.push(payload);
  });
  const receipt = g.dissolve('a'); assert.deepEqual(receipt.roster, final);
  assert.deepEqual(receipt, { group: 'a', config: config(), roster: final });
  assert.deepEqual(seen, [receipt]); g.join('b', 'hero');
  assert.deepEqual(receipt.roster, final);
});

test('groups carries arbitrary type and role data uninterpreted and detached', () => {
  const { groups: g } = world(); const authored = config('potato expedition', 1);
  g.create('a', authored); authored.roles.leader.name = 'Changed'; authored.cap = 99;
  assert.equal(g.config('a').type, 'potato expedition'); assert.equal(g.config('a').cap, 1);
  assert.equal(g.config('a').roles.leader.name, 'Leader');
  g.join('a', 'hero'); assert.throws(() => g.join('a', 'other'), /cap/);
  g.create('b', { type: 'anything', cap: 3, roles: {} }); g.join('b', 'other');
  assert.throws(() => g.assignRole('b', 'other', 'leader'), /Unknown group role/);
});

test('groups reads are pure, deeply frozen and retain old views across commits', () => {
  const { groups: g, events } = world(); g.create('a', config()); g.join('a', 'hero');
  let notices = 0;
  for (const topic of ['created', 'joined', 'left', 'roleAssigned', 'roleCleared', 'dissolved']) events.subscribe('group.' + topic, () => notices++);
  const before = g.snapshot(); const roster = g.members('a'); const ids = g.list();
  for (let i = 0; i < 3; i++) {
    for (const value of [g.list(), g.config('a'), g.members('a'), g.snapshot()]) frozen(value);
    assert.equal(g.currentGroup('never-seen'), null); assert.equal(g.role('a', 'hero'), null);
  }
  assert.throws(() => roster.push({ character: 'intruder', role: null }), TypeError);
  assert.throws(() => { g.config('a').roles.leader.name = 'Edited'; }, TypeError);
  assert.deepEqual(g.snapshot(), before); assert.equal(notices, 0);
  g.assignRole('a', 'hero', 'leader'); g.create('b', config());
  assert.equal(roster[0].role, null); assert.deepEqual(ids, ['a']);
});

test('groups events are synchronous frozen receipts with committed state for every verb', () => {
  const { groups: g, events } = world(); const seen = []; const checks = [];
  // Assertions are rethrown outside observers because EventBus intentionally isolates errors.
  for (const topic of ['created', 'joined', 'roleAssigned', 'roleCleared', 'left', 'dissolved']) {
    events.subscribe('group.' + topic, payload => {
      seen.push([topic, payload]); frozen(payload);
      checks.push([topic, g.list(), g.currentGroup('hero'), topic === 'dissolved' ? null : g.members('a')]);
    });
  }
  const receipts = [g.create('a', config()), g.join('a', 'hero'), g.assignRole('a', 'hero', 'leader'),
    g.clearRole('a', 'hero'), g.leave('a', 'hero'), g.dissolve('a')];
  assert.deepEqual(seen.map(row => row[0]), ['created', 'joined', 'roleAssigned', 'roleCleared', 'left', 'dissolved']);
  assert.deepEqual(seen.map(row => row[1]), receipts); receipts.forEach(frozen);
  assert.deepEqual(receipts, [{ group: 'a', config: config() }, { group: 'a', character: 'hero' },
    { group: 'a', character: 'hero', role: 'leader', previousRole: null },
    { group: 'a', character: 'hero', role: 'leader' }, { group: 'a', character: 'hero', role: null },
    { group: 'a', config: config(), roster: [] }]);
  assert.deepEqual(checks.map(row => row[2]), [null, 'a', 'a', 'a', null, null]);
  assert.equal(checks[2][3][0].role, 'leader'); assert.equal(checks[3][3][0].role, null);
  assert.deepEqual(checks[4][3], []); assert.deepEqual(checks[5][1], []);
});

test('groups throwing observers never undo commits and reentrant mutations refuse', () => {
  const { groups: g, events } = world(); const refusals = []; const seen = [];
  for (const topic of ['created', 'joined', 'roleAssigned', 'roleCleared', 'left', 'dissolved']) {
    events.subscribe('group.' + topic, () => { throw new Error('observer failed'); });
    events.subscribe('group.' + topic, () => {
      for (const verb of [() => g.create('nested', config()), () => g.snapshot()]) {
        try { verb(); } catch (error) { refusals.push(error.message); }
      }
      seen.push(topic);
    });
  }
  g.create('a', config()); g.join('a', 'hero'); g.assignRole('a', 'hero', 'leader');
  assert.equal(g.role('a', 'hero'), 'leader'); g.clearRole('a', 'hero'); g.leave('a', 'hero'); g.dissolve('a');
  assert.deepEqual(g.list(), []); assert.equal(g.currentGroup('hero'), null);
  assert.equal(seen.length, 6); assert.equal(refusals.length, 12);
  assert.ok(refusals.every(message => /in progress/.test(message)));
  g.create('after', config()); assert.deepEqual(g.list(), ['after']);
});

test('groups validate authored keys, cap, closed shape and JSON before creation', () => {
  const { groups: g } = world();
  for (const input of [null, [], {}, { ...config(), typo: true }, { ...config(), type: '' },
    ...[0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1].map(cap => ({ ...config(), cap })),
    { ...config(), roles: [] }, { ...config(), roles: null }, { ...config(), roles: { '': {} } },
    { ...config(), roles: { leader: undefined } }]) assert.throws(() => g.create('a', input));
  assert.throws(() => g.create('', config()), /Key/);
  assert.throws(() => new GroupSystem(), /events/); assert.deepEqual(g.list(), []);
  let reads = 0;
  assert.throws(() => g.create('a', { ...config(), get cap() { reads++; return 2; } }), /data properties/);
  assert.equal(reads, 0);
});

test('groups special authored keys remain own data, never prototype membership', () => {
  const { groups: g } = world();
  g.create('__proto__', { type: 'constructor', cap: 2, roles: JSON.parse('{"__proto__":{"label":"Ordinary role"}}') });
  g.join('__proto__', 'constructor'); g.assignRole('__proto__', 'constructor', '__proto__');
  const restored = GroupSystem.restore(g.snapshot(), { events: new EventBus() });
  assert.equal(restored.currentGroup('constructor'), '__proto__');
  assert.equal(restored.role('__proto__', 'constructor'), '__proto__');
  assert.equal(restored.config('__proto__').roles.__proto__.label, 'Ordinary role');
});

test('groups standalone restore retains two groups, roles and reverse lookup without events', () => {
  const { groups: g } = world(); g.create('a', config()); g.create('b', config('raid', 5));
  g.join('a', 'hero'); g.join('b', 'mage'); g.assignRole('a', 'hero', 'leader');
  const input = JSON.parse(JSON.stringify(g.snapshot())); const events = new EventBus(); const seen = [];
  for (const topic of ['created', 'joined', 'roleAssigned']) events.subscribe('group.' + topic, p => seen.push(p));
  const restored = GroupSystem.restore(input, { events });
  assert.deepEqual(restored.snapshot(), g.snapshot()); assert.deepEqual(seen, []);
  input.groups[0].members[0].role = null; input.groups[0].config.cap = 9;
  assert.equal(restored.role('a', 'hero'), 'leader'); assert.equal(restored.config('a').cap, 2);
  assert.throws(() => restored.join('b', 'hero'), /already in group/);
  restored.leave('a', 'hero'); restored.join('b', 'hero');
  assert.equal(g.currentGroup('hero'), 'a'); assert.equal(restored.currentGroup('hero'), 'b');
});

test('groups hostile restore rejects duplicates, over-cap and malformed roles atomically', () => {
  const { groups: g, events } = world(); g.create('a', config()); g.create('b', config());
  g.join('a', 'hero'); g.join('b', 'mage'); g.assignRole('a', 'hero', 'leader'); const before = g.snapshot();
  const edits = [s => s.groups.push(s.groups[0]), s => s.groups[1].members.push(s.groups[0].members[0]),
    s => s.groups[0].members.push(s.groups[0].members[0]), s => { s.groups[0].config.cap = 0; },
    s => { s.groups[0].members[0].role = 'unknown'; }, s => { s.groups[0].members[0].role = []; },
    s => { delete s.groups[0].members[0].role; }, s => { s.groups[0].members = {}; },
    s => { s.groups[0].members.push({ character: 'x', role: null }, { character: 'y', role: null }); },
    s => { s.extra = true; }];
  for (const edit of edits) {
    const input = JSON.parse(JSON.stringify(before)); edit(input);
    assert.throws(() => GroupSystem.restore(input, { events })); assert.deepEqual(g.snapshot(), before);
  }
  for (const input of [null, [], {}, { groups: {} }]) assert.throws(() => GroupSystem.restore(input, { events }));
});
