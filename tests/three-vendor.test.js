/**
 * three.js provenance, executable integrity and deliberately narrow client boundary.
 * Hashes describe unmodified files from the official three@0.187.0 npm tarball;
 * Player pages and the admin scene viewport may render; src stays headless.
 * @module tests/three-vendor
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const root = new URL('../vendor/three/', import.meta.url);
const pinned = [
  ['LICENSE', 1081, '8b378ebe60e2fe500158cb0ac71cb5e8b7d92953c2abcc63a0eb90499653b5bc'],
  ['build/three.module.js', 658900, '104f56145899722094556490d787aae0617cc2fc3382f31df02d724ea1aee341'],
  ['build/three.core.js', 1474799, '613e370f76638fdef83926642bf256dc9615684922de1ce1f63a8583e5d78578'],
];

/**
 * Conservatively reject renderer references, including non-import page wiring.
 * Comments count too outside the sanctioned client and exact-byte renderer mirror.
 * This literal scanner follows the existing canon fence convention, not a JS
 * parser: generated/encoded or deliberately obfuscated references are not proved.
 * @param {string} source text to inspect
 * @returns {boolean} whether this text crosses the renderer fence
 */
function referencesThree(source) {
  return /\bvendor[\\/]+three\b|\bthree\.js\b|\bthree\.(?:core|module|webgpu(?:\.nodes)?|tsl)\.(?:min\.)?js\b|['"`]three(?:['"`/])|\bTHREE\b|\bnpm[:/]three(?:@|\/)/.test(source);
}

// Only client code may wire the renderer. The inert mirror is separately byte-pinned.
const rendererMirror = new Set(['LICENSE', 'NOTICE.md', 'build/three.module.js', 'build/three.core.js'].map(p => 'docs/vendor/three/' + p));
function violatesFence(path, source) {
  const client = (path.startsWith('docs/play/') || path.startsWith('docs/admin/')) && !path.split('/').some(p => p === '..' || p === '.');
  return !client && !rendererMirror.has(path) && referencesThree(source);
}

/**
 * Walk every file, not only .js: HTML, CSS, JSON, URLs and future extensions
 * cannot silently become a rendering entry point. Do not follow symlinks.
 * @param {URL} directory repository directory
 * @returns {Promise<URL[]>} all regular files below it
 */
async function filesBelow(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const url = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory);
    if (entry.isDirectory()) files.push(...await filesBelow(url));
    else {
      assert.ok(entry.isFile(), 'Unexpected non-regular entry: ' + url.pathname);
      files.push(url);
    }
  }
  return files;
}

test('three shelf: exact upstream inventory, sizes and SHA-256 are intact', async () => {
  assert.deepEqual((await readdir(root)).sort(), ['LICENSE', 'NOTICE.md', 'build']);
  assert.deepEqual((await readdir(new URL('build/', root))).sort(), ['three.core.js', 'three.module.js']);
  for (const [path, size, sha256] of pinned) {
    const bytes = await readFile(new URL(path, root));
    assert.equal(bytes.length, size, path + ' byte length');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), sha256, path + ' SHA-256');
  }
});

test('three shelf: exact package pin, upstream revision and license are present', async () => {
  const notice = await readFile(new URL('NOTICE.md', root), 'utf8');
  const core = await readFile(new URL('build/three.core.js', root), 'utf8');
  const license = await readFile(new URL('LICENSE', root), 'utf8');
  assert.match(notice, /three\.js \*\*0\.187\.0\*\*/);
  assert.match(notice, /https:\/\/registry\.npmjs\.org\/three\/-\/three-0\.187\.0\.tgz/);
  assert.match(core, /const REVISION = '187';/);
  assert.match(core, /SPDX-License-Identifier: MIT/);
  assert.match(license, /The MIT License/);
  assert.match(license, /Copyright.*three\.js authors/i);
  assert.match(license, /Permission is hereby granted/);
});

test('three shelf: real ESM imports and links in Node without DOM or renderer creation', async () => {
  assert.equal(typeof globalThis.document, 'undefined');
  // Evaluation parses both upstream modules. Never instantiate WebGLRenderer.
  const three = await import('../vendor/three/build/three.module.js');
  assert.equal(three.REVISION, '187');
  assert.equal(typeof three.WebGLRenderer, 'function');
  assert.deepEqual(new three.Vector3(1, 2, 3).toArray(), [1, 2, 3]);
});

test('three fence: negative fixtures catch static, dynamic, URL and page references', () => {
  const forbidden = [
    "import * as graphics from 'three';",
    "import 'three';",
    "export { Scene } from 'three';",
    "import('three/addons/controls/OrbitControls.js')",
    "const p = '../vendor/three/build/three.module.js';",
    "new URL('../../vendor/three/build/three.module.js', import.meta.url)",
    '<script src="three.js"></script>',
    '<script type="importmap">{"imports":{"graphics":"../vendor/three/build/three.module.js"}}</script>',
    "fetch('https://example.invalid/npm/three@0.187.0/build/three.module.js')",
    "import('npm:three@0.187.0')",
    'const scene = new THREE.Scene();',
    '// three.js must stay off this boundary',
  ];
  for (const source of forbidden) assert.equal(referencesThree(source), true, source);
});

test('three fence: ordinary headless text and the existing SQLite adapter are allowed', () => {
  for (const source of [
    "import initSqlJs from '../../vendor/sqlite/sql-wasm.mjs';",
    "const threeHosts = ['local', 'server', 'consensus'];",
    '// All three hosts share canon; there is no rendering layer.',
  ]) assert.equal(referencesThree(source), false, source);
});

test('three fence: every src, server and docs file respects the player and admin renderer fence', async () => {
  for (const folder of ['src', 'server', 'docs']) {
    const files = await filesBelow(new URL('../' + folder + '/', import.meta.url));
    assert.ok(files.length > 0, folder + ' must really be scanned');
    for (const url of files) {
      const path = url.pathname.slice(new URL('../', import.meta.url).pathname.length);
      assert.equal(violatesFence(path, await readFile(url, 'utf8')), false, path);
    }
  }
});

test('three fence: both package manifests retain zero installed dependencies', async () => {
  for (const path of ['../package.json', '../server/package.json']) {
    const pkg = JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'resolutions']) {
      assert.deepEqual(pkg[field] ?? {}, {}, path + ': ' + field);
    }
    for (const field of ['bundleDependencies', 'bundledDependencies']) {
      assert.deepEqual(pkg[field] ?? [], [], path + ': ' + field);
    }
  }
});

test('three fence: rendered client is allowed and all neighboring boundaries reject imports', () => {
  for (const source of ["import * as graphics from 'three';", "import('../vendor/three/build/three.module.js')", '<script type="importmap">{"imports":{"three":"../vendor/three/build/three.module.js"}}</script>']) {
    for (const path of ['docs/play/index.html', 'docs/play/scene.js', 'docs/play/future/view.js', 'docs/admin/index.html', 'docs/admin/scene-view.js']) assert.equal(violatesFence(path, source), false, path);
    for (const path of ['src/core/a.js', 'src/systems/a.js', 'server/a.js', 'docs/index.html', 'docs/administrator/a.js', 'docs/admin/../escape.js', 'docs/playful/a.js', 'docs/play/../escape.js', 'docs/runtime/src/a.js', 'docs/vendor/three/extra.js']) assert.equal(violatesFence(path, source), true, path);
  }
});
