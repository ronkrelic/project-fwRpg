/**
 * Welcome-mat proofs execute the documented entry point in a fresh Node process.
 * No mocks stand in for LocalHost, canon loading or the population authority.
 * Documentation commands stay tied to the existing workflow, not a second CI.
 * @module tests/quickstart
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const expected = [
  'Before tick: 0 entities',
  'Spawned: entity:1 (traveler)',
  'Applied wishes: 1; time: 1000 ms',
  'Snapshot: {"version":1,"authorities":{"entities":{"identity":{"prefix":"entity","nextSerial":2},"records":[{"identity":"entity:1","kind":"traveler"}]}}}',
  ''
].join('\n');

/** Read the literal shell blocks so the test executes the guide's run path. */
function commands(guide) {
  return [...guide.matchAll(/```sh\n([\s\S]*?)```/g)]
    .map(match => match[1].trim().split('\n'));
}

test('quickstart: documented Node command executes a real LocalHost world', async t => {
  const guide = await readFile(new URL('QUICKSTART.md', root), 'utf8');
  const command = commands(guide)[2][0];
  assert.equal(command, 'node tools/first-world.js');
  // Use the CI runner's Node, no shell, installs, network service or mock host.
  const result = spawnSync(process.execPath, command.split(' ').slice(1), {
    cwd: fileURLToPath(root), encoding: 'utf8', timeout: 10000
  });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  assert.equal(result.stdout, expected);
  // Emit actual child stdout into raw TAP, not merely an assertion about a badge.
  t.diagnostic(result.stdout.trimEnd());
});

test('quickstart: suite commands and expected output match the guide', async () => {
  const guide = await readFile(new URL('QUICKSTART.md', root), 'utf8');
  const workflow = await readFile(new URL('.github/workflows/test.yml', root), 'utf8');
  const blocks = commands(guide);
  assert.deepEqual(blocks, [
    ['git clone https://github.com/ronkrelic/the-rpg-foundation.git', 'cd the-rpg-foundation'],
    ['node --test --test-reporter=tap tests/*.test.js', 'npm --prefix server test'],
    ['node tools/first-world.js']
  ]);
  // The workflow remains untouched; guide drift fails instead of inventing proof.
  for (const command of blocks[1]) assert.ok(workflow.includes('run: ' + command));
  assert.equal(guide.match(/```text\n([\s\S]*?)```/)[1], expected);
  for (const path of ['tools/first-world.js', 'README.md', 'tests/hosts.test.js', 'LICENSE']) {
    assert.ok(guide.includes('](' + path + ')'), path);
    assert.ok((await readFile(new URL(path, root), 'utf8')).length > 0, path);
  }
});