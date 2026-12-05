// Starts, stops or reports the sddflow page server for a project. The skill runs it; see src/page/server.mjs.
import { spawn } from "node:child_process";
import { chmodSync, closeSync, openSync } from "node:fs";
import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { readPageInfo, pageAlive } from "../../../src/state/page-info.mjs";
import { PAGE_INFO, projectOf, stateDir } from "../../../src/state/paths.mjs";

const root = resolve(import.meta.dirname, "../../..");
const USAGE = "usage: page.mjs start|stop|status --project <dir>";
const START_WAIT_MS = 5000;
const STOP_WAIT_MS = 5000;
const POLL_MS = 50;
const LOCK = "page.lock";

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const say = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

/**
 * Takes the start lock: a file made with `wx`, so only one launcher at a time looks for a running server and spawns one.
 * A lock whose owner is dead, or that is older than a start can take, is stale and is taken over. Returns false when the
 * lock stays held past a start's own wait.
 */
async function takeLock(path) {
  for (let waited = 0; waited <= START_WAIT_MS * 2; waited += POLL_MS) {
    try {
      const f = await open(path, "wx", 0o600);
      await f.writeFile(String(process.pid));
      await f.close();
      return true;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
    }
    const owner = Number.parseInt(await readFile(path, "utf8").catch(() => ""), 10);
    const age = Date.now() - ((await stat(path).catch(() => null))?.mtimeMs ?? Date.now());
    // An empty file is a holder between open and write; it is only stale by age.
    if ((Number.isInteger(owner) && owner > 0 && !alive(owner)) || age > START_WAIT_MS + POLL_MS * 2) await rm(path, { force: true });
    else await sleep(POLL_MS);
  }
  return false;
}

async function start(state, project, env) {
  await mkdir(state, { recursive: true, mode: 0o700 });
  const lock = join(state, LOCK);
  if (!(await takeLock(lock))) {
    say({ ok: false, error: `another page start holds ${lock}; try again` });
    return 1;
  }
  try {
    return await startLocked(state, project, env);
  } finally {
    await rm(lock, { force: true });
  }
}

async function startLocked(state, project, env) {
  const known = await readPageInfo(state);
  if (known && (await pageAlive(state))) {
    say({ url: known.url, reused: true });
    return 0;
  }
  // A record left by a dead server must not be mistaken for the new one.
  await rm(join(state, PAGE_INFO), { force: true });
  const logPath = join(state, "page.log");
  const log = openSync(logPath, "a", 0o600);
  chmodSync(logPath, 0o600);
  const child = spawn(process.execPath, [join(root, "src/page/server.mjs"), "--project", project], {
    detached: true,
    stdio: ["ignore", log, log],
    env,
  });
  closeSync(log);
  let exited = null;
  child.once("exit", (code) => (exited = code ?? 1));
  child.once("error", (e) => (exited = e.message));
  child.unref();
  for (let waited = 0; waited < START_WAIT_MS; waited += POLL_MS) {
    const info = await readPageInfo(state);
    if (info && info.pid === child.pid) {
      say({ url: info.url, reused: false });
      return 0;
    }
    if (exited !== null) {
      say({ ok: false, error: `the page server exited (${exited}); see ${logPath}` });
      return 1;
    }
    await sleep(POLL_MS);
  }
  say({ ok: false, error: `the page server did not come up in ${START_WAIT_MS} ms; see ${logPath}` });
  return 1;
}

async function stop(state) {
  const info = await readPageInfo(state);
  // A pid that no longer runs the server (it may be reused by another program) is never signalled.
  if (info && (await pageAlive(state))) {
    process.kill(info.pid, "SIGTERM");
    let waited = 0;
    while (alive(info.pid) && waited < STOP_WAIT_MS) {
      await sleep(POLL_MS);
      waited += POLL_MS;
    }
    if (alive(info.pid)) process.kill(info.pid, "SIGKILL");
  }
  if (info) await rm(join(state, PAGE_INFO), { force: true });
  say({ status: "stopped" });
  return 0;
}

async function status(state) {
  const info = await readPageInfo(state);
  say(info && (await pageAlive(state)) ? { running: true, url: info.url } : { running: false });
  return 0;
}

/** `start`, `stop` or `status`, each printing one line of JSON. Returns the exit code. */
export async function main(argv, env) {
  let command;
  let project;
  try {
    const { values, positionals } = parseArgs({ args: argv, options: { project: { type: "string" } }, strict: true, allowPositionals: true });
    if (positionals.length !== 1 || !["start", "stop", "status"].includes(positionals[0])) throw new Error(USAGE);
    command = positionals[0];
    project = resolve(values.project ?? projectOf(env, process.cwd()));
  } catch (e) {
    process.stderr.write(`page: ${e.message.split("\n")[0]}\n`);
    return 2;
  }
  const state = stateDir(project, env);
  if (command === "start") return start(state, project, env);
  if (command === "stop") return stop(state);
  return status(state);
}

if (import.meta.main === undefined) {
  process.stderr.write(`sddflow needs Node ^22.18.0 || >=24.2.0 (import.meta.main), running ${process.version}\n`);
  process.exitCode = 1;
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2), process.env);
