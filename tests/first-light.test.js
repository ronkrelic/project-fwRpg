/** Executable client contracts; actual authorities, not invented doubles. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createWorld, travelerPose } from '../docs/play/world.js';
import { pages } from '../docs/play/menu.js';
import { createAudio } from '../docs/play/audio.js';
import { CHARACTER_COPY } from '../docs/play/character-ui.js';
const root = new URL('../', import.meta.url);
const read = p => readFile(new URL(p, root), 'utf8');
async function walk(path) {
  const files = [];
  for (const entry of await readdir(new URL(path + '/', root), { withFileTypes: true })) {
    assert.ok(entry.isFile() || entry.isDirectory(), 'regular assets only');
    if (entry.isDirectory()) files.push(...await walk(path + '/' + entry.name));
    else files.push(path + '/' + entry.name);
  }
  return files.sort();
}
test('First Light: Pages mirrors pin every source byte and exact inventory', async () => {
  for (const [source, mirror] of [['vendor/three','docs/vendor/three'],['src','docs/runtime/src'],['canon','docs/runtime/canon'],['vendor/sqlite','docs/runtime/vendor/sqlite']]) {
    const originals = await walk(source), copies = await walk(mirror);
    assert.deepEqual(copies.map(p => p.slice(mirror.length)), originals.map(p => p.slice(source.length)));
    for (const path of originals) assert.deepEqual(await readFile(new URL(mirror + path.slice(source.length), root)), await readFile(new URL(path, root)), path);
  }
});
test('First Light: start files exist and local import map resolves real vendored files', async () => {
  assert.deepEqual(await walk('docs/play'), ['appearance.js','creator-flow.js','creator-ui.js','figure.js','figure-view.js','app.js','audio.js','birth.js','character-ui.js','characters.js','index.html','menu.js','scene.js','style.css','world.js','night-grove/app.js','night-grove/data.js','night-grove/index.html','night-grove/logic.js','night-grove/style.css','night-grove/view.js','night-grove/world.js','first-steps/app.js','first-steps/index.html','first-steps/view.js'].map(p=>'docs/play/'+p).sort());
  const html = await read('docs/play/index.html');
  const map = JSON.parse(html.match(/<script type="importmap">([^<]+)<\/script>/)[1]);
  assert.deepEqual(map, { imports: { three: '../vendor/three/build/three.module.js' } });
  for (const target of Object.values(map.imports)) assert.ok((await readFile(new URL(target, new URL('docs/play/', root)))).length > 0);
  assert.match(await read('docs/vendor/three/build/three.module.js'), /from '\.\/three.core.js'/);
  assert.match(html, /Designed and Made by Relic &amp; Ember Studios/);
  assert.match(html, /<p class="tagline">We wake worlds\.<\/p>/);
  assert.match(html, /<h1 aria-label="THE RPG FOUNDATION">/);
});
test('First Light: client references no external assets, services, dependencies or unauthorized storage', async () => {
  for (const path of await walk('docs/play')) {
    const text = await read(path);
    assert.doesNotMatch(text, /https?:|wss?:|(?:src|href)=["']\/\//i, path);
    assert.doesNotMatch(text, /@import|url\(\s*["']?(?:https?:|\/\/)/i, path);
    const permitted = ['globalThis.localStorage.getItem(key)', 'globalThis.localStorage.setItem(key, value)'];
    let scanned = text;
    if (path === 'docs/play/app.js') for (const access of permitted) { assert.equal(text.split(access).length - 1, 1); scanned = scanned.replace(access, 'browserCharacterStorage'); }
    // The independent rendering lesson gets exactly one READ capability, never a writer.
    if (['docs/play/night-grove/app.js','docs/play/first-steps/app.js'].includes(path)) {
      const access = permitted[0];
      assert.equal(text.split(access).length - 1, 1);
      assert.ok(!text.includes('.setItem('));
      scanned = scanned.replace(access, 'readOnlyCharacterStorage');
    }
    assert.doesNotMatch(scanned, /localStorage|sessionStorage|indexedDB|new WebSocket|fetch\s*\(/, path);
    for (const match of text.matchAll(/(?:from\s*|import\s*\(\s*)['"]([^'"]+)['"]/g)) {
      if (match[1] === 'three') continue;
      assert.ok(match[1].startsWith('.'), path + ': local import ' + match[1]);
      await readFile(new URL(match[1], new URL(path, root)));
    }
  }
});
test('First Light: real host queues spawn, commits event, and view pose follows actual authority', () => {
  const world = createWorld();
  const seen = [];
  const off = world.host.subscribe('entity.spawned', r => seen.push(r));
  assert.equal(world.entities.count(), 0);
  assert.equal(world.host.submit({ operation: 'spawn', kind: 'traveler' }).accepted, true);
  assert.equal(world.entities.count(), 0);
  assert.equal(world.host.tick(1000), 1);
  assert.equal(world.clock.now(), 1000); assert.equal(seen.length, 1);
  assert.deepEqual(world.entities.lookup(seen[0].identity), seen[0]);
  const pose = travelerPose(world, seen[0].identity); assert.ok(pose);
  world.host.tick(1000); assert.notDeepEqual(travelerPose(world, seen[0].identity), pose);
  assert.deepEqual(travelerPose(world, seen[0].identity, true), travelerPose(world, seen[0].identity, true));
  world.entities.retire(seen[0].identity);
  assert.equal(travelerPose(world, seen[0].identity), null);
  off();
});
test('First Light: wish policy refuses other births and fresh worlds have no inherited save', () => {
  const first = createWorld();
  assert.equal(first.host.submit({ operation: 'move', kind: 'traveler' }).accepted, false);
  assert.equal(first.host.submit({ operation: 'spawn', kind: 'monster' }).accepted, false);
  first.host.tick(0); assert.equal(first.entities.count(), 0);
  first.host.submit({ operation: 'spawn', kind: 'traveler' }); first.host.tick(0);
  assert.ok(first.host.snapshot());
  const second = createWorld(); assert.notEqual(first.host, second.host);
  assert.equal(second.entities.count(), 0); assert.equal(second.clock.now(), 0);
  assert.equal(first.entities.count(), 1);
});
test('First Light: menu tree exposes honest solo, multiplayer, settings and browser exit doors', () => {
  assert.deepEqual(pages.main.actions.map(a=>a[1]), ['Solo','Multiplayer','Settings','Exit']);
  assert.deepEqual(pages.solo.actions.map(a=>a[1]), ['Create Character','Select Character','Back']);
  assert.deepEqual(pages.multiplayer.actions.map(a=>a[1]), ['Co-op','Online','Back']);
  assert.match(pages.coop.copy, /no connection/); assert.match(pages.online.copy, /does not connect/);
  assert.deepEqual(pages.solo.actions, [['new-game','Create Character'],['continue','Select Character'],['main','Back']]);
  assert.equal(pages.continue.title, 'Select a traveler');
  assert.equal(pages.continue.copy, CHARACTER_COPY.select);
  assert.equal(pages.create.copy, CHARACTER_COPY.create);
  assert.match(pages.continue.copy, /browser only.*no gameplay or progress is saved/); assert.match(pages.exit.copy, /Close it/);
  assert.equal(pages.exit.link[0], '../');
  for (const model of Object.values(pages)) for (const [action] of model.actions) assert.ok(pages[action] || ['new-game','audio','motion'].includes(action), action);
});
test('First Light: renderer subscribes before queued birth and reads the authority on every frame', async () => {
  const app = await read('docs/play/app.js'), scene = await read('docs/play/scene.js');
  assert.ok(app.indexOf('view.bind(world)') < app.indexOf("world.host.submit({ operation: 'spawn'"));
  assert.match(scene, /host.subscribe\('entity.spawned'/); assert.match(scene, /entities.lookup\(record.identity\)/);
  assert.match(scene, /travelerPose\(world, identity, reducedMotion\(\)\)/);
  assert.match(scene, /host.subscribe\('entity.retired'/); assert.match(app, /world.host.tick\(/);
  assert.match(app, /document.hidden/); assert.match(app, /frameDelta\(now, previous\)/);
});
test('First Light: audio construction is silent and unsupported audio fails honestly', async () => {
  const audio = createAudio(); assert.equal(audio.enabled, true);
  assert.equal(await audio.interact(), false);
  assert.equal(await audio.toggle(), false); assert.equal(await audio.interact(), false);
  assert.equal(await audio.toggle(), true); await audio.dispose();
});
