import { existsSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { pruneState } from "../../src/state/prune.mjs";
import { claimNext, enqueue, jobStatus, writeOutcome } from "../../src/state/queue.mjs";
import { readRun, writeRun, } from "../../src/state/records.mjs";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-04T10:00:00.000Z");
const KEEP = 14 * DAY;
const setup = () => {
  const s = join(realpathSync(mkdtempSync(join(tmpdir(), "state-prune-"))), "state");
  mkdirSync(s, { recursive: true });
  return s;
};
let n = 0;
const run = (over) => {
  const { endedDaysAgo, ...rest } = over;
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  const at = new Date(NOW - (endedDaysAgo ?? 0) * DAY).toISOString();
  return {
    run: id, job: id, initDir: "/i", dir: "/i", project: "/p", role: "clarifier", agent: "sddflow:clarifier", level: "initiative",
    status: "done", startedAt: at, touchedAt: at, ...(endedDaysAgo !== undefined && { endedAt: at }), proposals: [], counters: { findings: 0, checks: 0 }, ...rest,
  };
};
const archived = (s, id) => existsSync(join(s, "archive", "runs", `${id}.json`));
const req = { action: "runClustering", initiative: "x", epic: "E1" };

describe("pruneState", () => {
  it("archives an old closed run, keeps a fresh closed run and a running run of any age", async () => {
    const s = setup();
    const old = run({ endedDaysAgo: 20 });
    const fresh = run({ endedDaysAgo: 2 });
    const running = run({ status: "running", startedAt: new Date(NOW - 90 * DAY).toISOString(), touchedAt: new Date(NOW - 90 * DAY).toISOString() });
    for (const r of [old, fresh, running]) await writeRun(s, r);
    expect(await pruneState(s, NOW)).toEqual({ runs: 1, jobs: 0 });
    expect(archived(s, old.run)).toBe(true);
    expect(await readRun(s, old.run)).toBeNull();
    expect((await readRun(s, fresh.run))?.status).toBe("done");
    expect((await readRun(s, running.run))?.status).toBe("running");
  });

  it("archives an old answered job with its claim and its runs, and keeps an unanswered old job", async () => {
    const s = setup();
    const answered = await enqueue(s, req);
    const open = await enqueue(s, req);
    await claimNext(s, "w", NOW);
    const r = run({ queueJob: answered.id, endedDaysAgo: 20 });
    await writeRun(s, r);
    await writeOutcome(s, answered.id, { status: "done" }, NOW - 20 * DAY);
    expect(await pruneState(s, NOW)).toEqual({ runs: 1, jobs: 1 });
    expect(existsSync(join(s, "archive", "queue", `${answered.id}.json`))).toBe(true);
    expect(existsSync(join(s, "archive", "queue", `${answered.id}.claim`, "outcome.json"))).toBe(true);
    expect(existsSync(join(s, "queue", `${answered.id}.json`))).toBe(false);
    expect(archived(s, r.run)).toBe(true);
    expect((await jobStatus(s, open.id))?.status).toBe("queued");
  });

  it("keeps a job whose outcome is fresh, and the old-looking run of that job", async () => {
    const s = setup();
    const j = await enqueue(s, req);
    await claimNext(s, "w", NOW);
    const r = run({ queueJob: j.id, endedDaysAgo: 30 });
    await writeRun(s, r);
    await writeOutcome(s, j.id, { status: "done" }, NOW - DAY);
    expect(await pruneState(s, NOW)).toEqual({ runs: 0, jobs: 0 });
    expect((await readRun(s, r.run))?.status).toBe("done");
    expect((await jobStatus(s, j.id))?.status).toBe("done");
  });

  it("keeps an old expired job and its run, so the job stays expired and is not claimed again", async () => {
    const s = setup();
    const j = await enqueue(s, req);
    await claimNext(s, "w", NOW - 40 * DAY);
    const r = run({ queueJob: j.id, status: "expired", note: "expired: no activity", endedDaysAgo: 30 });
    await writeRun(s, r);
    expect(await pruneState(s, NOW)).toEqual({ runs: 0, jobs: 0 });
    expect((await readRun(s, r.run))?.status).toBe("expired");
    expect(await jobStatus(s, j.id)).toMatchObject({ status: "expired" });
    expect(await claimNext(s, "w", NOW)).toBeNull();
  });

  it("keeps an old failed job that has no outcome with its run", async () => {
    const s = setup();
    const j = await enqueue(s, req);
    await claimNext(s, "w", NOW - 40 * DAY);
    const r = run({ queueJob: j.id, status: "failed", endedDaysAgo: 30 });
    await writeRun(s, r);
    expect(await pruneState(s, NOW, KEEP)).toEqual({ runs: 0, jobs: 0 });
    expect((await jobStatus(s, j.id))?.status).toBe("failed");
  });

  it("does nothing on an empty state folder", async () => {
    expect(await pruneState(setup(), NOW)).toEqual({ runs: 0, jobs: 0 });
  });
});
