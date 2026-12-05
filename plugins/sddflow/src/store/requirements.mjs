import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite, withInitiativeLock } from "./fsx.mjs";
import { readMemlog } from "./memlog.mjs";

const FILE = "requirements.md";
const HEADER = "<!-- written only by sddflow SPEC -->";
const RID = /^R[1-9][0-9]*$/;
const MID = /^M[1-9][0-9]*$/;
const STATUS = /^(active|superseded-by R[1-9][0-9]*)$/;
const MAX = /^max-id: R(0|[1-9][0-9]*)$/;
const LAST = /^last-spec: M(0|[1-9][0-9]*)$/;

const bad = () => new Error("requirements");
const num = (id) => Number(id.slice(1));

const escape = (t) => t.replaceAll("\\", "\\\\").replaceAll("\n", "\\n");

function unescape(t) {
  let out = "";
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (ch === "\\") {
      const nxt = t[i + 1];
      if (nxt !== "\\" && nxt !== "n") throw bad();
      out += nxt === "n" ? "\n" : "\\";
      i++;
    } else out += ch;
  }
  return out;
}

async function parseFile(initDir) {
  let raw;
  let bytes;
  try {
    bytes = await readFile(join(initDir, FILE));
  } catch (err) {
    if ((err).code === "ENOENT") return { maxId: 0, lastSpec: 0, reqs: [] };
    throw err;
  }
  try {
    // Strict decoding refuses invalid UTF-8 but keeps a real U+FFFD that the app itself may have written.
    raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw bad();
  }
  const lines = raw.split("\n");
  if (lines.length < 4 || lines[lines.length - 1] !== "" || lines[0] !== HEADER) throw bad();
  lines.pop();
  const mMax = MAX.exec(lines[1]);
  const mLast = LAST.exec(lines[2]);
  if (!mMax || !mLast) throw bad();
  const maxId = Number(mMax[1]);
  const body = lines.slice(3);
  if (body.length % 5) throw bad();
  const reqs = [];
  const seen = new Set();
  for (let k = 0; k < body.length; k += 5) {
    const [blank, head, status, sources, text] = body.slice(k, k + 5);
    if (blank !== "" || !head.startsWith("## ")) throw bad();
    const id = head.slice(3);
    if (!RID.test(id) || seen.has(id) || num(id) > maxId) throw bad();
    seen.add(id);
    if (!status.startsWith("status: ") || !STATUS.test(status.slice(8))) throw bad();
    if (!sources.startsWith("sources: ")) throw bad();
    const srcs = sources.slice(9).split(", ");
    if (!srcs.every((s) => MID.test(s))) throw bad();
    if (!text.startsWith("text: ")) throw bad();
    const st = status.slice(8);
    reqs.push({
      id,
      text: unescape(text.slice(6)),
      sources: srcs,
      supersededBy: st === "active" ? null : st.slice("superseded-by ".length),
    });
  }
  return { maxId, lastSpec: Number(mLast[1]), reqs };
}

async function compute(initDir) {
  const { maxId, lastSpec, reqs } = await parseFile(initDir);
  const entries = await readMemlog(initDir);
  const highest = Math.max(0, ...entries.map((e) => num(e.id)));
  if (highest < lastSpec) throw new Error("memlog");
  const batch = entries.filter((e) => num(e.id) > lastSpec);
  const candidates = batch.filter((e) => e.type === "requirement");
  const ids = new Set(candidates.map((e) => e.id));
  const replaced = new Set(candidates.flatMap((e) => (e.supersedes !== null && ids.has(e.supersedes) ? [e.supersedes] : [])));
  const props = [];
  let nxt = maxId;
  for (const e of candidates) {
    if (replaced.has(e.id)) continue;
    nxt += 1;
    const rid = `R${nxt}`;
    let supersedes = null;
    if (e.supersedes !== null) {
      const sup = e.supersedes;
      const old = reqs.find((r) => r.sources.includes(sup) && r.supersededBy === null);
      if (old) {
        supersedes = old.id;
        props.push({ kind: "superseded", id: old.id, by: rid });
      }
    }
    props.push({ kind: "new", id: rid, text: e.text, sources: [e.id], supersedes });
  }
  return { maxId, lastSpec, reqs, batch, props };
}

