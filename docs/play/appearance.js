/**
 * Plain portable appearance data. Canon owns offerings and initial suggestions;
 * code owns only the supported primitive recipes and the four clothing channels.
 * No DOM, renderer, random global state, framework authority or gameplay effect.
 * @module play/appearance
 */
export const COLOR_PARTS = Object.freeze(['hair', 'shirt', 'pants', 'boots']);
/** Normalize exactly six hexadecimal digits. Never repair an invalid color. */
export function hexColor(value) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error('Use a six-digit hex color, such as #717171.');
  return value.toLowerCase();
}
/** Historical appearances validate without needing today's canon choices. */
export function appearanceRecord(value) {
  if (!value || Object.keys(value).sort().join(',') !== 'colors,hair' || typeof value.hair !== 'string' || !value.hair
    || !value.colors || Object.keys(value.colors).sort().join(',') !== [...COLOR_PARTS].sort().join(',')) throw new Error('Invalid appearance record. Nothing was overwritten.');
  const colors = Object.freeze(Object.fromEntries(COLOR_PARTS.map(part => [part, hexColor(value.colors[part])])));
  return Object.freeze({ hair: value.hair, colors });
}
/** Required authored data, no JavaScript fallbacks. Shape is an explicit recipe. */
export function appearanceOptions(canon) {
  try {
    const hair = canon.ids('creator-hair').map(id => ({ ...canon.get('creator-hair', id), id }));
    if (!hair.length || hair.some(row => typeof row.label !== 'string' || !row.label.trim() || !['short','long','topknot','bald'].includes(row.shape))) throw Error();
    const colors = canon.get('creator-palette','default').colors;
    if (!Array.isArray(colors) || !colors.length) throw Error();
    const swatches = colors.map(hexColor);
    if (new Set(swatches).size !== swatches.length) throw Error();
    const initial = appearanceRecord(canon.get('creator-look','default'));
    if (!hair.some(row => row.id === initial.hair)) throw Error();
    return { hair, swatches, initial };
  } catch { throw new Error('Canon appearance data is missing or invalid. Creation is unavailable.'); }
}
/** Select offered style IDs but preserve custom colors, all as detached JSON. */
export function offeredAppearance(canon, value) {
  const record = appearanceRecord(value), options = appearanceOptions(canon);
  if (!options.hair.some(row => row.id === record.hair)) throw new Error('Choose a hair style from the current canon.');
  return record;
}
/** A suggestion machine: injected RNG changes appearance ONLY, never the draft. */
export function randomizeLook(draft, canon, random = Math.random) {
  const options = appearanceOptions(canon);
  const pick = rows => { const n = random(); if (!(n >= 0 && n < 1)) throw new Error('Random sample must be in [0,1).'); return rows[Math.floor(n * rows.length)]; };
  return { ...draft, appearance: appearanceRecord({ hair: pick(options.hair).id,
    colors: Object.fromEntries(COLOR_PARTS.map(part => [part, pick(options.swatches)])) }) };
}
