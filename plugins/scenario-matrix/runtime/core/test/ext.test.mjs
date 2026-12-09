import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hook, hookValue, adapters, contributions, driver, hasDriver, __setForTest } from '../ext.mjs';
import { Blocked } from '../errors.mjs';
import { spawnSync } from 'node:child_process';
import { cpSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

test('hook returns the project function when defined, else the fallback', (t) => {
  const isWarm = () => true;
  t.after(__setForTest({ hooks: { lifecycle: { isWarm, up: 'not a function' }, summaryExtras: isWarm } }));
  const fallback = () => false;
  assert.equal(hook('lifecycle.isWarm', fallback), isWarm);
  assert.equal(hook('summaryExtras', fallback), isWarm);
  assert.equal(hook('lifecycle.warmUp', fallback), fallback);
  assert.equal(hook('lifecycle.up', fallback), fallback);
  assert.equal(hook('nope.deeper.still', fallback), fallback);
  assert.equal(hook('nope'), undefined);
});

test('hookValue returns any defined value, else the fallback', (t) => {
  const ops = { go: {} };
  t.after(__setForTest({ hooks: { widget: { flowOps: ops }, check: { keys: 0 } } }));
  assert.equal(hookValue('widget.flowOps', null), ops);
  assert.equal(hookValue('check.keys', 'x'), 0);
  assert.equal(hookValue('check.rowFields', 'dflt'), 'dflt');
});

test('driver throws Blocked naming the providing adapters when none is installed', (t) => {
  t.after(__setForTest({
    adapters: {},
    providers: { shell: ['alpha'], web: ['alpha', 'beta', 'gamma'] },
  }));
  assert.throws(() => driver('shell'),
    err => err instanceof Blocked && err.message === 'shell needs the alpha adapter: run /scenario-matrix:setup --add alpha');
  assert.throws(() => driver('web'),
    err => err instanceof Blocked && err.message === 'web needs the alpha adapter (or beta, gamma): run /scenario-matrix:setup --add alpha');
  assert.throws(() => driver('mystery'),
    err => err instanceof Blocked && err.message === 'no catalog adapter provides mystery');
  assert.equal(hasDriver('shell'), false);
  assert.equal(hasDriver('mystery'), false);
});

test('driver returns the first installed provider in ADAPTERS order', (t) => {
  const one = () => 1;
  const two = () => 2;
  t.after(__setForTest({
    adapters: { a: { drivers: { shell: one } }, b: { drivers: { shell: two, web: two } } },
    providers: { shell: ['a', 'b'], web: ['b'] },
  }));
  assert.equal(driver('shell'), one);
  assert.equal(driver('web'), two);
  assert.equal(hasDriver('web'), true);
  assert.deepEqual(adapters().map(a => a.name), ['a', 'b']);
});

test('contributions tags each item with its owner adapter', (t) => {
  const before = () => {};
  const shoot = () => {};
  t.after(__setForTest({
    adapters: {
      a: { beforeAttempt: before, fatalLogPatterns: ['FATAL', 'PANIC'], lint: [{ id: 'r1' }] },
      b: { evidence: shoot, lint: [{ id: 'r2' }], artifactKinds: ['dump'] },
      c: {},
    },
  }));
  assert.deepEqual(contributions('beforeAttempt'), [{ owner: 'a', fn: before }]);
  assert.deepEqual(contributions('evidence'), [{ owner: 'b', fn: shoot }]);
  assert.deepEqual(contributions('fatalLogPatterns'), [
    { owner: 'a', pattern: 'FATAL' },
    { owner: 'a', pattern: 'PANIC' },
  ]);
  assert.deepEqual(contributions('lint'), [{ id: 'r1', owner: 'a' }, { id: 'r2', owner: 'b' }]);
  assert.deepEqual(contributions('httpClient'), []);
});

test('__setForTest restores what it replaced', () => {
  const sentinel = () => 'x';
  const restore = __setForTest({ hooks: { only: sentinel }, adapters: { z: {} }, providers: {} });
  assert.equal(hook('only'), sentinel);
  restore();
  assert.equal(hook('only'), undefined);
  assert.equal(adapters().some(a => a.name === 'z'), false);
});

test('a hooks module that still exports the 0.2.x login group is refused, naming where each member went', (t) => {
  for (const hooks of [{ login: { ops: {} } }, { login: { transformRecipe: () => {} } }, { login: {} }]) {
    assert.throws(() => __setForTest({ hooks }), err => err instanceof Blocked
      && /`login`/.test(err.message) && /login\.ops is now browser\.flowOps/.test(err.message)
      && /login\.transformRecipe is now browser\.transformFlow/.test(err.message));
  }
  // Only a renamed group is refused. An unknown group name stays ignored, as before.
  t.after(__setForTest({ hooks: { widget: { ops: {} }, browser: { flowOps: {} } } }));
  assert.equal(hook('widget.ops', null) ?? 'ignored', 'ignored');
});

test('loading a project hooks.mjs that exports login fails with the same message', (t) => {
  const lib = join(dirname(fileURLToPath(import.meta.url)), '..');
  const copy = `${lib}-login-hooks-${process.pid}`;
  t.after(() => rmSync(copy, { recursive: true, force: true }));
  cpSync(lib, copy, { recursive: true });
  writeFileSync(join(copy, 'hooks.mjs'), 'export const login = { ops: {} };\n');
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(join(copy, 'ext.mjs')).href)})`], { encoding: 'utf8', env });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /login\.ops is now browser\.flowOps/);
});
