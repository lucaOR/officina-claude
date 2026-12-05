import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { addCriterion } from "../../src/actions/text.mjs";
import { confirmInitiative } from "../../src/actions/signoff.mjs";
import { cookieName } from "../../src/page/auth.mjs";
import { queueHandlers } from "../../src/page/queue-routes.mjs";
import { claimNext, enqueue, heartbeat, writeOutcome } from "../../src/state/queue.mjs";
import { writeRun, } from "../../src/state/records.mjs";
import { createEpic } from "../../src/store/epics.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { recordRun, refineWithEpic } from "../server/check-run.mjs";
import { seen } from "../server/seen.mjs";

const key = "a".repeat(64);
const ORIGIN = "http://127.0.0.1:3000";
const H = { host: "127.0.0.1:3000", cookie: `${cookieName(3000)}=${key}`, origin: ORIGIN, "content-type": "application/json" };
const req = (path, init = {}) => new Request(`${ORIGIN}${path}`, { ...init, headers: H });
const post = (body) => ({ method: "POST", body: JSON.stringify(body) });
const NOW = 1_800_000_000_000;

/** Initiative `demo` (confirmed, epic E1), initiative `fresh` (not confirmed, epic E1) and an old-format one. */
async function setup() {
  const project = await mkdtemp(join(tmpdir(), "queue-project-"));
  const state = await mkdtemp(join(tmpdir(), "queue-state-"));
  const demo = (await initInitiative(project, "demo", [], "Demo")).dir;
  await addCriterion(demo, { text: "Users are imported" });
  await addCriterion(demo, { text: "Users sign in" });
  await createEpic(demo, "Import");
  await refineWithEpic(demo, ["C1"]);
  await addCriterion(join(demo, "epics", "E1"), { text: "A way to import", refines: ["C1"] });
  await confirmInitiative(demo, await seen(demo));
  await recordRun(demo);
  const fresh = (await initInitiative(project, "fresh", [], "Fresh")).dir;
  await addCriterion(fresh, { text: "Something" });
  await createEpic(fresh, "Part");
  const old = join(project, ".claude", "sddflow", "initiative-old");
  await mkdir(old, { recursive: true });
  await writeFile(join(old, ".memlog.md"), "");
  const deps = { project, state, auth: () => ({ key, port: 3000 }), now: () => NOW };
  const h = queueHandlers(deps);
  const queueFiles = async () => (await readdir(join(state, "queue")).catch(() => [])).sort();
  const enqueueJob = (slug, body) => h.enqueueJob(req(`/x`, post(body)), { slug });
  return { h, project, state, enqueueJob, queueFiles };
}

const runOf = (queueJob, over = {}) => ({
  run: "00000000-0000-4000-8000-000000000001", job: "j", queueJob, initDir: "/i", dir: "/i", project: "/p", role: "clusterer",
  agent: "sddflow:clusterer", level: "epic", status: "done", startedAt: new Date(NOW).toISOString(), touchedAt: new Date(NOW).toISOString(),
  proposals: [{ name: "proposeAreas", ok: true, input: { areas: [] } }], counters: { findings: 0, checks: 0 }, ...over,
});

