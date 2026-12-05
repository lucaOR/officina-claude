import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { pageAlive } from "./page-info.mjs";
import { stateDir, projectOf, } from "./paths.mjs";
import { expireStale } from "./expire.mjs";
import { pruneState } from "./prune.mjs";
import { claimNext, heartbeat, releaseStaleClaims, removeHeartbeat } from "./queue.mjs";
import { runTimeoutMs } from "./records.mjs";

const DEFAULT_INTERVAL_MS = 1000;
const DEFAULT_MAX_WAIT_MS = 3_300_000;
/** Expiring lists every run record, so it runs at most this often rather than every beat. */
const EXPIRE_EVERY_MS = 30_000;
/** Without /proc, each page check runs `ps`, so the page is checked on the first beat and then every this many beats. */
const PAGE_EVERY_BEATS = 5;

function positive(name, value, fallback) {
  if (value === undefined) return fallback;
  const n = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(n) || n <= 0) throw new Error(`${name} must be a positive whole number of milliseconds`);
  return n;
}

/**
 * Waits for a queued job: at start it archives old records, then each beat it refreshes its heartbeat, expires runs with
 * no activity (every 30 s), frees stale claims and tries to claim; the page is checked every fifth beat. Prints
 * `{"job":"<id>"}` on a claim and `{"idle":true}` at the max wait, both with exit 0. With `--with-page` it also ends when no
 * page server is alive for the project: it prints `{"stopped":true}` and exits 4. Nothing else goes to stdout.
 */
export async function main(argv, env) {
  let project;
  let intervalMs;
  let maxWaitMs;
  let withPage;
  try {
    const { values } = parseArgs({
      args: argv,
      options: { project: { type: "string" }, "interval-ms": { type: "string" }, "max-wait-ms": { type: "string" }, "with-page": { type: "boolean" } },
      strict: true,
      allowPositionals: false,
    });
    project = values.project ?? projectOf(env, process.cwd());
    intervalMs = positive("--interval-ms", values["interval-ms"], DEFAULT_INTERVAL_MS);
    withPage = values["with-page"] === true;
    maxWaitMs = positive("--max-wait-ms", values["max-wait-ms"], DEFAULT_MAX_WAIT_MS);
  } catch (e) {
    process.stderr.write(`watch: ${(e).message.split("\n")[0]}\n`);
    return 2;
  }
  const state = stateDir(project, env);
  const startedAt = Date.now();
  let expiredAt = -Infinity;
  let beats = 0;
  try {
    await pruneState(state, startedAt).catch((e) => process.stderr.write(`watch: prune failed: ${(e).message}\n`));
    for (;;) {
      const now = Date.now();
      await heartbeat(state, process.pid, now, intervalMs);
      if (now - expiredAt >= EXPIRE_EVERY_MS) {
        expiredAt = now;
        await expireStale(state, now, runTimeoutMs(env)).catch((e) => process.stderr.write(`watch: expire failed: ${(e).message}\n`));
      }
      await releaseStaleClaims(state, now);
      const job = await claimNext(state, `watch-${process.pid}`, now);
      if (job) {
        process.stdout.write(`${JSON.stringify({ job: job.id })}\n`);
        return 0;
      }
      if (withPage && beats++ % PAGE_EVERY_BEATS === 0 && !(await pageAlive(state))) {
        process.stdout.write(`${JSON.stringify({ stopped: true })}\n`);
        return 4;
      }
      const left = maxWaitMs - (now - startedAt);
      if (left <= 0) break;
      await sleep(Math.min(intervalMs, left));
    }
    process.stdout.write(`${JSON.stringify({ idle: true })}\n`);
    return 0;
  } finally {
    await removeHeartbeat(state, process.pid);
  }
}
