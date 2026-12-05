// Archive helpers: deleting an initiative, epic or ticket moves its folder under <state>/archive/ instead of removing it.
import { cp, mkdir, readdir, rename as fsRename, rm, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

const LOCK = ".sddflow.lock";

/** A timestamp safe in a folder name: `2026-12-05T10-11-12-345Z`. */
export function archiveStamp(nowMs) {
  return new Date(nowMs).toISOString().replace(/[:.]/g, "-");
}

/** The initiative folder name without its `initiative-` prefix. */
export function slugOf(initDir) {
  return basename(initDir).replace(/^initiative-/, "");
}

/** Where an archived folder of the given kind goes: `<state>/archive/<kind>/<name>`. */
export function archivePath(state, kind, name) {
  return join(state, "archive", kind, name);
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch (e) {
    if (e.code === "ENOENT") return false;
    throw e;
  }
}

/**
 * Move `src` to `dest`, creating the parent of `dest`. Falls back to copy then remove on EXDEV.
 * Throws when `dest` exists. Lock files that moved with the folder are removed afterwards.
 */
export async function moveToArchive(src, dest, rename = fsRename) {
  // A directory rename onto an empty directory succeeds on Linux, so check first.
  if (await exists(dest)) throw new Error(`archive destination already exists: ${dest}`);
  await mkdir(dirname(dest), { recursive: true });
  try {
    await rename(src, dest);
  } catch (e) {
    if (e.code !== "EXDEV") throw e;
    try {
      await cp(src, dest, { recursive: true, errorOnExist: true, force: false });
    } catch (err) {
      // `dest` did not exist before, so whatever is there is this call's partial copy.
      await rm(dest, { recursive: true, force: true });
      throw err;
    }
    await rm(src, { recursive: true, force: true });
  }
  await rm(join(dest, LOCK), { force: true });
  const epics = join(dest, "epics");
  if (await exists(epics)) {
    for (const entry of await readdir(epics, { withFileTypes: true })) {
      if (entry.isDirectory() && /^E\d+$/.test(entry.name)) await rm(join(epics, entry.name, LOCK), { force: true });
    }
  }
}
