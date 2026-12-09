// Drives the real scenario() wrapper with a fake app behind an Ability, to pin
// what a Stage gives each attempt: arranging is BLOCKED, evidence comes before
// the cleanups and the discard, and a shared ability is discarded once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ability, Cast, Ensure, equals } from '../screenplay.mjs';
import { __setForTest } from '../ext.mjs';
import { runScenario } from './support/run-scenario.mjs';
import { createFakeApp, OperateTheFakeApp, Start, Press, CurrentScreen } from './support/fake-app.mjs';

const SCREENS = { home: { open: 'inbox' }, inbox: { back: 'home' } };
const newApp = () => createFakeApp({ screens: SCREENS, start: 'home' });
const rowOf = id => ({ row: () => ({ id }) });
const withCast = (t, cast, extra = {}) => t.after(__setForTest({ hooks: { cast }, adapters: {}, providers: {}, ...extra }));
const castOf = app => Cast.of({ admin: actor => actor.whoCan(OperateTheFakeApp.using(app)) });

test('a row driving the fake app through an actor is OK', async (t) => {
  const app = newApp();
  withCast(t, castOf(app));
  const out = await runScenario('F-01', async ctx => {
    const admin = ctx.actorCalled('admin');
    await admin.attemptsTo(Start.theApp(), Press.the('open'), Ensure.that(CurrentScreen.name(), equals('inbox')));
  }, { registry: () => rowOf('F-01') });
  assert.equal(out.result, 'OK');
  assert.deepEqual(app.log, ['discard']);
});

test('a failure inside arrange is BLOCKED', async (t) => {
  const app = newApp();
  app.refuseStart = true;
  withCast(t, castOf(app));
  const out = await runScenario('F-02', async ctx => {
    await ctx.arrange(() => ctx.actorCalled('admin').attemptsTo(Start.theApp()));
  }, { registry: () => rowOf('F-02') });
  assert.equal(out.result, 'BLOCKED');
  assert.match(out.why, /refuses to start/);
});

test('a failed Ensure is KO, and evidence comes before the cleanups and discard', async (t) => {
  const app = newApp();
  withCast(t, castOf(app));
  const out = await runScenario('F-03', async ctx => {
    ctx.cleanups.push(() => app.log.push('cleanup'));
    const admin = ctx.actorCalled('admin');
    await admin.attemptsTo(Start.theApp(), Ensure.that(CurrentScreen.name(), equals('inbox')));
  }, { registry: () => rowOf('F-03') });
  assert.equal(out.result, 'KO');
  assert.deepEqual(app.log, ['evidence', 'cleanup', 'discard']);
});

test('a shared ability whose evidence, cleanup or discard throws leaves the verdict and is discarded once', async (t) => {
  let discardCount = 0;
  class Shared extends Ability {
    evidence() { throw new Error('evidence failed'); }
    discard() { discardCount++; throw new Error('discard failed'); }
  }
  t.after(__setForTest({
    adapters: { fake: { environment: () => new Shared() } },
    hooks: { cast: Cast.of({ admin: actor => actor, guest: actor => actor }), scope: () => 'same' },
    providers: {},
  }));
  const out = await runScenario('F-04', async ctx => {
    ctx.cleanups.push(() => { throw new Error('cleanup failed'); });
    ctx.actorCalled('admin');
    ctx.actorCalled('guest');
    await ctx.actorCalled('admin').attemptsTo(Ensure.that(1, equals(2)));
  }, { registry: () => rowOf('F-04') });
  assert.equal(out.result, 'KO');
  assert.equal(discardCount, 1);
});

test('a cast entry that throws is BLOCKED', async (t) => {
  withCast(t, Cast.of({ admin: () => { throw new Error('no account to give'); } }));
  const out = await runScenario('F-05', ctx => { ctx.actorCalled('admin'); }, { registry: () => rowOf('F-05') });
  assert.equal(out.result, 'BLOCKED');
  assert.match(out.why, /no account to give/);
});

test('a cast entry returning a promise or a non-Actor is INCONCLUSIVE', async (t) => {
  withCast(t, Cast.of({ admin: async actor => actor, guest: () => ({}) }));
  for (const [id, name] of [['F-06a', 'admin'], ['F-06b', 'guest']]) {
    const out = await runScenario(id, ctx => { ctx.actorCalled(name); }, { registry: () => rowOf(id) });
    assert.equal(out.result, 'INCONCLUSIVE');
    assert.ok(out.why.includes(`cast entry ${name} must return`), out.why);
  }
});

test('an actor name the cast does not hold is INCONCLUSIVE', async (t) => {
  withCast(t, castOf(newApp()));
  const out = await runScenario('F-07', ctx => { ctx.actorCalled('stranger'); }, { registry: () => rowOf('F-07') });
  assert.equal(out.result, 'INCONCLUSIVE');
  assert.match(out.why, /stranger is not in the cast/);
});

test('each retry gets a fresh stage, so abilities are discarded per attempt', async (t) => {
  const app = newApp();
  withCast(t, castOf(app));
  let calls = 0;
  const out = await runScenario('F-08', async ctx => {
    calls++;
    await ctx.actorCalled('admin').attemptsTo(Start.theApp());
    if (calls === 1) throw new Error('first attempt fails');
  }, { registry: () => ({ row: () => ({ id: 'F-08', retries: 1 }) }) });
  assert.equal(out.result, 'OK');
  assert.equal(app.log.filter(entry => entry === 'discard').length, 2);
});
