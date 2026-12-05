import { mkdir, readdir, readFile, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { archiveRun, listRuns } from "./records.mjs";

const DAY_MS = 86_400_000;
const JOB_FILE = /^(\d{13}-[0-9a-f]{6})\.json$/;

/** When a job's outcome was written: its `at`, else the age of the file. Null when the job has no outcome. */
async function outcomeAt(state, id) {
  const path = join(state, "queue", `${id}.claim`, "outcome.json");
  try {
    const at = Date.parse(String((JSON.parse(await readFile(path, "utf8"))).at));
    return Number.isNaN(at) ? (await stat(path)).mtimeMs : at;
  } catch {
    return await stat(path).then((s) => s.mtimeMs, () => null);
  }
}

/**
 * Moves old records out of the live folders into `<state>/archive/`, so the listings the watcher and the page read every
 * beat stay short. A run is archived when it is closed and ended more than `keepMs` ago. A run that belongs to a queue job
 * goes only together with that job (its file and its claim folder), and only once the job's outcome is that old: a failed
 * or expired job has no outcome, and archiving its runs would turn it back into a claimed job that the watcher runs again.
 * A running run, and a job without an outcome, are never touched. Nothing is deleted and no outcome is written.
 */
export async function pruneState(state, nowMs, keepMs = 14 * DAY_MS) {
  const cutoff = nowMs - keepMs;
  const runs = await listRuns(state);
  const jobIds = new Set();
  try {
    for (const f of await readdir(join(state, "queue"))) {
      const id = JOB_FILE.exec(f)?.[1];
      if (id !== undefined) jobIds.add(id);
    }
  } catch {
    /* no queue folder yet */
  }

  const oldJobs = new Set();
  for (const id of jobIds) {
    const at = await outcomeAt(state, id);
    if (at !== null && at < cutoff && !runs.some((r) => r.queueJob === id && r.status === "running")) oldJobs.add(id);
  }

  let nRuns = 0;
  for (const r of runs) {
    if (r.status === "running") continue;
    const owned = r.queueJob !== undefined && jobIds.has(r.queueJob);
    const old = owned ? oldJobs.has(r.queueJob) : Date.parse(r.endedAt ?? r.touchedAt) < cutoff;
    if (!old) continue;
    await archiveRun(state, r.run);
    nRuns += 1;
  }

  let nJobs = 0;
  if (oldJobs.size > 0) await mkdir(join(state, "archive", "queue"), { recursive: true });
  for (const id of oldJobs) {
    // The job file goes first: a claim with no job file is ignored, but a job file with no claim would read as queued and be claimed again.
    await rename(join(state, "queue", `${id}.json`), join(state, "archive", "queue", `${id}.json`));
    await rename(join(state, "queue", `${id}.claim`), join(state, "archive", "queue", `${id}.claim`));
    nJobs += 1;
  }
  return { runs: nRuns, jobs: nJobs };
}
