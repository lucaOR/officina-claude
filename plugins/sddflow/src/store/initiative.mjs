import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { atomicWrite, withInitiativeLock } from "./fsx.mjs";
import { parseToml } from "./toml.mjs";

/** The folder format this build reads and writes (model.toml `format`). */
export const FORMAT = 2;

/** An initiative slug: its folder is `initiative-<slug>`. */
export const SLUG = /^[a-z0-9][a-z0-9-]*$/;
const COMPANION = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
const PREFIX = "initiative-";

export const TITLE_MAX = 120;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** The heading text for a title: trimmed, the slug when empty. One line of at most 120 characters without control characters, or an Error. */
export function checkTitle(title, slug) {
  const t = (title ?? "").trim();
  if (t === "") return slug;
  if (CONTROL.test(t)) throw new Error("title must be a single line without control characters");
  if (t.length > TITLE_MAX) throw new Error(`title must be at most ${TITLE_MAX} characters`);
  return t;
}

/** The folder that holds a project's initiatives. */
export const sddflowDir = (projectRoot) => join(projectRoot, ".claude", "sddflow");

export async function listInitiatives(projectRoot) {
  const base = sddflowDir(projectRoot);
  let entries;
  try {
    entries = await readdir(base, { withFileTypes: true });
  } catch (err) {
    if ((err).code === "ENOENT") return [];
    throw err;
  }
  return entries
    .filter((e) => e.isDirectory() && e.name.startsWith(PREFIX))
    .map((e) => ({ slug: e.name.slice(PREFIX.length), dir: join(base, e.name) }))
    .sort((a, b) => (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0));
}

/** Creates the plugin's folder layout: initiative-<slug>.md with front matter, and an empty .memlog.md.
 * An optional title replaces the slug in the heading line; the folder format is unchanged. */
export async function initInitiative(
  projectRoot,
  slug,
  companions = [],
  title,
) {
  if (!SLUG.test(slug)) {
    throw new Error("slug must be lowercase letters, digits and hyphens, starting with a letter or digit");
  }
  for (const c of companions) {
    if (!COMPANION.test(c) || c.includes("..")) {
      throw new Error(
        "companion must be a path of letters, digits, dots, slashes and hyphens, starting with a letter or digit",
      );
    }
  }
  const heading = checkTitle(title, slug);
  const dir = join(sddflowDir(projectRoot), `${PREFIX}${slug}`);
  await mkdir(sddflowDir(projectRoot), { recursive: true });
  try {
    await mkdir(dir);
  } catch (err) {
    if ((err).code === "EEXIST") {
      throw new Error(`initiative ${slug} already exists`, { cause: err });
    }
    throw err;
  }
  const lines = companions.length
    ? `companions:\n${companions.map((c) => `  - ${c}\n`).join("")}`
    : "companions: []\n";
  await atomicWrite(join(dir, `${PREFIX}${slug}.md`), `---\n${lines}---\n\n# ${heading}\n`);
  await atomicWrite(join(dir, ".memlog.md"), "");
  await atomicWrite(join(dir, "model.toml"), `format = ${FORMAT}\n`);
  return { slug, dir };
}

/** The newest modification time (ISO) among the initiative folder and the files directly in it. */
export async function lastChange(dir) {
  let newest = (await stat(dir)).mtimeMs;
  for (const name of await readdir(dir)) {
    try {
      newest = Math.max(newest, (await stat(join(dir, name))).mtimeMs);
    } catch {
      /* a file that vanished while we looked does not count */
    }
  }
  return new Date(newest).toISOString();
}

const slugOf = (initDir) => basename(initDir).replace(/^initiative-/, "");
const fileOf = (initDir) => join(initDir, `${PREFIX}${slugOf(initDir)}.md`);

const bare = (l) => (l ?? "").replace(/\r$/, "");

/** Index of the first line after the front matter block (0 when there is none). Tolerates CRLF and a leading BOM. */
function bodyStart(lines) {
  if (bare(lines[0]).replace(/^\uFEFF/, "") !== "---") return 0;
  for (let i = 1; i < lines.length; i++) if (bare(lines[i]) === "---") return i + 1;
  return 0;
}

/** Index of the heading line: the first non-blank line after the front matter, only when it starts with `# `; -1 otherwise. */
function headingAt(lines) {
  for (let i = bodyStart(lines); i < lines.length; i++) {
    if (bare(lines[i]).trim() === "") continue;
    return /^# /.test(bare(lines[i])) ? i : -1;
  }
  return -1;
}

/** The first `# ` heading of initiative-<slug>.md after its front matter; the slug when there is none or it is empty. */
export async function readTitle(initDir) {
  const slug = slugOf(initDir);
  let text;
  try {
    text = await readFile(fileOf(initDir), "utf8");
  } catch (err) {
    if ((err).code === "ENOENT") return slug;
    throw err;
  }
  const lines = text.split("\n");
  const at = headingAt(lines);
  return at === -1 ? slug : bare(lines[at]).slice(2).trim() || slug;
}

/** Renames the initiative: rewrites only the heading line (or inserts one right after the front matter when the body does not open with one). The slug and folder never change. */
export async function setTitle(initDir, title) {
  const slug = slugOf(initDir);
  const heading = checkTitle(title, slug);
  await withInitiativeLock(initDir, async () => {
    const path = fileOf(initDir);
    const text = await readFile(path, "utf8");
    const lines = text.split("\n");
    const at = headingAt(lines);
    if (at === -1) {
      const cr = text.includes("\r\n") ? "\r" : "";
      const start = bodyStart(lines);
      const next = lines[start];
      const added = [`# ${heading}${cr}`, ...(next === undefined || bare(next).trim() === "" ? [] : [cr])];
      lines.splice(start, 0, ...added);
      await atomicWrite(path, lines.join("\n"));
      return;
    }
    lines[at] = `# ${heading}${lines[at].endsWith("\r") ? "\r" : ""}`;
    await atomicWrite(path, lines.join("\n"));
  });
  return heading;
}

/** True when model.toml is missing or its `format` is not FORMAT: such a folder is never opened or written. */
export async function isOldFormat(initDir) {
  try {
    return parseToml(await readFile(join(initDir, "model.toml"), "utf8")).format !== FORMAT;
  } catch {
    return true;
  }
}
