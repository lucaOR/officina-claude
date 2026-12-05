import { basename, dirname, join } from "node:path";
import { withInitiativeLock } from "./fsx.mjs";

export const EPIC_ID = /^E[1-9][0-9]*$/;

/** Epic when the folder's name matches EPIC_ID and its parent folder is named "epics"; anything else is an initiative folder. */
export function scopeOf(dir) {
  const parent = dirname(dir);
  if (EPIC_ID.test(basename(dir)) && basename(parent) === "epics") {
    return { level: "epic", initDir: dirname(parent), epic: basename(dir), epicDir: dir };
  }
  return { level: "initiative", initDir: dir };
}

export const epicDir = (initDir, epic) => join(initDir, "epics", epic);

/** Initiative lock, then the epic's lock when dir is an epic. */
export function withScopeLock(dir, fn) {
  const s = scopeOf(dir);
  if (s.level === "initiative") return withInitiativeLock(s.initDir, fn);
  return withInitiativeLock(s.initDir, () => withInitiativeLock(s.epicDir, fn));
}
