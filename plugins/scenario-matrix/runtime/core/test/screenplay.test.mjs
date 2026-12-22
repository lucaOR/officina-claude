// The Screenplay core: actors, abilities, activities, questions, the cast,
// notes, Ensure and the Stage that scenario() builds per attempt. Every
// ability here is a fake declared in this file, because the core names no
// technology.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Ko, Blocked, Inconclusive } from '../errors.mjs';
import { takeTimings } from '../timing.mjs';
import {
  Actor, Ability, Interaction, Task, Question, Cast, TakeNotes, notes,
  Ensure, equals, includes, matches, isTrue, arrange, Stage, leverContext, drainCleanups,
  newLedger, withLedger, inControlRun,
} from '../screenplay.mjs';

class FakeAbility extends Ability {
  static adapter = 'fake';
  constructor(tag = 'x') { super(); this.tag = tag; this.discards = 0; this.evidenceCalls = 0; }
  discard() { this.discards += 1; }
  evidence() { this.evidenceCalls += 1; return null; }
}
class Bare extends Ability {}

const inconclusive = message => e => e instanceof Inconclusive && e.message === message;

test('attemptsTo runs activities in order and times a Task under its description', async () => {
  takeTimings();
  const order = [];
  const ann = new Actor('ann');
  await ann.attemptsTo(
    Task.where('open the store', Interaction.where('a', () => order.push('a')), Interaction.where('b', () => order.push('b'))),
  );
  assert.deepEqual(order, ['a', 'b']);
  assert.ok(Object.keys(takeTimings()).includes('open the store'));
});

test('whoCan refuses a second ability of the same class', () => {
  const ann = new Actor('ann').whoCan(new FakeAbility());
  assert.throws(() => ann.whoCan(new FakeAbility()), inconclusive('ann already has FakeAbility'));
});

test('abilityTo names the missing ability and its adapter', () => {
  assert.throws(() => new Actor('ann').abilityTo(FakeAbility),
    inconclusive('ann cannot FakeAbility (the fake adapter): give it to ann in the cast'));
});

test('abilityTo omits the adapter when the class declares none', () => {
  assert.throws(() => new Actor('ann').abilityTo(Bare),
    inconclusive('ann cannot Bare: give it to ann in the cast'));
});

test("Ability.as returns the actor's own instance", () => {
  const mine = new FakeAbility('mine');
  const ann = new Actor('ann').whoCan(mine);
  assert.equal(FakeAbility.as(ann), mine);
  assert.deepEqual(ann.abilities(), [mine]);
});

