/**
 * Stateless cross-ledger banking: vaults are ordinary game-created ledgers.
 * Owner rulings: every vault belongs to ONE owner. Partial ownership is deliberately
 * not a framework concept: every authority answers "who owns this" with one word.
 * A shared stash is an owner called "guild", not a shared-pot mechanism. A guild
 * bank has its own ledger, capacity, lifetime and manifest key, COMPLETELY separate
 * from every player's inventory and private vault. Games create/save those ledgers;
 * banking owns none of them, has no snapshot, and never joins DEFAULT_MANIFEST.
 *
 * There is one verb and one code path. Deposit/withdraw are just direction: pass
 * any two owners' ledgers in the required order. Explicit serials alone identify
 * unique instances; never pick an arbitrary instance of an item definition.
 * No interest (nothing self-ticks), loans (no overdrafts), fees (no hidden formulas)
 * or access control. Guild ranks/permissions belong to a future guild system;
 * games must authorize access BEFORE calling this verb. No timers live here.
 *
 * Atomicity delegates to core runTransaction: real operations on two drafts,
 * both installs before any event. No failure before commit mutates either owner.
 * Observers may read but MUST NOT mutate linked authorities during publication.
 * EventBus catches observer errors; they do not undo a committed transfer.
 * Hand-editors: never replace this with loops over live ledger mutations, and
 * never put ledger references into a receipt. Direction is the call's argument
 * order; owner names are game data, not a second banking ownership catalog.
 * @module systems/banking
 */
import { assertKey, copyData, freezeData } from '../core/data.js';
import { runTransaction } from '../core/transactions.js';
import { InventoryLedger } from './items.js';

/** Reject ambiguous or misspelled fields in detached authored transfer data. */
function fields(value, names) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).some(key => !names.includes(key))) throw new TypeError('Invalid banking fields');
}
/** Transfers must move a positive exact count, never zero or a rounded balance. */
function quantity(value) {
  if (!Number.isSafeInteger(value) || value < 1) throw new RangeError('Banking quantity must be a positive safe integer');
}
/** Build immutable receipt data and ledger commands without touching either side. */
function proposal(source, destination, request) {
  if (!(source instanceof InventoryLedger) || !(destination instanceof InventoryLedger)) throw new TypeError('Two ledgers required');
  if (source === destination) throw new Error('Self-transfer is not allowed');
  const data = copyData(request);
  fields(data, ['stacks', 'instances', 'currencies']);
  const { stacks = [], instances = [], currencies = [] } = data;
  if (![stacks, instances, currencies].every(Array.isArray)) throw new TypeError('Banking arrays required');
  if (!stacks.length && !instances.length && !currencies.length) throw new Error('Empty transfer');
  const commands = { source: [], destination: [] }; const moved = [];
  // Reject duplicates instead of silently merging entries or selecting identities.
  const seenItems = new Set(); const seenSerials = new Set(); const seenCounters = new Set();
  for (const stack of stacks) {
    fields(stack, ['item', 'count']); assertKey(stack.item); quantity(stack.count);
    if (seenItems.has(stack.item)) throw new Error('Duplicate transfer item: ' + stack.item);
    seenItems.add(stack.item);
    commands.source.push({ type: 'remove', item: stack.item, count: stack.count });
    commands.destination.push({ type: 'add', item: stack.item, count: stack.count });
  }
  for (const serial of instances) {
    assertKey(serial);
    if (seenSerials.has(serial)) throw new Error('Duplicate transfer serial: ' + serial);
    seenSerials.add(serial);
    const instance = source.getInstance(serial);
    if (!instance) throw new Error('Unknown source instance: ' + serial);
    moved.push(instance);
    commands.source.push({ type: 'removeInstance', serial });
    commands.destination.push({ type: 'importInstance', instance });
  }
  for (const counter of currencies) {
    fields(counter, ['name', 'amount']); assertKey(counter.name); quantity(counter.amount);
    if (seenCounters.has(counter.name)) throw new Error('Duplicate transfer counter: ' + counter.name);
    seenCounters.add(counter.name);
    // Named counters are not item keys. An absent source is zero, NOT a new counter;
    // the real draft debit rejects it without touching either live ledger.
    commands.source.push({ type: 'changeCurrency', name: counter.name, delta: -counter.amount });
    commands.destination.push({ type: 'changeCurrency', name: counter.name, delta: counter.amount });
  }
  // Freeze/copy BEFORE commit, including instance data: receipt construction must
  // never introduce a fallible step after the ledgers have been installed.
  return { commands, receipt: freezeData(copyData({ stacks, instances: moved, currencies })) };
}

/**
 * Stateless verb service; the event bus is a dependency, not saved banking state.
 * @param {object} options {events:EventBus}. @returns {BankingSystem} Transfer service.
 * @throws {TypeError} Missing event service.
 */
export class BankingSystem {
  #events; #busy = false;
  /** Keep only the injected bus and a transient publication/reentry guard. */
  constructor({ events } = {}) {
    if (typeof events?.publish !== 'function') throw new TypeError('Banking events required');
    this.#events = events;
  }
  /**
   * Preflight exactly the same proposal as transfer; no writes or events, ever.
   * @param {InventoryLedger} source From owner. @param {InventoryLedger} destination To owner.
   * @param {object} request {stacks?:[{item,count}],instances?:[serial],currencies?:[{name,amount}]}.
   * @returns {object} Deeply frozen {stacks,instances,currencies} preview receipt.
   * @throws {Error} Same validation failures as transfer; no boolean hides the cause.
   */
  preview(source, destination, request) {
    const plan = proposal(source, destination, request);
    InventoryLedger.transact(source, destination, plan.commands, { validateOnly: true });
    return plan.receipt;
  }
  /**
   * Move loot and/or coin all-or-nothing between two independently owned ledgers.
   * @param {InventoryLedger} source From owner. @param {InventoryLedger} destination To owner.
   * @param {object} request Same explicit arrays as preview.
   * @returns {object} Deeply frozen receipt, also the bank.transferred payload.
   * @throws {Error} Invalid proposal or either ledger preflight; neither changes.
   */
  transfer(source, destination, request) {
    if (this.#busy) throw new Error('Bank transfer already in progress');
    this.#busy = true;
    try {
      const plan = proposal(source, destination, request);
      // Consolidation, not a banking-specific commit seam: the ledgers supply
      // their own opaque plans. A final stateless participant publishes the SAME
      // receipt after every ledger notice, while the coordinator still guards
      // linked authorities. No new event or saved banking authority is introduced.
      const receiptNotice = {
        planTransaction: () => plan.receipt,
        installTransaction() { /* Receipt was frozen before planning; no state. */ },
        publishTransaction: receipt => this.#events.publish('bank.transferred', receipt)
      };
      runTransaction([
        { name: 'Ledger transaction source', authority: source, request: plan.commands.source },
        { name: 'Ledger transaction destination', authority: destination, request: plan.commands.destination },
        { name: 'Bank transfer receipt', authority: receiptNotice }
      ]);
      return plan.receipt;
    } finally { this.#busy = false; }
  }
}
