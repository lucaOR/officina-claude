import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { addCriterion, createTicket } from "../../src/actions/text.mjs";
import { briefDigest } from "../../src/core/readiness.mjs";
import { checkDigest, isCriterionItem, relatedOf } from "../../src/core/model.mjs";
import { claimNext, enqueue, jobStatus } from "../../src/state/queue.mjs";
import { listRuns, readRun } from "../../src/state/records.mjs";
import { slotHolder } from "../../src/state/slot.mjs";
import { loadModel } from "../../src/store/model.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";
import { callerOf, confirm, makeProject, T0 } from "./fixture.mjs";

let p;
let call;
beforeEach(async () => {
  p = await makeProject();
  call = callerOf(p.ctx);
});

const start = async (args) => (await call("start_run", args));
const modelBytes = (dir) => readFile(join(dir, "model.toml"), "utf8");
const AREAS = { areas: [{ name: "Login", criteria: ["E1.C1"] }] };

describe("end_run on the clusterer", () => {
  it("done after an accepted proposeAreas writes the areas and answers one line", async () => {
    const { runs } = await start({ action: "runClustering", epic: "E1" });
    await call("proposeAreas", { run: runs[0].run, ...AREAS });
    expect(await call("end_run", { run: runs[0].run, status: "done" })).toBe("E1 clusterer: done");
    expect((await loadModel(p.epic)).areas.map((a) => a.name)).toEqual(["Login"]);
    expect(await slotHolder(p.state, p.init)).toBeNull();
  });
  it("done with no accepted proposal ends failed, writes nothing and frees the slot", async () => {
    const before = await modelBytes(p.epic);
    const { runs } = await start({ action: "runClustering", epic: "E1" });
    await expect(call("end_run", { run: runs[0].run, status: "done" })).rejects.toThrow("the clusterer proposed no areas");
    expect(await modelBytes(p.epic)).toBe(before);
    expect(await readRun(p.state, runs[0].run)).toMatchObject({ status: "failed", note: "the clusterer proposed no areas" });
    expect(await slotHolder(p.state, p.init)).toBeNull();
  });
  it("failed applies nothing even when a proposal was accepted", async () => {
    const before = await modelBytes(p.epic);
    const { runs } = await start({ action: "runClustering", epic: "E1" });
    await call("proposeAreas", { run: runs[0].run, ...AREAS });
    expect(await call("end_run", { run: runs[0].run, status: "failed", note: "gave up" })).toBe("E1 clusterer: failed: gave up");
    expect(await modelBytes(p.epic)).toBe(before);
    expect(await slotHolder(p.state, p.init)).toBeNull();
  });
  it("refuses done on an expired run and applies nothing", async () => {
    const before = await modelBytes(p.epic);
    const { runs } = await start({ action: "runClustering", epic: "E1" });
    await call("proposeAreas", { run: runs[0].run, ...AREAS });
    p.clock.now = T0 + 31 * 60_000;
    await expect(call("end_run", { run: runs[0].run, status: "done" })).rejects.toThrow(`run ${runs[0].run} expired: nothing was applied`);
    expect(await modelBytes(p.epic)).toBe(before);
    expect((await readRun(p.state, runs[0].run))?.status).toBe("expired");
    expect(await slotHolder(p.state, p.init)).toBeNull();
    await expect(call("end_run", { run: runs[0].run, status: "done" })).rejects.toThrow("expired: nothing was applied");
  });
  it("refuses a second end_run on the same run", async () => {
    const { runs } = await start({ role: "checker", epic: "E1" });
    await call("get_context", { run: runs[0].run });
    await call("end_run", { run: runs[0].run, status: "done" });
    await expect(call("end_run", { run: runs[0].run, status: "done" })).rejects.toThrow(`run ${runs[0].run} is already done`);
  });
  it("refuses an unknown run and a bad status", async () => {
    await expect(call("end_run", { run: "99999999-2222-3333-4444-555555555555", status: "done" })).rejects.toThrow("not found");
    const { runs } = await start({ role: "checker", epic: "E1" });
    await expect(call("end_run", { run: runs[0].run, status: "maybe" })).rejects.toThrow("done or failed");
  });
});

