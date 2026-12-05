import { createHash } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { scopeOf } from "../store/scope.mjs";

/** An environment: `process.env` or a plain object (a test, the hook's payload). */

/** Files the page server keeps in the state folder: the launch record and the per-launch key. */
export const PAGE_INFO = "page.json";
export const PAGE_KEY = "page-key";

/** Names under the state folder and the project that a role subagent's tools must never touch. */
export const GUARDED_NAMES = [".claude/sddflow", PAGE_INFO, PAGE_KEY, "SDDFLOW_STATE_DIR"];

/** The project: `$CLAUDE_PROJECT_DIR`, else the working folder (the hook passes its stdin `cwd`). */
export function projectOf(env, cwd) {
  return env.CLAUDE_PROJECT_DIR || cwd;
}

/** The folder all per-project state folders live in. */
export function stateBase(env) {
  if (env.SDDFLOW_STATE_DIR) return env.SDDFLOW_STATE_DIR;
  return join(env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "sddflow");
}

const sha16 = (text) => createHash("sha256").update(text).digest("hex").slice(0, 16);

/** `<base>/<first 16 hex of sha256(realpath(project))>`; the unresolved path hashes when the project does not exist. */
export function stateDir(project, env) {
  let real = resolve(project);
  try {
    real = realpathSync(real);
  } catch {
    // A project that does not exist keeps its unresolved path.
  }
  return join(stateBase(env), sha16(real));
}

/** realpath of the deepest existing ancestor, with the part that does not exist yet joined back on. */
export function realpathLoose(path) {
  const tail = [];
  let cur = path;
  while (!existsSync(cur) && dirname(cur) !== cur) {
    tail.unshift(basename(cur));
    cur = dirname(cur);
  }
  let real = cur;
  try {
    real = realpathSync(cur);
  } catch {
    // Unreadable ancestor: keep it as spelled.
  }
  return join(real, ...tail);
}

/** One key per initiative: an epic folder and its initiative folder share it. */
export function slotKey(initDir) {
  return sha16(realpathLoose(resolve(scopeOf(initDir).initDir)));
}
