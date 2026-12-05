import { existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { claimNext, enqueue, listJobs, writeOutcome } from "../../src/state/queue.mjs";
import { readRun, writeRun } from "../../src/state/records.mjs";
import { acquireSlot, slotHolder } from "../../src/state/slot.mjs";
import { TICKET_ACTIONS, stopWork } from "../../src/state/stop.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const NOW = Date.parse("2026-12-05T10:00:00.000Z");
const id = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const setup = () => {
  const root = realpathSync(tempDir("state-stop-"));
  const s = join(root, "state");
  mkdirSync(join(s, "runs"), { recursive: true });
  return { s, I: join(root, "initiative-x"), J: join(root, "initiative-y") };
};
const rec = (n, initDir, over = {}) => ({
  run: id(n),
  job: "job" + n,
  initDir,
  dir: initDir,
  project: "/p",
  role: "clarifier",
  agent: "sddflow:clarifier",
  level: "initiative",
  status: "running",
  startedAt: new Date(0).toISOString(),
  touchedAt: new Date(0).toISOString(),
  proposals: [],
  counters: { findings: 0, checks: 0 },
  ...over,
});
const job = (s, init, action, over = {}) => enqueue(s, { action, initiative: init, ...over });
const outcomeOf = (s, jobId) => JSON.parse(readFileSync(join(s, "archive", "queue", `${jobId}.claim`, "outcome.json"), "utf8"));
const NOTE = (thing) => `stopped: ${thing} deleted by the owner`;

describe("stopWork", () => {
  it("exports the ticket actions", () => {
    expect(TICKET_ACTIONS).toEqual(new Set(["linkCriteria", "recheckTicket"]));
  });

  it("an initiative delete stops its runs at both levels, frees its slot, and removes all its jobs", async () => {
    const { s, I, J } = setup();
    await acquireSlot(s, I, "job1", null, NOW);
    await writeRun(s, rec(1, I));
    await writeRun(s, rec(2, I, { level: "epic", epic: "E1", job: "job2" }));
    await writeRun(s, rec(3, J));
    await job(s, "x", "runClustering");
    const claimed = await job(s, "x", "runClustering", { epic: "E1" });
    await claimNext(s, "w", NOW);
    await claimNext(s, "w", NOW);
    const done = await job(s, "x", "runClustering");
    await claimNext(s, "w", NOW);
    await writeOutcome(s, done.id, { status: "done" }, NOW);
    await job(s, "y", "runClustering");

    const r = await stopWork(s, { initiative: "x", initDir: I }, "initiative x", NOW);
    expect(r).toEqual({ stopped: 2, removed: 3 });
    const r1 = await readRun(s, id(1));
    expect(r1.status).toBe("failed");
    expect(r1.note).toBe(NOTE("initiative x"));
    expect(r1.endedAt).toBe(new Date(NOW).toISOString());
    expect((await readRun(s, id(2))).status).toBe("failed");
    expect((await readRun(s, id(3))).status).toBe("running");
    expect(await slotHolder(s, I)).toBe(null);
    expect((await listJobs(s)).map((j) => j.initiative)).toEqual(["y"]);
    expect(existsSync(join(s, "archive", "queue", `${claimed.id}.json`))).toBe(true);
  });

  it("an epic delete leaves initiative-level runs and jobs alone", async () => {
    const { s, I } = setup();
    await writeRun(s, rec(1, I));
    await writeRun(s, rec(2, I, { level: "epic", epic: "E1", job: "job2" }));
    await writeRun(s, rec(3, I, { level: "epic", epic: "E2", job: "job3" }));
    await job(s, "x", "runClustering");
    await job(s, "x", "runClustering", { epic: "E1" });
    await job(s, "x", "runClustering", { epic: "E2" });
    const r = await stopWork(s, { initiative: "x", initDir: I, epic: "E1" }, "epic E1", NOW);
    expect(r).toEqual({ stopped: 1, removed: 1 });
    expect((await readRun(s, id(1))).status).toBe("running");
    const r2 = await readRun(s, id(2));
    expect(r2.status).toBe("failed");
    expect(r2.note).toBe(NOTE("epic E1"));
    expect((await readRun(s, id(3))).status).toBe("running");
    expect((await listJobs(s)).map((j) => j.epic)).toEqual([undefined, "E2"]);
  });

  it("a ticket delete matches linkCriteria and recheckTicket by ticket and nothing else", async () => {
    const { s, I } = setup();
    await writeRun(s, rec(1, I, { action: "linkCriteria", focus: "T3", level: "epic", epic: "E1" }));
    await writeRun(s, rec(2, I, { action: "linkCriteria", focus: "T4", level: "epic", epic: "E1", job: "job2" }));
    await writeRun(s, rec(3, I, { action: "recheckLinks", focus: "T3", level: "epic", epic: "E1", job: "job3" }));
    await job(s, "x", "linkCriteria", { epic: "E1", input: { ticket: "T3" } });
    await job(s, "x", "recheckTicket", { epic: "E1", input: { ticket: "T3" } });
    await job(s, "x", "linkCriteria", { epic: "E1", input: { ticket: "T4" } });
    await job(s, "x", "recheckLinks", { epic: "E1" });
    const r = await stopWork(s, { initiative: "x", initDir: I, epic: "E1", ticket: "T3" }, "ticket T3", NOW);
    expect(r).toEqual({ stopped: 1, removed: 2 });
    expect((await readRun(s, id(1))).status).toBe("failed");
    expect((await readRun(s, id(1))).note).toBe(NOTE("ticket T3"));
    expect((await readRun(s, id(2))).status).toBe("running");
    expect((await readRun(s, id(3))).status).toBe("running");
    expect((await listJobs(s)).map((j) => `${j.action}:${j.input?.ticket ?? ""}`)).toEqual(["linkCriteria:T4", "recheckLinks:"]);
  });

  it("a running run's queue job ends with the stop note", async () => {
    const { s, I } = setup();
    const j = await job(s, "x", "runClustering");
    await claimNext(s, "w", NOW);
    await acquireSlot(s, I, j.id, null, NOW);
    await writeRun(s, rec(1, I, { job: j.id, queueJob: j.id }));
    const r = await stopWork(s, { initiative: "x", initDir: I }, "initiative x", NOW);
    expect(r).toEqual({ stopped: 1, removed: 1 });
    const run = await readRun(s, id(1));
    expect(run.status).toBe("failed");
    expect(run.note).toBe(NOTE("initiative x"));
    expect(await slotHolder(s, I)).toBe(null);
    expect(await listJobs(s)).toEqual([]);
    expect(outcomeOf(s, j.id)).toMatchObject({ status: "failed", note: NOTE("initiative x") });
  });

  it("still removes jobs when the initiative folder no longer exists", async () => {
    const { s, I } = setup();
    await acquireSlot(s, I, "job1", null, NOW);
    await writeRun(s, rec(1, I));
    const j = await job(s, "x", "runClustering");
    expect(existsSync(I)).toBe(false);
    const r = await stopWork(s, { initiative: "x", initDir: I }, "initiative x", NOW);
    expect(r).toEqual({ stopped: 1, removed: 1 });
    expect((await readRun(s, id(1))).status).toBe("failed");
    expect(await slotHolder(s, I)).toBe(null);
    expect(await listJobs(s)).toEqual([]);
    expect(outcomeOf(s, j.id)).toMatchObject({ status: "failed", note: "removed: initiative x deleted by the owner" });
  });

  it("a second call finds nothing", async () => {
    const { s, I } = setup();
    await writeRun(s, rec(1, I));
    await job(s, "x", "runClustering");
    const t = { initiative: "x", initDir: I };
    expect(await stopWork(s, t, "initiative x", NOW)).toEqual({ stopped: 1, removed: 1 });
    expect(await stopWork(s, t, "initiative x", NOW)).toEqual({ stopped: 0, removed: 0 });
  });
});
