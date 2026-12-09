// The cost of going through an actor: a thousand interactions must not add
// more than 50 ms over a thousand direct calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Actor, Interaction } from '../screenplay.mjs';

const N = 1000;
const RUNS = 5;

async function best(run) {
  let fastest = Infinity;
  for (let i = 0; i < RUNS; i++) {
    const started = performance.now();
    await run();
    fastest = Math.min(fastest, performance.now() - started);
  }
  return fastest;
}

test('1000 interactions through an actor add at most 50 ms over 1000 direct calls', async () => {
  let n = 0;
  const lever = async () => n++;
  const actor = new Actor('ann');
  const bestDirect = await best(async () => { for (let i = 0; i < N; i++) await lever(); });
  const bestActor = await best(async () => {
    for (let i = 0; i < N; i++) await actor.attemptsTo(Interaction.where('tick', () => lever()));
  });
  assert.ok(bestActor - bestDirect <= 50, `overhead ${bestActor - bestDirect} ms`);
});
