/**
 * Executable SQL-canon proofs. Fixture definitions here are test-local SQL only;
 * no invented game content is inserted into the shipped public canon.
 * @module tests/canon
 */
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import initSqlJs from '../vendor/sqlite/sql-wasm.mjs';
import wasmBase64 from '../vendor/sqlite/wasm-base64.mjs';
import { loadCanon, assertCanon, canonRegistry } from '../src/storage/canon.js';

import { CANON_FILES } from '../src/storage/canon-files.js';
import { DEFAULT_RANKS } from '../src/systems/factions.js';
import { DEFAULT_POINTS_BY_LEVEL } from '../src/systems/talents.js';

const schema = { name: 'schema.sql', sql: await readFile(new URL('../canon/schema.sql', import.meta.url), 'utf8') };
// Seed-content assertions deliberately load fresh immutable genesis, never a living DB.
const canon=await loadCanon(await Promise.all(CANON_FILES.map(async name=>({name,sql:await readFile(new URL('../canon/'+name,import.meta.url),'utf8')}))));
after(()=>canon.close());
/** SQL fixture quoting is isolated from the public read-only API. */
const literal = value => "'" + value.replaceAll("'", "''") + "'";
const insert = (kind, id, data) => 'INSERT INTO canon_definition VALUES (' +
  [kind, id, JSON.stringify(data)].map(literal).join(',') + ');';
/** Always release isolated databases, including assertion failures. */
async function fixture(t, sql = insert('fixture', 'one', { key: 'one', nested: [null, false, 4.5, { text: "O'Brien" }] })) {
  const value = await loadCanon([schema, { name: 'fixture.sql', sql }]);
  t.after(() => value.close());
  return value;
}

test('canon engine: vendored WASM bytes match pinned upstream SHA-256', () => {
  const bytes = Buffer.from(wasmBase64, 'base64');
  assert.equal(bytes.length, 659806);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '0734155c83e493983d1f2ff5b09a4fab6e35a32e9449c7e4e545756439f62d73');
});

test('canon engine: real vendored SQLite initializes and executes in Node', async t => {
  const SQL = await initSqlJs({ wasmBinary: Buffer.from(wasmBase64, 'base64') });
  const db = new SQL.Database(); t.after(() => db.close());
  assert.deepEqual(db.exec('SELECT 6 * 7 AS answer')[0].values, [[42]]);
  assert.match(db.exec('SELECT sqlite_version()')[0].values[0][0], /^3\./);
});

test('canon engine: query_only rejects database writes', async t => {
  const SQL = await initSqlJs({ wasmBinary: Buffer.from(wasmBase64, 'base64') });
  const db = new SQL.Database(); t.after(() => db.close());
  db.run('CREATE TABLE proof(value); INSERT INTO proof VALUES (1); PRAGMA query_only=ON');
  assert.throws(() => db.run('DELETE FROM proof'), /readonly/);
  assert.deepEqual(db.exec('SELECT * FROM proof')[0].values, [[1]]);
});

test('canon: all repository SQL files load schema-first without invented content', async () => {
  assert.equal(CANON_FILES[0], 'schema.sql');
  const sources = await Promise.all(CANON_FILES.map(async name => ({ name, sql: await readFile(new URL('../canon/' + name, import.meta.url), 'utf8') })));
  const loaded = await loadCanon(sources);
  try {
    assert.deepEqual(loaded.kinds(), ['birth-class', 'birth-race', 'birth-stat', 'character-slots', 'creator-hair', 'creator-look', 'creator-palette', 'creator-skin', 'faction-bounds', 'faction-initial', 'faction-ranks', 'talent-points']);
    const birthIds = { 'creator-skin':['dwarf','elf','human','orc'], 'creator-hair':['bald','long','short','topknot'], 'birth-class': ['hunter','mage','rogue','warrior'], 'birth-race': ['dwarf','elf','human','orc'], 'birth-stat': ['agility','endurance','intelligence','strength','vitality','wisdom'] };
    for (const kind of loaded.kinds()) assert.deepEqual(loaded.ids(kind), birthIds[kind] ?? ['default']);
    for (const kind of ['item', 'mount', 'pet', 'npc', 'skill', 'ability', 'talent']) assert.deepEqual(loaded.ids(kind), []);
  } finally { loaded.close(); }
});

