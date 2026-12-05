import { existsSync, mkdirSync, readdirSync, realpathSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { deleteEpic, deleteInitiative } from "../../src/actions/delete.mjs";
import { PAGE_INPUT_CHECKS } from "../../src/actions/signoff.mjs";
import { PAGE_ACTIONS } from "../../src/page/actions.mjs";
import { buildTools } from "../../src/roles/tools.mjs";
import { enqueue, listJobs } from "../../src/state/queue.mjs";
import { readRun, writeRun } from "../../src/state/records.mjs";
import { archiveStamp } from "../../src/store/archive.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { readMemlog } from "../../src/store/memlog.mjs";
import { loadSnapshot } from "../../src/store/snapshot.mjs";
import { epicFolder } from "../server/epic-folder.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const NOW = Date.parse("2026-12-05T10:00:00.000Z");

/** Initiative `x` with confirmed Criteria and epic E1, a state folder, and the context the page passes. */
async function setup() {
  const epic = await epicFolder(["Users are imported"]);
  const init = dirname(dirname(epic));
  const root = dirname(dirname(dirname(init)));
  const state = realpathSync(tempDir("delete-state-"));
  mkdirSync(join(state, "runs"), { recursive: true });
  return { epic, init, root, state, ctx: { state, now: () => NOW } };
}

const run = (n, initDir, over = {}) => ({
  run: `00000000-0000-4000-8000-00000000000${n}`, job: `job${n}`, initDir, dir: initDir, project: "/p", role: "clarifier",
  agent: "sddflow:clarifier", level: "initiative", status: "running", startedAt: new Date(0).toISOString(),
  touchedAt: new Date(0).toISOString(), proposals: [], counters: { findings: 0, checks: 0 }, ...over,
});
const runId = (n) => run(n, "/x").run;
const entries = (state, kind) => readdirSync(join(state, "archive", kind));

describe("delete actions", () => {
  it("deletes are registered page actions and never agent tools", () => {
    const tools = Object.values(buildTools({ initDir: "/x" })).flat().map((t) => t.name);
    for (const name of ["deleteInitiative", "deleteEpic"]) {
      expect(Object.hasOwn(PAGE_ACTIONS, name)).toBe(true);
      expect(Object.hasOwn(PAGE_INPUT_CHECKS, name)).toBe(true);
    }
    expect(tools.length > 0).toBe(true);
    for (const t of tools) expect(/delete[_-]?(initiative|epic|ticket)/i.test(t)).toBe(false);
  });

  it("deleteInitiative moves the folder to the archive and removes its jobs", async () => {
    const { init, state, ctx } = await setup();
    await enqueue(state, { action: "runClustering", initiative: "x" });
    expect(await deleteInitiative(init, {}, ctx)).toEqual({ stopped: 0, removed: 1 });
    expect(existsSync(init)).toBe(false);
    const [entry] = entries(state, "initiatives");
    expect(entry).toBe(`x-${archiveStamp(NOW)}`);
    expect(existsSync(join(state, "archive", "initiatives", entry, "epics", "E1", "epic.toml"))).toBe(true);
    expect(await listJobs(state)).toEqual([]);
  });

  it("deleteInitiative stops a running run of the initiative and of its epic", async () => {
    const { init, state, ctx } = await setup();
    await writeRun(state, run(1, init));
    await writeRun(state, run(2, init, { level: "epic", epic: "E1", job: "job2" }));
    expect(await deleteInitiative(init, {}, ctx)).toEqual({ stopped: 2, removed: 0 });
    expect((await readRun(state, runId(1))).status).toBe("failed");
    expect((await readRun(state, runId(2))).note).toBe("stopped: initiative x deleted by the owner");
  });

  it("a second deleteInitiative fails with a clear error and the archive keeps one entry", async () => {
    const { init, state, ctx } = await setup();
    await deleteInitiative(init, {}, ctx);
    await expect(deleteInitiative(init, {}, { ...ctx, now: () => NOW + 1 })).rejects.toThrow("unknown initiative x");
    expect(entries(state, "initiatives")).toHaveLength(1);
  });

  it("two deleteInitiative calls at once leave one archive entry and one clear error", async () => {
    const { init, state, ctx } = await setup();
    const results = await Promise.allSettled([deleteInitiative(init, {}, ctx), deleteInitiative(init, {}, { ...ctx, now: () => NOW + 1 })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected").reason.message).toBe("unknown initiative x");
    expect(entries(state, "initiatives")).toHaveLength(1);
  });

  it("the slug is free again after a delete", async () => {
    const { init, root, ctx } = await setup();
    await deleteInitiative(init, {}, ctx);
    const again = await initInitiative(root, "x", [], "Again");
    expect(again.dir).toBe(init);
    expect(existsSync(init)).toBe(true);
  });

  it("a job queued while the initiative moves is removed by the second sweep", async () => {
    const { init, state, ctx } = await setup();
    const rename = async (a, b) => {
      await enqueue(state, { action: "runClustering", initiative: "x" });
      renameSync(a, b);
    };
    expect(await deleteInitiative(init, {}, { ...ctx, rename })).toEqual({ stopped: 0, removed: 1 });
    expect(await listJobs(state)).toEqual([]);
  });

  it("deleteEpic archives the epic, retires its id, and leaves the initiative whole", async () => {
    const { epic, init, state, ctx } = await setup();
    await deleteEpic(epic, {}, ctx);
    expect(existsSync(epic)).toBe(false);
    expect(entries(state, "epics")).toEqual([`x-E1-${archiveStamp(NOW)}`]);
    const s = await loadSnapshot(init);
    expect(s.epics).toEqual([]);
    expect(s.view.refinedBy).toEqual({});
    const note = (await readMemlog(init)).at(-1);
    expect(note.text).toBe("deleted epic E1 (Epic) by the owner");
    expect(note.type).toBe("note");
    expect(note.source).toBe("page");
    expect((await createEpic(init, "Next")).id).toBe("E2");
  });

  it("deleteEpic refuses an epic that does not exist", async () => {
    const { init, ctx } = await setup();
    await expect(deleteEpic(join(init, "epics", "E9"), {}, ctx)).rejects.toThrow("unknown epic E9");
  });

  it("a second deleteEpic fails with a clear error, writes one note, and the archive keeps one entry", async () => {
    const { epic, init, state, ctx } = await setup();
    await deleteEpic(epic, {}, ctx);
    await expect(deleteEpic(epic, {}, { ...ctx, now: () => NOW + 1 })).rejects.toThrow("unknown epic E1");
    expect(entries(state, "epics")).toHaveLength(1);
    expect((await readMemlog(init)).filter((e) => e.text.startsWith("deleted epic"))).toHaveLength(1);
  });

  it("two deleteEpic calls at once leave one archive entry and one clear error", async () => {
    const { epic, state, ctx } = await setup();
    const results = await Promise.allSettled([deleteEpic(epic, {}, ctx), deleteEpic(epic, {}, { ...ctx, now: () => NOW + 1 })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.find((r) => r.status === "rejected").reason.message).toBe("unknown epic E1");
    expect(entries(state, "epics")).toHaveLength(1);
  });

  it("two deleteEpic calls at once with a queued job on the epic both end clearly and leave nothing in queue/", async () => {
    const { epic, state, ctx } = await setup();
    const job = await enqueue(state, { action: "runClustering", initiative: "x", epic: "E1" });
    const results = await Promise.allSettled([deleteEpic(epic, {}, ctx), deleteEpic(epic, {}, { ...ctx, now: () => NOW + 1 })]);
    for (const r of results.filter((x) => x.status === "rejected")) expect(r.reason.message).toBe("unknown epic E1");
    expect(results.filter((r) => r.status === "fulfilled").length >= 1).toBe(true);
    expect(entries(state, "epics")).toHaveLength(1);
    expect(readdirSync(join(state, "archive", "queue")).filter((n) => n.startsWith(job.id))).toHaveLength(2);
    expect(readdirSync(join(state, "queue")).filter((n) => n.startsWith(job.id))).toEqual([]);
  });

  it("two deleteInitiative calls at once with a queued job both end clearly and leave nothing in queue/", async () => {
    const { init, state, ctx } = await setup();
    const job = await enqueue(state, { action: "runClustering", initiative: "x" });
    const results = await Promise.allSettled([deleteInitiative(init, {}, ctx), deleteInitiative(init, {}, { ...ctx, now: () => NOW + 1 })]);
    for (const r of results.filter((x) => x.status === "rejected")) expect(r.reason.message).toBe("unknown initiative x");
    expect(results.filter((r) => r.status === "fulfilled").length >= 1).toBe(true);
    expect(entries(state, "initiatives")).toHaveLength(1);
    expect(readdirSync(join(state, "archive", "queue")).filter((n) => n.startsWith(job.id))).toHaveLength(2);
    expect(readdirSync(join(state, "queue")).filter((n) => n.startsWith(job.id))).toEqual([]);
  });

  it("deleteEpic stops an epic run and keeps an initiative-level run", async () => {
    const { epic, init, state, ctx } = await setup();
    await writeRun(state, run(1, init));
    await writeRun(state, run(2, init, { level: "epic", epic: "E1", job: "job2" }));
    await enqueue(state, { action: "runClustering", initiative: "x" });
    await enqueue(state, { action: "runClustering", initiative: "x", epic: "E1" });
    expect(await deleteEpic(epic, {}, ctx)).toEqual({ stopped: 1, removed: 1 });
    expect((await readRun(state, runId(1))).status).toBe("running");
    expect((await readRun(state, runId(2))).status).toBe("failed");
    expect((await listJobs(state)).map((j) => j.epic)).toEqual([undefined]);
  });

  it("a job queued while the epic moves is removed by the second sweep", async () => {
    const { epic, state, ctx } = await setup();
    const rename = async (a, b) => {
      await enqueue(state, { action: "runClustering", initiative: "x", epic: "E1" });
      renameSync(a, b);
    };
    expect(await deleteEpic(epic, {}, { ...ctx, rename })).toEqual({ stopped: 0, removed: 1 });
    expect(await listJobs(state)).toEqual([]);
  });

  it("a failed move leaves the epic in place with its id already retired", async () => {
    const { epic, init, ctx } = await setup();
    const rename = async () => {
      throw new Error("disk full");
    };
    await expect(deleteEpic(epic, {}, { ...ctx, rename })).rejects.toThrow("disk full");
    expect(existsSync(epic)).toBe(true);
    expect((await readMemlog(init)).at(-1).text).toBe("deleted epic E1 (Epic) by the owner");
  });

  it("a retry after a failed move writes the retire note once", async () => {
    const { epic, init, ctx } = await setup();
    const rename = async () => {
      throw new Error("disk full");
    };
    await expect(deleteEpic(epic, {}, { ...ctx, rename })).rejects.toThrow("disk full");
    await deleteEpic(epic, {}, { ...ctx, now: () => NOW + 1 });
    expect((await readMemlog(init)).filter((e) => e.text.startsWith("deleted epic E1"))).toHaveLength(1);
  });

  it("both refuse a body with fields and change nothing", async () => {
    const { epic, init, state, ctx } = await setup();
    await expect(deleteInitiative(init, { x: 1 }, ctx)).rejects.toThrow();
    await expect(deleteEpic(epic, { x: 1 }, ctx)).rejects.toThrow();
    expect(existsSync(epic)).toBe(true);
    expect(existsSync(join(state, "archive"))).toBe(false);
  });
});
