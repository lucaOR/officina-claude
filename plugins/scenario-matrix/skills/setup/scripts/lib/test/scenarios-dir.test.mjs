import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../../../../../runtime/core/test/support/tmp.mjs';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', '..');
const SETUP = join(PLUGIN, 'skills', 'setup', 'scripts', 'setup.mjs');
const FIXTURE = join(PLUGIN, 'test', 'fixtures', 'repos', 'laravel-mysql');
const DIR = 'contract/conformance';

function freshRepo() {
  const repo = tempDir('scn-dir-');
  cpSync(FIXTURE, repo, { recursive: true });
  return repo;
}
// Each call is its own process, as the skills run it: the chosen dir is per-process state.
const setup = (...args) => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [SETUP, ...args], { encoding: 'utf8', env });
};

test('apply --dir installs the harness there, writes the pointer and keeps .claude/scenarios empty', () => {
  const repo = freshRepo();
  const r = setup('apply', repo, '--adapters', 'http', '--no-stack', '--dir', DIR);
  assert.equal(r.status, 0, r.stderr);
  assert.ok(existsSync(join(repo, DIR, '_lib', 'index.mjs')));
  assert.ok(existsSync(join(repo, DIR, 'README.md')));
  assert.ok(!existsSync(join(repo, '.claude', 'scenarios')));
  assert.deepEqual(JSON.parse(readFileSync(join(repo, '.claude', 'scenario-matrix.json'), 'utf8')), { scenariosDir: DIR });
  assert.match(readFileSync(join(repo, DIR, 'README.md'), 'utf8'), /contract\/conformance\/_lib/);
  assert.doesNotMatch(readFileSync(join(repo, DIR, 'README.md'), 'utf8'), /\.claude\/scenarios/);
});

test('after apply, where, detect and verify follow the pointer without --dir', () => {
  const repo = freshRepo();
  assert.equal(setup('apply', repo, '--adapters', 'http', '--no-stack', '--dir', DIR).status, 0);
  assert.equal(setup('where', repo).stdout.trim(), DIR);
  assert.equal(JSON.parse(setup('detect', repo, '--json').stdout).mode, 'upgrade');
  symlinkSync(join(PLUGIN, 'node_modules'), join(repo, DIR, '_lib', 'node_modules'), 'junction'); // offline stand-in for npm install
  const v = setup('verify', repo);
  assert.equal(v.status, 0, v.stdout + v.stderr);
});

test('a default project gets no pointer and where prints .claude/scenarios', () => {
  const repo = freshRepo();
  assert.equal(setup('apply', repo, '--adapters', 'http', '--no-stack').status, 0);
  assert.ok(!existsSync(join(repo, '.claude', 'scenario-matrix.json')));
  assert.equal(setup('where', repo).stdout.trim(), '.claude/scenarios');
});

test('a --dir that disagrees with the pointer, or leaves the repo, is refused with exit 64', () => {
  const repo = freshRepo();
  assert.equal(setup('apply', repo, '--adapters', 'http', '--no-stack', '--dir', DIR).status, 0);
  assert.equal(setup('where', repo, '--dir', 'elsewhere').status, 64);
  const other = freshRepo();
  assert.equal(setup('where', other, '--dir', '../outside').status, 64);
  assert.equal(setup('where', other, '--dir').status, 64);
});

test('the installed lib finds the repo root from the pointer, with no .git above it', () => {
  const repo = freshRepo();
  assert.equal(setup('apply', repo, '--adapters', 'http', '--no-stack', '--dir', DIR).status, 0);
  const lib = join(repo, DIR, '_lib');
  const probe = "const p = await import('./paths.mjs'); const c = await import('./config.mjs'); console.log(JSON.stringify({ repo: p.REPO, rel: p.SCENARIOS_REL, warm: c.DEFAULTS.lifecycle.warmMarker }));";
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', probe], { cwd: lib, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const got = JSON.parse(r.stdout);
  assert.equal(got.repo, repo);
  assert.equal(got.rel, DIR);
  assert.equal(got.warm, `${DIR}/_infra/.scn-warm`);
});

test('without a pointer, a harness under a .git dir still finds its root', () => {
  const repo = freshRepo();
  assert.equal(setup('apply', repo, '--adapters', 'http', '--no-stack', '--dir', DIR).status, 0);
  writeFileSync(join(repo, '.claude', 'scenario-matrix.json'), '{}\n');
  mkdirSync(join(repo, '.git'));
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', "console.log((await import('./paths.mjs')).REPO)"], { cwd: join(repo, DIR, '_lib'), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), repo);
});

test('upgrade works on a harness in a custom dir, found through the pointer', () => {
  const repo = freshRepo();
  assert.equal(setup('apply', repo, '--adapters', 'http', '--no-stack', '--dir', DIR).status, 0);
  symlinkSync(join(PLUGIN, 'node_modules'), join(repo, DIR, '_lib', 'node_modules'), 'junction');
  const r = setup('upgrade', repo);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /replaced \d+ files/);
  assert.ok(!existsSync(join(repo, '.claude', 'scenarios')));
});
