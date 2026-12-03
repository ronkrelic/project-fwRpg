/**
 * Server-only private persistence contract. Adapters own IO, never public canon.
 * CRUD values are detached JSON; missing reads/updates return null, delete bool.
 * Transactions are synchronous, atomic callbacks receiving the same contract.
 * Throwing rolls back; async callbacks and nested transactions are rejected.
 * @module server/ledger
 */
export function assertLedger(ledger) {
  for (const name of ['create', 'get', 'update', 'delete', 'transaction']) {
    if (typeof ledger?.[name] !== 'function') throw new TypeError('Private ledger requires ' + name);
  }
  return ledger;
}
