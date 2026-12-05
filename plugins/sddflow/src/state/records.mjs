import { mkdir, readdir, readFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite } from "../store/fsx.mjs";

/** One tool call of the agent: its name, the input it gave, and whether the tool accepted it. Same shape as `Proposal` in src/actions/runs.mjs, which `src/state` must not import. */

const DEFAULT_TIMEOUT_MS = 30 * 60_000;
const RUN_ID = /^[0-9a-f-]{36}$/;

/** How long a run, and its slot, lives after its last activity; `SDDFLOW_RUN_TIMEOUT_MS` overrides it. */
export function runTimeoutMs(env) {
  const n = Number(env.SDDFLOW_RUN_TIMEOUT_MS);
  return env.SDDFLOW_RUN_TIMEOUT_MS && Number.isFinite(n) && n > 0 ? n : DEFAULT_TIMEOUT_MS;
}

/** Running, and last touched less than `timeoutMs` ago. */
export function isFresh(r, nowMs, timeoutMs) {
  return r.status === "running" && Date.parse(r.touchedAt) + timeoutMs > nowMs;
}

const runPath = (state, id) => join(state, "runs", `${id}.json`);

/** Moves a run's record to `<state>/archive/runs/`. Prune is its only caller. */
export async function archiveRun(state, id) {
  if (!RUN_ID.test(id)) throw new Error(`malformed run id: ${id}`);
  await mkdir(join(state, "archive", "runs"), { recursive: true });
  await rename(runPath(state, id), join(state, "archive", "runs", `${id}.json`));
}

export async function writeRun(state, r) {
  if (!RUN_ID.test(r.run)) throw new Error(`malformed run id: ${r.run}`);
  await mkdir(join(state, "runs"), { recursive: true });
  await atomicWrite(runPath(state, r.run), JSON.stringify(r, null, 2) + "\n");
}

/** Null for a missing or unreadable file and for a malformed id (which also rules out path traversal). */
export async function readRun(state, id) {
  if (!RUN_ID.test(id)) return null;
  try {
    const parsed = JSON.parse(await readFile(runPath(state, id), "utf8"));
    return parsed && typeof parsed === "object" ? (parsed) : null;
  } catch {
    return null;
  }
}

const chains = new Map();

/**
 * Read-modify-write of one record. Calls for one run id run one after another in this process, each reading the
 * record fresh from disk. A callback that throws or rejects leaves the file untouched.
 */
export function updateRun(state, id, fn) {
  const key = `${state}\0${id}`;
  const step = async () => {
    const r = await readRun(state, id);
    if (!r) throw new Error(`run ${id} is missing or unreadable`);
    await fn(r);
    await writeRun(state, r);
    return r;
  };
  const prev = chains.get(key) ?? Promise.resolve();
  const next = prev.then(step, step);
  const tail = next.catch(() => {});
  chains.set(key, tail);
  void tail.then(() => {
    if (chains.get(key) === tail) chains.delete(key);
  });
  return next;
}

/** Every readable record, newest `startedAt` first. */
export async function listRuns(state) {
  let names;
  try {
    names = await readdir(join(state, "runs"));
  } catch {
    return [];
  }
  const runs = [];
  for (const name of names) {
    const m = /^([0-9a-f-]{36})\.json$/.exec(name);
    const r = m ? await readRun(state, m[1]) : null;
    if (r) runs.push(r);
  }
  return runs.sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt));
}
