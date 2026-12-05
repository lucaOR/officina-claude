import { slotKey } from "./paths.mjs";
import { listJobs, removeJob, writeOutcome } from "./queue.mjs";
import { listRuns, updateRun } from "./records.mjs";
import { releaseSlot } from "./slot.mjs";

/** The job actions that work on one ticket: their run's `focus` and their job's `input.ticket` name it. */
export const TICKET_ACTIONS = new Set(["linkCriteria", "recheckTicket"]);

/**
 * Stops the running runs and removes the jobs that belong to a thing the owner deletes, using only the state folder, so
 * it works after the initiative folder has moved. `target.initDir` is a string and need not exist. Runs stop first, so a
 * running job's outcome carries the "stopped" note. Returns how many runs it stopped and how many jobs it removed.
 */
export async function stopWork(state, target, thing, nowMs) {
  const { initiative, initDir, epic, ticket } = target;
  const key = slotKey(initDir);
  const note = `stopped: ${thing} deleted by the owner`;
  let stopped = 0;
  let removed = 0;
  for (const run of await listRuns(state)) {
    if (run.status !== "running" || slotKey(run.initDir) !== key) continue;
    if (epic !== undefined && run.epic !== epic) continue;
    if (ticket !== undefined && !(TICKET_ACTIONS.has(run.action) && run.focus === ticket)) continue;
    let changed = false;
    const r = await updateRun(state, run.run, (x) => {
      if (x.status !== "running") return;
      x.status = "failed";
      x.note = note;
      x.endedAt = new Date(nowMs).toISOString();
      changed = true;
    }).catch((e) => {
      // A record that vanished between the listing and the update is gone, not an error.
      if (e instanceof Error && /is missing or unreadable$/.test(e.message)) return null;
      throw e;
    });
    if (!r || !changed) continue;
    stopped++;
    if (r.queueJob) await writeOutcome(state, r.queueJob, { status: "failed", note }, nowMs).catch(() => false);
    await releaseSlot(state, r.initDir, r.job);
  }
  for (const j of await listJobs(state)) {
    if (j.initiative !== initiative) continue;
    if (epic !== undefined && j.epic !== epic) continue;
    if (ticket !== undefined && !(TICKET_ACTIONS.has(j.action) && j.input?.ticket === ticket)) continue;
    if (await removeJob(state, j.id, `removed: ${thing} deleted by the owner`, nowMs)) removed++;
  }
  return { stopped, removed };
}
