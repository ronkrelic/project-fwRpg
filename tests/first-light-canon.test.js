/** Live public canon stays data fetched by the production browser loader, never bundled text. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { CANON_FILES } from '../src/storage/canon-files.js';
import { createWorld, frameDelta } from '../docs/play/world.js';
const root = new URL('../', import.meta.url);
test('First Light: every page load pulls living public definitions with immutable static genesis fallback', async () => {
  const read = p => readFile(new URL(p, root), 'utf8');
  const loader = await read('docs/runtime/src/storage/default-canon.js');
  assert.equal(loader, await read('src/storage/default-canon.js'));
  assert.match(loader, /cache:'no-store',credentials:'omit'/);
  assert.match(loader, /new URL\('\.\.\/\.\.\/canon\/' \+ name, import.meta.url\)/);
  assert.match(loader, /export const canon=await loadDefaultCanon\(\)/);
  assert.match(loader, /canonFromRows/);
  assert.match(loader, /response.status!==404/);
  assert.match(await read('docs/runtime/src/hosts/local-host.js'), /import \{ canon as sharedCanon \} from '\.\.\/storage\/default-canon.js'/);
  assert.match(await read('docs/play/world.js'), /import \{ LocalHost \} from '\.\.\/runtime\/src\/hosts\/local-host.js'/);
  assert.equal(CANON_FILES[0], 'schema.sql');
  assert.deepEqual((await readdir(new URL('docs/runtime/canon/', root))).filter(n=>n.endsWith('.sql')).sort(), [...CANON_FILES].sort());
  for (const path of CANON_FILES) assert.equal(await read('docs/runtime/canon/' + path), await read('canon/' + path));
  assert.deepEqual((await readdir(new URL('docs/runtime/', root))).sort(), ['canon','src','vendor']);
  // New lessons may be directories; keep scanning every asset rather than skipping them.
  async function files(path) {
    const result = [];
    for (const entry of await readdir(new URL(path + '/', root), { withFileTypes: true })) {
      if (entry.isDirectory()) result.push(...await files(path + '/' + entry.name));
      else result.push(path + '/' + entry.name);
    }
    return result;
  }
  for (const path of await files('docs/play')) {
    const text = await read(path);
    let scanned = text;
    if (path === 'docs/play/app.js') scanned = scanned.replace('globalThis.localStorage.getItem(key)', '').replace('globalThis.localStorage.setItem(key, value)', '');
    if (['docs/play/night-grove/app.js','docs/play/first-steps/app.js'].includes(path)) {
      const access = 'globalThis.localStorage.getItem(key)';
      assert.equal(text.split(access).length - 1, 1);
      assert.ok(!text.includes('.setItem('));
      scanned = scanned.replace(access, '');
    }
    assert.doesNotMatch(scanned, /serviceWorker|caches\.open|localStorage|sessionStorage|indexedDB|INSERT INTO|CREATE TABLE|server\/data/);
  }
});

test('First Light: fractional animation samples become bounded whole LocalHost ticks', () => {
  const world = createWorld(); let previous;
  for (const now of [0.1, 16.7667, 33.4334, 50.1, 9000.5, 8999.9]) {
    const delta = frameDelta(now, previous);
    assert.ok(Number.isSafeInteger(delta)); assert.ok(delta >= 0 && delta <= 100);
    assert.doesNotThrow(() => world.host.tick(delta)); previous = now;
  }
  assert.equal(frameDelta(100, undefined), 0);
  assert.equal(frameDelta(16.7667, 0.1), 16);
  assert.equal(frameDelta(9000.5, 50.1), 100);
  assert.equal(frameDelta(1, 2), 0);
});
