/**
 * Deterministic dialogue contracts with real injected gameplay authorities.
 * Fixtures never share character state. Mutations below are intentional authoring
 * mistakes; every rejected definition must leave its registry reusable. Keep
 * failure tests paired with external snapshots: ending a conversation is cleanup,
 * not a claim that successful cross-authority effects have been rolled back.
 * @module tests/dialogue
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { DialogueRunner, registerDialogue } from '../src/systems/dialogue.js';
import { DefinitionRegistry } from '../src/core/registry.js';
import { EventBus } from '../src/core/events.js';
import { SerialIdGenerator } from '../src/core/identity.js';
import { InventoryLedger, registerItem } from '../src/systems/items.js';
import { StatBlock, registerStat } from '../src/systems/stats.js';
import { LevelState, registerCurve } from '../src/systems/leveling.js';
import { QuestLog, registerQuest } from '../src/systems/quests.js';

/** Fresh editable branching data; text deliberately contains uninterpreted markup. */
function tree(key = 'hello') {
  return { key, name: 'A meeting', entry: 'entry', nodes: [
    { key: 'entry', speaker: 'guide', lines: ['', '<b>{not code}</b>', 'Second line'], choices: [
      { key: 'ask', text: 'Ask', next: 'answer' }, { key: 'leave', end: true }
    ] },
    { key: 'answer', speaker: '', lines: ['Answer'], choices: [
      { next: 'farewell' }, { next: 'entry' }
    ] },
    { key: 'farewell', speaker: 'guide', lines: ['Goodbye'], terminal: true }
  ] };
}
/** Real independent authorities, with event collection across ownership seams. */
function setup(capacity = null) {
  const registry = new DefinitionRegistry(); const events = new EventBus();
  const items = new DefinitionRegistry(); const definitions = new DefinitionRegistry();
  const curves = new DefinitionRegistry(); const questDefinitions = new DefinitionRegistry();
  registerItem(items, { key: 'herb', name: 'Herb', stackable: true, maxStack: 5 });
  registerStat(definitions, { key: 'power', name: 'Power', base: 2 });
  const stats = new StatBlock({ registry: definitions, events, ids: new SerialIdGenerator('stat'), keys: ['power'] });
  registerCurve(curves, { key: 'hero', name: 'Hero', thresholds: [0, 10, 100], growth: [[], [{ key: 'power', amount: 2 }], []] });
  const leveling = new LevelState({ registry: curves, events, stats, curve: 'hero' });
  const ledger = new InventoryLedger({ registry: items, events, ids: new SerialIdGenerator('item'), capacity });
  for (const key of ['job', 'locked']) registerQuest(questDefinitions, {
    key, name: key, ...(key === 'locked' ? { prerequisites: ['job'] } : {}),
    stages: [{ key: 'only', name: 'Only', objectives: [{ key: 'done', description: 'Done' }] }]
  });
  const quests = new QuestLog({ registry: questDefinitions, events });
  const services = { registry, events, stats, ledger, leveling, quests };
  const runner = new DialogueRunner(services); const seen = [];
  for (const topic of ['dialogue.started', 'dialogue.node', 'dialogue.choice', 'dialogue.ended',
    'quest.started', 'xp.changed', 'level.gained', 'stat.changed', 'item.added', 'currency.changed']) {
    events.subscribe(topic, payload => seen.push([topic, payload]));
  }
  return { ...services, services, runner, seen };
}
/** Register one choice with recipes without hiding effects in fixture setup. */
function one(c, { conditions = [], effects = [], next = false } = {}) {
  const data = tree(); data.nodes[0].choices = [{ key: 'take', ...(next ? { next: 'answer' } : { end: true }), conditions, effects }];
  registerDialogue(c.registry, data);
}
/** Other authorities must remain unchanged when an operation never reaches them. */
function external(c) {
  return { quests: c.quests.snapshot(), ledger: c.ledger.snapshot(), leveling: c.leveling.snapshot(), stats: c.stats.snapshot() };
}

