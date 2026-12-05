import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { enqueue, claimNext, jobStatus, releaseStaleClaims } from "../../src/state/queue.mjs";
import { REVIEW_INPUT } from "../../src/roles/roles.mjs";
import { listRuns, readRun } from "../../src/state/records.mjs";
import { slotHolder } from "../../src/state/slot.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { readMemlog } from "../../src/store/memlog.mjs";
import { createTicket } from "../../src/actions/text.mjs";
import { callerOf, confirm, makeProject, T0 } from "./fixture.mjs";

let p;
let call;
beforeEach(async () => {
  p = await makeProject();
  call = callerOf(p.ctx);
});

describe("start_run", () => {
  it("refuses a role at the wrong level and leaves no slot", async () => {
    await expect(call("start_run", { role: "verify" })).rejects.toThrow("verify runs on an epic, not on the initiative");
    expect(await slotHolder(p.state, p.init)).toBeNull();
    expect(await listRuns(p.state)).toEqual([]);
  });
  it("refuses a second run on the initiative, naming what holds the slot", async () => {
    await call("start_run", { role: "linker", epic: "E1", focus: "T1" });
    await expect(call("start_run", { role: "checker", epic: "E1" })).rejects.toThrow("a run is already active for this initiative");
  });
  it("names a link check as the holder when an action holds the slot", async () => {
    await confirm(p.init);
    const t = await createTicket(p.epic, { title: "a", type: "story", verify: "v" });
    await call("start_run", { action: "linkCriteria", epic: "E1", input: { ticket: t } });
    await expect(call("start_run", { role: "checker", epic: "E1" })).rejects.toThrow("a link check is already running for this initiative");
  });
  it("answers for a role with the agent, role and level of the run", async () => {
    const r = (await call("start_run", { role: "checker" }));
    expect(r.runs).toHaveLength(1);
    expect(r.runs[0]).toMatchObject({ agent: "checker-initiative", role: "checker", level: "initiative" });
    const rec = await readRun(p.state, r.runs[0].run);
    expect(rec).toMatchObject({ status: "running", dir: p.init, initDir: p.init, counters: { findings: 0, checks: 0 } });
    expect(rec?.digests?.check).toBeTypeOf("string");
  });
  it("names the epic agent of a checker at an epic", async () => {
    const r = (await call("start_run", { role: "checker", epic: "E1" }));
    expect(r.runs[0]).toMatchObject({ agent: "checker", level: "epic", epic: "E1" });
    expect((await readRun(p.state, r.runs[0].run))?.dir).toBe(p.epic);
  });
  it("refuses queue_job with a field the job already fixes", async () => {
    const job = await enqueue(p.state, { action: "runClustering", initiative: "x", epic: "E1" });
    await expect(call("start_run", { queue_job: job.id, initiative: "x" })).rejects.toThrow("comes from the queued job");
  });
  it("refuses none or several of queue_job, action and role", async () => {
    await expect(call("start_run", {})).rejects.toThrow("exactly one");
    await expect(call("start_run", { role: "checker", action: "runChecks" })).rejects.toThrow("exactly one");
  });
  it("refuses clustering with no Criteria, writing no record", async () => {
    const empty = join(p.init, "epics", (await createEpic(p.init, "Empty")).id);
    expect(empty).toContain("epics");
    await expect(call("start_run", { action: "runClustering", epic: "E2" })).rejects.toThrow("no Criteria to cluster");
    expect(await listRuns(p.state)).toEqual([]);
    expect(await slotHolder(p.state, p.init)).toBeNull();
  });
  it("skips a linkCriteria job when the epic has no Criteria, with no run and an empty result", async () => {
    await confirm(p.init);
    const empty = join(p.init, "epics", (await createEpic(p.init, "Empty")).id);
    const t = await createTicket(empty, { title: "t", type: "story", verify: "v" });
    expect(await call("start_run", { action: "linkCriteria", epic: "E2", input: { ticket: t } })).toEqual({ skipped: true, result: [] });
    expect(await listRuns(p.state)).toEqual([]);
  });
  it("gives recheckLinks one run per candidate ticket under one job", async () => {
    await confirm(p.init);
    await createTicket(p.epic, { title: "a", type: "story", verify: "v" });
    await createTicket(p.epic, { title: "b", type: "story", verify: "v" });
    const r = (await call("start_run", { action: "recheckLinks", epic: "E1" }));
    expect(r.runs).toHaveLength(2);
    expect(r.runs.map((x) => x.role)).toEqual(["linker", "linker"]);
    const recs = await Promise.all(r.runs.map((x) => readRun(p.state, x.run)));
    expect(new Set(recs.map((x) => x?.job))).toEqual(new Set([r.job]));
  });
  it("skips recheckLinks when every Criterion is linked, with no run and no slot", async () => {
    await confirm(p.init);
    const r = await call("start_run", { action: "recheckLinks", epic: "E1" });
    expect(r).toMatchObject({ skipped: true, result: { checked: 0, proposals: [], failed: [] } });
    expect(await listRuns(p.state)).toEqual([]);
    expect(await slotHolder(p.state, p.init)).toBeNull();
  });
  it("opens a persona and logs persona-opened with the run as its source", async () => {
    const r = (await call("start_run", { role: "persona:developer" }));
    expect(r.runs[0].agent).toBe("persona-developer");
    const log = await readMemlog(p.init);
    expect(log.find((e) => e.text === "persona-opened developer")).toMatchObject({ source: `run:${r.runs[0].run}`, date: "2026-12-04" });
  });
  it("refuses a persona at an epic and writes no memlog line", async () => {
    await expect(call("start_run", { role: "persona:developer", epic: "E1" })).rejects.toThrow("runs on the initiative, not on an epic");
    expect((await readMemlog(p.init)).filter((e) => e.text.startsWith("persona-opened"))).toEqual([]);
  });
  it("carries the review text for a clarifier review and stores the Brief digest", async () => {
    const r = (await call("start_run", { role: "clarifier", review: true }));
    expect(r.text).toBe(REVIEW_INPUT);
    expect((await readRun(p.state, r.runs[0].run))?.digests?.brief).toBeTypeOf("string");
    await call("end_run", { run: r.runs[0].run, status: "failed" });
    expect(((await call("start_run", { role: "clarifier" }))).text).toBeUndefined();
  });
  it("lists the slugs when two initiatives exist and none is named", async () => {
    await initInitiative(p.project, "y", [], "Other");
    await expect(call("start_run", { role: "checker" })).rejects.toThrow(/name one of .*x.*y|name one of .*y.*x/);
  });
  it("refuses approved_ids outside the spec role and review outside the clarifier", async () => {
    await expect(call("start_run", { role: "checker", approved_ids: ["R1"] })).rejects.toThrow("spec role");
    await expect(call("start_run", { role: "checker", review: true })).rejects.toThrow("clarifier");
  });
  it("reclaims the slot of a run left idle past the timeout and expires that run", async () => {
    const a = (await call("start_run", { role: "checker" }));
    p.clock.now = T0 + 31 * 60_000;
    await call("start_run", { role: "checker" });
    expect((await readRun(p.state, a.runs[0].run))?.status).toBe("expired");
  });
});

