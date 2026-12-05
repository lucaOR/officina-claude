export const BUSY_POLL_MS = 3000;
export const IDLE_POLL_MS = 20_000;
/** How often `GET /api/page` is read. */
export const PAGE_POLL_MS = 20_000;

/** Decision P5: every 3 s while a job is queued, claimed or running, every 20 s otherwise. */
export function jobsPollInterval(jobs) {
  return jobs.some((j) => j.status === "queued" || j.status === "claimed" || j.status === "running") ? BUSY_POLL_MS : IDLE_POLL_MS;
}