test('registration isolation, node map normalization, frozen strings and duplicate keys', () => {
  const c = setup(); const data = tree();
  data.nodes = Object.fromEntries(data.nodes.map(node => [node.key, node]));
  const registered = registerDialogue(c.registry, data);
  assert.ok(Array.isArray(registered.nodes));
  data.nodes.entry.lines[0] = 'changed';
  assert.equal(registered.nodes[0].lines[0], '');
  assert.ok(Object.isFrozen(registered.nodes[0].lines));
  assert.throws(() => registerDialogue(c.registry, tree()), /Duplicate/);
  const view = c.runner.begin('hello');
  assert.deepEqual(view.lines, ['', '<b>{not code}</b>', 'Second line']);
  assert.ok(Object.isFrozen(view.choices[0]));
});

// Each malformed field gets its own test and registry; the corrected tree must
// register afterwards. Never infer successful validation merely from a throw.
const malformed = [
  d => { d.key = ''; }, d => { d.name = 1; }, d => { delete d.entry; },
  d => { d.entry = 'missing'; }, d => { d.nodes = null; }, d => { d.nodes = []; },
  d => { d.nodes = {}; }, d => { d.nodes = 'bad'; }, d => { d.nodes[0] = null; },
  d => { d.nodes[0].key = ''; }, d => { d.nodes[1].key = 'entry'; },
  d => { delete d.nodes[0].speaker; }, d => { d.nodes[0].speaker = 9; },
  d => { d.nodes[0].lines = 'bad'; }, d => { d.nodes[0].lines = [null]; },
  d => { d.nodes[0].lines = [7]; }, d => { delete d.nodes[0].lines; },
  d => { d.nodes[0].choices = {}; }, d => { delete d.nodes[0].choices; },
  d => { d.nodes[0].terminal = true; }, d => { d.nodes[2].terminal = false; },
  d => { d.nodes[0].choices[0] = null; }, d => { d.nodes[0].choices[0].next = 'absent'; },
  d => { d.nodes[0].choices[0].next = null; }, d => { delete d.nodes[0].choices[0].next; },
  d => { d.nodes[0].choices[0].end = true; }, d => { d.nodes[0].choices[1].end = false; },
  d => { d.nodes[0].choices[0].text = {}; }, d => { d.nodes[0].choices[0].key = null; },
  d => { d.nodes[0].choices[1].key = 'ask'; }, d => { d.nodes[0].choices[0].conditions = {}; },
  d => { d.nodes[0].choices[0].effects = null; }, d => { d.extra = true; },
  d => { d.nodes[0].extra = true; }, d => { d.nodes[0].choices[0].extra = true; },
  d => { d.nodes = { wrong: d.nodes[0] }; },
  d => { d.nodes[0].choices[0].conditions = [{ type: 'expression', code: 'true' }]; },
  d => { d.nodes[0].choices[0].effects = [{ type: 'script' }]; },
  d => { d.nodes[0].choices[0].conditions = [null]; },
  d => { d.nodes[0].choices[0].effects = [{ type: 'setFlag', flag: 'f' }]; },
  d => { d.nodes[0].choices[0].conditions = [{ type: 'flag', flag: 'f', value: {} }]; },
  d => { d.nodes[0].choices[0].effects = [{ type: 'setFlag', flag: 'f', value: [] }]; },
  d => { d.nodes[0].choices[0].conditions = [{ type: 'statAtLeast', stat: 'power', value: '2' }]; },
  d => { d.nodes[0].choices[0].conditions = [{ type: 'hasItem', item: 'herb', count: 0 }]; },
  d => { d.nodes[0].choices[0].effects = [{ type: 'grantXp', amount: -1 }]; },
  d => { d.nodes[0].choices[0].effects = [{ type: 'giveCurrency', currency: '', amount: 1 }]; }
];
for (const [index, corrupt] of malformed.entries()) test('malformed definition ' + index + ' is rejected before insertion', () => {
  const c = setup(); const data = tree(); corrupt(data);
  assert.throws(() => registerDialogue(c.registry, data));
  assert.doesNotThrow(() => registerDialogue(c.registry, tree()));
});