describe("start_run with a queue job", () => {
  async function claimed(over = {}) {
    const job = await enqueue(p.state, { action: "runChecks", initiative: "x", epic: "E1", ...over });
    await claimNext(p.state, "w", p.clock.now);
    return job;
  }
  it("takes action, epic and the rest from the job, and tags every record", async () => {
    const job = await claimed();
    const r = (await call("start_run", { queue_job: job.id }));
    expect(r.runs[0]).toMatchObject({ role: "checker", epic: "E1" });
    expect((await readRun(p.state, r.runs[0].run))?.queueJob).toBe(job.id);
    expect((await jobStatus(p.state, job.id))?.status).toBe("running");
  });
  it("refuses a queued job, a running job and a done job, and an unknown id", async () => {
    const queued = await enqueue(p.state, { action: "runChecks", initiative: "x", epic: "E1" });
    await expect(call("start_run", { queue_job: queued.id })).rejects.toThrow("is queued, not claimed");
    await claimNext(p.state, "w", p.clock.now);
    const r = (await call("start_run", { queue_job: queued.id }));
    await expect(call("start_run", { queue_job: queued.id })).rejects.toThrow("is running, not claimed");
    await call("get_context", { run: r.runs[0].run });
    await call("end_run", { run: r.runs[0].run, status: "done" });
    await expect(call("start_run", { queue_job: queued.id })).rejects.toThrow("is done, not claimed");
    await expect(call("start_run", { queue_job: "nope" })).rejects.toThrow("unknown job");
  });
  it("answers a skipped job as done with its result, and claimNext never hands it out again", async () => {
    await confirm(p.init);
    const job = await claimed({ action: "recheckLinks" });
    const r = await call("start_run", { queue_job: job.id });
    expect(r).toMatchObject({ skipped: true });
    expect(await jobStatus(p.state, job.id)).toMatchObject({ status: "done", result: { checked: 0 } });
    expect(await claimNext(p.state, "w2", p.clock.now)).toBeNull();
  });
  it("fails a claimed job the action refuses, and claimNext does not hand it out again", async () => {
    const job = await claimed({ action: "runClustering", epic: undefined });
    await expect(call("start_run", { queue_job: job.id })).rejects.toThrow("runs on an epic");
    expect(await jobStatus(p.state, job.id)).toMatchObject({ status: "failed", note: expect.stringContaining("runs on an epic") });
    expect(await claimNext(p.state, "w2", p.clock.now)).toBeNull();
  });
  it("fails a job whose slot is busy", async () => {
    await call("start_run", { role: "checker", epic: "E1" });
    const job = await claimed();
    await expect(call("start_run", { queue_job: job.id })).rejects.toThrow("already active");
    expect(await jobStatus(p.state, job.id)).toMatchObject({ status: "failed" });
  });
  it("writes the run record before a stale-claim release could free the claim", async () => {
    const job = await claimed();
    await call("start_run", { queue_job: job.id });
    expect(await releaseStaleClaims(p.state, p.clock.now + 3_600_000, 1)).toEqual([]);
    expect(await readFile(join(p.state, "queue", `${job.id}.claim`, "owner.json"), "utf8")).toContain("claimedAt");
  });
});
