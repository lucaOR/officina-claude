import { randomBytes, randomUUID } from "node:crypto";
import { link, mkdir, readFile, readdir, rename, rm, rmdir, stat, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite } from "../store/fsx.mjs";
import { listRuns, } from "./records.mjs";

/** The request a page or a terminal queues. It names an action and where it runs; the plugin's watcher claims it. */

const JOB_ID = /^\d{13}-[0-9a-f]{6}$/;
const JOB_FILE = /^(\d{13}-[0-9a-f]{6})\.json$/;
const CLAIM_DIR = /^(\d{13}-[0-9a-f]{6})\.claim$/;
const STALE_CLAIM_MS = 5 * 60_000;
const MIN_ALIVE_MS = 5000;

const queueDir = (state) => join(state, "queue");
const claimDir = (state, id) => join(queueDir(state), `${id}.claim`);
const code = (e) => (e).code;

/**
 * Renames a folder. On Windows the rename fails with EPERM, EACCES or EBUSY while another call (a second remover writing
 * its outcome, a virus scanner) holds a handle inside it, and the handle is gone a moment later, so those retry briefly.
 */
async function renameDir(from, to) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to);
    } catch (e) {
      if (process.platform !== "win32" || !["EPERM", "EACCES", "EBUSY"].includes(code(e)) || attempt >= 20) throw e;
      await new Promise((done) => setTimeout(done, 25));
    }
  }
}

async function names(dir) {
  try {
    return await readdir(dir);
  } catch (e) {
    if (code(e) === "ENOENT") return [];
    throw e;
  }
}

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch {
    return null;
  }
}

const isRecord = (v) => !!v && typeof v === "object" && !Array.isArray(v);

// The millisecond of the last id this process handed out. Ids sort by their millisecond, and two
// jobs enqueued in the same one would otherwise sort by their random suffix, out of enqueue order.
let lastIdMs = 0;

/** Writes a new job file. The page and any terminal may call it at once: every job has its own file and nothing is rewritten. */
export async function enqueue(state, job) {
  const now = Date.now();
  lastIdMs = now > lastIdMs ? now : lastIdMs + 1;
  const id = `${String(lastIdMs).padStart(13, "0")}-${randomBytes(3).toString("hex")}`;
  const full = { id, ...job, createdAt: new Date().toISOString() };
  await mkdir(queueDir(state), { recursive: true });
  await atomicWrite(join(queueDir(state), `${id}.json`), JSON.stringify(full, null, 2) + "\n");
  return full;
}

/** Null for a missing or unreadable file and for a malformed id (which also rules out path traversal). */
export async function readJob(state, id) {
  if (!JOB_ID.test(id)) return null;
  const parsed = await readJson(join(queueDir(state), `${id}.json`));
  return isRecord(parsed) && parsed.id === id && typeof parsed.action === "string" && typeof parsed.initiative === "string" ? (parsed) : null;
}

async function readOutcome(state, id) {
  const o = await readJson(join(claimDir(state, id), "outcome.json"));
  if (!isRecord(o) || (o.status !== "done" && o.status !== "failed")) return null;
  const d = { status: o.status };
  if (typeof o.note === "string") d.note = o.note;
  if (o.result !== undefined) d.result = o.result;
  return d;
}

/** The first case that matches: an outcome file, a running run, an expired run, closed runs with no outcome, a claim, nothing. */
async function derive(state, id, runs, claimed) {
  const outcome = claimed ? await readOutcome(state, id) : null;
  if (outcome) return outcome;
  const mine = runs.filter((r) => r.queueJob === id);
  if (mine.some((r) => r.status === "running")) return { status: "running" };
  const expired = mine.find((r) => r.status === "expired");
  if (expired) return expired.note === undefined ? { status: "expired" } : { status: "expired", note: expired.note };
  if (mine.length > 0) {
    const note = mine.find((r) => r.status === "failed" && r.note !== undefined)?.note;
    return { status: "failed", note: note ?? "the run closed with no outcome" };
  }
  return { status: claimed ? "claimed" : "queued" };
}

async function claimExists(state, id) {
  return (await stat(claimDir(state, id)).catch(() => null)) !== null;
}

export async function jobStatus(state, id) {
  if ((await readJob(state, id)) === null) return null;
  return { id, ...(await derive(state, id, await listRuns(state), await claimExists(state, id))) };
}

