// The red-proof gate: the verdict on each of the two runs, then prove() itself, first with a fake
// spawn and last with a real script.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { EXIT } from '../result.mjs';
import { PER_ROW_TIMEOUT_MS } from '../run.mjs';
import { prove, rehearsalVerdict, controlVerdict } from '../prove.mjs';
import { tempDir } from './support/tmp.mjs';

const url = name => pathToFileURL(join(import.meta.dirname, '..', name)).href;

test('a rehearsal that is not OK keeps its own exit code', () => {
  for (const result of ['KO', 'INCONCLUSIVE', 'STALE', 'BLOCKED', 'SKIPPED']) {
    const v = rehearsalVerdict({ id: 'A-01', result, why: 'because' });
    assert.equal(v.code, EXIT[result]);
    assert.equal(v.message, `not proved: the rehearsal is ${result}: because`);
  }
});

test('an OK rehearsal needs at least one assert', () => {
  assert.deepEqual(rehearsalVerdict({ id: 'A-01', result: 'OK', asserts: 0 }), { code: 6, message: 'not proved: no assert ran' });
  assert.equal(rehearsalVerdict({ id: 'A-01', result: 'OK' }).code, 6);
  assert.equal(rehearsalVerdict({ id: 'A-01', result: 'OK', asserts: 3 }), null);
});

test('a failed Ensure in the control run is the proof, and held asserts are listed', () => {
  const v = controlVerdict({ id: 'A-01', result: 'KO', control: { change: 'not managed', failed: ['f1'], held: ['h1'] } });
  assert.equal(v.code, 0);
  assert.equal(v.message, ['proved: 1 of 2 asserts failed with the claim made false (not managed)', '  failed: f1', '  held, review: h1'].join('\n'));
});

test('a control run that stopped early names the throw and the asserts it never reached', () => {
  const line = { result: 'KO', control: { change: 'c', failed: ['f1'], held: [], stopped: 'missing record' } };
  const v = controlVerdict(line, 4);
  assert.equal(v.code, 0);
  assert.equal(v.message, [
    'proved: 1 of 1 asserts failed with the claim made false (c)',
    '  failed: f1',
    '  stopped, review: missing record',
    '  not reached, review: the rehearsal ran 4 asserts, the control run 1',
  ].join('\n'));
});

test('any other control result is not a proof', () => {
  const control = { change: 'c', failed: [], held: [] };
  assert.deepEqual(controlVerdict({ result: 'OK', control }), { code: 6, message: 'not proved: the script passes with its claim made false (c)' });
  assert.deepEqual(controlVerdict({ result: 'KO', why: 'boom', control }), { code: 6, message: 'not proved: the control run ended KO with no failed assert: boom' });
  assert.deepEqual(controlVerdict({ result: 'INCONCLUSIVE', why: 'none' }), { code: 6, message: 'not proved: the control run ended INCONCLUSIVE with no failed assert: none' });
});

// A scripts root holding probe/P-01.mjs.
function scriptsWith(body = '') {
  const scriptsRoot = tempDir('scn-prove-');
  mkdirSync(join(scriptsRoot, 'probe'));
  const script = join(scriptsRoot, 'probe', 'P-01.mjs');
  writeFileSync(script, body);
  return { scriptsRoot, script };
}

// Runs prove() against canned children, one per spawn, and returns what it did.
function proveWith(children, args = ['probe', 'P-01']) {
  const { scriptsRoot, script } = scriptsWith();
  const spawns = [];
  const said = [];
  const say = text => { said.push(text); };
  const code = prove(['node', 'prove.mjs', ...args], {
    scriptsRoot,
    log: say,
    error: say,
    spawnSync: (cmd, argv, opts) => { spawns.push({ cmd, argv, timeout: opts.timeout }); return children[spawns.length - 1]; },
  });
  return { code, script, spawns, said: said.join('\n') };
}

const child = (status, line) => ({ status, signal: null, stdout: `${JSON.stringify({ id: 'P-01', ...line })}\n` });
const PASSED = child(0, { result: 'OK', asserts: 1 });
const FAILED = child(1, { result: 'KO', why: 'f1', asserts: 1, control: { change: 'c', failed: ['f1'], held: [] } });

test('both runs pass the gate', () => {
  const { code, script, spawns, said } = proveWith([PASSED, FAILED]);
  assert.equal(code, 0);
  assert.match(said, /proved: 1 of 1 asserts failed/);
  assert.deepEqual(spawns, [
    { cmd: process.execPath, argv: [script], timeout: PER_ROW_TIMEOUT_MS },
    { cmd: process.execPath, argv: [script, '--control'], timeout: PER_ROW_TIMEOUT_MS },
  ]);
});

test('prove compares the assert counts of the two runs', () => {
  const { code, said } = proveWith([child(0, { result: 'OK', asserts: 3 }), FAILED]);
  assert.equal(code, 0);
  assert.match(said, /the rehearsal ran 3 asserts, the control run 1/);
});

test('a KO rehearsal skips the control run', () => {
  const { code, spawns } = proveWith([child(1, { result: 'KO', why: 'diverged' })]);
  assert.equal(code, 1);
  assert.equal(spawns.length, 1);
});

test('a rehearsal with no result line is BLOCKED', () => {
  const { code, said } = proveWith([{ status: 1, signal: null, stdout: 'crashed\n' }]);
  assert.equal(code, 4);
  assert.match(said, /no result line \(exit 1\)/);
});

test('a control run killed by the timeout is not proved', () => {
  const { code, said } = proveWith([PASSED, { status: null, signal: 'SIGTERM', stdout: '' }]);
  assert.equal(code, 6);
  assert.match(said, /per-row timeout/);
});

test('a missing argument, an extra argument or a missing script is 64', () => {
  for (const args of [[], ['probe'], ['probe', 'P-01', 'P-02'], ['probe', 'P-99']]) {
    const { code, spawns, said } = proveWith([], args);
    assert.equal(code, 64, args.join(' '));
    assert.equal(spawns.length, 0);
    assert.match(said, /usage: prove\.mjs <epic> <id>|no script/);
  }
});

test('a real script is proved when its control breaks the claim, and not when it ignores it', () => {
  const script = actual => `
    import { scenario } from '${url('scenario.mjs')}';
    import { Actor, Ensure, equals } from '${url('screenplay.mjs')}';
    await scenario('P-01', async ({ control }) => {
      await new Actor('ann').attemptsTo(Ensure.that(${actual}, equals(5)));
    }, { metaUrl: import.meta.url, control: 'six', registry: () => ({ row: id => ({ id }) }) });
  `;
  const run = (actual) => {
    const said = [];
    const { scriptsRoot } = scriptsWith(script(actual));
    const code = prove(['node', 'prove.mjs', 'probe', 'P-01'], { scriptsRoot, log: text => { said.push(text); } });
    return { code, said: said.join('\n') };
  };
  const good = run('control ? 6 : 5');
  assert.equal(good.code, 0, good.said);
  const vacuous = run('5');
  assert.equal(vacuous.code, 6);
  assert.match(vacuous.said, /passes with its claim made false \(six\)/);
});
