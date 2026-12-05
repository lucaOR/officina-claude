import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { itemKey, ticketKey } from "../core/ids.mjs";
import { atomicWrite, withInitiativeLock } from "./fsx.mjs";

export const LASTLOOKED_FILE = ".lastlooked.json";

const bad = () => new Error("lastlooked: .lastlooked.json is not valid");
const digest = (parts) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 12);

/** Per-id fingerprints of what a user sees: items (kind, text, state, ruling) and tickets (title, description, status). */
export function digestsOf(s) {
  const out = {};
  for (const i of s.items) out[itemKey(i.id)] = digest([i.kind, i.text, i.state, i.ruling]);
  for (const t of s.tickets) out[ticketKey(t.id)] = digest([t.title, t.description, s.statuses[t.id] ?? "draft"]);
  return out;
}

/** The stored digests, or null when the file does not exist. */
export async function readLastLooked(initDir) {
  let text;
  try {
    text = await readFile(join(initDir, LASTLOOKED_FILE), "utf8");
  } catch (err) {
    if ((err).code === "ENOENT") return null;
    throw err;
  }
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    throw bad();
  }
  if (typeof data !== "object" || data === null || Array.isArray(data)) throw bad();
  const o = data;
  if (!Object.values(o).every((v) => typeof v === "string")) throw bad();
  return o;
}

async function ensureIgnored(initDir) {
  const path = join(initDir, ".gitignore");
  let old = "";
  try {
    old = await readFile(path, "utf8");
  } catch (err) {
    if ((err).code !== "ENOENT") throw err;
  }
  if (old.split(/\r?\n/).includes(LASTLOOKED_FILE)) return;
  const nl = old.includes("\r\n") ? "\r\n" : "\n";
  const head = old !== "" && !old.endsWith("\n") ? old + nl : old;
  await atomicWrite(path, `${head}${LASTLOOKED_FILE}${nl}`);
}

/** Forgets one key (a deleted ticket's); the file is rewritten only when it exists and holds the key. */
export function forgetLastLooked(initDir, key) {
  return withInitiativeLock(initDir, async () => {
    const data = await readLastLooked(initDir);
    if (data === null || !Object.hasOwn(data, key)) return;
    delete data[key];
    await atomicWrite(join(initDir, LASTLOOKED_FILE), JSON.stringify(data));
  });
}

/** Record what the user has now seen. The ignore line is written first so a failure never leaves an un-ignored file. */
export function touchLastLooked(initDir, snap) {
  const data = Object.fromEntries(Object.entries(digestsOf(snap)).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
  return withInitiativeLock(initDir, async () => {
    await ensureIgnored(initDir);
    await atomicWrite(join(initDir, LASTLOOKED_FILE), JSON.stringify(data));
  });
}