/** Every job, oldest first, with its derived status, note and (for a done job) result. One run listing serves all of them. */
export async function listJobs(state) {
  const files = await names(queueDir(state));
  const claims = new Set(files.map((f) => CLAIM_DIR.exec(f)?.[1]).filter((id) => id !== undefined));
  const ids = files.map((f) => JOB_FILE.exec(f)?.[1]).filter((id) => id !== undefined).sort();
  const runs = await listRuns(state);
  const out = [];
  for (const id of ids) {
    const job = await readJob(state, id);
    if (!job) continue;
    const d = await derive(state, id, runs, claims.has(id));
    out.push({ ...job, status: d.status, ...(d.note !== undefined && { note: d.note }), ...(d.result !== undefined && { result: d.result }) });
  }
  return out;
}

/** Claims the oldest unclaimed job with `mkdir`, which has one winner however many watchers race. */
export async function claimNext(state, owner, nowMs) {
  await mkdir(queueDir(state), { recursive: true });
  const files = await names(queueDir(state));
  const claimed = new Set(files.map((f) => CLAIM_DIR.exec(f)?.[1]));
  const ids = files.map((f) => JOB_FILE.exec(f)?.[1]).filter((id) => id !== undefined && !claimed.has(id)).sort();
  let answered = null;
  for (const id of ids) {
    try {
      await mkdir(claimDir(state, id));
    } catch (e) {
      if (code(e) === "EEXIST") continue;
      throw e;
    }
    await atomicWrite(join(claimDir(state, id), "owner.json"), JSON.stringify({ owner, claimedAt: nowMs }));
    // A job that already has a run or an outcome is answered: keep the new claim folder so its status stays derived from
    // those records, and move on. Residual window: start_run passed its `claimed` check, releaseStaleClaims freed the claim,
    // and a second watcher claimed the job before start_run wrote its run, all within milliseconds of a claim exactly at
    // the TTL. Task 8 narrows it by writing the run record immediately after the check.
    answered ??= new Set((await listRuns(state)).map((r) => r.queueJob));
    if (answered.has(id) || (await readOutcome(state, id))) continue;
    const job = await readJob(state, id);
    if (job) return job;
  }
  return null;
}

/** When a claim was made: its owner.json, else the age of its folder (a claimer that died between mkdir and the write). */
async function claimedAt(state, id) {
  const o = await readJson(join(claimDir(state, id), "owner.json"));
  if (isRecord(o) && typeof o.claimedAt === "number") return o.claimedAt;
  return (await stat(claimDir(state, id)).catch(() => null))?.mtimeMs ?? null;
}

/**
 * Job ids already seen with a run, per state folder. A run is never removed while its job lacks an outcome (prune keeps expired and
 * failed jobs with their runs), so a job seen once with a run stays answered, and a long-lived watcher need not list every run on
 * every beat just because an expired job's claim still reads as open.
 */
const knownWithRun = new Map();

/** Frees a claim that has no outcome, no run and an owner older than `ttlMs`. Returns the freed ids. */
export async function releaseStaleClaims(state, nowMs, ttlMs = STALE_CLAIM_MS) {
  const ids = (await names(queueDir(state))).map((f) => CLAIM_DIR.exec(f)?.[1]).filter((id) => id !== undefined).sort();
  const known = knownWithRun.get(state) ?? new Set();
  knownWithRun.set(state, known);
  // The run listing is the costly read, so it waits until some claim is old enough to free: one with no outcome, not known to
  // have a run, and past the TTL.
  const old = [];
  for (const id of ids) {
    if (known.has(id) || (await readOutcome(state, id))) continue;
    const at = await claimedAt(state, id);
    if (at !== null && nowMs - at > ttlMs) old.push(id);
  }
  if (old.length === 0) return [];
  for (const r of await listRuns(state)) if (r.queueJob !== undefined) known.add(r.queueJob);
  const freed = [];
  for (const id of old) {
    if (known.has(id)) continue;
    await rm(claimDir(state, id), { recursive: true, force: true });
    freed.push(id);
  }
  return freed;
}

/** Queues a copy of a failed or expired job. The old job stays as the record. */
export async function retry(state, id) {
  const job = await readJob(state, id);
  if (!job) throw new Error(`unknown job ${id}`);
  const s = await jobStatus(state, id);
  if (s?.status !== "failed" && s?.status !== "expired") throw new Error(`job ${id} is ${s?.status}, only a failed or expired job can be retried`);
  const { action, initiative, epic, focus, input } = job;
  return enqueue(state, { action, initiative, ...(epic !== undefined && { epic }), ...(focus !== undefined && { focus }), ...(input !== undefined && { input }) });
}

