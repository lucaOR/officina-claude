// The plugin's own additions to the wrapper: the project requirement gate and
// the adapter contributions (beforeAttempt, evidence). Classification and retry
// behaviour inherited from the original wrapper live in classification.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ko, Blocked, Inconclusive } from '../errors.mjs';
import { Ability, Actor, Cast, Ensure, equals } from '../screenplay.mjs';
import { __setForTest } from '../ext.mjs';
import { runScenario } from './support/run-scenario.mjs';
import { timed } from '../timing.mjs';

const withHooks = (t, hooks) => t.after(__setForTest({ hooks }));
const withAdapters = (t, adapters) => t.after(__setForTest({ hooks: {}, adapters, providers: {} }));

// --- The requires gate -------------------------------------------------------

test('a row with requires and no gate is BLOCKED', async (t) => {
  withHooks(t, {});
  let bodyRan = false;
  const reg = { row: () => ({ id: 'G-01', requires: ['feature'] }) };
  const out = await runScenario('G-01', () => { bodyRan = true; }, { registry: () => reg });
  assert.equal(out.result, 'BLOCKED');
  assert.equal(out.exit, 4);
  assert.equal(out.why, 'row G-01 declares requires but hooks.mjs defines no requirementGate');
  assert.equal(bodyRan, false);
});

test('a gate reason makes the row SKIPPED', async (t) => {
  let seen;
  withHooks(t, { requirementGate: (row, reg, ctx) => { seen = { row, reg, ctx }; return 'feature is off here'; } });
  const reg = { row: () => ({ id: 'G-02', requires: ['feature'] }) };
  const out = await runScenario('G-02', () => {}, { registry: () => reg });
  assert.equal(out.result, 'SKIPPED');
  assert.equal(out.why, 'feature is off here');
  // The gate receives the row, the registry and the attempt context.
  assert.deepEqual(seen.row.requires, ['feature']);
  assert.equal(seen.reg, reg);
  assert.equal(seen.ctx.id, 'G-02');
});

test('a null gate runs the row', async (t) => {
  withHooks(t, { requirementGate: () => null });
  let bodyRan = false;
  const reg = { row: () => ({ id: 'G-03', requires: ['feature'] }) };
  const out = await runScenario('G-03', () => { bodyRan = true; }, { registry: () => reg });
  assert.equal(out.result, 'OK');
  assert.equal(bodyRan, true);
});

test('an async gate is awaited', async (t) => {
  withHooks(t, { requirementGate: async () => 'later' });
  const reg = { row: () => ({ id: 'G-04', requires: ['feature'] }) };
  const out = await runScenario('G-04', () => {}, { registry: () => reg });
  assert.equal(out.result, 'SKIPPED');
  assert.equal(out.why, 'later');
});

test('a row with no requires never calls the gate, nor needs one', async (t) => {
  let asked = false;
  withHooks(t, { requirementGate: () => { asked = true; return 'declined'; } });
  const out = await runScenario('G-05', () => {}, { registry: () => ({ row: () => ({ id: 'G-05' }) }) });
  assert.equal(out.result, 'OK');
  assert.equal(asked, false);

  const empty = await runScenario('G-06', () => {}, { registry: () => ({ row: () => ({ id: 'G-06', requires: [] }) }) });
  assert.equal(empty.result, 'OK');
  assert.equal(asked, false);
});

test('a gate that throws a typed error keeps its class', async (t) => {
  withHooks(t, { requirementGate: () => { throw new Blocked('state file missing'); } });
  const reg = { row: () => ({ id: 'G-07', requires: ['feature'] }) };
  const out = await runScenario('G-07', () => {}, { registry: () => reg });
  assert.equal(out.result, 'BLOCKED');
  assert.equal(out.why, 'state file missing');
});

// --- Adapter contributions ---------------------------------------------------

test('beforeAttempt runs for every adapter, in order, after the slice mark and before reset', async (t) => {
  const order = [];
  withAdapters(t, {
    first: { beforeAttempt: ctx => order.push(`first:${ctx.id}`) },
    second: { beforeAttempt: async () => { order.push('second'); } },
  });
  const reg = { row: () => ({ id: 'B-01' }) };
  const out = await runScenario('B-01', () => { order.push('fn'); }, {
    registry: () => reg,
    reset: () => { order.push('reset'); },
  });
  assert.equal(out.result, 'OK');
  assert.deepEqual(order, ['first:B-01', 'second', 'reset', 'fn']);
});

