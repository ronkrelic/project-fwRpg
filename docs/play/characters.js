/**
 * Browser-only solo birth records: plain data, not a game-progress authority.
 * Inject a Storage-compatible getItem/setItem pair; headless tests need no DOM.
 * Every operation rereads storage. Canon is the production load's read-only face,
 * never copied into a save. A reduced cap preserves old names but refuses births.
 * @module play/characters
 */
import { birthOptions, birthComposition, birthStats } from './birth.js';
import { historicalAppearance, appearanceOptions, offeredAppearance, randomizeLook } from './appearance.js';
import { formsFor, defaultForm, offeredForm } from './creator-flow.js';
import { composeFigure } from './figure.js';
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
  const keys = value && Object.keys(value).filter(k=>k!=='form').sort().join(',');
  if(value && 'form' in value && typeof value.form!=='string')throw new Error('Invalid character form.');
  const legacy = keys === 'createdAt,id,name';
  const hasAppearance = keys === 'appearance,birthStats,class,createdAt,id,name,race';
  const current = hasAppearance || keys === 'birthStats,class,createdAt,id,name,race';
  if ((!legacy && !current) || typeof value.id !== 'string' || !value.id
    || typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt))
    || characterName(value.name) !== value.name) throw new Error('Invalid browser character record. Nothing was overwritten.');
  const record = { id: value.id, name: value.name, createdAt: value.createdAt };
  if (current) {
    // Historical IDs/stats remain valid even after a maker removes canon choices.
    if (typeof value.race !== 'string' || !value.race || typeof value.class !== 'string' || !value.class
      || !value.birthStats || typeof value.birthStats !== 'object' || Array.isArray(value.birthStats)
      || !Object.keys(value.birthStats).length || !Object.values(value.birthStats).every(Number.isSafeInteger)) {
      throw new Error('Invalid browser character record. Nothing was overwritten.');
    }
    Object.assign(record, { race: value.race, class: value.class, birthStats: Object.freeze({ ...value.birthStats }) });
  }
  if (current && 'form' in value) record.form=value.form;
  if (hasAppearance) record.appearance = historicalAppearance(value.appearance);
  return Object.freeze(record);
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
      if (!data || Object.keys(data).sort().join(',') !== 'characters,version' || ![1, 2, 3, 4].includes(data.version) || !Array.isArray(data.characters)) throw new Error();
      const records = data.characters.map(characterRecord);
      if (data.version === 1 && records.some(record => 'birthStats' in record)) throw new Error();
      if (data.version < 3 && records.some(record => 'appearance' in record)) throw new Error();
      if (new Set(records.map(r => r.id)).size !== records.length || new Set(records.map(r => r.name.toLowerCase())).size !== records.length) throw new Error();
      if (data.version < 4 && records.some(record => record.appearance && 'skin' in record.appearance.colors)) throw new Error();
      return records.map(record=>{
        if(!record.race || 'form' in record || !canon.has('birth-race',record.race))return record;
        const form=canon.has('birth-race',record.race)?defaultForm(formsFor(canon,record.race)):'';
        return Object.freeze({...record,form});
      });
    } catch { throw new Error('Browser character data is invalid. Nothing was overwritten.'); }
  }
  function write(characters) {
    try { storage.setItem(CHARACTER_KEY, JSON.stringify({ version: 4, characters })); }
    catch { throw new Error('Browser character storage could not be written. No character was changed.'); }
  }
  /** Reuse the creation law for a read-only choices-screen preflight. */
  function checkName(value){
      const name = characterName(value), records = list();
      if (records.some(r => r.name.toLowerCase() === name.toLowerCase())) throw new Error('A character named “' + name + '” already exists in this browser.');
      const cap = characterCap(canon);
      if (records.length >= cap) throw new Error('This browser has reached its canon limit of ' + cap + ' characters. Remove a character before creating another.');

      return name;
  }
  return Object.freeze({
    checkName,
    limit: () => characterCap(canon), list,
    options: () => {const o=birthOptions(canon);return {...o,races:o.races.map(r=>({...r,forms:formsFor(canon,r.id)}))};},
    forms: race => formsFor(canon,race),
    birth: (race, job) => birthComposition(canon, race, job),
    looks: race => appearanceOptions(canon,race),
    figure: draft => composeFigure(draft, canon),
    randomize: (draft, random) => randomizeLook(draft, canon, random),
    create(value, race, job, appearance, form) {
      const name = checkName(value), records = list();      const stats = birthStats(canon, race, job);
      const look = offeredAppearance(canon, appearance ?? appearanceOptions(canon,race).initial,race);
      const record = characterRecord({ id: id(), name, createdAt: now(), race, class: job, birthStats: stats, appearance: look, form:offeredForm(formsFor(canon,race),form) });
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
