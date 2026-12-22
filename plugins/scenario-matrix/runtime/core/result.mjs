// The exit-code contract and NDJSON result record every compiled scenario
// script shares. See scenario.mjs for the lifecycle wrapper that produces
// these results.
// 5 is appended rather than slotted in: these codes are the shell contract the
// batch driver and any hand-run `node A-13.mjs; echo $?` depend on, so
// renumbering an existing outcome would silently change what a green run means.
import { config } from './config.mjs';

export const EXIT = Object.freeze({ OK: 0, KO: 1, INCONCLUSIVE: 2, STALE: 3, BLOCKED: 4, SKIPPED: 5 });

export function exitCodeFor(result) {
  if (!(result in EXIT)) throw new Error(`unknown result: ${result}`);
  return EXIT[result];
}

export function buildResult({ id, result, why, evidence, ms, attempts, phases, asserts, control }) {
  const out = { id, result, ms };
  if (why) out.why = why;
  if (evidence) out.evidence = evidence;
  // Only when a retry actually happened (see scenario.mjs's opt-in `retries:`
  // field) — omitted for every row that never declares one, so this stays
  // invisible to the hundreds of existing NDJSON lines that never retry.
  // Load-bearing for triage: without it, a row that needed 2 attempts to pass
  // reads byte-for-byte identical to one that passed clean on the first try,
  // which is exactly the signal a retry policy risks hiding.
  if (attempts > 1) out.attempts = attempts;
  // Where the row's `ms` went (see timing.mjs). Omitted when nothing was
  // timed, so a line from a script built before phases existed and one from a
  // run that timed nothing read the same.
  if (phases && Object.keys(phases).length > 0) out.phases = phases;
  // How many product asserts the last attempt ran, 0 included: a passing row
  // that asserted nothing must be visible. Omitted when no body ran.
  if (typeof asserts === 'number') out.asserts = asserts;
  // Only in a control run: { change, failed, held, stopped? } (see scenario.mjs).
  if (control) out.control = control;
  return out;
}

export function ndjson(result) {
  return JSON.stringify(result);
}

export function evidenceDir(epic, id, date) {
  return `${config().runsDir}/${epic}/${date}/${id}`;
}

export function emit(result) {
  process.stdout.write(`${ndjson(result)}\n`);
}
