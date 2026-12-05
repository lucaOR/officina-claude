import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite, withInitiativeLock } from "./fsx.mjs";
import { checkTitle } from "./initiative.mjs";
import { readMemlog } from "./memlog.mjs";
import { EPIC_ID, epicDir } from "./scope.mjs";
import { parseToml } from "./toml.mjs";

const numberOf = (id) => Number(id.slice(1));
const epicsDir = (initDir) => join(initDir, "epics");
const tomlOf = (title) => `title = ${JSON.stringify(title)}\n`;

async function epicFolders(initDir) {
  try {
    const entries = await readdir(epicsDir(initDir), { withFileTypes: true });
    return entries.filter((e) => e.isDirectory() && EPIC_ID.test(e.name)).map((e) => e.name);
  } catch (err) {
    if ((err).code === "ENOENT") return [];
    throw err;
  }
}

async function readEpicTitle(initDir, id) {
  try {
    const title = parseToml(await readFile(join(epicDir(initDir, id), "epic.toml"), "utf8")).title;
    return typeof title === "string" ? title : null;
  } catch {
    return null;
  }
}

/** A refusal caused by what the caller gave (a blank or bad title, an unknown epic), as opposed to a filesystem failure. */
export class EpicError extends Error {
  constructor(message) {
    super(message);
    this.name = "EpicError";
  }
}

function epicTitle(title) {
  if (title.trim() === "") throw new EpicError("title must not be empty");
  try {
    return checkTitle(title, "");
  } catch (err) {
    throw new EpicError((err).message);
  }
}

/** Folders of epics/ matching EPIC_ID that have a readable epic.toml, in numeric order. */
export async function listEpics(initDir) {
  const ids = (await epicFolders(initDir)).sort((a, b) => numberOf(a) - numberOf(b));
  const out = [];
  for (const id of ids) {
    const title = await readEpicTitle(initDir, id);
    if (title !== null) out.push({ id, title });
  }
  return out;
}

const DELETED_EPIC = /^deleted epic (E[1-9][0-9]*)\b/;

/** The memlog note that retires a deleted epic's id so createEpic never issues it again. */
export function deletedEpicText(id, title) {
  return `deleted epic ${id} (${title}) by the owner`;
}

/** Under the initiative lock: next code above every E<n> folder and every deleted epic the memlog names, exclusive mkdir, epic.toml, empty .memlog.md. */
export async function createEpic(initDir, title) {
  const t = epicTitle(title);
  return withInitiativeLock(initDir, async () => {
    const used = (await epicFolders(initDir)).map(numberOf);
    for (const e of await readMemlog(initDir)) {
      const m = e.type === "note" ? DELETED_EPIC.exec(e.text) : null;
      if (m) used.push(numberOf(m[1]));
    }
    const highest = Math.max(0, ...used);
    const id = `E${highest + 1}`;
    await mkdir(epicsDir(initDir), { recursive: true });
    await mkdir(epicDir(initDir, id));
    await atomicWrite(join(epicDir(initDir, id), "epic.toml"), tomlOf(t));
    await atomicWrite(join(epicDir(initDir, id), ".memlog.md"), "");
    return { id, title: t };
  });
}

/** Under the initiative lock: rewrites only epic.toml. Throws "unknown epic" for a code that is not an EPIC_ID or has no epic.toml. */
export async function renameEpic(initDir, epic, title) {
  const t = epicTitle(title);
  if (!EPIC_ID.test(epic)) throw new EpicError(`unknown epic ${epic}`);
  return withInitiativeLock(initDir, async () => {
    if ((await readEpicTitle(initDir, epic)) === null) throw new EpicError(`unknown epic ${epic}`);
    await atomicWrite(join(epicDir(initDir, epic), "epic.toml"), tomlOf(t));
  });
}