/**
 * Records how a claimed job ended, once: the file is written to a temp name and linked into place, so a reader never sees
 * half of it and a second call finds it taken. False when an outcome already exists. Rejects when the job has no claim.
 */
export async function writeOutcome(state, id, outcome, nowMs) {
  if (!JOB_ID.test(id)) throw new Error(`malformed job id: ${id}`);
  const dir = claimDir(state, id);
  const tmp = join(dir, `.tmp-${randomUUID()}`);
  await writeFile(tmp, JSON.stringify({ ...outcome, at: new Date(nowMs).toISOString() }));
  try {
    await link(tmp, join(dir, "outcome.json"));
    return true;
  } catch (e) {
    if (code(e) === "EEXIST") return false;
    throw e;
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

/**
 * Takes a job out of the queue without deleting it: the job ends failed with `note` (an outcome that already exists is kept)
 * and its file and claim folder move into `<state>/archive/queue/`, job file first, the order prune uses. The claim folder
 * is made first so the watcher can no longer take the job. True when anything moved; false, creating nothing, when neither
 * the job file nor its claim folder is left in `queue/`. A claim folder with no job file is a half-finished move: only it moves.
 */
export async function removeJob(state, id, note, nowMs) {
  if (!JOB_ID.test(id)) throw new Error(`malformed job id: ${id}`);
  const file = join(queueDir(state), `${id}.json`);
  const hasFile = (await stat(file).catch(() => null)) !== null;
  if (!hasFile && !(await claimExists(state, id))) return false;
  const dest = join(state, "archive", "queue");
  await mkdir(dest, { recursive: true });
  // Another remover can take the job at any step below: ENOENT then means it is already gone, not an error.
  try {
    if (hasFile) {
      let made = false;
      try {
        await mkdir(claimDir(state, id));
        made = true;
      } catch (e) {
        if (code(e) !== "EEXIST") throw e;
      }
      // The job file went while this call was getting here: the claim folder just made would be an orphan.
      if (made && (await stat(file).catch(() => null)) === null) {
        await rmdir(claimDir(state, id)).catch(() => {});
        return false;
      }
      await writeOutcome(state, id, { status: "failed", note }, nowMs);
      // A link into the archive fails for all but one remover, on every platform. Two concurrent renames of the
      // same file can both succeed on Windows, so a rename cannot say who took the job.
      try {
        await link(file, join(dest, `${id}.json`));
      } catch (e) {
        if (code(e) === "EEXIST") return false;
        throw e;
      }
      await unlink(file).catch((e) => {
        if (code(e) !== "ENOENT") throw e;
      });
    }
    await renameDir(claimDir(state, id), join(dest, `${id}.claim`));
  } catch (e) {
    if (code(e) === "ENOENT") return false;
    throw e;
  }
  return true;
}

const watcherPath = (state, pid) => join(state, "watchers", `${pid}.json`);

export async function heartbeat(state, pid, nowMs, intervalMs = 1000) {
  await mkdir(join(state, "watchers"), { recursive: true });
  await atomicWrite(watcherPath(state, pid), JSON.stringify({ pid, touchedAt: nowMs, intervalMs }));
}

export async function removeHeartbeat(state, pid) {
  await unlink(watcherPath(state, pid)).catch((e) => {
    if (code(e) !== "ENOENT") throw e;
  });
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return code(e) === "EPERM";
  }
}

/**
 * True when some watcher touched its file recently and its process is alive. Files of dead or stale watchers are removed
 * unless `keep` is set, which the page server uses because it only reads.
 */
export async function watcherAlive(state, nowMs, opts = {}) {
  let alive = false;
  for (const name of await names(join(state, "watchers"))) {
    if (!/^\d+\.json$/.test(name)) continue;
    const path = join(state, "watchers", name);
    const w = await readJson(path);
    const ok =
      isRecord(w) && typeof w.pid === "number" && typeof w.touchedAt === "number" &&
      nowMs - w.touchedAt < Math.max(MIN_ALIVE_MS, 3 * (typeof w.intervalMs === "number" ? w.intervalMs : 0)) &&
      pidAlive(w.pid);
    if (ok) alive = true;
    else if (opts.keep !== true) await unlink(path).catch(() => {});
  }
  return alive;
}
