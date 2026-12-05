import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { atomicWrite, withInitiativeLock } from "./fsx.mjs";
import { dumpTables, parseToml } from "./toml.mjs";

export const FINDING_KINDS = [
  "contradiction", "duplicate", "gap", "ambiguity", "no-finish-line", "open-question", "undefined-term",
];
const KINDS = FINDING_KINDS;
const FIELDS = ["id", "kind", "text", "refs", "status", "closedReason"];
const ID = /^F[1-9][0-9]*$/;
const file = (d) => join(d, "findings.toml");
const bad = () => new Error("findings: findings.toml is not valid");

export async function loadFindings(initDir) {
  let text;
  try {
    text = await readFile(file(initDir), "utf8");
  } catch (err) {
    if ((err).code === "ENOENT") return [];
    throw err;
  }
  let data;
  try {
    data = parseToml(text);
  } catch {
    throw bad();
  }
  if (Object.keys(data).length === 0) return [];
  const rows = data.finding;
  if (Object.keys(data).length !== 1 || !Array.isArray(rows)) throw bad();
  const seen = new Set();
  return rows.map((r) => {
    if (typeof r !== "object" || r === null || Array.isArray(r)) throw bad();
    const o = r;
    if (
      typeof o.id !== "string" || !ID.test(o.id) || seen.has(o.id) ||
      typeof o.kind !== "string" || !KINDS.includes(o.kind) ||
      typeof o.text !== "string" || typeof o.closedReason !== "string" ||
      (o.status !== "open" && o.status !== "closed") ||
      !Array.isArray(o.refs) || !o.refs.every((x) => typeof x === "string")
    ) throw bad();
    seen.add(o.id);
    return {
      id: o.id, kind: o.kind, text: o.text, refs: o.refs,
      status: o.status, closedReason: o.closedReason,
    };
  });
}

async function save(initDir, rows) {
  await atomicWrite(
    file(initDir),
    dumpTables("finding", rows.map((f) => Object.fromEntries(FIELDS.map((k) => [k, f[k]])))),
  );
}

/** Add an open finding with the next id; ids of closed findings are never reused. */
export function addFinding(
  initDir,
  f,
) {
  if (!KINDS.includes(f.kind)) return Promise.reject(new Error("kind must be one of contradiction, duplicate, gap, ambiguity, no-finish-line, open-question or undefined-term"));
  if (typeof f.text !== "string" || !f.text) return Promise.reject(new Error("text must not be empty"));
  return withInitiativeLock(initDir, async () => {
    const all = await loadFindings(initDir);
    const id = `F${Math.max(0, ...all.map((x) => Number(x.id.slice(1)))) + 1}`;
    const row = { id, kind: f.kind, text: f.text, refs: f.refs ?? [], status: "open", closedReason: "" };
    await save(initDir, [...all, row]);
    return row;
  });
}

export function closeFinding(initDir, id, reason) {
  return withInitiativeLock(initDir, async () => {
    const all = await loadFindings(initDir);
    const f = all.find((x) => x.id === id);
    if (!f) throw new Error(`no finding ${id}`);
    if (f.status === "closed") throw new Error(`finding ${id} is already closed`);
    f.status = "closed";
    f.closedReason = reason;
    await save(initDir, all);
  });
}
