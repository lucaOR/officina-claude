import { isFresh, listRuns, updateRun } from "./records.mjs";
import { releaseSlot, slotHolder } from "./slot.mjs";

/**
 * Marks running runs with no activity for `timeoutMs` as expired and returns their ids. A run's slot is released
 * only when its job holds the slot and the slot itself is idle too, because a recheckLinks job has several runs
 * under one slot hold.
 */
export async function expireStale(state, nowMs, timeoutMs) {
  const expired = [];
  for (const run of await listRuns(state)) {
    if (run.status !== "running" || isFresh(run, nowMs, timeoutMs)) continue;
    let changed = false;
    const updated = await updateRun(state, run.run, (r) => {
      if (r.status !== "running" || isFresh(r, nowMs, timeoutMs)) return;
      r.status = "expired";
      r.endedAt = new Date(nowMs).toISOString();
      r.note = `expired: no activity for ${Math.round(timeoutMs / 60000)} minutes`;
      changed = true;
    }).catch((e) => {
      // A record removed between the listing and the update is gone, not an error; anything else surfaces.
      if (e instanceof Error && /is missing or unreadable$/.test(e.message)) return null;
      throw e;
    });
    if (!updated || !changed) continue;
    expired.push(run.run);
    const holder = await slotHolder(state, updated.initDir);
    if (holder && holder.job === updated.job && Date.parse(holder.touchedAt) + timeoutMs <= nowMs) {
      await releaseSlot(state, updated.initDir, updated.job);
    }
  }
  return expired;
}
