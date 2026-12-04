/**
 * Account-scoped character lifecycle and embedding seam; not a STAT authority.
 * Framework SaveGame owns serialization, ordering, validation and fresh restore.
 * Trusted embedding code supplies an authenticated account ID, never a client claim.
 * @module server/characters
 */
import { randomUUID } from 'node:crypto';
import { characterCap, publicCanon } from './character-policy.js';

/** Mechanical name rules, distinct from usernames; uniqueness scope is world policy. */
export function characterName(value) {
  if (typeof value !== 'string') throw new TypeError('Character name must be text');
  const display = value.trim().replace(/ +/g, ' ');
  if (display.length < 2 || display.length > 32 || !/^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/.test(display)) {
    throw new TypeError('Character name must be 2-32 ASCII letters with internal spaces, apostrophes or hyphens');
  }
  return Object.freeze({ display, canonical: display.toLowerCase() });
}
const publicCharacter = row => row ? Object.freeze({ id: row.id, accountId: row.account_id,
  displayName: row.display_name, canonicalName: row.canonical_name, createdAt: row.created_at }) : null;
/** Pure synchronous service. Canon owns the cap; global names remain unique. */
export function createCharacters(ledger, { now = () => new Date().toISOString(), id = randomUUID, canon = publicCanon } = {}) {
  const owned = (accountId, characterId) => ledger.getCharacter(accountId, characterId);
  return Object.freeze({
    /** Register under an existing account; no authority state is synthesized. */
    create(accountId, name) {
      const normalized = characterName(name);
      return ledger.transaction(tx => {
        if (!tx.get('account', accountId)) throw new Error('Account not found');
        const cap = characterCap(canon);
        if (tx.listCharacters(accountId).length >= cap) throw new Error('Character limit is ' + cap + ' per account');
        try { return publicCharacter(tx.createCharacter(accountId, { id: id(), display_name: normalized.display,
          canonical_name: normalized.canonical, created_at: now() })); }
        catch (error) {
          if (String(error.message).includes('characters.canonical_name')) throw new Error('Character name already registered');
          throw error;
        }
      });
    },
    /** Foreign characters and absent characters are indistinguishable. */
    getById(accountId, characterId) { return publicCharacter(owned(accountId, characterId)); },
    /** Enumerate only this account; callers cannot request another owner by character ID. */
    list(accountId) { return ledger.listCharacters(accountId).map(publicCharacter); },
    /** Delete owned identity and save through the SQL cascade, or return false. */
    delete(accountId, characterId) { return ledger.deleteCharacter(accountId, characterId); },
    /** Save BETWEEN operations. Deny foreign access before invoking any callback. */
    save(accountId, characterId, savegame) {
      if (!owned(accountId, characterId)) return false;
      return ledger.writeCharacterSave(accountId, characterId, savegame.save());
    },
    /** Detached whole save, or null; no partial authority reads exist. */
    load(accountId, characterId) { return ledger.readCharacterSave(accountId, characterId); },
    /** Restore via the existing framework face; embedding must swap all fresh refs. */
    restore(accountId, characterId, savegame, services = {}) {
      const save = ledger.readCharacterSave(accountId, characterId);
      return save === null ? null : savegame.restore(save, services);
    }
  });
}
