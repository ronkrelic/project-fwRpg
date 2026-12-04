/**
 * Browser-only solo character names: plain data, not a game-progress authority.
 * Inject a Storage-compatible getItem/setItem pair; headless tests need no DOM.
 * Every operation rereads storage. Canon is the production load's read-only face,
 * never copied into a save. A reduced cap preserves old names but refuses births.
 * @module play/characters
 */
export const CHARACTER_KEY = 'the-rpg-foundation:solo-characters:v1';
/** Read the authored policy with no JavaScript fallback or second default. */
export function characterCap(canon) {
  const value = canon.get('character-slots', 'default').default;
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('The canon character limit is invalid. Creation is unavailable.');
  return value;
}
/** Match the server's existing spelling rule without importing private server code. */
export function characterName(value) {
  const name = typeof value === 'string' ? value.trim().replace(/ +/g, ' ') : '';
  if (!name) throw new Error('Enter a character name.');
  if (name.length < 2 || name.length > 32 || !/^[A-Za-z]+(?:[ '-][A-Za-z]+)*$/.test(name)) {
    throw new Error('Use 2–32 letters, with internal spaces, apostrophes or hyphens; no digits.');
  }
  return name;
}
/** Validate the exact portable record; reject malformed data without overwriting it. */
export function characterRecord(value) {
  if (!value || Object.keys(value).sort().join(',') !== 'createdAt,id,name'
    || typeof value.id !== 'string' || !value.id || typeof value.createdAt !== 'string'
    || !Number.isFinite(Date.parse(value.createdAt)) || characterName(value.name) !== value.name) {
    throw new Error('Invalid browser character record. Nothing was overwritten.');
  }
  return Object.freeze({ id: value.id, name: value.name, createdAt: value.createdAt });
}
/**
 * @param {object} options canon, storage; optional deterministic id/now test seams.
 * @returns {object} Detached list/create/select/remove operations, all synchronous.
 * Storage errors fail closed; a failed write never reports a successful birth.
 */
export function createCharacters({ canon, storage, id = () => globalThis.crypto.randomUUID(), now = () => new Date().toISOString() }) {
  function list() {
    let raw;
    try { raw = storage.getItem(CHARACTER_KEY); }
    catch { throw new Error('Browser character storage is unavailable. No character was changed.'); }
    if (raw === null) return [];
    try {
      const data = JSON.parse(raw);
      if (!data || Object.keys(data).sort().join(',') !== 'characters,version' || data.version !== 1 || !Array.isArray(data.characters)) throw new Error();
      const records = data.characters.map(characterRecord);
      if (new Set(records.map(r => r.id)).size !== records.length || new Set(records.map(r => r.name.toLowerCase())).size !== records.length) throw new Error();
      return records;
    } catch { throw new Error('Browser character data is invalid. Nothing was overwritten.'); }
  }
  function write(characters) {
    try { storage.setItem(CHARACTER_KEY, JSON.stringify({ version: 1, characters })); }
    catch { throw new Error('Browser character storage could not be written. No character was changed.'); }
  }
  return Object.freeze({
    limit: () => characterCap(canon), list,
    create(value) {
      const name = characterName(value), records = list();
      if (records.some(r => r.name.toLowerCase() === name.toLowerCase())) throw new Error('A character named “' + name + '” already exists in this browser.');
      const cap = characterCap(canon);
      if (records.length >= cap) throw new Error('This browser has reached its canon limit of ' + cap + ' characters. Remove a character before creating another.');
      const record = characterRecord({ id: id(), name, createdAt: now() });
      if (records.some(r => r.id === record.id)) throw new Error('Character identity collision. Nothing was changed.');
      write([...records, record]); return record;
    },
    select(id) {
      const record = list().find(r => r.id === id);
      if (!record) throw new Error('That character is no longer saved in this browser.');
      return record;
    },
    remove(id) {
      const records = list(), remaining = records.filter(r => r.id !== id);
      if (remaining.length === records.length) return false;
      write(remaining); return true;
    }
  });
}