test('canon migration: faction thresholds, sentinel, initial standing and bounds are exact', () => {
  assert.deepEqual(canon.get('faction-ranks', 'default'), { default: [
    { min: null, label: 'hostile' }, { min: -50, label: 'wary' },
    { min: 0, label: 'neutral' }, { min: 50, label: 'friendly' }, { min: 100, label: 'honored' }
  ] });
  assert.deepEqual(DEFAULT_RANKS, canon.get('faction-ranks', 'default'));
  assert.deepEqual(canon.get('faction-initial', 'default'), { default: 0 });
  assert.deepEqual(canon.get('faction-bounds', 'default'), { default: {} });
});

test('canon migration: talent entitlement preserves level-one default exactly', () => {
  assert.deepEqual(canon.get('talent-points', 'default'), { default: 1 });
  assert.deepEqual(DEFAULT_POINTS_BY_LEVEL, { default: 1 });
  assert.ok(Object.isFrozen(DEFAULT_POINTS_BY_LEVEL));
});

test('canon: get by kind and id preserves nested finite JSON without loss', async t => {
  const loaded = await fixture(t);
  assert.deepEqual(loaded.get('fixture', 'one'), { key: 'one', nested: [null, false, 4.5, { text: "O'Brien" }] });
});

test('canon: kinds namespace identical ids without collisions', async t => {
  const loaded = await fixture(t, insert('a', 'same', { value: 1 }) + insert('b', 'same', { value: 2 }));
  assert.equal(loaded.get('a', 'same').value, 1);
  assert.equal(loaded.get('b', 'same').value, 2);
});

test('canon: returned definitions are deeply frozen and detached on every read', async t => {
  const loaded = await fixture(t); const first = loaded.get('fixture', 'one');
  assert.ok(Object.isFrozen(first.nested[3]));
  assert.throws(() => { first.nested[3].text = 'changed'; }, TypeError);
  assert.notEqual(first, loaded.get('fixture', 'one'));
  assert.equal(loaded.get('fixture', 'one').nested[3].text, "O'Brien");
});

test('canon: missing content reports kind and id clearly without fallback truth', async t => {
  const loaded = await fixture(t);
  assert.equal(loaded.has('fixture', 'missing'), false);
  assert.throws(() => loaded.get('fixture', 'missing'), /Missing canon content: fixture\/missing/);
  assert.throws(() => loaded.get('absent', 'one'), /Missing canon content: absent\/one/);
});

test('canon: malformed SQL is refused with its source filename', async () => {
  await assert.rejects(loadCanon([schema, { name: 'broken-domain.sql', sql: 'THIS IS NOT SQL;' }]), /Cannot load canon: Canon SQL failed in broken-domain.sql:/);
});

test('canon: missing schema is refused before exposing a facade', async () => {
  await assert.rejects(loadCanon([{ name: 'no-schema.sql', sql: '-- no table' }]), /Cannot load canon:.*canon_definition/);
});

test('canon: duplicate kind and id is refused instead of overwritten', async () => {
  const row = insert('fixture', 'same', {});
  await assert.rejects(loadCanon([schema, { name: 'duplicate.sql', sql: row + row }]), /duplicate.sql:.*UNIQUE/);
});

test('canon: malformed JSON and non-object JSON are refused by schema', async () => {
  for (const data of ['{broken', 'null', '[]', '42']) {
    await assert.rejects(loadCanon([schema, { name: 'bad-data.sql', sql: "INSERT INTO canon_definition VALUES ('fixture','bad'," + literal(data) + ')' }]), /Cannot load canon/);
  }
});

test('canon: nonfinite JSON numbers cannot cross the finite-data boundary', async () => {
  await assert.rejects(loadCanon([schema, { name: 'overflow.sql', sql: "INSERT INTO canon_definition VALUES ('fixture','bad','{\"value\":1e999}')" }]), /Cannot load canon:.*finite JSON/);
});