function toRequirements(reqs) {
  const replaces = new Map();
  for (const r of reqs) if (r.supersededBy) replaces.set(r.supersededBy, r.id);
  return reqs.map((r) => ({
    id: r.id, text: r.text, sources: r.sources, supersedes: replaces.get(r.id) ?? null, supersededBy: r.supersededBy,
  }));
}

/** Read only: derive proposed requirements from memlog requirement entries after the last SPEC run. */
export async function proposeSpec(
  initDir,
) {
  const { props } = await compute(initDir);
  return {
    new: props.flatMap((p) =>
      p.kind === "new"
        ? [{ id: p.id, text: p.text, sources: p.sources, supersedes: p.supersedes, supersededBy: null }]
        : [],
    ),
    superseded: props.flatMap((p) => (p.kind === "superseded" ? [{ id: p.id, by: p.by }] : [])),
  };
}

export async function readRequirements(initDir) {
  return toRequirements((await parseFile(initDir)).reqs);
}

/** Ids of requirements that are not superseded; a ticket's `covers` must be a subset. */
export async function activeRequirementIds(initDir) {
  return new Set((await parseFile(initDir)).reqs.filter((r) => r.supersededBy === null).map((r) => r.id));
}

/**
 * Write the approved proposals. Refuses an id that was not proposed (or a duplicate), and a
 * superseded id unless its replacement is approved too. Entries of the batch that were not
 * approved are dropped: the last-spec marker moves past them, as in the plugin.
 */
export function writeSpec(initDir, approvedIds) {
  if (approvedIds.length === 0) return Promise.resolve([]);
  return withInitiativeLock(initDir, async () => {
    if (new Set(approvedIds).size !== approvedIds.length) throw new Error("proposal");
    const { maxId, lastSpec, reqs, batch, props } = await compute(initDir);
    const byId = new Map(props.map((p) => [p.id, p]));
    const approved = approvedIds.map((id) => byId.get(id));
    if (approved.some((p) => p === undefined)) throw new Error("proposal");
    const picked = approved;
    const newIds = new Set(picked.filter((p) => p.kind === "new").map((p) => p.id));
    const added = picked.filter((p) => p.kind === "new");
    const gone = new Map();
    for (const p of picked) {
      if (p.kind !== "superseded") continue;
      if (!newIds.has(p.by)) throw new Error("proposal");
      gone.set(p.id, p.by);
    }
    const mids = [
      ...props.flatMap((p) => (p.kind === "new" ? p.sources.map(num) : [])),
      ...batch.map((e) => num(e.id)),
    ];
    const newLast = Math.max(lastSpec, ...mids);
    const newMax = Math.max(maxId, ...added.map((p) => num(p.id)));
    const blocks = [
      ...reqs.map((r) => (gone.has(r.id) ? { ...r, supersededBy: gone.get(r.id) } : r)),
      ...added.map((p) => ({ id: p.id, text: p.text, sources: p.sources, supersededBy: null })),
    ];
    const lines = [HEADER, `max-id: R${newMax}`, `last-spec: M${newLast}`];
    for (const r of blocks) {
      lines.push(
        "",
        `## ${r.id}`,
        `status: ${r.supersededBy ? `superseded-by ${r.supersededBy}` : "active"}`,
        `sources: ${r.sources.join(", ")}`,
        `text: ${escape(r.text)}`,
      );
    }
    await atomicWrite(join(initDir, FILE), `${lines.join("\n")}\n`);
    return added.map((p) => p.id);
  });
}