test('initialise runs once before the first activity; Ko and untyped throws become Blocked, Inconclusive stays', async () => {
  let runs = 0;
  class Warm extends Ability {
    #ready = false;
    isInitialised() { return this.#ready; }
    initialise() { runs += 1; this.#ready = true; }
  }
  const ann = new Actor('ann').whoCan(new Warm());
  const noop = Interaction.where('noop', () => {});
  await ann.attemptsTo(noop);
  await ann.attemptsTo(noop);
  await ann.answer(1);
  assert.equal(runs, 1);

  const failing = error => class extends Ability { initialise() { throw error; } };
  for (const thrown of [new Ko('boom'), new Error('boom'), 'boom']) {
    const Cls = failing(thrown);
    await assert.rejects(new Actor('bob').whoCan(new Cls()).attemptsTo(noop),
      e => e instanceof Blocked && e.message === 'boom');
  }
  for (const E of [Inconclusive, Blocked]) {
    const Cls = failing(new E('kept'));
    await assert.rejects(new Actor('bob').whoCan(new Cls()).answer(1),
      e => e instanceof E && e.message === 'kept');
  }
});

test('answer takes a question or a plain value', async () => {
  const ann = new Actor('ann');
  assert.equal(await ann.answer(Question.about('the answer', actor => actor.name)), 'ann');
  assert.equal(await ann.answer(7), 7);
  assert.equal(await ann.answer(Promise.resolve(8)), 8);
});

test('Ensure.that throws Ko with the description, the expectation and the actual value', async () => {
  const ann = new Actor('ann');
  const status = Question.about('the status', () => 200);
  await assert.rejects(ann.attemptsTo(Ensure.that(status, equals(404))),
    e => e instanceof Ko && e.message === 'the status: expected equal to 404, got 200');
  await assert.rejects(ann.attemptsTo(Ensure.that({ a: 1 }, equals({ a: 2 }))),
    e => e instanceof Ko && e.message === '{"a":1}: expected equal to {"a":2}, got {"a":1}');
  await ann.attemptsTo(Ensure.that(status, equals(200)));
});

test('equals compares deeply; includes works on strings and arrays; matches takes a RegExp; isTrue accepts only true', () => {
  assert.ok(equals({ a: [1, { b: 2 }] }).test({ a: [1, { b: 2 }] }));
  assert.ok(!equals({ a: 1 }).test({ a: '1' }));
  assert.ok(includes('ell').test('hello'));
  assert.ok(!includes('xyz').test('hello'));
  assert.ok(includes({ k: 1 }).test([{ k: 1 }, 2]));
  assert.ok(!includes(3).test([1, 2]));
  assert.ok(!includes(1).test(42));
  assert.ok(matches(/^h/).test('hello'));
  assert.ok(!matches(/^h/).test(5));
  assert.ok(isTrue().test(true));
  assert.ok(!isTrue().test(1));
  assert.equal(equals(1).description, 'equal to 1');
  assert.equal(includes('a').description, 'including "a"');
  assert.equal(matches(/a+/).description, 'matching /a+/');
  assert.equal(isTrue().description, 'true');
});

test('notes carry a value between steps and a missing note is Inconclusive', async () => {
  const ann = new Actor('ann').whoCan(TakeNotes.usingAnEmptyNotepad());
  await ann.attemptsTo(notes().set('order-id', 'A7'));
  assert.equal(await ann.answer(notes().get('order-id')), 'A7');
  await assert.rejects(ann.answer(notes().get('missing')), inconclusive('note missing was never taken'));
  await assert.rejects(new Actor('bob').answer(notes().get('x')),
    inconclusive('bob cannot TakeNotes: give it to bob in the cast'));
});

test('Cast lists its names and refuses an unknown name, a promise and a non-Actor', () => {
  const cast = Cast.of({
    admin: actor => actor.whoCan(new FakeAbility()),
    lazy: async actor => actor,
    other: () => ({}),
  });
  assert.deepEqual(cast.names(), ['admin', 'lazy', 'other']);
  const ctx = { row: {}, reg: {}, scope: {} };
  const admin = cast.prepare(new Actor('admin'), ctx);
  assert.ok(admin instanceof Actor);
  assert.equal(admin.abilities().length, 1);
  assert.throws(() => cast.prepare(new Actor('nobody'), ctx),
    inconclusive('nobody is not in the cast [admin, lazy, other]'));
  assert.throws(() => cast.prepare(new Actor('lazy'), ctx),
    inconclusive('cast entry lazy must return the actor, not a promise'));
  assert.throws(() => cast.prepare(new Actor('other'), ctx),
    inconclusive('cast entry other must return the actor it was given'));
});

test('a throw inside a cast entry propagates unchanged from Cast.prepare', () => {
  const boom = new Ko('entry failed');
  const cast = Cast.of({ ann: () => { throw boom; } });
  assert.throws(() => cast.prepare(new Actor('ann'), { row: {}, reg: {}, scope: {} }), e => e === boom);
});

test('dismiss discards a shared ability once and swallows a throwing discard', async () => {
  const shared = new FakeAbility();
  class Thrower extends Ability { discard() { throw new Error('discard failed'); } }
  const ann = new Actor('ann').whoCan(shared, new Thrower());
  const bob = new Actor('bob').whoCan(shared);
  await ann.dismiss();
  await bob.dismiss();
  await ann.dismiss();
  assert.equal(shared.discards, 1);
});

test('arrange turns Ko and untyped throws into Blocked and keeps Blocked and Inconclusive', async () => {
  assert.equal(await arrange(async () => 5), 5);
  for (const thrown of [new Ko('x'), new Error('x')]) {
    await assert.rejects(arrange(() => { throw thrown; }), e => e instanceof Blocked && e.message === 'x');
  }
  for (const E of [Blocked, Inconclusive]) {
    await assert.rejects(arrange(() => { throw new E('y'); }), e => e instanceof E && e.message === 'y');
  }
});

const stageOf = (over = {}) => new Stage({
  row: { id: 'r1' },
  reg: {},
  cast: Cast.of({ admin: a => a, guest: a => a, other: a => a }),
  scopeOf: () => ({}),
  environment: [],
  coreAbilities: () => [],
  ...over,
});

test('Stage caches an actor per name and retypes a cast or scope throw as Blocked', () => {
  const stage = stageOf();
  assert.equal(stage.actorCalled('admin'), stage.actorCalled('admin'));
  assert.notEqual(stage.actorCalled('guest'), stage.actorCalled('admin'));
  assert.throws(() => stage.actorCalled('nobody'), e => e instanceof Inconclusive);

  const scopeBoom = stageOf({ scopeOf: () => { throw new Ko('no scope'); } });
  assert.throws(() => scopeBoom.actorCalled('admin'), e => e instanceof Blocked && e.message === 'no scope');
  const castBoom = stageOf({ cast: Cast.of({ admin: () => { throw new Error('bad entry'); } }) });
  assert.throws(() => castBoom.actorCalled('admin'), e => e instanceof Blocked && e.message === 'bad entry');
});

test('Stage orders scope, cast entry, environment abilities, then core abilities', () => {
  const calls = [];
  class Env extends Ability {}
  class Core extends Ability {}
  const stage = stageOf({
    scopeOf: ({ row, actorName }) => { calls.push(`scope ${actorName} ${row.id}`); return { t: 'a' }; },
    cast: Cast.of({ admin: (a, { scope, row }) => { calls.push(`cast ${scope.t} ${row.id}`); return a; } }),
    environment: [{ adapter: 'env', fn: (scope, { row }) => { calls.push(`env ${scope.t} ${row.id}`); return new Env(); } }],
    coreAbilities: () => { calls.push('core'); return [new Core()]; },
  });
  const admin = stage.actorCalled('admin');
  assert.deepEqual(calls, ['scope admin r1', 'cast a r1', 'env a r1', 'core']);
  assert.deepEqual(admin.abilities().map(a => a.constructor), [Env, Core]);
});

test('Stage shares an environment ability between actors with an equal scope only', () => {
  let made = 0;
  const stage = stageOf({
    scopeOf: ({ actorName }) => ({ t: actorName === 'other' ? 'b' : 'a' }),
    environment: [{ adapter: 'fake', fn: () => { made += 1; return new FakeAbility(); } }],
  });
  const admin = stage.actorCalled('admin');
  const guest = stage.actorCalled('guest');
  const other = stage.actorCalled('other');
  assert.equal(made, 2);
  assert.equal(FakeAbility.as(admin), FakeAbility.as(guest));
  assert.notEqual(FakeAbility.as(admin), FakeAbility.as(other));
});

test('Stage skips an environment ability the actor already has', () => {
  const own = new FakeAbility('own');
  const stage = stageOf({
    cast: Cast.of({ admin: a => a.whoCan(own) }),
    environment: [{ adapter: 'fake', fn: () => new FakeAbility('env') }],
  });
  assert.equal(FakeAbility.as(stage.actorCalled('admin')), own);
  assert.equal(stage.actorCalled('admin').abilities().length, 1);
});

test('Stage.evidence asks every distinct ability once and returns the first non-null', async () => {
  const shared = new FakeAbility();
  class Throws extends Ability { evidence() { throw new Error('no evidence'); } }
  class Gives extends Ability { evidence(dir) { return `${dir}/shot`; } }
  const stage = stageOf({
    cast: Cast.of({ admin: a => a.whoCan(shared, new Throws()), guest: a => a.whoCan(shared, new Gives()) }),
  });
  stage.actorCalled('admin');
  stage.actorCalled('guest');
  assert.equal(await stage.evidence('out'), 'out/shot');
  assert.equal(shared.evidenceCalls, 1);
  assert.equal(await stageOf().evidence('out'), null);
});

test('Stage.dismiss discards environment instances no actor received', async () => {
  const instances = [];
  const own = new FakeAbility('own');
  const stage = stageOf({
    cast: Cast.of({ admin: a => a.whoCan(own), guest: a => a }),
    environment: [{ adapter: 'fake', fn: () => { const i = new FakeAbility('env'); instances.push(i); return i; } }],
  });
  stage.actorCalled('admin'); // skipped: it already has a FakeAbility, so its instance is left over
  const guest = stage.actorCalled('guest'); // shares the cached instance
  assert.equal(instances.length, 1);
  assert.equal(FakeAbility.as(guest), instances[0]);
  await stage.dismiss();
  assert.equal(own.discards, 1);
  assert.equal(instances[0].discards, 1);

  const lone = stageOf({
    cast: Cast.of({ admin: a => a.whoCan(new FakeAbility('own')) }),
    environment: [{ adapter: 'fake', fn: () => { const i = new FakeAbility('env'); instances.push(i); return i; } }],
  });
  lone.actorCalled('admin');
  await lone.dismiss();
  assert.equal(instances[1].discards, 1);
});

test('Stage retypes an untyped throw from an environment fn or a core ability factory as Blocked', () => {
  const envBoom = stageOf({ environment: [{ adapter: 'fake', fn: () => { throw new Error('env down'); } }] });
  assert.throws(() => envBoom.actorCalled('admin'), e => e instanceof Blocked && e.message === 'env down');
  const coreBoom = stageOf({ coreAbilities: () => { throw new Ko('core down'); } });
  assert.throws(() => coreBoom.actorCalled('admin'), e => e instanceof Blocked && e.message === 'core down');
});

test('Stage skips a core ability the actor already has', () => {
  const own = TakeNotes.usingAnEmptyNotepad();
  const stage = stageOf({
    cast: Cast.of({ admin: a => a.whoCan(own) }),
    coreAbilities: () => [TakeNotes.usingAnEmptyNotepad()],
  });
  const admin = stage.actorCalled('admin');
  assert.equal(TakeNotes.as(admin), own);
  assert.equal(admin.abilities().length, 1);
});

// --- the private context an ability hands to levers that take one ------------

test('leverContext holds the epic, the id and an empty list of cleanups', () => {
  const ctx = leverContext({ epic: 'E1', id: 'R-01' });
  assert.deepEqual(ctx, { epic: 'E1', id: 'R-01', cleanups: [] });
});

test('drainCleanups runs the cleanups in reverse, and a throw does not stop the rest', async () => {
  const ran = [];
  const ctx = leverContext({ epic: 'E1', id: 'R-01' });
  ctx.cleanups.push(() => ran.push('first'), () => { throw new Error('boom'); }, async () => ran.push('third'));
  const mark = await drainCleanups(ctx);
  assert.deepEqual(ran, ['third', 'first']);
  assert.equal(mark, 3);
  assert.equal(ctx.cleanups.length, 3, 'the record of what was registered is kept');
});

test('drainCleanups from a mark runs only what was registered after it', async () => {
  const ran = [];
  const ctx = leverContext({ epic: 'E1', id: 'R-01' });
  ctx.cleanups.push(() => ran.push('a'));
  const mark = await drainCleanups(ctx);
  ctx.cleanups.push(() => ran.push('b'));
  assert.equal(await drainCleanups(ctx, mark), 2);
  assert.deepEqual(ran, ['a', 'b']);
});

const five = Question.about('five', () => 5);

test('a ledger counts each Ensure, and a failed one still throws in a normal run', async () => {
  const ann = new Actor('ann');
  const ledger = newLedger();
  await assert.rejects(withLedger(ledger, () => ann.attemptsTo(
    Ensure.that(five, equals(5)), Ensure.that(five, equals(6)), Ensure.that(five, equals(5)),
  )), Ko);
  assert.deepEqual(ledger, { control: false, asserts: 2, failed: [], held: [] });
});

test('a control ledger records failed and held asserts and lets the body continue', async () => {
  const ann = new Actor('ann');
  const ledger = newLedger({ control: true });
  await withLedger(ledger, () => ann.attemptsTo(Ensure.that(five, equals(6)), Ensure.that(five, equals(5))));
  assert.deepEqual(ledger, {
    control: true,
    asserts: 2,
    failed: ['five: expected equal to 6, got 5'],
    held: ['five: equal to 5'],
  });
});

test('an Ensure inside arrange is not counted, even beside a counted one', async () => {
  const ann = new Actor('ann');
  const ledger = newLedger({ control: true });
  const slow = Question.about('slow', () => new Promise(r => setTimeout(() => r(5), 5)));
  await withLedger(ledger, () => Promise.all([
    arrange(() => ann.attemptsTo(Ensure.that(slow, equals(5)))),
    ann.attemptsTo(Ensure.that(slow, equals(5))),
  ]));
  assert.equal(ledger.asserts, 1);
  await assert.rejects(withLedger(ledger, () => arrange(() => ann.attemptsTo(Ensure.that(five, equals(6))))), Blocked);
  assert.deepEqual(ledger.failed, []);
});

test("an Ensure inside an ability's initialise is not counted", async () => {
  class Checks extends Ability {
    async initialise() { await new Actor('probe').attemptsTo(Ensure.that(five, equals(6))); }
  }
  const ann = new Actor('ann').whoCan(new Checks());
  const ledger = newLedger({ control: true });
  await assert.rejects(withLedger(ledger, () => ann.attemptsTo(Ensure.that(five, equals(5)))), Blocked);
  assert.equal(ledger.asserts, 0);
  assert.deepEqual(ledger.failed, []);
});

test('inControlRun is true under a control ledger only, arrange included', async () => {
  assert.equal(inControlRun(), false);
  assert.equal(withLedger(newLedger(), inControlRun), false);
  assert.equal(withLedger(newLedger({ control: true }), inControlRun), true);
  assert.equal(await withLedger(newLedger({ control: true }), () => arrange(inControlRun)), true);
});

test('inControlRun is false inside arrange when no ledger is open', async () => {
  assert.equal(await arrange(inControlRun), false);
});

test('a value JSON cannot serialise never breaks an assert', async () => {
  const ann = new Actor('ann');
  const rows = Question.about('rows', () => [{ n: 1 }, { n: 2n }]);
  const ledger = newLedger();
  await withLedger(ledger, () => ann.attemptsTo(Ensure.that(rows, includes({ n: 1 }))));
  assert.equal(ledger.asserts, 1);
  const control = newLedger({ control: true });
  await withLedger(control, () => ann.attemptsTo(Ensure.that([2n], includes(2n)), Ensure.that(rows, includes(3))));
  assert.deepEqual(control.held, ['[ 2n ]: including 2n']);
  assert.deepEqual(control.failed, ['rows: expected including 3, got [ { n: 1 }, { n: 2n } ]']);
});

test('a passing assert in a normal run does not serialise the value', async () => {
  let serialised = 0;
  const big = Question.about('big', () => ({ toJSON() { serialised++; return 'big'; } }));
  const any = { description: 'anything', test: () => true };
  await withLedger(newLedger(), () => new Actor('ann').attemptsTo(Ensure.that(big, any)));
  assert.equal(serialised, 0);
});
