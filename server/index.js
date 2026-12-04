/**
 * Online composition root. Calling openServer creates private runtime state only.
 * Public canon still belongs to src/storage; no network login or ServerHost wiring.
 * @module server/index
 */
import { openPrivateLedger } from './sqlite-ledger.js';
import { createAccounts } from './accounts.js';
import { createCharacters } from './characters.js';
/** Start headless services; the embedding process owns shutdown and file backups. */
export function openServer(filename, { canon } = {}) {
  const ledger = openPrivateLedger(filename, { canon });
  return Object.freeze({ ledger, accounts: createAccounts(ledger), characters: createCharacters(ledger, { canon }), close: () => ledger.close() });
}