// Drive the whole recipe vocabulary through both validation and live reads. This
// table also ensures missing services are discovered for every condition type.
const conditions = [
  { type: 'questActive', quest: 'job' }, { type: 'questCompleted', quest: 'job' },
  { type: 'questNotStarted', quest: 'job' }, { type: 'statAtLeast', stat: 'power', value: 3 },
  { type: 'statAtMost', stat: 'power', value: 1 }, { type: 'hasItem', item: 'herb', count: 1 },
  { type: 'currencyAtLeast', currency: 'gold', amount: 1 }, { type: 'flag', flag: 'f' }
];
for (const condition of conditions) test('live condition ' + condition.type + ' has both outcomes', () => {
  const c = setup(); one(c, { conditions: [condition] });
  const initially = condition.type === 'questNotStarted';
  assert.equal(c.runner.begin('hello').choices.length, initially ? 1 : 0);
  switch (condition.type) {
    case 'questActive': case 'questNotStarted': c.quests.start('job'); break;
    case 'questCompleted': c.quests.start('job'); c.quests.progress('job', 'done'); break;
    case 'statAtLeast': c.stats.setBase('power', 3); break;
    case 'statAtMost': c.stats.setBase('power', 1); break;
    case 'hasItem': c.ledger.add('herb', 1); break;
    case 'currencyAtLeast': c.ledger.changeCurrency('gold', 1); break;
    case 'flag': {
      // Another authored conversation owns writes to flags; restore is also an
      // explicit persistence seam, not a backdoor setter on the live runner.
      c.runner.end();
      const data = tree('flagger'); data.nodes[0].choices = [{ end: true, effects: [{ type: 'setFlag', flag: 'f', value: true }] }];
      registerDialogue(c.registry, data); c.runner.begin('flagger'); c.runner.choose(0); c.runner.begin('hello'); break;
    }
  }
  assert.equal(c.runner.current().choices.length, initially ? 0 : 1);
});
for (const effect of [
  { type: 'startQuest', quest: 'job' }, { type: 'grantXp', amount: 1 },
  { type: 'giveItem', item: 'herb', count: 1 }, { type: 'giveCurrency', currency: 'gold', amount: 1 },
  { type: 'setFlag', flag: 'f', value: true }
]) {
  for (const field of Object.keys(effect).filter(key => key !== 'type')) test('effect ' + effect.type + ' requires ' + field, () => {
    const c = setup(); const bad = { ...effect }; delete bad[field];
    assert.throws(() => one(c, { effects: [bad] }));
  });
}
for (const condition of conditions) {
  for (const field of Object.keys(condition).filter(key => key !== 'type' && !(condition.type === 'flag' && key === 'value'))) test('condition ' + condition.type + ' requires ' + field, () => {
    const c = setup(); const bad = { ...condition }; delete bad[field];
    assert.throws(() => one(c, { conditions: [bad] }));
  });
}

test('branch walkthrough, stable generated keys, terminal cleanup and exact events', () => {
  const c = setup(); registerDialogue(c.registry, tree());
  assert.equal(c.runner.current(), null); assert.equal(c.runner.inConversation, false);
  assert.equal(c.runner.begin('hello').nodeKey, 'entry');
  assert.equal(c.runner.dialogueKey, 'hello'); assert.equal(c.runner.nodeKey, 'entry');
  assert.equal(c.runner.choose('ask').nodeKey, 'answer');
  assert.equal(c.runner.choose('answer:1').nodeKey, 'entry');
  c.runner.choose(0); const last = c.runner.choose('answer:0');
  assert.equal(last.terminal, true); assert.deepEqual(last.lines, ['Goodbye']);
  assert.equal(c.runner.current(), null); assert.equal(c.runner.nodeKey, null);
  assert.equal(c.runner.dialogueKey, null); assert.equal(c.runner.end(), false);
  assert.throws(() => c.runner.choose(0), /No active/);
  assert.deepEqual(c.seen.map(([topic]) => topic), ['dialogue.started', 'dialogue.node',
    'dialogue.choice', 'dialogue.node', 'dialogue.choice', 'dialogue.node',
    'dialogue.choice', 'dialogue.node', 'dialogue.choice', 'dialogue.node', 'dialogue.ended']);
  assert.equal(c.seen[2][1].choiceKey, 'ask'); assert.equal(c.seen[2][1].nodeKey, 'entry');
  assert.equal(c.seen.at(-1)[1].reason, 'terminal');
  for (const [, payload] of c.seen) { assert.equal(payload.dialogueKey, 'hello'); assert.deepEqual(payload.flags, {}); assert.ok(Object.isFrozen(payload)); }
});

