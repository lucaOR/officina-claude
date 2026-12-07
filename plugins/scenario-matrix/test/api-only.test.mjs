// An API-only project: the repo gets the core and the http adapter and nothing else, writes a
// two-row matrix by hand, and checks, lints and runs it against a local node http server. This is
// the "use it instead of Postman" case: no browser adapter, no Playwright.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from '../runtime/core/test/support/tmp.mjs';

const PLUGIN = join(dirname(fileURLToPath(import.meta.url)), '..');
const SETUP = join(PLUGIN, 'skills', 'setup', 'scripts', 'setup.mjs');
const FIXTURES = join(PLUGIN, 'test', 'fixtures', 'api-only');

// Runs a node script to the end and resolves { status, stdout, stderr }. It is asynchronous because
// the API under test runs in this process: a blocking spawn would starve it of the event loop.
// NODE_TEST_CONTEXT is dropped because a child that inherits it from this `node --test` run would
// behave as a test file of that run.
function node(args, { cwd, env = {} } = {}) {
  const base = { ...process.env, ...env };
  delete base.NODE_TEST_CONTEXT;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd, env: base, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', d => { stdout += d; });
    child.stderr.setEncoding('utf8').on('data', d => { stderr += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 60000);
    child.on('error', reject);
    child.on('close', (status) => { clearTimeout(timer); resolve({ status, stdout, stderr }); });
  });
}

// The API under test. /token hands out t-1; /orders/1 wants it; /orders/404 is a 404.
async function startApi(t) {
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', c => chunks.push(c));
    req.on('end', () => {
      const send = (status, body) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(body));
      };
      const url = new URL(req.url, 'http://127.0.0.1');
      if (req.method === 'POST' && url.pathname === '/token') {
        let creds = {};
        try { creds = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* a bad body gets 401 */ }
        return creds.user === 'ann' && creds.password === 'pw' ? send(200, { token: 't-1' }) : send(401, { error: 'bad credentials' });
      }
      if (req.method === 'GET' && url.pathname === '/orders/1') {
        return req.headers.authorization === 'Bearer t-1' ? send(200, { id: 1 }) : send(401, { error: 'no token' });
      }
      if (req.method === 'GET' && url.pathname === '/orders/404') return send(404, { error: 'not found' });
      return send(500, { error: `unexpected ${req.method} ${url.pathname}` });
    });
  });
  t.after(() => new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections?.(); }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return server.address().port;
}

const matrixText = (port, ids) => [
  'epic: api',
  'perimeter: { in: [orders], out: [] }',
  'infra:',
  '  env_registry:',
  '    hosts:',
  `      api: http://127.0.0.1:${port}`,
  'scenarios:',
  ...ids.map(([id, behaviour, expected]) => [
    `  - id: ${id}`, `    behaviour: ${behaviour}`, '    reach: api', '    actor: client',
    '    priority: P1', `    expected: ${expected}`, '    status: open',
  ].join('\n')),
  '',
].join('\n');

// An empty repo set up with only the http adapter, the project's own files in place, and a
// matrix and compiled scripts for `rows` ([[id, behaviour]]).
async function apiOnlyProject(port, rows) {
  const repo = tempDir('scn-api-only-');
  const setup = verb => node([SETUP, verb, repo, '--adapters', 'http']);
  for (const verb of ['plan', 'apply']) {
    const r = await setup(verb);
    assert.equal(r.status, 0, `${verb}: ${r.stderr}${r.stdout}`);
  }
  // The lib finds node_modules at the repo root, as in the fresh-setup test.
  symlinkSync(join(PLUGIN, 'node_modules'), join(repo, 'node_modules'), 'junction');
  const lib = join(repo, '.claude', 'scenarios', '_lib');
  for (const f of ['hooks.mjs', 'sign-in.mjs', 'project-exports.mjs']) cpSync(join(FIXTURES, f), join(lib, f));
  // The API is already running, so the project's stack scripts, which setup seeds as refusing
  // placeholders, have nothing to start, stop or restore.
  for (const f of ['up.sh', 'down.sh', 'baseline.sh']) writeFileSync(join(repo, '.claude', 'scenarios', '_infra', f), '#!/usr/bin/env bash\nexit 0\n');
  const regen = await setup('regen');
  assert.equal(regen.status, 0, `regen: ${regen.stderr}${regen.stdout}`);

  const matrices = tempDir('scn-api-only-matrix-');
  const matrix = join(matrices, 'api.yaml');
  writeFileSync(matrix, matrixText(port, rows));
  const env = { SCN_MATRIX_DIR: matrices };
  const scripts = join(repo, '.claude', 'scenarios', '_scripts', 'api');
  mkdirSync(scripts, { recursive: true });
  for (const [id] of rows) {
    const hash = await node([join(lib, 'hash.mjs'), 'api', id], { env });
    assert.equal(hash.status, 0, `hash ${id}: ${hash.stderr}`);
    const source = readFileSync(join(FIXTURES, `${id}.mjs`), 'utf8').replaceAll('__HASH__', hash.stdout.trim());
    writeFileSync(join(scripts, `${id}.mjs`), source);
  }
  return { repo, lib, matrix, env };
}

