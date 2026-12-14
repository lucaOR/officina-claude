import { watch, } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, join, resolve } from "node:path";
import { wasWrittenByApp } from "./fsx.mjs";

const DEBOUNCE_MS = 120;
const IGNORED = (name) => name === ".sddflow.lock" || name.endsWith(".tmp");

/** Classify one changed path: internal when its content is what the app just wrote. */
async function isExternal(path) {
  try {
    if ((await stat(path)).isDirectory()) return false;
    return !wasWrittenByApp(path, await readFile(path));
  } catch {
    // macOS reports the watched folder under its own name (<dir>/<dir>), a path that never exists.
    if (basename(path) === basename(dirname(path))) return false;
    return true; // deleted or unreadable: the app never deletes, so someone else did
  }
}

/**
 * Watch an initiative folder. Changes arrive in bursts (a git checkout touches many files), so they
 * are collected until the folder is quiet for DEBOUNCE_MS and reported once. A change is internal
 * when the app wrote that exact content itself (registry in fsx.mjs), else external.
 *
 * Each folder gets its own non-recursive watcher. On Linux a recursive watch follows the files it
 * found at start, so it goes quiet once atomicWrite renames a new file over one of them; a folder
 * watcher sees every rename. A subfolder created later (tickets/) is watched as soon as it appears.
 * Returns a function that closes every watcher.
 */
export function watchInitiative(initDir, onChange) {
  const dir = resolve(initDir);
  let closed = false;
  let timer = null;
  const pending = new Set();
  const watchers = new Map();

  const flush = async () => {
    const paths = [...pending];
    pending.clear();
    let external = false;
    for (const p of paths) if (await isExternal(p)) external = true;
    if (!closed) onChange(external);
  };

  const drop = (folder) => {
    watchers.get(folder)?.close();
    watchers.delete(folder);
  };

  /** Watch a path that just changed when it is a folder; forget its watcher when it is gone. */
  const follow = async (path) => {
    try {
      if ((await stat(path)).isDirectory()) await watchTree(path);
    } catch {
      drop(path);
    }
  };

  const watchFolder = (folder) => {
    if (closed || watchers.has(folder)) return;
    let w;
    try {
      w = watch(folder, (_event, name) => {
        if (closed || !name || IGNORED(name.toString())) return;
        const path = join(folder, name.toString());
        pending.add(path);
        void follow(path);
        if (timer) clearTimeout(timer);
        timer = setTimeout(() => void flush().catch(() => undefined), DEBOUNCE_MS);
      });
    } catch {
      return;
    }
    w.on("error", () => drop(folder));
    watchers.set(folder, w);
  };

  const watchTree = async (folder) => {
    watchFolder(folder);
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const e of entries) if (e.isDirectory()) await watchTree(join(folder, e.name));
  };

  void watchTree(dir);

  return () => {
    closed = true;
    if (timer) clearTimeout(timer);
    for (const w of watchers.values()) w.close();
    watchers.clear();
  };
}
