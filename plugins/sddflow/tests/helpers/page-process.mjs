import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stateDir } from "../../src/state/paths.mjs";

export const repo = resolve(import.meta.dirname, "../..");

/** A temp project and state base, and the servers started on them; `cleanup` kills every process and removes the folders. */
export class PageSandbox {
  base = realpathSync(mkdtempSync(join(tmpdir(), "page-sandbox-")));
  project = join(this.base, "project");
  stateBase = join(this.base, "state");
  env = { ...(process.env), SDDFLOW_STATE_DIR: this.stateBase, SDDFLOW_PAGE_PORT: "0" };
  children = [];

  get state() {
    return stateDir(this.project, this.env);
  }

  /** Spawns server.ts and waits for page.json (or the exit). */
  async launch(extra = {}) {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", join(repo, "src/page/server.mjs"), "--project", this.project], { env: { ...this.env, ...extra }, stdio: ["ignore", "ignore", "pipe"] });
    this.children.push(child);
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    const file = join(this.state, "page.json");
    for (let i = 0; i < 200; i++) {
      if (existsSync(file)) {
        try {
          return { child, info: JSON.parse(readFileSync(file, "utf8")), stderr: () => err };
        } catch {
          /* half written: try again */
        }
      }
      if (child.exitCode !== null) throw new Error(`server exited ${child.exitCode}: ${err}`);
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("server did not write page.json");
  }

  key() {
    return readFileSync(join(this.state, "page-key"), "utf8");
  }

  cleanup() {
    for (const c of this.children) if (c.exitCode === null) c.kill("SIGKILL");
    for (const pid of this.extraPids) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* already gone */
      }
    }
    rmSync(this.base, { recursive: true, force: true });
  }

  extraPids = [];
}

/** One raw HTTP request, so a test can set Host and Origin freely. */
export function http(port, path, opts = {}) {
  return new Promise((done, fail) => {
    const r = request({ host: "127.0.0.1", port, path, method: opts.method ?? "GET", headers: opts.headers }, (res) => {
      let body = "";
      res.on("data", (d) => (body += d));
      res.on("end", () => done({ status: res.statusCode ?? 0, headers: res.headers, body }));
    });
    r.on("error", fail);
    r.end(opts.body);
  });
}

export const exited = (child, ms = 5000) =>
  new Promise((done, fail) => {
    if (child.exitCode !== null) return done(child.exitCode);
    const t = setTimeout(() => fail(new Error("did not exit")), ms);
    child.once("exit", (code) => {
      clearTimeout(t);
      done(code);
    });
  });