describe("end_run and a locked run", () => {
  it("turns done into failed with the locked note and applies no marker", async () => {
    const { runs } = await start({ role: "tickets", epic: "E1" });
    await call("add_ticket", { run: runs[0].run, title: "t", type: "story" });
    expect(await call("end_run", { run: runs[0].run, status: "done" })).toBe("E1 tickets: failed: locked: the initiative is not confirmed, confirm it first");
    expect(await readRun(p.state, runs[0].run)).toMatchObject({ status: "failed", note: "locked: the initiative is not confirmed, confirm it first" });
  });
});

describe("end_run on the splitter", () => {
  it("stores the proposals as the result and keeps them out of the answer", async () => {
    const { runs } = await start({ action: "proposeSplit", input: { criterion: "C1" } });
    await call("proposeEpicCriteria", { run: runs[0].run, criteria: [{ text: "Sign in with a password", epic: "E1", newEpic: null }] });
    const line = (await call("end_run", { run: runs[0].run, status: "done" }));
    expect(line).not.toContain("password");
    expect(line).toMatch(/ splitter: done$/);
    expect((await readRun(p.state, runs[0].run))?.result).toEqual([{ text: "Sign in with a password", epic: "E1", newEpic: null }]);
  });
});

describe("end_run on a role run of an applying role", () => {
  it("says nothing was applied for a clusterer role run without an action", async () => {
    const { runs } = await start({ role: "clusterer", epic: "E1" });
    expect(await call("end_run", { run: runs[0].run, status: "done" })).toBe("E1 clusterer: done, but the run had no action, so nothing was applied");
  });
  it("leaves a failed run and a role that applies nothing by design as they were", async () => {
    const a = await start({ role: "clusterer", epic: "E1" });
    expect(await call("end_run", { run: a.runs[0].run, status: "failed", note: "no" })).toBe("E1 clusterer: failed: no");
    const b = await start({ role: "checker", epic: "E1" });
    await call("get_context", { run: b.runs[0].run });
    expect(await call("end_run", { run: b.runs[0].run, status: "done" })).toBe("E1 checker: done");
  });
});

