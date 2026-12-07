import { randomUUID } from "node:crypto";
import { link, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite } from "../store/fsx.mjs";
import { slotKey } from "./paths.mjs";
import { runTimeoutMs } from "./records.mjs";

export class SlotBusyError extends Error {
  holds;
  constructor(holds) {
    super(`${holds ?? "a run"} is already ${holds ? "running" : "active"} for this initiative`);
    this.name = "SlotBusyError";
    this.holds = holds;
  }
}

const slotPath = (state, initDir) => join(state, "slots", `${slotKey(initDir)}.json`);

function parseHolder(text) {
  try {
    const h = JSON.parse(text);
    if (!h || typeof h !== "object") return null;
    const { job, holds, touchedAt } = h;
    if (typeof job !== "string" || typeof touchedAt !== "string" || Number.isNaN(Date.parse(touchedAt))) return null;
    return { job, holds: typeof holds === "string" ? holds : null, touchedAt };
  } catch {
    return null;
  }
}

const isStale = (h, nowMs) => !h || Date.parse(h.touchedAt) + runTimeoutMs(process.env) <= nowMs;
const code = (e) => (e).code;

async function readText(path) {
  try {
    return await readFile(path, "utf8");
  } catch (e) {
    if (code(e) === "ENOENT") return null;
    throw e;
  }
}

/** Writes the holder to a temp file and links it into place, so a reader never sees a half-written holder. False when the slot is taken. */
async function create(state, path, holder) {
  const tmp = join(state, "slots", `.tmp-${randomUUID()}`);
  await writeFile(tmp, JSON.stringify(holder));
  try {
    await link(tmp, path);
    return true;
  } catch (e) {
    if (code(e) === "EEXIST") return false;
    throw e;
  } finally {
    await unlink(tmp).catch(() => {});
  }
}

const holdsOf = (text) => (text === null ? null : (parseHolder(text)?.holds ?? null));

/** Takes the one slot of the initiative for `job`, reclaiming a holder idle for the timeout. Throws SlotBusyError otherwise. */
export async function acquireSlot(state, initDir, job, holds, nowMs) {
  const path = slotPath(state, initDir);
  await mkdir(join(state, "slots"), { recursive: true });
  const holder = { job, holds, touchedAt: new Date(nowMs).toISOString() };
  if (await create(state, path, holder)) return;

  const H = await readText(path);
  if (H === null) throw new SlotBusyError(null);
  const parsed = parseHolder(H);
  if (!isStale(parsed, nowMs)) throw new SlotBusyError(parsed?.holds ?? null);

  const moved = `${path}.stale-${randomUUID()}`;
  try {
    await rename(path, moved);
  } catch (e) {
    if (code(e) === "ENOENT") throw new SlotBusyError(null);
    throw e;
  }
  const M = await readText(moved);
  // Two reclaimers can both "win" the rename on Windows, where a rename follows the file to whichever name moved it
  // last. The one whose moved file is gone lost, so the slot is busy for it.
  if (M === null) throw new SlotBusyError(null);
  if (M === H) {
    await unlink(moved).catch(() => {});
    if (await create(state, path, holder)) return;
    throw new SlotBusyError(holdsOf(await readText(path)));
  }
  // M differs from H: a fresh holder was created after H was read and this call moved it. Put it back.
  // Residual window: if another acquirer creates the slot between the rename above and this link, the link
  // hits EEXIST, the moved holder is dropped and that acquirer wins, so two holders can briefly both believe
  // they hold the slot. It needs a reclaim to race a fresh create inside two syscalls, and the timeout bounds it.
  try {
    await link(moved, path);
  } catch (e) {
    if (code(e) !== "EEXIST") throw e;
  }
  await unlink(moved).catch(() => {});
  throw new SlotBusyError(holdsOf(M));
}

/** Refreshes the holder's `touchedAt`, only when `job` is the holder, so a run whose slot was reclaimed cannot take it back. */
export async function touchSlot(state, initDir, job, nowMs) {
  const path = slotPath(state, initDir);
  const text = await readText(path);
  const h = text === null ? null : parseHolder(text);
  if (!h || h.job !== job) return;
  await atomicWrite(path, JSON.stringify({ ...h, touchedAt: new Date(nowMs).toISOString() }));
}

/** Removes the slot only when `job` holds it. */
export async function releaseSlot(state, initDir, job) {
  const path = slotPath(state, initDir);
  const text = await readText(path);
  if (text === null || parseHolder(text)?.job !== job) return;
  await unlink(path).catch((e) => {
    if (code(e) !== "ENOENT") throw e;
  });
}

export async function slotHolder(state, initDir) {
  const text = await readText(slotPath(state, initDir));
  return text === null ? null : parseHolder(text);
}