test('canon: bound identifiers cannot inject SQL or change content', async t => {
  const id = "one' OR 1=1; --";
  const loaded = await fixture(t, insert('fixture', id, { key: id }));
  assert.deepEqual(loaded.get('fixture', id), { key: id });
  assert.equal(loaded.has('fixture', 'one'), false);
  assert.deepEqual(loaded.ids('fixture'), [id]);
});

test('canon: deterministic lists and unknown kinds return frozen arrays', async t => {
  const loaded = await fixture(t, insert('z', 'b', {}) + insert('a', 'c', {}) + insert('z', 'a', {}));
  assert.deepEqual(loaded.kinds(), ['a', 'birth-class', 'birth-race', 'birth-stat', 'character-slots', 'creator-hair', 'creator-look', 'creator-palette', 'creator-skin', 'z']);
  assert.deepEqual(loaded.ids('z'), ['a', 'b']);
  assert.deepEqual(loaded.ids('absent'), []);
  assert.ok(Object.isFrozen(loaded.ids('z')));
});

test('canon: invalid contracts, sources and lookup keys fail clearly', async t => {
  assert.throws(() => assertCanon({}), /Canon requires/);
  for (const sources of [null, [], [{}], [{ name: 'missing-sql' }]]) await assert.rejects(loadCanon(sources), TypeError);
  const loaded = await fixture(t);
  for (const key of ['', null, 42]) {
    assert.throws(() => loaded.get(key, 'one'), TypeError);
    assert.throws(() => loaded.has('fixture', key), TypeError);
    assert.throws(() => loaded.ids(key), TypeError);
  }
});

test('canon: facade and registry view expose reads, never raw SQL or registration', async t => {
  const loaded = await fixture(t); const view = canonRegistry(loaded, 'fixture');
  assert.equal(assertCanon(loaded), loaded);
  assert.ok(Object.isFrozen(loaded)); assert.ok(Object.isFrozen(view));
  for (const name of ['run', 'exec', 'prepare', 'db', 'register']) assert.equal(loaded[name], undefined);
  assert.deepEqual(view.get('one'), loaded.get('fixture', 'one'));
  assert.equal(view.has('missing'), false); assert.equal(view.register, undefined);
});

test('canon: independent loads and explicit close do not mutate the shared canon', async t => {
  const loaded = await fixture(t); loaded.close(); loaded.close();
  assert.throws(() => loaded.get('fixture', 'one'), /Canon is closed/);
  assert.deepEqual(canon.get('talent-points', 'default'), { default: 1 });
});

/** The dependency exception must not spread into systems or transport code. */
test('canon fence: only the storage adapter imports vendor and the package has no dependencies', async () => {
  const engineImporters = [];
  async function visit(directory, prefix = '') {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = prefix + entry.name;
      if (entry.isDirectory()) await visit(new URL(entry.name + '/', directory), path + '/');
      else if (entry.name.endsWith('.js')) {
        const source = await readFile(new URL(entry.name, directory), 'utf8');
        if (/from\s+['"][^'"]*vendor\//.test(source)) engineImporters.push(path);
      }
    }
  }
  await visit(new URL('../src/', import.meta.url));
  assert.deepEqual(engineImporters, ['storage/canon.js']);
  const loader = await readFile(new URL('../src/storage/default-canon.js', import.meta.url), 'utf8');
  assert.match(loader, /new URL\('\.\.\/\.\.\/canon\/' \+ name, import.meta.url\)/);
  assert.doesNotMatch(loader, /https?:\/\//);
  assert.doesNotMatch(loader, /\b(?:window|document)\s*\./);
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  assert.deepEqual(pkg.dependencies ?? {}, {});
  assert.deepEqual(pkg.devDependencies ?? {}, {});
  // Only these two owner-approved subtrees may bypass the dependency law.
  assert.deepEqual((await readdir(new URL('../vendor/', import.meta.url))).sort(), ['sqlite', 'three']);
});
