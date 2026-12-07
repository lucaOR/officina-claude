import { spawn } from "node:child_process";
import { request } from "node:http";
import { createServer } from "node:net";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "../helpers/expect.mjs";
import { initInitiative } from "../../src/store/initiative.mjs";
import { exited, http, PageSandbox, repo } from "../helpers/page-process.mjs";

// Windows ends a process at once on a kill: no SIGTERM handler runs, so it neither exits 0 nor removes page.json.
const posixIt = process.platform === "win32" ? it.skip : it;

let box;
const fresh = () => (box = new PageSandbox());
afterEach(() => box?.cleanup());

const host = (port) => ({ host: `127.0.0.1:${port}` });
const cookie = (key, port) => `sddflow_key_${port}=${key}`;

describe("page server", () => {
  it("binds 127.0.0.1 only", async () => {
    fresh();
    const { info } = await box.launch();
    expect(new URL(info.url).hostname).toBe("127.0.0.1");
    expect(info.url).toBe(`http://127.0.0.1:${info.port}/?key=${box.key()}`);
    expect(info.project).toBe(box.project);
    // Windows has no POSIX file modes: it reports 0o666 for every file.
    if (process.platform !== "win32") {
      expect(statSync(join(box.state, "page.json")).mode & 0o777).toBe(0o600);
      expect(statSync(join(box.state, "page-key")).mode & 0o777).toBe(0o600);
    }
    expect(box.key()).toMatch(/^[0-9a-f]{64}$/);
  });

  it("answers 403 to a Host that is not loopback", async () => {
    fresh();
    const { info } = await box.launch();
    const r = await http(info.port, "/api/initiatives", { headers: { host: `evil.test:${info.port}`, cookie: cookie(box.key(), info.port) } });
    expect(r.status).toBe(403);
    expect((await http(info.port, "/", { headers: { host: `evil.test:${info.port}` } })).status).toBe(403);
  });

  it("refuses a foreign Host before it reads the body", async () => {
    fresh();
    const { info } = await box.launch();
    const r = await http(info.port, "/api/initiative/demo/jobs", { method: "POST", headers: { host: `evil.test:${info.port}`, origin: `http://evil.test:${info.port}`, cookie: cookie(box.key(), info.port) }, body: "x".repeat(65_537) });
    expect(r.status).toBe(403);
    expect(JSON.parse(r.body)).toEqual({ error: "bad host" });
  });

  it("answers 400 to a request target that starts with two slashes", async () => {
    fresh();
    const { info } = await box.launch();
    expect((await http(info.port, `//other.host/x?key=${box.key()}`, { headers: host(info.port) })).status).toBe(400);
  });

  it("answers 403 to a POST with no Origin or a foreign one", async () => {
    fresh();
    const { info } = await box.launch();
    const h = { ...host(info.port), cookie: cookie(box.key(), info.port), "content-type": "application/json" };
    const path = "/api/initiative/demo/actions/confirmCriterion";
    expect((await http(info.port, path, { method: "POST", headers: h, body: "{}" })).status).toBe(403);
    expect((await http(info.port, path, { method: "POST", headers: { ...h, origin: "http://evil.test" }, body: "{}" })).status).toBe(403);
  });

  it("answers 401 to an API call without the cookie, and 200 with it", async () => {
    fresh();
    const { info } = await box.launch();
    expect((await http(info.port, "/api/initiatives", { headers: host(info.port) })).status).toBe(401);
    const ok = await http(info.port, "/api/initiatives", { headers: { ...host(info.port), cookie: cookie(box.key(), info.port) } });
    expect(ok.status).toBe(200);
    expect(JSON.parse(ok.body)).toEqual([]);
    const unknown = await http(info.port, "/api/nope", { headers: { ...host(info.port), cookie: cookie(box.key(), info.port) } });
    expect(unknown.status).toBe(404);
    expect((await http(info.port, "/api/jobs", { method: "DELETE", headers: { ...host(info.port), cookie: cookie(box.key(), info.port) } })).status).toBe(405);
  });

  it("/?key=wrong is 403; /?key=<key> is a 307 that sets an HttpOnly SameSite=Strict cookie", async () => {
    fresh();
    const { info } = await box.launch();
    const bad = await http(info.port, `/?key=${"0".repeat(64)}`, { headers: host(info.port) });
    expect(bad.status).toBe(403);
    expect(bad.headers["set-cookie"]).toBeUndefined();
    const good = await http(info.port, `/?key=${box.key()}`, { headers: host(info.port) });
    expect(good.status).toBe(307);
    expect(good.headers.location).toBe(`http://127.0.0.1:${info.port}/`);
    const set = String(good.headers["set-cookie"]);
    expect(set).toContain(`sddflow_key_${info.port}=${box.key()}`);
    expect(set).toContain("HttpOnly");
    expect(set).toContain("SameSite=Strict");
  });

  it("serves static paths with the CSP header and 404s a path outside the two folders", async () => {
    fresh();
    const { info } = await box.launch();
    const core = await http(info.port, "/core/labels.mjs", { headers: host(info.port) });
    expect(core.status).toBe(200);
    expect(core.headers["content-security-policy"]).toContain("default-src 'self'");
    const out = await http(info.port, "/core/..%2fstore%2ffsx.ts", { headers: host(info.port) });
    expect(out.status).toBe(404);
    expect(out.headers["content-security-policy"]).toContain("default-src 'self'");
  });

  it("answers 413 to a body over 64 KiB", async () => {
    fresh();
    const { info } = await box.launch();
    const r = await http(info.port, "/api/initiative/demo/jobs", { method: "POST", headers: { ...host(info.port), origin: `http://127.0.0.1:${info.port}`, cookie: cookie(box.key(), info.port) }, body: "x".repeat(65_537) });
    expect(r.status).toBe(413);
  });

  it("makes a new key on every launch", async () => {
    fresh();
    const first = await box.launch();
    const keyOne = box.key();
    first.child.kill("SIGTERM");
    await exited(first.child, 30_000);
    // On Windows the kill is abrupt and no handler removes page.json; the stale record must not be taken for the new server.
    if (process.platform === "win32") rmSync(join(box.state, "page.json"), { force: true });
    const second = await box.launch();
    expect(box.key()).not.toBe(keyOne);
    expect(second.info.url).toContain(box.key());
    expect(second.info.pid).not.toBe(first.info.pid);
  });

  it("refuses to start while another server owns page.json, and leaves its files alone", async () => {
    fresh();
    const first = await box.launch();
    const before = readFileSync(join(box.state, "page.json"), "utf8");
    const second = spawn(process.execPath, [join(repo, "src/page/server.mjs"), "--project", box.project], { env: box.env, stdio: ["ignore", "ignore", "pipe"] });
    box.children.push(second);
    let err = "";
    second.stderr.on("data", (d) => (err += d));
    expect(await exited(second, 30_000)).toBe(1);
    expect(err).toMatch(/already runs/);
    expect(readFileSync(join(box.state, "page.json"), "utf8")).toBe(before);
    expect((await http(first.info.port, "/api/initiatives", { headers: { ...host(first.info.port), cookie: cookie(box.key(), first.info.port) } })).status).toBe(200);
  });

  posixIt("exits on SIGTERM and removes page.json", async () => {
    fresh();
    const { child } = await box.launch();
    child.kill("SIGTERM");
    expect(await exited(child, 30_000)).toBe(0);
    expect(existsSync(join(box.state, "page.json"))).toBe(false);
  });

  it("exits after the idle timeout and removes page.json", async () => {
    fresh();
    const { child } = await box.launch({ SDDFLOW_PAGE_IDLE_MS: "300" });
    expect(await exited(child, 30_000)).toBe(0);
    expect(existsSync(join(box.state, "page.json"))).toBe(false);
  });

  it("counts an open event stream as activity", async () => {
    fresh();
    await initInitiative(box.project, "demo", [], "Demo");
    const { child, info } = await box.launch({ SDDFLOW_PAGE_IDLE_MS: "600" });
    const req = request({ host: "127.0.0.1", port: info.port, path: "/api/initiative/demo/events", headers: { ...host(info.port), cookie: cookie(box.key(), info.port) } });
    const opened = new Promise((done) => req.on("response", (res) => done(res.statusCode ?? 0)));
    req.on("error", () => undefined);
    req.end();
    expect(await opened).toBe(200);
    await new Promise((r) => setTimeout(r, 1500));
    expect(child.exitCode).toBeNull();
    req.destroy();
    expect(await exited(child, 30_000)).toBe(0);
  });

  it("serves the initiatives event stream", async () => {
    fresh();
    const { info } = await box.launch();
    const req = request({ host: "127.0.0.1", port: info.port, path: "/api/initiatives/events", headers: { ...host(info.port), cookie: cookie(box.key(), info.port) } });
    const opened = new Promise((done) => req.on("response", (res) => done([res.statusCode ?? 0, String(res.headers["content-type"])])));
    req.on("error", () => undefined);
    req.end();
    expect(await opened).toEqual([200, "text/event-stream"]);
    req.destroy();
  });

  it("falls back to a random port when last-port is taken", async () => {
    fresh();
    const blocker = createServer();
    await new Promise((r) => blocker.listen(0, "127.0.0.1", r));
    const taken = (blocker.address()).port;
    try {
      mkdirSync(box.state, { recursive: true });
      writeFileSync(join(box.state, "last-port"), String(taken));
      delete box.env.SDDFLOW_PAGE_PORT;
      const { info } = await box.launch();
      expect(info.port).not.toBe(taken);
      expect(readFileSync(join(box.state, "last-port"), "utf8")).toBe(String(info.port));
    } finally {
      blocker.close();
    }
  });

  it("reuses last-port when it is free", async () => {
    fresh();
    const probe = createServer();
    await new Promise((r) => probe.listen(0, "127.0.0.1", r));
    const free = (probe.address()).port;
    await new Promise((r) => probe.close(r));
    mkdirSync(box.state, { recursive: true });
    writeFileSync(join(box.state, "last-port"), String(free));
    delete box.env.SDDFLOW_PAGE_PORT;
    expect((await box.launch()).info.port).toBe(free);
  });

  posixIt("shutdown leaves another server's page.json alone", async () => {
    fresh();
    const { child } = await box.launch();
    const other = JSON.stringify({ pid: process.pid, port: 1, url: "http://127.0.0.1:1/?key=other", project: box.project, startedAt: "x" });
    writeFileSync(join(box.state, "page.json"), other);
    child.kill("SIGTERM");
    expect(await exited(child, 30_000)).toBe(0);
    expect(readFileSync(join(box.state, "page.json"), "utf8")).toBe(other);
  });

  it("removes the page-key it wrote when a later write fails, and exits 1", async () => {
    fresh();
    // A non-empty folder named page.json makes the final rename fail after page-key was written.
    mkdirSync(join(box.state, "page.json"), { recursive: true });
    writeFileSync(join(box.state, "page.json", "keep"), "x");
    const child = spawn(process.execPath, [join(repo, "src/page/server.mjs"), "--project", box.project], { env: box.env, stdio: ["ignore", "ignore", "pipe"] });
    box.children.push(child);
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    expect(await exited(child, 30_000)).toBe(1);
    expect(err).toMatch(/cannot start/);
    expect(existsSync(join(box.state, "page-key"))).toBe(false);
  });
});
