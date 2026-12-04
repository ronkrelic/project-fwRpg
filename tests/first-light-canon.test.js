/** Live public canon stays data fetched by the production browser loader, never bundled text. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { CANON_FILES } from '../src/storage/canon-files.js';
const root = new URL('../', import.meta.url);
test('First Light: every page load pulls live public SQL through the unchanged production loader', async () => {
  const read = p => readFile(new URL(p, root), 'utf8');
  const loader = await read('docs/runtime/src/storage/default-canon.js');
  assert.equal(loader, await read('src/storage/default-canon.js'));
  assert.match(loader, /const response = await fetch\(url\)/);
  assert.match(loader, /new URL\('\.\.\/\.\.\/canon\/' \+ name, import.meta.url\)/);
  assert.match(loader, /export const canon = await loadCanon\(await Promise.all\(CANON_FILES.map\(source\)\)\)/);
  assert.match(await read('docs/runtime/src/hosts/local-host.js'), /import \{ canon as sharedCanon \} from '\.\.\/storage\/default-canon.js'/);
  assert.match(await read('docs/play/world.js'), /import \{ LocalHost \} from '\.\.\/runtime\/src\/hosts\/local-host.js'/);
  assert.equal(CANON_FILES[0], 'schema.sql');
  assert.deepEqual((await readdir(new URL('docs/runtime/canon/', root))).sort(), [...CANON_FILES].sort());
  for (const path of CANON_FILES) assert.equal(await read('docs/runtime/canon/' + path), await read('canon/' + path));
  assert.deepEqual((await readdir(new URL('docs/runtime/', root))).sort(), ['canon','src','vendor']);
  for (const name of await readdir(new URL('docs/play/', root))) {
    const text = await read('docs/play/' + name);
    assert.doesNotMatch(text, /serviceWorker|caches\.open|localStorage|sessionStorage|indexedDB|INSERT INTO|CREATE TABLE|server\/data/);
  }
});
