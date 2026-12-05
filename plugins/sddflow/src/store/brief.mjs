import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parse, stringify } from "../vendor/smol-toml/index.js";
import { atomicWrite, withInitiativeLock } from "./fsx.mjs";

/** The ISO modification time of brief.toml, or undefined when the file does not exist. */
export async function briefEditedAt(initDir) {
  try {
    return (await stat(file(initDir))).mtime.toISOString();
  } catch {
    return undefined;
  }
}

const file = (d) => join(d, "brief.toml");

export const LIMITS = { description: 20_000, references: 50, label: 200, target: 2_000, notes: 200, note: 2_000 };

/** A limit or shape problem in what the user sent; the message says which. */
export class BriefError extends Error {
  constructor(message) {
    super(message);
    this.name = "BriefError";
  }
}

const empty = () => ({ description: "", references: [], notes: [] });
const isObj = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
const CONTROL = /[\u0000-\u001f\u007f]/;
const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

/** True for an http(s) URL with a host, or a repo-relative path: no scheme, no drive letter, no backslash, no absolute start, no `..` segment. */
export function isReferenceTarget(t) {
  if (t === "" || t.length > LIMITS.target || CONTROL.test(t)) return false;
  if (/^https?:/i.test(t)) {
    try {
      const u = new URL(t);
      return (u.protocol === "http:" || u.protocol === "https:") && u.hostname !== "";
    } catch {
      return false;
    }
  }
  if (SCHEME.test(t) || t.startsWith("/") || t.includes("\\")) return false;
  return !t.split("/").includes("..");
}

function checkReferences(refs) {
  if (refs.length > LIMITS.references) throw new BriefError(`a brief holds at most ${LIMITS.references} references`);
  refs.forEach((r, i) => {
    const at = `reference ${i + 1}`;
    if (typeof r?.label !== "string" || r.label.trim() === "" || r.label.length > LIMITS.label || CONTROL.test(r.label)) {
      throw new BriefError(`${at}: the label must be one line of 1 to ${LIMITS.label} characters`);
    }
    if (typeof r.target !== "string" || !isReferenceTarget(r.target)) {
      throw new BriefError(`${at}: the target must be an http(s) link or a relative path inside the repository (no .., no absolute path)`);
    }
  });
}

function parseBrief(text) {
  const data = parse(text);
  const b = empty();
  if (typeof data.description === "string") b.description = data.description;
  const rows = (v) => (Array.isArray(v) ? v.filter(isObj) : []);
  for (const r of rows(data.reference)) if (typeof r.label === "string" && typeof r.target === "string") b.references.push({ label: r.label, target: r.target });
  for (const n of rows(data.note)) if (typeof n.at === "string" && typeof n.text === "string") b.notes.push({ at: n.at, text: n.text });
  return b;
}

async function load(initDir) {
  let text;
  try {
    text = await readFile(file(initDir), "utf8");
  } catch (err) {
    if ((err).code === "ENOENT") return empty();
    throw err;
  }
  try {
    return parseBrief(text);
  } catch {
    return null;
  }
}

/** The brief of an initiative folder. A missing or unreadable file reads as empty values. */
export async function readBrief(initDir) {
  try {
    return (await load(initDir)) ?? empty();
  } catch {
    return empty(); // e.g. EACCES or EISDIR: the page and the agents still load; a write refuses on its own
  }
}

/**
 * Changes the brief under the initiative lock. `description` and `references` replace what is stored when given;
 * `note` appends a dated note (notes are never edited or removed). A file that exists but cannot be read is not overwritten.
 */
export async function writeBrief(initDir, patch) {
  if (patch.description !== undefined && (typeof patch.description !== "string" || patch.description.length > LIMITS.description)) {
    throw new BriefError(`the description is limited to ${LIMITS.description / 1000} KB`);
  }
  if (patch.references !== undefined) checkReferences(patch.references);
  if (patch.note !== undefined && (typeof patch.note !== "string" || patch.note.trim() === "" || patch.note.length > LIMITS.note)) {
    throw new BriefError(`a note must be text of at most ${LIMITS.note / 1000} KB`);
  }
  return withInitiativeLock(initDir, async () => {
    const cur = await load(initDir);
    if (cur === null) throw new BriefError("brief.toml is not valid; fix or remove it first");
    const next = {
      description: patch.description ?? cur.description,
      references: patch.references?.map((r) => ({ label: r.label, target: r.target })) ?? cur.references,
      notes: cur.notes,
    };
    if (patch.note !== undefined) {
      if (cur.notes.length >= LIMITS.notes) throw new BriefError(`a brief holds at most ${LIMITS.notes} notes`);
      next.notes = [...cur.notes, { at: new Date().toISOString(), text: patch.note.trim() }];
    }
    await atomicWrite(file(initDir), stringify({ description: next.description, reference: next.references, note: next.notes }) + "\n");
    return next;
  });
}