test('beforeAttempt runs again on every attempt', async (t) => {
  let before = 0, calls = 0;
  withAdapters(t, { a: { beforeAttempt: () => { before++; } } });
  const reg = { row: () => ({ id: 'B-02', retries: 1 }) };
  const out = await runScenario('B-02', () => { calls++; if (calls === 1) throw new Ko('flake'); }, { registry: () => reg });
  assert.equal(out.result, 'OK');
  assert.equal(before, 2);
});

test('a beforeAttempt throw is classified like a reset throw, and fn never runs', async (t) => {
  withAdapters(t, { a: { beforeAttempt: () => { throw new Blocked('adapter not ready'); } } });
  let bodyRan = false;
  const reg = { row: () => ({ id: 'B-03' }) };
  const out = await runScenario('B-03', () => { bodyRan = true; }, { registry: () => reg });
  assert.equal(out.result, 'BLOCKED');
  assert.equal(out.why, 'adapter not ready');
  assert.equal(bodyRan, false);

  const untyped = { a: { beforeAttempt: () => { throw new Error('untyped'); } } };
  const restore = __setForTest({ hooks: {}, adapters: untyped, providers: {} });
  try {
    const ko = await runScenario('B-03b', () => {}, { registry: () => ({ row: () => ({ id: 'B-03b' }) }) });
    assert.equal(ko.result, 'KO');
  } finally {
    restore();
  }
});

test('adapter evidence runs after a failure and its throw is swallowed', async (t) => {
  const calls = [];
  class Camera extends Ability { evidence() { calls.push('shot'); return 'shot-dir'; } }
  t.after(__setForTest({
    hooks: { cast: Cast.of({ shooter: actor => actor.whoCan(new Camera()) }) },
    adapters: {
      bad: { evidence: () => { calls.push('bad'); throw new Error('evidence blew up'); } },
      good: { evidence: async (r, dir) => { calls.push(`good:${dir}`); } },
    },
    providers: {},
  }));
  const reg = { row: () => ({ id: 'E-01' }) };
  const out = await runScenario('E-01', (ctx) => { ctx.actorCalled('shooter'); throw new Ko('diverged'); }, {
    registry: () => reg,
    captureServerLogs: () => { calls.push('logs'); },
    today: () => '2026-07-29',
  });
  assert.equal(out.result, 'KO');
  assert.equal(out.why, 'diverged');
  // The actors' evidence first, then the server logs, then each adapter.
  assert.equal(calls[0], 'shot');
  assert.equal(calls[1], 'logs');
  assert.equal(calls[2], 'bad');
  assert.match(calls[3], /^good:.*E-01$/);
});

test('the result names the evidence an actor\'s ability gave, and none when no ability had any', async (t) => {
  class Camera extends Ability { evidence() { return 'from-actor'; } }
  class Mute extends Ability { evidence() { return null; } }
  const reg = id => ({ row: () => ({ id }) });
  withHooks(t, { cast: Cast.of({ shooter: actor => actor.whoCan(new Camera()), mute: actor => actor.whoCan(new Mute()) }) });
  const body = name => ctx => { ctx.actorCalled(name); throw new Ko('diverged'); };
  const first = await runScenario('E-05', body('shooter'), { registry: () => reg('E-05') });
  assert.equal(first.evidence, 'from-actor');
  const second = await runScenario('E-06', body('mute'), { registry: () => reg('E-06') });
  assert.equal('evidence' in second, false);
});

test('the attempt context carries only the core members', async (t) => {
  withHooks(t, {});
  let seen;
  await runScenario('E-07', ctx => { seen = Object.keys(ctx); }, { registry: () => ({ row: () => ({ id: 'E-07' }) }) });
  assert.deepEqual(seen.sort(), ['actorCalled', 'arrange', 'cleanups', 'control', 'epic', 'id', 'reg', 'row']);
});

test('an environment contribution gives each actor its ability', async (t) => {
  class Lamp extends Ability {}
  const seen = [];
  t.after(__setForTest({
    hooks: { cast: Cast.of({ admin: actor => actor }), scope: ({ actorName }) => `scope-of-${actorName}` },
    adapters: { lamps: { environment: (scope, { reg, row }) => { seen.push({ scope, row: row.id, reg }); return new Lamp(); } } },
    providers: {},
  }));
  const reg = { row: () => ({ id: 'V-01' }) };
  let lamp;
  const out = await runScenario('V-01', ctx => { lamp = Lamp.as(ctx.actorCalled('admin')); }, { registry: () => reg });
  assert.equal(out.result, 'OK');
  assert.ok(lamp instanceof Lamp);
  assert.deepEqual(seen, [{ scope: 'scope-of-admin', row: 'V-01', reg }]);
});