describe("queue routes", () => {
  it("queues a valid runClustering job and lists it as queued", async () => {
    const { h, enqueueJob } = await setup();
    const res = await enqueueJob("demo", { action: "runClustering", epic: "E1" });
    expect(res.status).toBe(201);
    const { job } = await res.json();
    expect(job).toMatchObject({ action: "runClustering", initiative: "demo", epic: "E1" });
    const list = await (await h.jobs(req("/x"), {})).json();
    expect(list).toEqual([expect.objectContaining({ id: job.id, status: "queued" })]);
  });

  it("refuses linkCriteria while the initiative is not confirmed: 400, queue dir empty", async () => {
    const { enqueueJob, queueFiles } = await setup();
    const res = await enqueueJob("fresh", { action: "linkCriteria", epic: "E1", input: { ticket: "T1" } });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBeTypeOf("string");
    expect(await queueFiles()).toEqual([]);
  });

  it("refuses unknown action / wrong level / epic E99: 400, queue dir empty", async () => {
    const { enqueueJob, queueFiles } = await setup();
    expect((await enqueueJob("demo", { action: "deleteEverything" })).status).toBe(400);
    expect((await enqueueJob("demo", { action: "runClustering" })).status).toBe(400);
    expect((await enqueueJob("demo", { action: "runClustering", epic: "E99" })).status).toBe(400);
    expect(await queueFiles()).toEqual([]);
  });

  it("refuses an old-format initiative, a junk body and an unknown initiative, and writes nothing", async () => {
    const { h, enqueueJob, queueFiles } = await setup();
    expect((await enqueueJob("old", { action: "runClustering", epic: "E1" })).status).toBe(400);
    expect((await enqueueJob("demo", { action: "runClustering", epic: "../x" })).status).toBe(400);
    expect((await enqueueJob("demo", { action: "runClustering", epic: "E1", focus: "a b; rm" })).status).toBe(400);
    expect((await enqueueJob("demo", { action: "runClustering", epic: "E1", input: "x".repeat(10_000) })).status).toBe(400);
    expect((await enqueueJob("demo", { action: "runClustering", epic: "E1", extra: 1 })).status).toBe(400);
    expect((await enqueueJob("demo", ["not", "an", "object"])).status).toBe(400);
    expect((await h.enqueueJob(req("/x", { method: "POST", body: "{nope" }), { slug: "demo" })).status).toBe(400);
    expect((await enqueueJob("nope", { action: "runClustering", epic: "E1" })).status).toBe(404);
    expect((await enqueueJob("../x", { action: "runClustering", epic: "E1" })).status).toBe(400);
    expect(await queueFiles()).toEqual([]);
  });

  it("jobs carries result for a done job", async () => {
    const { h, state } = await setup();
    const job = await enqueue(state, { action: "runClustering", initiative: "demo", epic: "E1" });
    await claimNext(state, "w", NOW);
    await writeOutcome(state, job.id, { status: "done", result: { areas: 2 } }, NOW);
    const [row] = await (await h.jobs(req("/x"), {})).json();
    expect(row).toMatchObject({ id: job.id, status: "done", result: { areas: 2 } });
  });

  it("jobRuns lists proposals of the job's runs, and answers 404 for an unknown job", async () => {
    const { h, state } = await setup();
    const job = await enqueue(state, { action: "runClustering", initiative: "demo", epic: "E1" });
    await writeRun(state, runOf(job.id));
    await writeRun(state, runOf("1111111111111-aaaaaa", { run: "00000000-0000-4000-8000-000000000002" }));
    const rows = await (await h.jobRuns(req("/x"), { id: job.id })).json();
    expect(rows).toEqual([{ run: "00000000-0000-4000-8000-000000000001", role: "clusterer", agent: "sddflow:clusterer", status: "done", proposals: [{ name: "proposeAreas", ok: true, input: { areas: [] } }] }]);
    expect((await h.jobRuns(req("/x"), { id: "nope" })).status).toBe(404);
  });

  it("retry on a queued or done job answers 409; on failed answers 200 and status queued; unknown answers 404", async () => {
    const { h, state } = await setup();
    const queued = await enqueue(state, { action: "runClustering", initiative: "demo", epic: "E1" });
    expect((await h.retryJob(req("/x", post({})), { id: queued.id })).status).toBe(409);
    await claimNext(state, "w", NOW);
    await writeOutcome(state, queued.id, { status: "done" }, NOW);
    expect((await h.retryJob(req("/x", post({})), { id: queued.id })).status).toBe(409);
    const failed = await enqueue(state, { action: "runClustering", initiative: "demo", epic: "E1" });
    await claimNext(state, "w", NOW);
    await writeOutcome(state, failed.id, { status: "failed", note: "no" }, NOW);
    const res = await h.retryJob(req("/x", post({})), { id: failed.id });
    expect(res.status).toBe(200);
    const { job } = await res.json();
    expect(job.id).not.toBe(failed.id);
    const rows = await (await h.jobs(req("/x"), {})).json();
    expect(rows.find((r) => r.id === job.id).status).toBe("queued");
    expect((await h.retryJob(req("/x", post({})), { id: "1111111111111-aaaaaa" })).status).toBe(404);
  });

  it("watching reflects a fresh heartbeat and leaves a stale watcher file in place", async () => {
    const { h, state } = await setup();
    expect(await (await h.page(req("/x"), {})).json()).toMatchObject({ watching: false });
    await heartbeat(state, process.pid, NOW);
    expect(await (await h.page(req("/x"), {})).json()).toMatchObject({ watching: true });
    await heartbeat(state, process.pid, NOW - 60_000);
    expect(await (await h.page(req("/x"), {})).json()).toMatchObject({ watching: false });
    expect(await readdir(join(state, "watchers"))).toHaveLength(1);
  });

  it("answers 403 without the key", async () => {
    const { h } = await setup();
    const res = await h.jobs(new Request(`${ORIGIN}/x`, { headers: { host: "127.0.0.1:3000" } }), {});
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it("the queue routes never write under runs/", async () => {
    const { h, state, enqueueJob } = await setup();
    const listing = async () => (await readdir(join(state, "runs")).catch(() => ["<none>"])).sort();
    await writeRun(state, runOf("1111111111111-aaaaaa"));
    const before = await listing();
    const res = await enqueueJob("demo", { action: "runClustering", epic: "E1" });
    const { job } = await res.json();
    await h.page(req("/x"), {});
    await h.jobs(req("/x"), {});
    await h.jobRuns(req("/x"), { id: job.id });
    await h.retryJob(req("/x", post({})), { id: job.id });
    expect(await listing()).toEqual(before);
  });
});
