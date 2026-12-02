/**
 * MINIMAL TEST-DOUBLE AUTHORITY, NOT PRODUCTION. This deliberately tiny counter
 * proves the coordinator knows no InventoryLedger representation or vocabulary.
 * It follows the same pure-plan / no-refusal-install / normal-publish contract.
 * @module tests/fixtures/transaction-authority
 */
import { assertTransactionWritable } from '../../src/core/transactions.js';

/** One independent test counter with private opaque drafts and a real EventBus. */
export class TestCounterAuthority {
  #value = 0; #plans = new WeakMap(); #events; #trace; #name;
  /** Inject observations; trace records phase order, not authoritative game state. */
  constructor(events, trace = [], name = 'counter') {
    this.#events = events; this.#trace = trace; this.#name = name;
  }
  /** Pure authoritative read; no second counter is maintained in test wiring. */
  get value() { return this.#value; }
  /** Ordinary direct mutation demonstrates the same linked-authority guard. */
  set(value) {
    assertTransactionWritable(this);
    if (!Number.isSafeInteger(value) || value < 0) throw new RangeError('Invalid counter');
    this.#value = value;
  }
  /** Pure validation NOW, including against the previous opaque cumulative draft. */
  planTransaction(delta, previous) {
    const before = previous === undefined ? this.#value : this.#plans.get(previous).value;
    const value = before + delta;
    if (!Number.isSafeInteger(delta) || !Number.isSafeInteger(value) || value < 0) throw new RangeError('Counter debit refused');
    const token = Object.freeze({});
    this.#plans.set(token, { value, payload: Object.freeze({ previous: before, value }) });
    return token;
  }
  /** Known-valid install cannot refuse and emits nothing; trace is instrumentation. */
  installTransaction(plan) {
    this.#value = this.#plans.get(plan).value;
    this.#trace.push('install ' + this.#name);
  }
  /** Only the counter's own event, frozen and synchronous, after every install. */
  publishTransaction(plan) {
    this.#trace.push('publish ' + this.#name);
    this.#events.publish('counter.changed', this.#plans.get(plan).payload);
  }
}
