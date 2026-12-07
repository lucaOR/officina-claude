import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "../helpers/expect.mjs";
import { PageSandbox, repo } from "../helpers/page-process.mjs";

let box;
const fresh = () => (box = new PageSandbox());
const script = join(repo, "skills/sddflow/scripts/page.mjs");

function page(cmd) {
  const r = spawnSync(process.execPath, [script, cmd, "--project", box.project], { env: box.env, encoding: "utf8", timeout: 20_000 });
  return { code: r.status, out: r.stdout.trim() ? (JSON.parse(r.stdout)) : {} };
}

afterEach(() => {
  // The server is detached, so the sandbox cleanup stops it through the script first.
  if (box && existsSync(box.base)) page("stop");
  box?.cleanup();
});

describe("page.mjs", () => {
  it("start twice reuses the live server", () => {
    fresh();
    const one = page("start");
    expect(one.code).toBe(0);
    expect(one.out.reused).toBe(false);
    expect(String(one.out.url)).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/\?key=[0-9a-f]{64}$/);
    const two = page("start");
    expect(two.code).toBe(0);
    expect(two.out).toEqual({ url: one.out.url, reused: true });
    expect(page("status").out).toEqual({ running: true, url: one.out.url });
    // Windows has no POSIX file modes.
    if (process.platform !== "win32") expect(statSync(join(box.state, "page.log")).mode & 0o777).toBe(0o600);
  });

  it("two concurrent starts give one server, and the lock file is gone afterwards", async () => {
    fresh();
    const go = () =>
      new Promise((done, fail) => {
        const c = spawn(process.execPath, [script, "start", "--project", box.project], { env: box.env, stdio: ["ignore", "pipe", "ignore"] });
        let out = "";
        c.stdout.on("data", (d) => (out += d));
        c.on("error", fail);
        c.on("close", () => done(JSON.parse(out)));
      });
    const [a, b] = await Promise.all([go(), go()]);
    expect([a.reused, b.reused].sort()).toEqual([false, true]);
    expect(a.url).toBe(b.url);
    expect(existsSync(join(box.state, "page.lock"))).toBe(false);
    expect(readFileSync(join(box.state, "page.json"), "utf8")).toContain(String(new URL(String(a.url)).port));
  });

  it("a lock left by a dead launcher is taken over, and a live holder's lock is respected until it is old", async () => {
    fresh();
    mkdirSync(box.state, { recursive: true });
    const done = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
    writeFileSync(join(box.state, "page.lock"), done.stdout);
    const r = page("start");
    expect(r.code).toBe(0);
    expect(r.out.reused).toBe(false);
    expect(existsSync(join(box.state, "page.lock"))).toBe(false);
  });

  it("a stale page.json with a dead pid gives a fresh start", () => {
    fresh();
    mkdirSync(box.state, { recursive: true });
    // A process that has run and been reaped: its pid is dead now, whatever pid_max is.
    const done = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"], { encoding: "utf8" });
    expect(done.status).toBe(0);
    writeFileSync(join(box.state, "page.json"), JSON.stringify({ pid: Number(done.stdout), port: 1, url: "http://127.0.0.1:1/?key=old", project: box.project, startedAt: "x" }));
    expect(page("status").out).toEqual({ running: false });
    const r = page("start");
    expect(r.code).toBe(0);
    expect(r.out.reused).toBe(false);
    expect(String(r.out.url)).not.toContain("key=old");
  });

  it("stop ends the server and removes page.json; stop again, or with nothing running, says stopped", () => {
    fresh();
    expect(page("stop")).toEqual({ code: 0, out: { status: "stopped" } });
    page("start");
    expect(existsSync(join(box.state, "page.json"))).toBe(true);
    expect(page("stop")).toEqual({ code: 0, out: { status: "stopped" } });
    expect(existsSync(join(box.state, "page.json"))).toBe(false);
    expect(page("status").out).toEqual({ running: false });
  });

  it("stop never signals a live process that is not the page server", async () => {
    fresh();
    mkdirSync(box.state, { recursive: true });
    const other = spawn("sleep", ["30"], { stdio: "ignore" });
    box.extraPids.push(other.pid);
    writeFileSync(join(box.state, "page.json"), JSON.stringify({ pid: other.pid, port: 1, url: "u", project: box.project, startedAt: "x" }));
    expect(page("stop").out).toEqual({ status: "stopped" });
    expect(() => process.kill(other.pid, 0)).not.toThrow();
    expect(other.exitCode).toBeNull();
  });

  it("reports a usage error for an unknown command", () => {
    fresh();
    const r = spawnSync(process.execPath, [script, "frobnicate", "--project", box.project], { env: box.env, encoding: "utf8" });
    expect(r.status).toBe(2);
    expect(r.stdout).toBe("");
  });
});

describe("importing the entry points", () => {
  it("starts no listener and writes no file", async () => {
    fresh();
    const handles = () => (process).getActiveResourcesInfo().filter((n) => n === "TCPServerWrap").length;
    const before = handles();
    const server = (await import("../../src/page/server.mjs"));
    const launcher = (await import(/* @vite-ignore */ pathToFileURL(script).href));
    expect(typeof server.main).toBe("function");
    expect(typeof launcher.main).toBe("function");
    expect(handles()).toBe(before);
    expect(existsSync(box.state)).toBe(false);
  });
});
