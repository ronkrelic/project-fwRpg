/**
 * Three real host constructors share authored canon, not mutable world truth.
 * No transport, game rendering or new saved authority is needed for these proofs.
 * @module tests/canon-hosts
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { LocalHost } from '../src/hosts/local-host.js';
import { ServerHost } from '../src/hosts/server-host.js';
import { ConsensusHost } from '../src/hosts/consensus-host.js';
import { canon } from '../src/storage/default-canon.js';

/** Minimal existing service contract; every snapshot remains game-owned. */
function services() {
  return {
    events: { subscribe: () => () => {} },
    savegame: { save: () => ({ version: 1, authorities: ['existing-only'] }) },
    clock: { now: () => 0, advance() {} }, applyWish() {},
    entities: { exists: () => true }, validateWish: () => true,
    snapshotRecords: () => [], view: () => true,
    id: 'a', session: 'canon-proof', peers: ['a', 'b'], maxDisagreements: 1,
    random: { snapshot: () => ({}), restore() {} },
    restore() { throw new Error('No restore occurs in this canon read proof'); }
  };
}

for (const Host of [LocalHost, ServerHost, ConsensusHost]) {
  test('canon host: ' + Host.name + ' reads the same SQL canon without saving it', () => {
    const host = new Host(services());
    assert.equal(host.canon, canon);
    assert.deepEqual(host.canon.get('talent-points', 'default'), { default: 1 });
    assert.equal(host.canon.get('faction-ranks', 'default').default[0].min, null);
    assert.throws(() => { host.canon = {}; }, TypeError);
    assert.deepEqual(host.snapshot(), { version: 1, authorities: ['existing-only'] });
    assert.equal(Object.hasOwn(host.snapshot(), 'canon'), false);
    assert.equal(Object.hasOwn(host, 'canon'), false);
  });
}
