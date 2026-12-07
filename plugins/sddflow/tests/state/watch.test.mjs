import { spawn } from "node:child_process";
import { chmodSync, mkdirSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "../helpers/expect.mjs";
import { stateDir } from "../../src/state/paths.mjs";
import { enqueue } from "../../src/state/queue.mjs";
import { readRun, writeRun } from "../../src/state/records.mjs";
import { tempDir } from "../helpers/tmp.mjs";

const script = resolve(import.meta.dirname, "../../skills/sddflow/scripts/watch.mjs");
const run = (args, env) =>
  new Promise((done) => {
    const env2 = { ...process.env, ...env };
    delete env2.NODE_OPTIONS;
    const c = spawn(process.execPath, [script, ...args], { env: env2 });
    let out = "";
    let err = "";
    c.stdout.on("data", (d) => (out += d));
    c.stderr.on("data", (d) => (err += d));
    c.on("close", (code) => done({ code, out, err }));
  });
const setup = () => {
  const root = realpathSync(tempDir("state-watch-"));
  const project = join(root, "project");
  const env = { SDDFLOW_STATE_DIR: join(root, "state") };
  return { project, env, state: stateDir(project, env) };
};

describe("watch.mjs", () => {
  it("prints one job line and exits 0 when a job is queued", async () => {
    const { project, env, state } = setup();
    const job = await enqueue(state, { action: "runClustering", initiative: "x", epic: "E1" });
    const r = await run(["--project", project, "--interval-ms", "50"], env);
    expect(r).toMatchObject({ code: 0, out: `${JSON.stringify({ job: job.id })}\n`, err: "" });
    expect(readdirSync(join(state, "watchers"))).toEqual([]);
  });

  it("claims a job enqueued while it waits", async () => {
    const { project, env, state } = setup();
    const p = run(["--project", project, "--interval-ms", "50"], env);
    await new Promise((r) => setTimeout(r, 300));
    const job = await enqueue(state, { action: "runClustering", initiative: "x", epic: "E1" });
    expect((await p).out).toBe(`${JSON.stringify({ job: job.id })}\n`);
  });

  it("prints idle at the max wait with no job", async () => {
    const { project, env } = setup();
    const r = await run(["--project", project, "--interval-ms", "50", "--max-wait-ms", "200"], env);
    expect(r).toMatchObject({ code: 0, out: '{"idle":true}\n', err: "" });
  });

  it("4 watchers over 2 jobs: two claim distinct jobs and two go idle", async () => {
    const { project, env, state } = setup();
    const jobs = [await enqueue(state, { action: "runClustering", initiative: "x", epic: "E1" }), await enqueue(state, { action: "runClustering", initiative: "x", epic: "E2" })];
    const rs = await Promise.all(Array.from({ length: 4 }, () => run(["--project", project, "--interval-ms", "20", "--max-wait-ms", "1500"], env)));
    expect(rs.map((r) => r.code)).toEqual([0, 0, 0, 0]);
    expect(rs.map((r) => r.err)).toEqual(["", "", "", ""]);
    const lines = rs.map((r) => r.out.trim());
    const claimed = lines.filter((l) => l.startsWith('{"job"')).map((l) => (JSON.parse(l)).job);
    expect(claimed.sort()).toEqual(jobs.map((j) => j.id).sort());
    expect(lines.filter((l) => l === '{"idle":true}')).toHaveLength(2);
  });

  it("a beat expires a stale running run", async () => {
    const { project, env, state } = setup();
    const id = "00000000-0000-4000-8000-000000000001";
    const old = new Date(0).toISOString();
    await writeRun(state, {
      run: id, job: "j", initDir: "/i", dir: "/i", project: "/p", role: "clarifier", agent: "sddflow:clarifier", level: "initiative",
      status: "running", startedAt: old, touchedAt: old, proposals: [], counters: { findings: 0, checks: 0 },
    });
    const r = await run(["--project", project, "--interval-ms", "20", "--max-wait-ms", "100"], { ...env, SDDFLOW_RUN_TIMEOUT_MS: "60000" });
    expect(r).toMatchObject({ code: 0, err: "" });
    expect(await readRun(state, id)).toMatchObject({ status: "expired" });
  });

  // The failure comes from a read-only runs folder (mode 0o500); Windows has no POSIX modes.
  it.skipIf(process.platform === "win32")("a failing expiry is one stderr line and the watcher keeps beating", async () => {
    const { project, env, state } = setup();
    const id = "00000000-0000-4000-8000-000000000002";
    const old = new Date(0).toISOString();
    await writeRun(state, {
      run: id, job: "j", initDir: "/i", dir: "/i", project: "/p", role: "clarifier", agent: "sddflow:clarifier", level: "initiative",
      status: "running", startedAt: old, touchedAt: old, proposals: [], counters: { findings: 0, checks: 0 },
    });
    chmodSync(join(state, "runs"), 0o500);
    try {
      const r = await run(["--project", project, "--interval-ms", "20", "--max-wait-ms", "200"], { ...env, SDDFLOW_RUN_TIMEOUT_MS: "60000" });
      expect(r).toMatchObject({ code: 0, out: '{"idle":true}\n' });
      expect(r.err.trim().split("\n")).toHaveLength(1);
      expect(r.err).toMatch(/^watch: expire failed: /);
    } finally {
      chmodSync(join(state, "runs"), 0o700);
    }
  });

  it("answers a bad option with one line on stderr and 2", async () => {
    const { project, env } = setup();
    const r = await run(["--project", project, "--interval-ms", "abc"], env);
    expect(r.code).toBe(2);
    expect(r.out).toBe("");
    expect(r.err.trim().split("\n")).toHaveLength(1);
    expect((await run(["--bogus"], env)).code).toBe(2);
  });

  describe("--with-page", () => {
    it("exits 4 with stopped when no page server is alive", async () => {
      const { project, env } = setup();
      const r = await run(["--project", project, "--interval-ms", "50", "--with-page"], env);
      expect(r).toMatchObject({ code: 4, out: '{"stopped":true}\n', err: "" });
    });

    it("keeps watching while page.json names a live server.ts pid", async () => {
      const { project, env, state } = setup();
      // A dummy process whose command line names src/page/server.mjs, so pageAlive accepts its pid.
      const dummy = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)", "src/page/server.mjs"], { stdio: "ignore" });
      try {
        mkdirSync(state, { recursive: true });
        writeFileSync(join(state, "page.json"), JSON.stringify({ pid: dummy.pid, port: 1, url: "http://127.0.0.1:1/", project, startedAt: "x" }));
        const r = await run(["--project", project, "--interval-ms", "50", "--max-wait-ms", "300", "--with-page"], env);
        expect(r).toMatchObject({ code: 0, out: '{"idle":true}\n', err: "" });
      } finally {
        dummy.kill("SIGKILL");
      }
    });

    it("notices a page that died after the first check, on a later beat", async () => {
      const { project, env, state } = setup();
      const dummy = spawn(process.execPath, ["-e", "setTimeout(()=>{},30000)", "src/page/server.mjs"], { stdio: "ignore" });
      try {
        mkdirSync(state, { recursive: true });
        writeFileSync(join(state, "page.json"), JSON.stringify({ pid: dummy.pid, port: 1, url: "http://127.0.0.1:1/", project, startedAt: "x" }));
        setTimeout(() => dummy.kill("SIGKILL"), 200);
        const r = await run(["--project", project, "--interval-ms", "50", "--max-wait-ms", "5000", "--with-page"], env);
        expect(r).toMatchObject({ code: 4, out: '{"stopped":true}\n', err: "" });
      } finally {
        dummy.kill("SIGKILL");
      }
    });

    it("still serves a queued job when no page is alive", async () => {
      const { project, env, state } = setup();
      const job = await enqueue(state, { action: "runClustering", initiative: "x", epic: "E1" });
      const r = await run(["--project", project, "--interval-ms", "50", "--with-page"], env);
      expect(r).toMatchObject({ code: 0, out: `${JSON.stringify({ job: job.id })}\n` });
    });
  });
});
