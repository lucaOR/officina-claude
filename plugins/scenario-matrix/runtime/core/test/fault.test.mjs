import { test } from 'node:test';
import assert from 'node:assert/strict';
import { race } from '../fault.mjs';

test('race runs n calls concurrently and reports each outcome', async () => {
  let peak = 0, live = 0;
  const out = await race(4, async i => {
    live++; peak = Math.max(peak, live);
    await new Promise(r => setTimeout(r, 20));
    live--;
    if (i === 2) throw new Error('boom');
    return i;
  });
  assert.equal(out.length, 4);
  assert.equal(peak, 4, 'all four must overlap');
  assert.deepEqual(out.map(r => r.ok), [true, true, false, true]);
  assert.equal(out[2].error, 'boom');
});

test('race reports a non-Error rejection as its string form', async () => {
  const out = await race(1, async () => { throw 'plain'; });
  assert.deepEqual(out, [{ ok: false, error: 'plain' }]);
});
