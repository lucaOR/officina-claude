// Per-phase wall-clock accounting for one scenario process: timed() spans,
// their nesting, and the run-level totals results.json carries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { timed, takeTimings, phaseTotals } from '../timing.mjs';

const sleep = ms => new Promise(r => setTimeout(r, ms));

test('timed() returns what its function returns and records the span under its label', async () => {
  takeTimings();
  const out = await timed('body', async () => { await sleep(20); return 42; });
  assert.equal(out, 42);
  const t = takeTimings();
  assert.deepEqual(Object.keys(t), ['body']);
  assert.ok(t.body >= 15, `body span ${t.body}ms should cover the 20ms sleep`);
});

test('takeTimings() hands the spans over once and starts a fresh tally', async () => {
  takeTimings();
  await timed('reset', () => {});
  assert.deepEqual(Object.keys(takeTimings()), ['reset']);
  assert.deepEqual(takeTimings(), {});
});

test('a span inside another is recorded under its parent path', async () => {
  takeTimings();
  await timed('reset', () => timed('baseline', () => sleep(5)));
  assert.deepEqual(Object.keys(takeTimings()).sort(), ['reset', 'reset/baseline']);
});

test('concurrent spans keep their own parent, not whichever started last', async () => {
  takeTimings();
  await Promise.all([
    timed('body', async () => { await sleep(10); await timed('work', () => sleep(5)); }),
    timed('cleanup', async () => { await sleep(5); await timed('work', () => sleep(10)); }),
  ]);
  assert.deepEqual(Object.keys(takeTimings()).sort(), ['body', 'body/work', 'cleanup', 'cleanup/work']);
});

test('a label used twice under the same parent accumulates into one total', async () => {
  takeTimings();
  await timed('body', async () => {
    await timed('work', () => sleep(10));
    await timed('work', () => sleep(10));
  });
  const t = takeTimings();
  assert.ok(t['body/work'] >= 15, `two 10ms work spans should add up, got ${t['body/work']}ms`);
});

test('a throwing function still records its span and the error propagates unchanged', async () => {
  takeTimings();
  const boom = new Error('boom');
  await assert.rejects(() => timed('body', async () => { await sleep(5); throw boom; }), err => err === boom);
  assert.deepEqual(Object.keys(takeTimings()), ['body']);
});

test('a synchronous function is timed too', async () => {
  takeTimings();
  assert.equal(await timed('gate', () => 'sync'), 'sync');
  assert.deepEqual(Object.keys(takeTimings()), ['gate']);
});

test('takeTimings() rounds to whole milliseconds', async () => {
  takeTimings();
  await timed('body', () => sleep(3));
  const { body } = takeTimings();
  assert.equal(Number.isInteger(body), true);
});

test('phaseTotals() sums each label across rows and skips rows that carry no phases', () => {
  const totals = phaseTotals([
    { id: 'A-01', result: 'OK', ms: 30, phases: { reset: 10, body: 20, 'body/work': 5 } },
    { id: 'A-02', result: 'BLOCKED', why: 'uncompiled' },
    { id: 'A-03', result: 'KO', ms: 12, phases: { reset: 4, body: 8 } },
  ]);
  assert.deepEqual(totals, { reset: 14, body: 28, 'body/work': 5 });
});

test('phaseTotals() ignores a non-numeric phase value instead of turning the total into NaN', () => {
  const totals = phaseTotals([
    { id: 'A-01', result: 'OK', phases: { body: 20 } },
    { id: 'A-02', result: 'OK', phases: { body: 'fast' } },
  ]);
  assert.deepEqual(totals, { body: 20 });
});
