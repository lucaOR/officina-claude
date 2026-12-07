// A project's hooks.mjs may import the runtime's own modules (a lint rule reusing lint.mjs's
// scanner, a login op calling the http client). ext.mjs imports hooks.mjs statically, so such an
// import puts the runtime module in an import cycle with hooks.mjs, and a CLI module that awaited at
// its top level inside that cycle never finished loading. This drives the CLIs in an assembled lib
// whose hooks.mjs imports lint.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { assemble } from '../dev/assemble.mjs';

const HOOKS = `import { stripComments } from './lint.mjs';
export const lint = {
  rules: () => [{
    id: 'cycle-probe', owner: 'project', kind: 'source',
    check: source => (stripComments(source).code.includes('CYCLE_PROBE') ? ['cycle probe rule ran'] : []),
  }],
};
`;

const MATRIX = `epic: probe
infra:
  env_registry:
    hosts: { app: app.test }
scenarios:
  - id: A-01
    behaviour: probe row
`;

function cycleLib(t, adapters = 'none') {
  const dest = mkdtempSync(join(tmpdir(), 'scn-hooks-cycle-'));
  t.after(() => rmSync(dest, { recursive: true, force: true }));
  const { repo, libDir } = assemble(dest, { adapters });
  writeFileSync(join(libDir, 'hooks.mjs'), HOOKS);
  const matrices = join(dest, 'matrices');
  mkdirSync(matrices);
  writeFileSync(join(matrices, 'probe.yaml'), MATRIX);
  const scripts = join(repo, '.claude', 'scenarios', '_scripts', 'probe');
  mkdirSync(scripts, { recursive: true });
  writeFileSync(join(scripts, 'A-01.mjs'), '#!/usr/bin/env node\nconst CYCLE_PROBE = 1;\n');
  const cli = (file, args) => spawnSync(process.execPath, [join(libDir, file), ...args], {
    encoding: 'utf8', timeout: 30000, env: { ...process.env, SCN_MATRIX_DIR: matrices },
  });
  return { cli, libDir };
}

test('the hash CLI finishes when the project hooks import lint.mjs', (t) => {
  const r = cycleLib(t).cli('hash.mjs', ['probe', 'A-01']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout.trim(), /^[0-9a-f]{12}$/);
});

test('the lint CLI finishes when the project hooks import lint.mjs, and runs the project rule', (t) => {
  const r = cycleLib(t).cli('lint.mjs', ['probe']);
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stdout, /A-01: cycle probe rule ran/);
});

test('a hooks.mjs that builds its cast at top level loads from a script entry', (t) => {
  const { libDir } = cycleLib(t);
  writeFileSync(join(libDir, 'hooks.mjs'), "import { Cast } from './screenplay.mjs';\nexport const cast = Cast.of({ admin: actor => actor });\n");
  writeFileSync(join(libDir, 'probe.mjs'), "import './index.mjs';\nconsole.log((await import('./hooks.mjs')).cast.names().join());\n");
  const r = spawnSync(process.execPath, [join(libDir, 'probe.mjs')], { encoding: 'utf8', timeout: 30000 });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'admin');
});

test('a cast that gives CallAnApi from http.mjs loads from a script entry and from the hash CLI', (t) => {
  const { libDir, cli } = cycleLib(t, ['http']);
  writeFileSync(join(libDir, 'hooks.mjs'), [
    "import { Cast } from './screenplay.mjs';",
    "import { CallAnApi } from './http.mjs';",
    "export const cast = Cast.of({ api: (actor, { reg, scope }) => actor.whoCan(CallAnApi.at(reg, { scope })) });",
    '',
  ].join('\n'));
  writeFileSync(join(libDir, 'probe.mjs'), "import './index.mjs';\nconsole.log((await import('./hooks.mjs')).cast.names().join());\n");
  const entry = spawnSync(process.execPath, [join(libDir, 'probe.mjs')], { encoding: 'utf8', timeout: 30000 });
  assert.equal(entry.status, 0, entry.stderr);
  assert.equal(entry.stdout.trim(), 'api');
  const hash = cli('hash.mjs', ['probe', 'A-01']);
  assert.equal(hash.status, 0, hash.stderr);
  assert.match(hash.stdout.trim(), /^[0-9a-f]{12}$/);
});