describe("end_run on recheckLinks", () => {
  it("completes with one failed run, listing that ticket in result.failed", async () => {
    await confirm(p.init);
    const t1 = await createTicket(p.epic, { title: "a", type: "story", verify: "v" });
    const t2 = await createTicket(p.epic, { title: "b", type: "story", verify: "v" });
    const { runs } = await start({ action: "recheckLinks", epic: "E1" });
    const byFocus = new Map((await Promise.all(runs.map((r) => readRun(p.state, r.run)))).map((r) => [r.focus, r.run]));
    await call("proposeLinks", { run: byFocus.get(t1), criteria: ["E1.C1"] });
    await call("end_run", { run: byFocus.get(t1), status: "done" });
    expect(await slotHolder(p.state, p.init)).not.toBeNull();
    await call("end_run", { run: byFocus.get(t2), status: "failed", note: "linker crashed" });
    const result = (await readRun(p.state, byFocus.get(t2)))?.result;
    expect(result.proposals.map((x) => x.ticket)).toEqual([t1]);
    expect(result.failed).toEqual([expect.objectContaining({ ticket: t2, reason: "linker crashed" })]);
    expect((await readRun(p.state, byFocus.get(t1)))?.result).toEqual(result);
    expect(await slotHolder(p.state, p.init)).toBeNull();
  });
  it("keeps a sibling run open after another member ended at minute 20", async () => {
    await confirm(p.init);
    const t1 = await createTicket(p.epic, { title: "a", type: "story", verify: "v" });
    const t2 = await createTicket(p.epic, { title: "b", type: "story", verify: "v" });
    const { runs } = await start({ action: "recheckLinks", epic: "E1" });
    const byFocus = new Map((await Promise.all(runs.map((r) => readRun(p.state, r.run)))).map((r) => [r.focus, r.run]));
    p.clock.now = T0 + 20 * 60_000;
    await call("proposeLinks", { run: byFocus.get(t1), criteria: ["E1.C1"] });
    await call("end_run", { run: byFocus.get(t1), status: "done" });
    p.clock.now = T0 + 31 * 60_000;
    await call("proposeLinks", { run: byFocus.get(t2), criteria: ["E1.C1"] });
    await call("end_run", { run: byFocus.get(t2), status: "done" });
    expect((await readRun(p.state, byFocus.get(t2)))?.status).toBe("done");
  });
  it("applies nothing when every run failed", async () => {
    await confirm(p.init);
    await createTicket(p.epic, { title: "a", type: "story", verify: "v" });
    const { runs } = await start({ action: "recheckLinks", epic: "E1" });
    await call("end_run", { run: runs[0].run, status: "failed", note: "no" });
    expect((await readRun(p.state, runs[0].run))?.result).toBeUndefined();
    expect(await slotHolder(p.state, p.init)).toBeNull();
  });
  it("releases the slot when the last open run expires and none finished", async () => {
    await confirm(p.init);
    await createTicket(p.epic, { title: "a", type: "story", verify: "v" });
    const { runs } = await start({ action: "recheckLinks", epic: "E1" });
    p.clock.now = T0 + 31 * 60_000;
    await expect(call("end_run", { run: runs[0].run, status: "done" })).rejects.toThrow("expired");
    expect(await slotHolder(p.state, p.init)).toBeNull();
  });
  it("applies the done peers and releases the slot when the last open run expires", async () => {
    await confirm(p.init);
    const t1 = await createTicket(p.epic, { title: "a", type: "story", verify: "v" });
    const t2 = await createTicket(p.epic, { title: "b", type: "story", verify: "v" });
    const { runs } = await start({ action: "recheckLinks", epic: "E1" });
    const byFocus = new Map((await Promise.all(runs.map((r) => readRun(p.state, r.run)))).map((r) => [r.focus, r.run]));
    await call("proposeLinks", { run: byFocus.get(t1), criteria: ["E1.C1"] });
    await call("end_run", { run: byFocus.get(t1), status: "done" });
    expect(await slotHolder(p.state, p.init)).not.toBeNull();
    p.clock.now = T0 + 31 * 60_000;
    await expect(call("end_run", { run: byFocus.get(t2), status: "done" })).rejects.toThrow(`run ${byFocus.get(t2)} expired: nothing was applied`);
    expect(await slotHolder(p.state, p.init)).toBeNull();
    expect((await readRun(p.state, byFocus.get(t2)))?.status).toBe("expired");
    const result = (await readRun(p.state, byFocus.get(t1)))?.result;
    expect(result.proposals.map((x) => x.ticket)).toEqual([t1]);
    expect(result.failed.map((x) => x.ticket)).toEqual([t2]);
  });
});

