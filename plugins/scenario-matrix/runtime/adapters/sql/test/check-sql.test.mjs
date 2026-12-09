// What the sql adapter says about a matrix: every db target starts with the prefix, a matrix that
// uses db targets declares its infra, and a seed artifact names a prefixed target.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as sqlAdapter from '../adapter-sql.mjs';
import { checkMatrix } from '../check.mjs';
import { __setForTest } from '../ext.mjs';

let restoreExt;
const install = (config = {}) => {
  restoreExt?.();
  restoreExt = __setForTest({ adapters: { sql: sqlAdapter }, providers: {}, hooks: {}, config });
};
beforeEach(() => install());
afterEach(() => restoreExt());

const matrix = () => ({
  epic: 'e',
  perimeter: { in: ['a'], out: ['b'] },
  infra: { provisioning: ['up'], teardown: ['down'], baseline_restore: ['reload'] },
  scenarios: [{
    id: 'A-01', behaviour: 'b', reach: 'x', setup: [{ db: { target: 'scn_main' } }],
    expected: 'ok', priority: 'P1', status: 'open',
  }],
});

function withStore(files, fn) {
  const dir = mkdtempSync(join(tmpdir(), 'scn-check-sql-'));
  try {
    for (const f of files) {
      mkdirSync(join(dir, '_artifacts', 'e'), { recursive: true });
      writeFileSync(join(dir, '_artifacts', 'e', f), 'x');
    }
    return fn(join(dir, 'm.yaml'));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const withArtifact = art => { const d = matrix(); d.scenarios[0].setup.push({ artifact: art }); return d; };

test('with sql installed, a db target outside the prefix is refused, in setup and in mutate', () => {
  assert.deepEqual(checkMatrix(matrix()), []);
  const d = matrix();
  d.scenarios[0].setup[0].db.target = 'main';
  d.scenarios[0].steps = [{ mutate: { db: { target: 'other' } } }];
  assert.deepEqual(checkMatrix(d), ['A-01: unsafe db target main', 'A-01: unsafe mutate target other']);
});

test('the prefix a matrix is checked against is adapters.sql.dbPrefix', () => {
  const d = matrix();
  d.scenarios[0].setup[0].db.target = 'x_main';
  install({ adapters: { sql: { dbPrefix: 'x_' } } });
  assert.deepEqual(checkMatrix(d), []);
  install();
  assert.deepEqual(checkMatrix(d), ['A-01: unsafe db target x_main']);
});

test('prefixed db ops need infra provisioning, teardown and baseline_restore', () => {
  const d = matrix();
  delete d.infra.provisioning;
  delete d.infra.teardown;
  delete d.infra.baseline_restore;
  assert.deepEqual(checkMatrix(d), [
    'infra.provisioning missing/empty', 'infra.teardown missing/empty', 'infra.baseline_restore missing/empty',
  ]);
  delete d.infra;
  assert.deepEqual(checkMatrix(d), ['matrix uses scn_* db ops but has no top-level infra block']);
});

test('a seed artifact is a known kind, and its target must carry the prefix', () => {
  withStore(['s.dat'], path => {
    const run = art => checkMatrix(withArtifact(art), { path });
    assert.deepEqual(run({ kind: 'seed', source: 's.dat', target: 'scn_x' }), []);
    assert.deepEqual(run({ kind: 'seed', source: 's.dat', target: 'main' }),
      ["A-01 setup: seed artifact target must match ^scn_ (got 'main')"]);
    assert.deepEqual(run({ kind: 'seed', source: 's.dat' }),
      ['A-01 setup: seed artifact target must match ^scn_ (got None)']);
  });
});

test('a seed artifact in infra.artifacts is held to the prefix too', () => {
  withStore(['s.dat'], path => {
    const d = matrix();
    d.infra.artifacts = [{ kind: 'seed', source: 's.dat', target: 'main' }];
    assert.deepEqual(checkMatrix(d, { path }), ["infra.artifacts: seed artifact target must match ^scn_ (got 'main')"]);
  });
});