const resultsOf = (repo) => {
  const runs = join(repo, 'docs', 'scenario-runs', 'api');
  const day = readdirSync(runs).filter(d => !d.startsWith('.')).sort().at(-1);
  return JSON.parse(readFileSync(join(runs, day, 'results.json'), 'utf8'));
};
const statusOf = (results, id) => results.results.find(r => r.id === id)?.result;

test('an API-only project sets up, checks, lints and runs a two-row matrix with only the http adapter', async (t) => {
  const port = await startApi(t);
  const { repo, lib, matrix, env } = await apiOnlyProject(port, [['A-01', 'an order is read after signing in', '200'], ['A-02', 'a missing order is a 404', '404']]);

  // The lib carries no browser adapter, and nothing in it names playwright, so a repo with no
  // playwright installed would run it all the same.
  assert.ok(!existsSync(join(lib, 'browser.mjs')), 'no browser adapter in the lib');
  assert.ok(!existsSync(join(lib, 'adapter-browser.mjs')), 'no browser adapter module in the lib');
  assert.equal(JSON.parse(readFileSync(join(lib, 'package.json'), 'utf8')).dependencies?.playwright, undefined);
  const mentions = readdirSync(lib, { recursive: true })
    .filter(f => f.endsWith('.mjs') && !f.startsWith('node_modules'))
    .filter(f => /playwright/i.test(readFileSync(join(lib, f), 'utf8')));
  assert.deepEqual(mentions, [], 'no lib file reaches for playwright');

  const check = await node([join(lib, 'check.mjs'), matrix], { env });
  assert.equal(check.status, 0, `check: ${check.stderr}${check.stdout}`);
  const lint = await node([join(lib, 'lint.mjs'), 'api'], { env });
  assert.equal(lint.status, 0, `lint: ${lint.stderr}${lint.stdout}`);

  const run = await node([join(lib, 'run.mjs'), 'api'], { env });
  assert.equal(run.status, 0, `run: ${run.stderr}${run.stdout}`);
  const results = resultsOf(repo);
  assert.equal(statusOf(results, 'A-01'), 'OK', JSON.stringify(results));
  assert.equal(statusOf(results, 'A-02'), 'OK', JSON.stringify(results));
});

test('the API-only row without a token reads KO, not BLOCKED', async (t) => {
  const port = await startApi(t);
  const { repo, lib, matrix, env } = await apiOnlyProject(port, [
    ['A-01', 'an order is read after signing in', '200'],
    ['A-02', 'a missing order is a 404', '404'],
    ['A-03', 'an order read without a token is refused', '200'],
  ]);
  const check = await node([join(lib, 'check.mjs'), matrix], { env });
  assert.equal(check.status, 0, `check: ${check.stderr}${check.stdout}`);

  const run = await node([join(lib, 'run.mjs'), 'api', 'A-03'], { env });
  assert.equal(run.status, 0, `run: ${run.stderr}${run.stdout}`);
  const results = resultsOf(repo);
  assert.equal(statusOf(results, 'A-03'), 'KO', JSON.stringify(results));
});