test('a row the gate stops has no stage to dismiss', async (t) => {
  withHooks(t, { requirementGate: () => 'declined' });
  const reg = { row: () => ({ id: 'V-02', requires: ['feature'] }) };
  const out = await runScenario('V-02', ctx => ctx.actorCalled('admin'), { registry: () => reg });
  assert.equal(out.result, 'SKIPPED');
  assert.equal('dismiss' in out.phases, false);
});

test('adapter evidence also runs after a BLOCKED attempt', async (t) => {
  let ran = 0;
  withAdapters(t, { a: { evidence: () => { ran++; } } });
  const reg = { row: () => ({ id: 'E-02' }) };
  const out = await runScenario('E-02', () => { throw new Blocked('env down'); }, { registry: () => reg });
  assert.equal(out.result, 'BLOCKED');
  assert.equal(ran, 1);
});

test('adapter evidence does not run on OK, INCONCLUSIVE, STALE or SKIPPED', async (t) => {
  let ran = 0;
  withAdapters(t, { a: { evidence: () => { ran++; } } });
  const plain = { row: () => ({ id: 'E-03' }) };
  assert.equal((await runScenario('E-03', () => {}, { registry: () => plain })).result, 'OK');
  assert.equal((await runScenario('E-03', () => { throw new Inconclusive('no lever'); }, { registry: () => plain })).result, 'INCONCLUSIVE');
  assert.equal((await runScenario('E-03', () => {}, { registry: () => plain, compiledFrom: 'deadbeef' })).result, 'STALE');
  const gated = { row: () => ({ id: 'E-04', requires: ['feature'] }) };
  const restore = __setForTest({ hooks: { requirementGate: () => 'declined' }, adapters: { a: { evidence: () => { ran++; } } }, providers: {} });
  try {
    assert.equal((await runScenario('E-04', () => {}, { registry: () => gated })).result, 'SKIPPED');
  } finally {
    restore();
  }
  assert.equal(ran, 0);
});

// --- Phase timings ----------------------------------------------------------

const sleep = ms => new Promise(r => setTimeout(r, ms));

test('the result line says where the row spent its time: gate, reset, body, cleanup and dismiss', async (t) => {
  withHooks(t, {});
  const reg = { row: () => ({ id: 'T-01' }) };
  const out = await runScenario('T-01', async ctx => {
    ctx.cleanups.push(() => sleep(10));
    await sleep(30);
  }, { registry: () => reg, reset: () => sleep(20) });
  assert.equal(out.result, 'OK');
  assert.deepEqual(Object.keys(out.phases).sort(), ['beforeAttempt', 'body', 'cleanup', 'dismiss', 'gate', 'reset']);
  assert.ok(out.phases.body >= 25, `body ${out.phases.body}ms should cover the 30ms the body slept`);
  assert.ok(out.phases.reset >= 15, `reset ${out.phases.reset}ms should cover the 20ms reset`);
  assert.ok(out.phases.cleanup >= 5, `cleanup ${out.phases.cleanup}ms should cover the 10ms cleanup`);
  assert.equal('evidence' in out.phases, false, 'an OK row captures no evidence, so it reports no evidence phase');
});

test('a failing row also reports the time its evidence capture took', async (t) => {
  class Slow extends Ability { async evidence() { await sleep(15); return null; } }
  withHooks(t, { cast: Cast.of({ slow: actor => actor.whoCan(new Slow()) }) });
  const reg = { row: () => ({ id: 'T-02' }) };
  const out = await runScenario('T-02', (ctx) => { ctx.actorCalled('slow'); throw new Ko('wrong'); }, {
    registry: () => reg,
  });
  assert.equal(out.result, 'KO');
  assert.ok(out.phases.evidence >= 10, `evidence ${out.phases.evidence}ms should cover the 15ms capture`);
});

test('a span the body opens is filed under body', async (t) => {
  withHooks(t, {});
  const reg = { row: () => ({ id: 'T-03' }) };
  const out = await runScenario('T-03', () => timed('work', () => sleep(5)), { registry: () => reg });
  assert.equal(typeof out.phases['body/work'], 'number');
});