test('stale hidden index/key cannot select a different visible neighbor', () => {
  const c = setup(); const data = tree();
  data.nodes[0].choices[0].conditions = [{ type: 'statAtLeast', stat: 'power', value: 2 }];
  registerDialogue(c.registry, data); assert.deepEqual(c.runner.begin('hello').choices.map(v => v.index), [0, 1]);
  c.stats.setBase('power', 1); const before = external(c);
  assert.deepEqual(c.runner.current().choices.map(v => v.index), [1]);
  for (const choice of [0, 'ask', -1, 0.5, NaN, 99, 'missing', null]) assert.throws(() => c.runner.choose(choice), /unavailable/);
  assert.deepEqual(external(c), before); assert.equal(c.runner.nodeKey, 'entry');
  assert.equal(c.runner.choose(1), null); assert.equal(c.seen.at(-1)[1].reason, 'choice');
});

test('effects use each real authority once, in authored order; no read payouts', () => {
  const c = setup(); one(c, { next: true, effects: [
    { type: 'startQuest', quest: 'job' }, { type: 'grantXp', amount: 10 },
    { type: 'giveItem', item: 'herb', count: 2 }, { type: 'giveCurrency', currency: 'gold', amount: 3 },
    { type: 'setFlag', flag: 'met', value: true }
  ] });
  c.runner.begin('hello'); const before = external(c); const count = c.seen.length;
  c.runner.current(); c.runner.current(); assert.deepEqual(external(c), before); assert.equal(c.seen.length, count);
  c.runner.choose('take');
  assert.deepEqual(c.quests.listActive(), ['job']); assert.equal(c.leveling.xp, 10);
  assert.equal(c.leveling.level, 2); assert.equal(c.stats.get('power'), 4);
  assert.equal(c.ledger.count('herb'), 2); assert.equal(c.ledger.currency('gold'), 3); assert.equal(c.runner.flag('met'), true);
  for (const topic of ['quest.started', 'xp.changed', 'item.added', 'currency.changed']) assert.equal(c.seen.filter(([name]) => name === topic).length, 1);
  const topics = c.seen.map(([name]) => name);
  assert.ok(topics.indexOf('quest.started') < topics.indexOf('xp.changed'));
  assert.ok(topics.indexOf('xp.changed') < topics.indexOf('item.added'));
  assert.ok(topics.indexOf('item.added') < topics.indexOf('currency.changed'));
  assert.equal(c.seen.find(([name]) => name === 'dialogue.choice')[1].flags.met, true);
  assert.throws(() => c.runner.choose('take'), /unavailable/);
  c.runner.end(); assert.equal(c.ledger.count('herb'), 2);
});

test('ordered failure keeps earlier grants, skips later effects and ends with a receipt', () => {
  const c = setup(0); one(c, { effects: [
    { type: 'grantXp', amount: 10 }, { type: 'setFlag', flag: 'before', value: true },
    { type: 'giveItem', item: 'herb', count: 1 }, { type: 'giveCurrency', currency: 'gold', amount: 9 },
    { type: 'startQuest', quest: 'job' }, { type: 'setFlag', flag: 'after', value: true }
  ] });
  const ledger = c.ledger.snapshot(); const quests = c.quests.snapshot();
  c.runner.begin('hello'); let error;
  try { c.runner.choose(0); } catch (value) { error = value; }
  assert.ok(error instanceof Error); assert.equal(error.appliedEffects, 2); assert.ok(error.cause);
  assert.match(error.message, /after 2 applied effects; conversation ended/);
  assert.equal(c.leveling.xp, 10); assert.equal(c.stats.get('power'), 4);
  assert.deepEqual(c.ledger.snapshot(), ledger); assert.deepEqual(c.quests.snapshot(), quests);
  assert.equal(c.runner.flag('before'), true); assert.equal(c.runner.flag('after'), undefined);
  assert.equal(c.runner.inConversation, false); assert.throws(() => c.runner.choose(0), /No active/);
  assert.equal(c.seen.filter(([name]) => name === 'dialogue.ended').length, 1);
  assert.equal(c.seen.filter(([name]) => name === 'dialogue.choice').length, 0);
  assert.equal(c.seen.at(-1)[1].reason, 'effectFailed');
});

