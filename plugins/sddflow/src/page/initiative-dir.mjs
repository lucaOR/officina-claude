import { access, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { ActionError } from "../actions/error.mjs";
import { isOldFormat } from "../store/initiative.mjs";
import { epicDir, EPIC_ID } from "../store/scope.mjs";

const SLUG = /^[a-z0-9-]+$/;
const inside = (root, p) => {
  const r = relative(root, p);
  return r !== "" && !r.startsWith("..") && !isAbsolute(r);
};

/** A filesystem failure as the status the page answers with. */
function mapFs(err, what) {
  const code = (err).code;
  if (code === "ENOENT") return new ActionError(`no such initiative ${what}`, 404);
  if (code === "ENOTDIR") return new ActionError(`${what} is not a folder`, 400);
  if (code === "EACCES" || code === "EPERM") return new ActionError(`${what} cannot be read`, 403);
  return new ActionError(`${what} cannot be opened (${code ?? "unknown"})`, 400);
}

/**
 * The folder of an initiative inside a project root. The slug is checked and the real path must stay inside the root,
 * so a symlinked initiative folder cannot lead out of the project. Refusals are ActionErrors: bad slug 400, outside the
 * root 403, unknown 404.
 */
export async function resolveInitiativeDir(root, slug) {
  if (typeof slug !== "string" || !SLUG.test(slug)) throw new ActionError("bad slug: lowercase letters, digits and hyphens only");
  const dir = join(resolve(root), ".claude", "sddflow", `initiative-${slug}`);
  if (!inside(resolve(root), dir)) throw new ActionError(`initiative ${slug} is outside the project`, 403);
  let real;
  try {
    real = await realpath(dir);
  } catch (err) {
    throw mapFs(err, slug);
  }
  if (!inside(await realpath(root), real)) throw new ActionError(`initiative ${slug} is outside the project`, 403);
  let st;
  try {
    st = await stat(real);
  } catch (err) {
    throw mapFs(err, slug);
  }
  if (!st.isDirectory()) throw new ActionError(`initiative ${slug} is not a folder`, 400);
  return dir;
}

/**
 * The folder a request works in: the initiative's, or the epic's when `epic` is given. An old-format initiative is
 * never opened, and an epic that has no epic.toml is unknown.
 */
export async function folderOf(root, slug, epic) {
  const initDir = await resolveInitiativeDir(root, slug);
  if (await isOldFormat(initDir)) throw new ActionError("this initiative is in an old format that this version cannot open", 409);
  if (epic === null) return initDir;
  if (!EPIC_ID.test(epic)) throw new ActionError("bad epic");
  const dir = epicDir(initDir, epic);
  try {
    await access(join(dir, "epic.toml"));
  } catch {
    throw new ActionError(`no such epic ${epic}`, 404);
  }
  return dir;
}
