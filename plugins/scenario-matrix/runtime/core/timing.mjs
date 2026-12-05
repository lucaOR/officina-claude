// Per-phase wall-clock accounting for one scenario process.
//
// A row's single `ms` says how long it took, never where the time went, so a
// slow sweep could only be guessed at. timed() names a span; scenario.mjs
// wraps its own phases in it (gate, reset, body, evidence, cleanup), reset.mjs
// each reset step, and each adapter its own expensive calls. The result line
// then carries the tally as `phases`.
//
// A span started inside another is recorded under the parent's path
// ("body/query"), so the same call is told apart by where it ran: a query in a
// reset step and one in the script body are different costs. The parent comes
// from AsyncLocalStorage, not from a stack: a body that awaits two things at
// once (an action racing a wait for its response) would interleave a stack and
// file a span under whichever sibling happened to start last.
//
// A parent's span includes its children's. Concurrent children can add up to
// more than their parent, since each one counts its own wall clock.
//
// The tally is module state, and that is deliberate: every compiled script is
// its own process, so one process holds exactly one row's spans. takeTimings()
// hands them over and clears them.
import { AsyncLocalStorage } from 'node:async_hooks';

const parent = new AsyncLocalStorage();
const spans = new Map();

export async function timed(label, fn) {
  const above = parent.getStore();
  const path = above ? `${above}/${label}` : label;
  const started = performance.now(); // monotonic: Date.now() can step backwards when WSL2 resyncs its clock
  try {
    return await parent.run(path, fn);
  } finally {
    spans.set(path, (spans.get(path) ?? 0) + performance.now() - started);
  }
}

export function takeTimings() {
  const out = {};
  for (const [path, ms] of spans) out[path] = Math.round(ms);
  spans.clear();
  return out;
}

// Run-level totals for results.json: one sum per label across every row that
// reported phases. A value that is not a finite number is skipped rather than
// summed, since a result line comes from a script's own stdout and one
// off-contract value must not turn a whole total into NaN.
export function phaseTotals(results) {
  const totals = {};
  for (const r of results) {
    for (const [label, ms] of Object.entries(r?.phases ?? {})) {
      if (typeof ms !== 'number' || !Number.isFinite(ms)) continue;
      totals[label] = (totals[label] ?? 0) + ms;
    }
  }
  return totals;
}