describe("end_run markers", () => {
  it("checker done writes checkRun with the digest of the start, even after a Criterion was added", async () => {
    const s = await loadSnapshot(p.epic);
    const digest = checkDigest(s.items.filter(isCriterionItem), relatedOf(s));
    const { runs } = await start({ role: "checker", epic: "E1" });
    await call("get_context", { run: runs[0].run });
    await addCriterion(p.epic, { text: "Late one", refines: ["C1"] });
    p.clock.now = T0 + 60_000;
    await call("end_run", { run: runs[0].run, status: "done" });
    expect((await loadModel(p.epic)).checkRun).toEqual({ digest, at: new Date(T0 + 60_000).toISOString() });
  });
  it("checker failed writes no checkRun", async () => {
    const before = await modelBytes(p.epic);
    const { runs } = await start({ role: "checker", epic: "E1" });
    await call("end_run", { run: runs[0].run, status: "failed" });
    expect(await modelBytes(p.epic)).toBe(before);
  });
  it("a clarifier review done writes briefReview from the Brief at the start; failed writes none", async () => {
    const digest = briefDigest((await loadSnapshot(p.init)).brief);
    const failed = await start({ role: "clarifier", review: true });
    await call("end_run", { run: failed.runs[0].run, status: "failed" });
    expect((await loadModel(p.init)).briefReview).toBeUndefined();
    const { runs } = await start({ role: "clarifier", review: true });
    await call("get_context", { run: runs[0].run });
    await call("end_run", { run: runs[0].run, status: "done" });
    expect((await loadModel(p.init)).briefReview?.digest).toBe(digest);
  });
  it("checker done without get_context ends failed and writes no check marker", async () => {
    const before = await modelBytes(p.epic);
    const { runs } = await start({ role: "checker", epic: "E1" });
    expect(await call("end_run", { run: runs[0].run, status: "done" })).toBe("E1 checker: failed: checker never read its context; nothing recorded");
    expect(await readRun(p.state, runs[0].run)).toMatchObject({ status: "failed", note: "checker never read its context; nothing recorded" });
    expect(await modelBytes(p.epic)).toBe(before);
    expect(await slotHolder(p.state, p.init)).toBeNull();
  });
  it("checker done after get_context writes the marker", async () => {
    const { runs } = await start({ role: "checker", epic: "E1" });
    await call("get_context", { run: runs[0].run });
    await call("end_run", { run: runs[0].run, status: "done" });
    expect((await loadModel(p.epic)).checkRun?.digest).toBeTypeOf("string");
  });
  it("the same holds for the initiative checker and for a clarifier review", async () => {
    const c = await start({ role: "checker" });
    await call("end_run", { run: c.runs[0].run, status: "done" });
    expect((await readRun(p.state, c.runs[0].run))?.status).toBe("failed");
    expect((await loadModel(p.init)).checkRun).toBeUndefined();
    const r = await start({ role: "clarifier", review: true });
    await call("end_run", { run: r.runs[0].run, status: "done" });
    expect(await readRun(p.state, r.runs[0].run)).toMatchObject({ status: "failed", note: "clarifier never read its context; nothing recorded" });
    expect((await loadModel(p.init)).briefReview).toBeUndefined();
  });
  it("a queued runChecks job that never read its context ends failed", async () => {
    const job = await enqueue(p.state, { action: "runChecks", initiative: "x", epic: "E1" });
    await claimNext(p.state, "w", p.clock.now);
    const { runs } = await start({ queue_job: job.id });
    await call("end_run", { run: runs[0].run, status: "done" });
    expect(await jobStatus(p.state, job.id)).toMatchObject({ status: "failed", note: "checker never read its context; nothing recorded" });
  });
  it("a clarifier run that is not a review writes no briefReview", async () => {
    const { runs } = await start({ role: "clarifier" });
    await call("end_run", { run: runs[0].run, status: "done" });
    expect((await loadModel(p.init)).briefReview).toBeUndefined();
  });
});

describe("end_run and the queue", () => {
  async function claimed(over) {
    const job = await enqueue(p.state, { action: "runClustering", initiative: "x", epic: "E1", ...over });
    await claimNext(p.state, "w", p.clock.now);
    return job;
  }
  it("a clustering job reads done after its run closes done", async () => {
    const job = await claimed({});
    const { runs } = await start({ queue_job: job.id });
    await call("proposeAreas", { run: runs[0].run, ...AREAS });
    await call("end_run", { run: runs[0].run, status: "done" });
    expect(await jobStatus(p.state, job.id)).toMatchObject({ status: "done" });
  });
  it("a splitting job carries its proposals as the result", async () => {
    const job = await claimed({ action: "proposeSplit", epic: undefined, input: { criterion: "C1" } });
    const { runs } = await start({ queue_job: job.id });
    await call("proposeEpicCriteria", { run: runs[0].run, criteria: [{ text: "x", epic: "E1", newEpic: null }] });
    await call("end_run", { run: runs[0].run, status: "done" });
    expect(await jobStatus(p.state, job.id)).toMatchObject({ status: "done", result: [{ text: "x", epic: "E1", newEpic: null }] });
  });
  it("a job whose After threw reads failed with the thrown message", async () => {
    const job = await claimed({});
    const { runs } = await start({ queue_job: job.id });
    await expect(call("end_run", { run: runs[0].run, status: "done" })).rejects.toThrow("proposed no areas");
    expect(await jobStatus(p.state, job.id)).toMatchObject({ status: "failed", note: "the clusterer proposed no areas" });
    expect(await listRuns(p.state)).toHaveLength(1);
  });
  it("an expired run writes no outcome, so the job reads expired", async () => {
    const job = await claimed({ action: "runChecks" });
    const { runs } = await start({ queue_job: job.id });
    p.clock.now = T0 + 31 * 60_000;
    await expect(call("end_run", { run: runs[0].run, status: "done" })).rejects.toThrow("expired");
    expect((await jobStatus(p.state, job.id))?.status).toBe("expired");
  });
});
