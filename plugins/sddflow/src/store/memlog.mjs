import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { nextMemId } from "../core/ids.mjs";
import { atomicWrite, withInitiativeLock } from "./fsx.mjs";

const TYPES = [
  "decision", "constraint", "requirement", "assumption", "question", "direction", "note", "event",
];
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^M[1-9][0-9]*$/;
const SEP = " | ";
const FILE = ".memlog.md";

const escape = (v) =>
  v.replaceAll("\\", "\\\\").replaceAll("|", "\\|").replaceAll("\n", "\\n");

/** Split on unescaped pipes and undo the escapes. */
function split(line) {
  const fields = [];
  let cur = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\" && i + 1 < line.length) {
      const nxt = line[i + 1];
      cur += nxt === "n" ? "\n" : nxt;
      i++;
    } else if (ch === "|") {
      fields.push(cur);
      cur = "";
    } else cur += ch;
  }
  fields.push(cur);
  return fields;
}

function parse(line) {
  const parts = split(line);
  if (parts.length !== 6) throw new Error("memlog");
  const [id, type, date, source, sup, text] = parts.map((p, k) =>
    p.slice(k > 0 ? 1 : 0, p.length - (k < 5 ? 1 : 0)),
  );
  if (!TYPES.includes(type)) throw new Error("memlog");
  return { id, type: type, date, source, supersedes: sup === "-" ? null : sup, text };
}

async function load(initDir) {
  let raw;
  try {
    raw = await readFile(join(initDir, FILE), "utf8");
  } catch (err) {
    if ((err).code === "ENOENT") return { raw: "", entries: [] };
    throw err;
  }
  if (raw === "") return { raw, entries: [] };
  if (!raw.endsWith("\n")) throw new Error("memlog");
  return { raw, entries: raw.slice(0, -1).split("\n").map(parse) };
}

function validDate(d) {
  if (!DATE.test(d)) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

export async function appendMemlog(initDir, e) {
  if (!TYPES.includes(e.type)) throw new Error("type");
  if (typeof e.text !== "string" || !e.text) throw new Error("text");
  if (typeof e.source !== "string" || !e.source) throw new Error("source");
  if (typeof e.date !== "string" || !validDate(e.date)) throw new Error("date");
  if (e.supersedes !== null && !ID.test(e.supersedes)) throw new Error("supersedes");
  return withInitiativeLock(initDir, async () => {
    const { raw, entries } = await load(initDir);
    const ids = entries.map((x) => x.id);
    if (e.supersedes !== null && !ids.includes(e.supersedes)) throw new Error("supersedes");
    const entry = { ...e, id: nextMemId(ids) };
    const line = [
      entry.id, entry.type, entry.date, escape(entry.source), entry.supersedes ?? "-", escape(entry.text),
    ].join(SEP);
    await atomicWrite(join(initDir, FILE), `${raw}${line}\n`);
    return entry;
  });
}

export async function readMemlog(initDir) {
  return (await load(initDir)).entries;
}
