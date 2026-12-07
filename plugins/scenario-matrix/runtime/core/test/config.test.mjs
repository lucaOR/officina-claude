import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULTS, loadConfig, adapterConfig, repoPath, fill, __setConfigForTest, config } from '../config.mjs';
import { REPO } from '../paths.mjs';
import { Blocked } from '../errors.mjs';
import { tempDir } from './support/tmp.mjs';

const tmp = () => tempDir('scn-config-');

test('defaults apply when scenarios.config.json is absent', () => {
  const cfg = loadConfig(join(tmp(), 'scenarios.config.json'));
  assert.deepEqual(cfg, JSON.parse(JSON.stringify(DEFAULTS)));
  assert.equal(cfg.lifecycle.refusedExit, 78);
});

test('nested keys merge over defaults, arrays and scalars replace', () => {
  const path = join(tmp(), 'scenarios.config.json');
  writeFileSync(path, JSON.stringify({
    runsDir: 'out',
    lifecycle: { up: 'make up' },
    check: { artifactKinds: ['seed', 'dump'] },
  }));
  const cfg = loadConfig(path);
  assert.equal(cfg.runsDir, 'out');
  assert.equal(cfg.lifecycle.up, 'make up');
  assert.equal(cfg.lifecycle.keepWarmEnv, 'SCN_KEEP_WARM');
  assert.deepEqual(cfg.check.artifactKinds, ['seed', 'dump']);
  assert.deepEqual(cfg.check.forbiddenArtifactPaths, []);
  assert.equal(DEFAULTS.lifecycle.up, null);
});

test('malformed JSON names the file', () => {
  const path = join(tmp(), 'scenarios.config.json');
  writeFileSync(path, '{ "runsDir": ');
  assert.throws(() => loadConfig(path), err => err instanceof Blocked && err.message.includes(path));
});

test('a top-level dbPrefix is refused and points to its new home', () => {
  const path = join(tmp(), 'scenarios.config.json');
  writeFileSync(path, JSON.stringify({ dbPrefix: 'scn_' }));
  assert.throws(() => loadConfig(path), err => err instanceof Blocked && /dbPrefix moved to adapters\.sql\.dbPrefix in 0\.3\.0/.test(err.message) && err.message.includes(path));
  assert.throws(() => __setConfigForTest({ dbPrefix: 'x_' }), err => err instanceof Blocked && /dbPrefix moved to adapters\.sql\.dbPrefix in 0\.3\.0/.test(err.message));
});

test('__setConfigForTest replaces the cached config and the restore function undoes it', () => {
  const before = config();
  const restore = __setConfigForTest({ runsDir: 'x_out', adapters: { demo: { a: 1 } } });
  try {
    assert.equal(config().runsDir, 'x_out');
    assert.equal(config().lifecycle.refusedExit, DEFAULTS.lifecycle.refusedExit);
    assert.deepEqual(adapterConfig('demo'), { a: 1 });
    assert.deepEqual(adapterConfig('other'), {});
  } finally {
    restore();
  }
  assert.equal(config(), before);
});

test('repoPath resolves against the repository root', () => {
  assert.equal(repoPath('a/b'), join(REPO, 'a/b'));
});

test('fill replaces known placeholders and leaves unknown ones as they are', () => {
  assert.equal(fill('compile {epic} {id} {nope}', { epic: 'demo', id: 'A-01' }), 'compile demo A-01 {nope}');
});

test('tenantKey is refused and points to the project scope hook', () => {
  const path = join(tmp(), 'scenarios.config.json');
  writeFileSync(path, JSON.stringify({ tenantKey: 'tenant' }));
  const refused = e => e instanceof Blocked && /tenantKey moved to the project scope hook in 0\.3\.0/.test(e.message);
  assert.throws(() => loadConfig(path), err => refused(err) && err.message.includes(path));
  assert.throws(() => __setConfigForTest({ tenantKey: null }), refused);
  assert.equal('tenantKey' in DEFAULTS, false);
});

test('check.noIdentityRecipes is refused as removed in 0.3.0', () => {
  const path = join(tmp(), 'scenarios.config.json');
  writeFileSync(path, JSON.stringify({ check: { noIdentityRecipes: ['x'] } }));
  const refused = e => e instanceof Blocked && /check\.noIdentityRecipes was removed in 0\.3\.0/.test(e.message);
  assert.throws(() => loadConfig(path), refused);
  assert.throws(() => __setConfigForTest({ check: { noIdentityRecipes: [] } }), refused);
});

test('check.reaches defaults to an empty list', () => {
  assert.deepEqual(config().check.reaches, []);
});
