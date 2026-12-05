import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "../helpers/expect.mjs";
import { pageAlive, readPageInfo } from "../../src/state/page-info.mjs";

let state;
const kids = [];
beforeEach(() => {
  state = mkdtempSync(join(tmpdir(), "page-info-"));
});
afterEach(() => {
  for (const k of kids.splice(0)) k.kill("SIGKILL");
  rmSync(state, { recursive: true, force: true });
});

const record = (pid) => JSON.stringify({ pid, port: 1, url: "http://127.0.0.1:1/?key=k", project: "/p", startedAt: "2026-12-04T00:00:00.000Z" });
const idle = (...args) => {
  const c = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)", ...args], { stdio: "ignore" });
  kids.push(c);
  return c;
};

describe("readPageInfo", () => {
  it("is null for a missing, malformed or wrongly shaped file", async () => {
    expect(await readPageInfo(state)).toBeNull();
    writeFileSync(join(state, "page.json"), "not json");
    expect(await readPageInfo(state)).toBeNull();
    writeFileSync(join(state, "page.json"), JSON.stringify({ pid: "1" }));
    expect(await readPageInfo(state)).toBeNull();
    writeFileSync(join(state, "page.json"), "null");
    expect(await readPageInfo(state)).toBeNull();
  });
  it("returns the record", async () => {
    writeFileSync(join(state, "page.json"), record(42));
    expect(await readPageInfo(state)).toEqual({ pid: 42, port: 1, url: "http://127.0.0.1:1/?key=k", project: "/p", startedAt: "2026-12-04T00:00:00.000Z" });
  });
});

describe("pageAlive", () => {
  it("is false with no record", async () => {
    expect(await pageAlive(state)).toBe(false);
  });
  it("is false for a pid that is gone", async () => {
    const c = idle("src/page/server.mjs");
    const pid = c.pid;
    await new Promise((r) => {
      c.once("exit", r);
      c.kill("SIGKILL");
    });
    writeFileSync(join(state, "page.json"), record(pid));
    expect(await pageAlive(state)).toBe(false);
  });
  it("is false for a live process that is not the page server (a reused pid)", async () => {
    writeFileSync(join(state, "page.json"), record(idle().pid));
    expect(await pageAlive(state)).toBe(false);
  });
  it("is true for a live process whose command line holds src/page/server.mjs", async () => {
    const c = idle("src/page/server.mjs");
    await new Promise((r) => setTimeout(r, 100));
    writeFileSync(join(state, "page.json"), record(c.pid));
    expect(await pageAlive(state)).toBe(true);
  });
});
