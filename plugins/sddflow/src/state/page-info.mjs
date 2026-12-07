import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { PAGE_INFO } from "./paths.mjs";

const run = promisify(execFile);
const SERVER_PATH = "src/page/server.mjs";

/** The launch record of the page server in a state folder, or null when it is missing or not shaped like one. */
export async function readPageInfo(state) {
  let raw;
  try {
    raw = JSON.parse(await readFile(join(state, PAGE_INFO), "utf8"));
  } catch {
    return null;
  }
  const o = raw;
  if (!o || typeof o !== "object") return null;
  if (!Number.isInteger(o.pid) || (o.pid) <= 0 || !Number.isInteger(o.port) || typeof o.url !== "string" || typeof o.project !== "string" || typeof o.startedAt !== "string") return null;
  return o;
}

/** The command line of a process: CIM on Windows, /proc where there is one, else ps. Null when it cannot be read. */
async function commandLine(pid) {
  if (process.platform === "win32") {
    // Windows has no /proc and no ps: ask CIM through PowerShell. The pid is an integer the caller checked.
    try {
      const out = (await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`], { windowsHide: true })).stdout;
      return out.trim() || null;
    } catch {
      return null;
    }
  }
  try {
    return (await readFile(`/proc/${pid}/cmdline`, "utf8")).replaceAll("\0", " ");
  } catch {
    /* no /proc: ask ps */
  }
  try {
    return (await run("ps", ["-o", "args=", "-p", String(pid)])).stdout;
  } catch {
    return null;
  }
}

/** True when the recorded pid is a live process running the page server, so a reused pid does not count. */
export async function pageAlive(state) {
  const info = await readPageInfo(state);
  if (!info) return false;
  try {
    process.kill(info.pid, 0);
  } catch (e) {
    if ((e).code !== "EPERM") return false;
  }
  // Windows spells the path with backslashes.
  return ((await commandLine(info.pid)) ?? "").replaceAll("\\", "/").includes(SERVER_PATH);
}