test('rejected quest prerequisites change no authority and skip subsequent XP', () => {
  const c = setup(); one(c, { effects: [{ type: 'startQuest', quest: 'locked' }, { type: 'grantXp', amount: 10 }] });
  const before = external(c); c.runner.begin('hello');
  assert.throws(() => c.runner.choose(0), error => error.appliedEffects === 0 && /prerequisites/.test(error.cause.message));
  assert.deepEqual(external(c), before); assert.equal(c.runner.inConversation, false);
});

test('explicit end, re-entry, sequential trees and interleaved characters', () => {
  const c = setup(); registerDialogue(c.registry, tree()); registerDialogue(c.registry, tree('other'));
  const second = new DialogueRunner(c.services);
  c.runner.begin('hello'); c.runner.choose(0); second.begin('other');
  assert.equal(c.runner.nodeKey, 'answer'); assert.equal(second.nodeKey, 'entry');
  assert.throws(() => c.runner.begin('other'), /already active/);
  assert.equal(c.runner.end(), true); assert.equal(c.runner.end(), false);
  assert.equal(c.runner.begin('hello').nodeKey, 'entry');
  c.runner.choose('leave'); assert.equal(c.runner.begin('other').nodeKey, 'entry');
  assert.equal(second.inConversation, true); second.end(); c.runner.end();
  assert.equal(c.seen.filter(([name]) => name === 'dialogue.started').length, 4);
  assert.equal(c.seen.filter(([name]) => name === 'dialogue.ended').length, 4);
});

test('entry may be terminal, empty lines and no choices require explicit game pacing', () => {
  const c = setup(); const data = tree(); data.entry = 'farewell'; registerDialogue(c.registry, data);
  assert.equal(c.runner.begin('hello').terminal, true); assert.equal(c.runner.inConversation, false);
  assert.deepEqual(c.seen.map(([name]) => name), ['dialogue.started', 'dialogue.node', 'dialogue.ended']);
  const stalled = tree('stalled'); stalled.nodes[0].choices = []; stalled.nodes[0].lines = [];
  registerDialogue(c.registry, stalled); assert.deepEqual(c.runner.begin('stalled').choices, []);
  assert.equal(c.runner.inConversation, true); c.runner.end();
});

test('flag scalar fidelity, absent semantics, mid-conversation snapshots and silent restore', () => {
  const c = setup(); const flags = { yes: true, no: false, empty: '', n: 3, nil: null, '__proto__': 'ignored by literal' };
  // Define unusual own keys explicitly: JSON data must not become prototype writes.
  Object.defineProperty(flags, '__proto__', { value: 'safe', enumerable: true });
  flags.constructor = 'also safe';
  one(c, { next: true, effects: Object.entries(flags).map(([flag, value]) => ({ type: 'setFlag', flag, value })) });
  c.runner.begin('hello'); c.runner.choose(0); const snapshot = c.runner.snapshot();
  assert.deepEqual(Object.keys(snapshot), ['flags']); assert.deepEqual(snapshot.flags, flags);
  const count = c.seen.length; const restored = DialogueRunner.restore(snapshot, c.services);
  assert.equal(restored.current(), null); assert.equal(restored.inConversation, false);
  assert.equal(c.seen.length, count); assert.deepEqual(restored.snapshot(), snapshot);
  snapshot.flags.yes = false; assert.equal(restored.flag('yes'), true);
  assert.equal(restored.flag('absent'), undefined); assert.equal(restored.flag('__proto__'), 'safe');
  assert.equal(restored.begin('hello').nodeKey, 'entry'); restored.end();
  for (const [value, expected] of [[false, true], [null, false], [0, false]]) {
    const local = setup(); one(local, { conditions: [{ type: 'flag', flag: 'f', value }] });
    const runner = DialogueRunner.restore({ flags: { f: false } }, local.services);
    assert.equal(runner.begin('hello').choices.length, expected ? 1 : 0);
  }
  const local = setup(); one(local, { conditions: [{ type: 'flag', flag: 'missing', value: null }] });
  assert.equal(local.runner.begin('hello').choices.length, 0);
});
for (const input of [null, [], {}, { flags: [] }, { flags: null }, { flags: { '': true } },
  { flags: { f: {} } }, { flags: { f: [] } }, { flags: { f: undefined } }, { flags: { f: Infinity } },
  { flags: {}, node: 'entry' }, { flags: {}, version: 1 }]) test('malformed snapshot ' + String(input) + ' is rejected', () => {
  const c = setup(); assert.throws(() => DialogueRunner.restore(input, c.services));
  assert.deepEqual(c.runner.snapshot(), { flags: {} }); assert.equal(c.seen.length, 0);
});

