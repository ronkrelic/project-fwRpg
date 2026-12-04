/**
 * Shared production canon for LocalHost, ServerHost and ConsensusHost.
 * Loading is asynchronous at module initialization; gameplay reads stay synchronous.
 * Node file IO is confined to this loader. Browsers fetch same-origin SQL assets.
 * No DOM, persistent storage, save data or external database belongs here.
 * @module storage/default-canon
 */
import { loadCanon } from './canon.js';
import { CANON_FILES } from './canon-files.js';

/** Load a repository SQL asset without relying on the process working directory. */
async function source(name) {
  const url = new URL('../../canon/' + name, import.meta.url);
  try {
    if (url.protocol === 'file:') {
      const { readFile } = await import('node:fs/promises');
      return { name, sql: await readFile(url, 'utf8') };
    }
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return { name, sql: await response.text() };
  } catch (cause) { throw new Error('Cannot read canon SQL ' + name + ': ' + cause.message, { cause }); }
}
// Immutable authored content is shared, never included in the authority census.
export const canon = await loadCanon(await Promise.all(CANON_FILES.map(source)));

