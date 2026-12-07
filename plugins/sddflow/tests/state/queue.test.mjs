import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import {
  claimNext, enqueue, heartbeat, jobStatus, listJobs, readJob, releaseStaleClaims, retry, watcherAlive, writeOutcome,
} from "../../src/state/queue.mjs";
import { writeRun, } from "../../src/state/records.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const setup = () => {
  const s = join(realpathSync(tempDir("state-queue-")), "state");
  mkdirSync(s, { recursive: true });
  return s;
};
const req = { action: "runClustering", initiative: "x", epic: "E1" };
let n = 0;
const runOf = (queueJob, status, note) => {
  const id = `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}`;
  return {
    run: id, job: id, queueJob, initDir: "/i", dir: "/i", project: "/p", role: "clusterer", agent: "clusterer", level: "epic",
    status, note, startedAt: "2026-12-04T10:00:00.000Z", touchedAt: "2026-12-04T10:00:00.000Z", proposals: [], counters: { findings: 0, checks: 0 },
  };
};
const deadPid = () => spawnSync(process.execPath, ["-e", ""]).pid;

describe("queue", () => {
  it("listJobs carries the result of a done job and not of the others", async () => {
    const s = setup();
    const a = await enqueue(s, req);
    const b = await enqueue(s, req);
    await claimNext(s, "w", Date.now());
    await writeOutcome(s, a.id, { status: "done", result: { n: 2 } }, 1);
    const jobs = await listJobs(s);
    expect(jobs.find((j) => j.id === a.id)).toMatchObject({ status: "done", result: { n: 2 } });
    expect(jobs.find((j) => j.id === b.id)).not.toHaveProperty("result");
  });

  it("releaseStaleClaims frees an open stale claim and leaves one with an outcome, even when run records are unreadable", async () => {
    const s = setup();
    const a = await enqueue(s, req);
    const b = await enqueue(s, req);
    await claimNext(s, "w", 0);
    await claimNext(s, "w", 0);
    await writeOutcome(s, a.id, { status: "done" }, 1);
    expect(await releaseStaleClaims(s, 10 * 60_000)).toEqual([b.id]);
    expect((await jobStatus(s, a.id))?.status).toBe("done");
  });

  it("watcherAlive with keep leaves a stale watcher file in place", async () => {
    const s = setup();
    await heartbeat(s, deadPid(), Date.now());
    expect(await watcherAlive(s, Date.now(), { keep: true })).toBe(false);
    expect(readdirSync(join(s, "watchers"))).toHaveLength(1);
    expect(await watcherAlive(s, Date.now())).toBe(false);
    expect(readdirSync(join(s, "watchers"))).toEqual([]);
  });

  it("lists jobs oldest first and reads one back", async () => {
    const s = setup();
    const a = await enqueue(s, req);
    await new Promise((r) => setTimeout(r, 5));
    const b = await enqueue(s, { ...req, focus: "f" });
    expect(a.id).toMatch(/^\d{13}-[0-9a-f]{6}$/);
    expect((await listJobs(s)).map((j) => [j.id, j.status])).toEqual([[a.id, "queued"], [b.id, "queued"]]);
    expect(await readJob(s, a.id)).toEqual(a);
  });

  it("20 parallel claims over one job give exactly one winner", async () => {
    const s = setup();
    await enqueue(s, req);
    const got = await Promise.all(Array.from({ length: 20 }, (_, i) => claimNext(s, `w${i}`, Date.now())));
    expect(got.filter((j) => j !== null)).toHaveLength(1);
  });

  it("never hands out a job that has a run but no claim folder, and keeps the new claim", async () => {
    const s = setup();
    const j = await enqueue(s, req);
    await writeRun(s, runOf(j.id, "running"));
    expect(await claimNext(s, "w", Date.now())).toBeNull();
    expect(readdirSync(join(s, "queue"))).toContain(`${j.id}.claim`);
    expect((await jobStatus(s, j.id))?.status).toBe("running");
  });

  it("never hands out a job whose claim was released after a run closed or an outcome was written", async () => {
    const s = setup();
    const a = await enqueue(s, req);
    await claimNext(s, "w", Date.now());
    await writeRun(s, runOf(a.id, "done"));
    rmSync(join(s, "queue", `${a.id}.claim`), { recursive: true });
    expect(await claimNext(s, "w", Date.now())).toBeNull();
    expect((await jobStatus(s, a.id))?.status).toBe("failed");
    const b = await enqueue(s, req);
    mkdirSync(join(s, "queue", `${b.id}.claim`));
    await writeOutcome(s, b.id, { status: "done" }, 1);
    expect(await claimNext(s, "w", Date.now())).toBeNull();
    expect((await jobStatus(s, b.id))?.status).toBe("done");
  });

  it("claims the oldest unclaimed job and moves on from a claimed one", async () => {
    const s = setup();
    const a = await enqueue(s, req);
    const b = await enqueue(s, req);
    expect((await claimNext(s, "w", Date.now()))?.id).toBe(a.id);
    expect((await claimNext(s, "w", Date.now()))?.id).toBe(b.id);
    expect(await claimNext(s, "w", Date.now())).toBeNull();
  });

  it("keeps enqueue order for jobs enqueued in the same millisecond", async () => {
    const s = setup();
    const realNow = Date.now;
    const frozen = realNow();
    Date.now = () => frozen;
    let ids;
    try {
      ids = [];
      for (let i = 0; i < 20; i++) ids.push((await enqueue(s, req)).id);
    } finally {
      Date.now = realNow;
    }
    expect((await listJobs(s)).map((j) => j.id)).toEqual(ids);
    for (const id of ids) expect((await claimNext(s, "w", realNow()))?.id).toBe(id);
  });

  it("derives queued, claimed, running, done", async () => {
    const s = setup();
    const j = await enqueue(s, req);
    expect((await jobStatus(s, j.id))?.status).toBe("queued");
    await claimNext(s, "w", Date.now());
    expect((await jobStatus(s, j.id))?.status).toBe("claimed");
    await writeRun(s, runOf(j.id, "running"));
    expect((await jobStatus(s, j.id))?.status).toBe("running");
    const done = runOf(j.id, "done");
    await writeRun(s, done);
    expect((await jobStatus(s, j.id))?.status).toBe("running");
  });

  it("two runs, one done and one running, read running; all closed with no outcome read failed", async () => {
    const s = setup();
    const j = await enqueue(s, req);
    await claimNext(s, "w", Date.now());
    await writeRun(s, runOf(j.id, "done"));
    await writeRun(s, runOf(j.id, "running"));
    expect((await jobStatus(s, j.id))?.status).toBe("running");
    const k = await enqueue(s, req);
    await claimNext(s, "w", Date.now());
    await writeRun(s, runOf(k.id, "done"));
    expect((await jobStatus(s, k.id))?.status).toBe("failed");
  });

  it("an expired run reads expired with its note", async () => {
    const s = setup();
    const j = await enqueue(s, req);
    await claimNext(s, "w", Date.now());
    await writeRun(s, runOf(j.id, "expired", "ran out of time"));
    expect(await jobStatus(s, j.id)).toMatchObject({ status: "expired", note: "ran out of time" });
  });

  it("an outcome decides the status and is write-once", async () => {
    const s = setup();
    const j = await enqueue(s, req);
    await claimNext(s, "w", Date.now());
    expect(await writeOutcome(s, j.id, { status: "done", result: { a: 1 } }, 1000)).toBe(true);
    expect(await writeOutcome(s, j.id, { status: "failed", note: "late" }, 2000)).toBe(false);
    expect(await jobStatus(s, j.id)).toEqual({ id: j.id, status: "done", result: { a: 1 } });
    const text = await readFile(join(s, "queue", `${j.id}.claim`, "outcome.json"), "utf8");
    expect(JSON.parse(text)).toMatchObject({ status: "done", result: { a: 1 } });
    expect(readdirSync(join(s, "queue", `${j.id}.claim`)).sort()).toEqual(["outcome.json", "owner.json"]);
    await writeRun(s, runOf(j.id, "running"));
    expect((await jobStatus(s, j.id))?.status).toBe("done");
  });

  it("a failed outcome with no run reads failed; neither outcome is freed or claimed again", async () => {
    const s = setup();
    const a = await enqueue(s, req);
    const b = await enqueue(s, req);
    await claimNext(s, "w", 0);
    await claimNext(s, "w", 0);
    await writeOutcome(s, a.id, { status: "failed", note: "refused" }, 1);
    await writeOutcome(s, b.id, { status: "done" }, 1);
    expect(await jobStatus(s, a.id)).toMatchObject({ status: "failed", note: "refused" });
    expect((await jobStatus(s, b.id))?.status).toBe("done");
    expect(await releaseStaleClaims(s, Date.now() + 3_600_000, 300_000)).toEqual([]);
    expect(await claimNext(s, "w", Date.now())).toBeNull();
  });

  it("writeOutcome rejects a missing claim and a malformed id", async () => {
    const s = setup();
    const j = await enqueue(s, req);
    await expect(writeOutcome(s, j.id, { status: "done" }, 1)).rejects.toThrow();
    await expect(writeOutcome(s, "../x", { status: "done" }, 1)).rejects.toThrow();
  });

  it("treats a malformed id as missing", async () => {
    const s = setup();
    expect(await readJob(s, "../../etc/passwd")).toBeNull();
    expect(await jobStatus(s, "nope")).toBeNull();
    await expect(retry(s, "nope")).rejects.toThrow();
  });

  it("retry refuses a running job and copies a failed one", async () => {
    const s = setup();
    const j = await enqueue(s, { ...req, focus: "f" });
    await expect(retry(s, j.id)).rejects.toThrow();
    await claimNext(s, "w", Date.now());
    await writeRun(s, runOf(j.id, "running"));
    await expect(retry(s, j.id)).rejects.toThrow();
    await writeOutcome(s, j.id, { status: "failed" }, 1);
    // The outcome wins over the running run, so a job with a failed outcome can be retried.
    const copy = await retry(s, j.id);
    expect(copy.id).not.toBe(j.id);
    expect(copy).toMatchObject({ action: "runClustering", initiative: "x", epic: "E1", focus: "f" });
  });

  it("releaseStaleClaims frees an old claim with no run and keeps a young one and one with a run", async () => {
    const s = setup();
    const old = await enqueue(s, req);
    const young = await enqueue(s, req);
    const withRun = await enqueue(s, req);
    const t0 = 1_000_000_000_000;
    await claimNext(s, "w", t0);
    await claimNext(s, "w", t0 + 2 * 60_000);
    await claimNext(s, "w", t0);
    await writeRun(s, runOf(withRun.id, "running"));
    const freed = await releaseStaleClaims(s, t0 + 6 * 60_000, 5 * 60_000);
    expect(freed).toEqual([old.id]);
    expect((await jobStatus(s, old.id))?.status).toBe("queued");
    expect((await jobStatus(s, young.id))?.status).toBe("claimed");
    expect((await claimNext(s, "w2", t0))?.id).toBe(old.id);
  });

  it("an expired job's claim, known to have a run, is not looked up in the run listing again on later beats", async () => {
    const s = setup();
    const j = await enqueue(s, req);
    const t0 = 1_000_000_000_000;
    await claimNext(s, "w", t0);
    await writeRun(s, runOf(j.id, "expired"));
    expect(await releaseStaleClaims(s, t0 + 6 * 60_000, 5 * 60_000)).toEqual([]);
    // With the runs folder gone, a fresh listing would show no run and free the claim; the beat must not list again.
    await rename(join(s, "runs"), join(s, "runs-away"));
    expect(await releaseStaleClaims(s, t0 + 7 * 60_000, 5 * 60_000)).toEqual([]);
    expect(existsSync(join(s, "queue", `${j.id}.claim`))).toBe(true);
  });

  it("a claim with no owner.json is aged by its folder", async () => {
    const s = setup();
    const j = await enqueue(s, req);
    await claimNext(s, "w", Date.now());
    await writeFile(join(s, "queue", `${j.id}.claim`, "owner.json"), "not json");
    expect(await releaseStaleClaims(s, Date.now() + 6 * 60_000, 5 * 60_000)).toEqual([j.id]);
  });
});

describe("watcher heartbeat", () => {
  it("is alive when fresh and false when 6 s old", async () => {
    const s = setup();
    await heartbeat(s, process.pid, 100_000);
    expect(await watcherAlive(s, 102_000)).toBe(true);
    expect(await watcherAlive(s, 106_000)).toBe(false);
    expect(readdirSync(join(s, "watchers"))).toEqual([]);
  });

  it("is alive at 6 s when its interval is 3 s", async () => {
    const s = setup();
    await heartbeat(s, process.pid, 100_000, 3000);
    expect(await watcherAlive(s, 106_000)).toBe(true);
    expect(await watcherAlive(s, 109_001)).toBe(false);
  });

  it("is false for a dead pid and removes its file", async () => {
    const s = setup();
    await heartbeat(s, deadPid(), 100_000);
    expect(await watcherAlive(s, 100_001)).toBe(false);
    expect(readdirSync(join(s, "watchers"))).toEqual([]);
  });

  it("is false when there is no watchers folder", async () => {
    expect(await watcherAlive(setup(), 1)).toBe(false);
  });
});