test('missing core services error at construction; generic registry data is revalidated', () => {
  assert.throws(() => new DialogueRunner(), /registry/);
  assert.throws(() => new DialogueRunner({ registry: new DefinitionRegistry() }), /registry/);
  const c = setup(); assert.throws(() => c.runner.begin('missing'));
  c.registry.register('bad', { key: 'bad' }); assert.throws(() => c.runner.begin('bad'));
  assert.equal(c.runner.inConversation, false);
});
for (const condition of conditions.filter(value => value.type !== 'flag')) test('missing service for ' + condition.type + ' errors at read', () => {
  const c = setup(); one(c, { conditions: [condition] });
  const runner = new DialogueRunner({ registry: c.registry, events: c.events });
  assert.throws(() => runner.begin('hello'), /requires/); assert.equal(runner.inConversation, false);
});
for (const effect of [
  { type: 'startQuest', quest: 'job' }, { type: 'grantXp', amount: 1 },
  { type: 'giveItem', item: 'herb', count: 1 }, { type: 'giveCurrency', currency: 'gold', amount: 1 }
]) test('missing effect service for ' + effect.type + ' fails clearly on choose', () => {
  const c = setup(); one(c, { effects: [effect] });
  const runner = new DialogueRunner({ registry: c.registry, events: c.events });
  runner.begin('hello'); assert.throws(() => runner.choose(0), error => /requires/.test(error.cause.message) && error.appliedEffects === 0);
  assert.equal(runner.inConversation, false); assert.deepEqual(runner.snapshot(), { flags: {} });
});

test('all conditions are ANDed; reads discover missing services even after a false flag', () => {
  const c = setup(); one(c, { conditions: [{ type: 'flag', flag: 'absent' }, { type: 'statAtLeast', stat: 'power', value: 1 }] });
  assert.deepEqual(c.runner.begin('hello').choices, []); c.runner.end();
  const runner = new DialogueRunner({ registry: c.registry, events: c.events });
  assert.throws(() => runner.begin('hello'), /StatBlock/);
});

test('target visibility rechecks after effects and failure still cleans up honestly', () => {
  const c = setup(); const data = tree();
  data.nodes[0].choices[0].effects = [{ type: 'setFlag', flag: 'f', value: true }];
  data.nodes[1].choices[0].conditions = [{ type: 'flag', flag: 'f' }];
  registerDialogue(c.registry, data); c.runner.begin('hello');
  assert.deepEqual(c.runner.choose(0).choices.map(v => v.index), [0, 1]);
  const local = setup(); const badTarget = tree();
  badTarget.nodes[1].choices[0].conditions = [{ type: 'statAtLeast', stat: 'absent', value: 1 }];
  registerDialogue(local.registry, badTarget); local.runner.begin('hello');
  assert.throws(() => local.runner.choose(0), error => error.appliedEffects === 0);
  assert.equal(local.runner.inConversation, false);
});

test('synchronous observers may read but cannot mutate or save during a payout', () => {
  const c = setup(); one(c, { effects: [{ type: 'grantXp', amount: 1 }] });
  let checked = 0;
  for (const topic of ['dialogue.started', 'dialogue.node', 'xp.changed', 'dialogue.choice', 'dialogue.ended']) c.events.subscribe(topic, () => {
    // Assertions are checked again outside the listener because EventBus isolates
    // listener exceptions; throwing inside a listener alone is not a test proof.
    const outcomes = [() => c.runner.begin('hello'), () => c.runner.choose(0), () => c.runner.end(), () => c.runner.snapshot()];
    let rejected = 0;
    for (const action of outcomes) try { action(); } catch (error) { if (/in progress/.test(error.message)) rejected++; }
    if (rejected === 4) checked++;
    c.runner.current();
  });
  c.runner.begin('hello'); c.runner.choose(0);
  assert.equal(checked, 5); assert.equal(c.leveling.xp, 1); assert.equal(c.runner.inConversation, false);
});
