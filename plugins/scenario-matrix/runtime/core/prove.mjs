#!/usr/bin/env node
// The red-proof gate: `node _lib/prove.mjs <epic> <id>` runs a compiled script
// as it is, then with its claim made false (--control). Exit 0 means the script
// passed on the product and was then seen to fail, which is what a `verified`
// stamp says. A rehearsal that is not OK keeps its own exit code (result.mjs).
import { spawnSync as realSpawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { EXIT } from './result.mjs';
import { PER_ROW_TIMEOUT_MS, lastJsonLine, whyNoResultLine } from './run.mjs';
import { SCRIPTS, isMain } from './paths.mjs';

// The rehearsal is OK but the red proof is missing. It sits after result.mjs's codes.
export const NOT_PROVED = 6;
const USAGE = 64;

const notProved = (message, code = NOT_PROVED) => ({ code, message: `not proved: ${message}` });

// null means the rehearsal is good and the control run decides.
export function rehearsalVerdict({ result, why, asserts }) {
  if (result !== 'OK') return notProved(`the rehearsal is ${result}: ${why}`, EXIT[result] ?? EXIT.BLOCKED);
  if (!asserts) return notProved('no assert ran');
  return null;
}

// `rehearsed` is how many asserts the rehearsal ran: fewer here means some were never reached.
export function controlVerdict({ result, why, control }, rehearsed = 0) {
  if (result === 'OK') return notProved(`the script passes with its claim made false (${control?.change})`);
  // A crash is not a red proof: only an assert that failed shows the script can tell.
  if (result !== 'KO' || !control?.failed?.length) {
    return notProved(`the control run ended ${result} with no failed assert: ${why}`);
  }
  const { change, failed, held, stopped } = control;
  const ran = failed.length + held.length;
  return {
    code: 0,
    message: [
      `proved: ${failed.length} of ${ran} asserts failed with the claim made false (${change})`,
      ...failed.map(line => `  failed: ${line}`),
      ...held.map(line => `  held, review: ${line}`),
      ...(stopped ? [`  stopped, review: ${stopped}`] : []),
      ...(ran < rehearsed ? [`  not reached, review: the rehearsal ran ${rehearsed} asserts, the control run ${ran}`] : []),
    ].join('\n'),
  };
}

export function prove(argv = process.argv, {
  spawnSync = realSpawnSync, scriptsRoot = SCRIPTS, log = console.log, error = console.error,
} = {}) {
  const [epic, id, ...extra] = argv.slice(2);
  if (!epic || !id || extra.length) {
    error('usage: prove.mjs <epic> <id>');
    return USAGE;
  }
  const script = join(scriptsRoot, epic, `${id}.mjs`);
  if (!existsSync(script)) {
    error(`no script at ${script}: compile the row first`);
    return USAGE;
  }

  // The script's own output is passed through, so the author can read both runs.
  const run = (...flags) => {
    const r = spawnSync(process.execPath, [script, ...flags], {
      encoding: 'utf8', timeout: PER_ROW_TIMEOUT_MS, stdio: ['inherit', 'pipe', 'inherit'],
    });
    process.stdout.write(r.stdout ?? '');
    return lastJsonLine(r.stdout) ?? { id, result: 'BLOCKED', why: whyNoResultLine(r) };
  };

  const rehearsal = run();
  const verdict = rehearsalVerdict(rehearsal) ?? controlVerdict(run('--control'), rehearsal.asserts);
  log(verdict.message);
  return verdict.code;
}

// exitCode and not exit(): the output above may still be draining into a pipe.
if (isMain(import.meta.url)) process.exitCode = prove();