test('a row the gate stops before any attempt reports only the gate', async (t) => {
  withHooks(t, { requirementGate: () => 'feature is off here' });
  const reg = { row: () => ({ id: 'T-04', requires: ['feature'] }) };
  const out = await runScenario('T-04', () => {}, { registry: () => reg });
  assert.equal(out.result, 'SKIPPED');
  assert.deepEqual(Object.keys(out.phases), ['gate']);
});

test('a retried row sums each phase over its attempts and counts the wait between them', async (t) => {
  withHooks(t, {});
  const reg = { row: () => ({ id: 'T-05', retries: 1, retry_delay_ms: 20 }) };
  let n = 0;
  const out = await runScenario('T-05', async () => {
    await sleep(15);
    if (++n === 1) throw new Blocked('flake');
  }, { registry: () => reg });
  assert.equal(out.result, 'OK');
  assert.equal(out.attempts, 2);
  assert.ok(out.phases.body >= 25, `body ${out.phases.body}ms should cover both 15ms attempts`);
  assert.ok(out.phases.retryDelay >= 15, `retryDelay ${out.phases.retryDelay}ms should cover the 20ms wait`);
});

// --- The control run ---------------------------------------------------------

const CONTROL = { argv: ['node', 'x.mjs', '--control'], control: 'the value is six' };
const regOf = (row = {}) => ({ registry: () => ({ row: id => ({ id, ...row }) }) });
const ann = new Actor('ann');
const ensure = (actual, expected) => ann.attemptsTo(Ensure.that(actual, equals(expected)));

test('a normal run reports asserts, passes control false and has no control field', async (t) => {
  withHooks(t, {});
  let seen;
  const out = await runScenario('C-01', async ({ control }) => { seen = control; await ensure(5, 5); }, { ...regOf(), control: 'x' });
  assert.equal(seen, false);
  assert.equal(out.result, 'OK');
  assert.equal(out.asserts, 1);
  assert.equal('control' in out, false);
});

test('a control run with a failed Ensure is KO and lists both groups', async (t) => {
  withHooks(t, {});
  const out = await runScenario('C-02', async ({ control }) => { await ensure(control ? 6 : 5, 5); await ensure(1, 1); }, { ...regOf(), ...CONTROL });
  assert.equal(out.result, 'KO');
  assert.equal(out.exit, 1);
  assert.deepEqual(out.control, { change: 'the value is six', failed: ['6: expected equal to 5, got 6'], held: ['1: equal to 1'] });
});

test('a control run that crashes after a failed Ensure is still KO with the assert listed', async (t) => {
  withHooks(t, {});
  const out = await runScenario('C-03', async () => { await ensure(6, 5); throw new Blocked('later'); }, { ...regOf(), ...CONTROL });
  assert.equal(out.result, 'KO');
  assert.equal(out.control.failed.length, 1);
  assert.equal(out.control.stopped, 'later');
});

test('a control run that crashes with no failed Ensure lists none', async (t) => {
  withHooks(t, {});
  const out = await runScenario('C-04', () => { throw new Error('boom'); }, { ...regOf(), ...CONTROL });
  assert.equal(out.result, 'KO');
  assert.equal(out.why, 'boom');
  assert.deepEqual(out.control.failed, []);
});

test('a control run makes one attempt whatever retries says, and captures no evidence', async (t) => {
  withHooks(t, {});
  let calls = 0, logs = 0;
  const out = await runScenario('C-05', () => { calls++; throw new Blocked('down'); },
    { ...regOf({ retries: 2 }), ...CONTROL, captureServerLogs: () => { logs++; } });
  assert.equal(out.result, 'BLOCKED');
  assert.equal(calls, 1);
  assert.equal(logs, 0);
  assert.equal('evidence' in out, false);
});

for (const control of [undefined, '', '  ', true]) {
  test(`--control with control ${JSON.stringify(control)} is INCONCLUSIVE and never runs the body`, async (t) => {
    withHooks(t, {});
    let ran = false;
    const out = await runScenario('C-06', () => { ran = true; }, { ...regOf(), argv: CONTROL.argv, control });
    assert.equal(out.result, 'INCONCLUSIVE');
    assert.equal(out.why, 'row C-06 declares no control: describe the change in the control key of scenario()');
    assert.equal(ran, false);
  });
}

test('asserts counts the last attempt only', async (t) => {
  withHooks(t, {});
  let calls = 0;
  const out = await runScenario('C-07', async () => { calls++; await ensure(1, 1); await ensure(calls, 2); }, regOf({ retries: 1 }));
  assert.equal(out.result, 'OK');
  assert.equal(out.attempts, 2);
  assert.equal(out.asserts, 2);
});
